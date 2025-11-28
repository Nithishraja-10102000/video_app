// server.js
const path = require("path");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cors = require("cors");
const config = require("./config");

const User = require("./models/User");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Connect to MongoDB
mongoose.connect(config.MONGO_URI, {
  useNewUrlParser: true,
  useUnifiedTopology: true
}).then(() => console.log("MongoDB connected"))
  .catch(err => console.error("MongoDB connect error:", err));

// ---------- Auth routes ----------
app.post("/api/signup", async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ success: false, msg: "Missing fields" });

    const existing = await User.findOne({ email });
    if (existing) return res.status(400).json({ success: false, msg: "Email already registered" });

    const hashed = await bcrypt.hash(password, 10);
    await User.create({ email, password: hashed });
    return res.json({ success: true });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ success: false, msg: "Server error" });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ success: false, msg: "Missing fields" });

    const user = await User.findOne({ email });
    if (!user) return res.status(401).json({ success: false, msg: "Invalid credentials" });

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(401).json({ success: false, msg: "Invalid credentials" });

    const token = jwt.sign({ id: user._id, email: user.email }, config.JWT_SECRET, { expiresIn: "2d" });
    return res.json({ success: true, token });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ success: false, msg: "Server error" });
  }
});

// Simple token verification endpoint (client uses it)
app.get("/api/verify", (req, res) => {
  const token = req.headers.authorization;
  if (!token) return res.json({ success: false });

  try {
    jwt.verify(token, config.JWT_SECRET);
    return res.json({ success: true });
  } catch {
    return res.json({ success: false });
  }
});

// ---------- Socket.IO WebRTC signaling ----------
// Rooms: clients join by roomId. This uses simple room-based signaling.
// Note: this is a mesh approach (every participant sends to every other).
io.on("connection", (socket) => {
  console.log("socket connected:", socket.id);

  socket.on("join-room", ({ room }) => {
    if (!room) return;
    socket.join(room);
    console.log(`${socket.id} joined room ${room}`);

    // Inform the new user about existing participants
    const clients = Array.from(io.sockets.adapter.rooms.get(room) || []);
    const others = clients.filter(id => id !== socket.id);
    socket.emit("existing-users", { users: others });

    // notify others that the newcomer joined
    socket.to(room).emit("new-user", { userId: socket.id });
  });

  socket.on("offer", ({ to, sdp }) => {
    io.to(to).emit("offer", { from: socket.id, sdp });
  });

  socket.on("answer", ({ to, sdp }) => {
    io.to(to).emit("answer", { from: socket.id, sdp });
  });

  socket.on("ice-candidate", ({ to, candidate }) => {
    io.to(to).emit("ice-candidate", { from: socket.id, candidate });
  });

  socket.on("leave-room", ({ room }) => {
    socket.leave(room);
    socket.to(room).emit("user-left", { userId: socket.id });
  });

  socket.on("disconnect", () => {
    console.log("socket disconnected:", socket.id);
    // Optionally emit a global user-left (rooms handle their own emits on leave)
  });
});

const PORT = config.PORT || 3000;
server.listen(PORT, () => console.log(`Server running at http://localhost:${PORT}`));
