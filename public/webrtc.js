// webrtc.js - client-side WebRTC + Socket.IO signaling
(() => {
  // only run on room.html
  if (!/room\.html$/i.test(window.location.pathname)) return;

  const socket = io();

  // helpers to read query param
  function qp(name) {
    const url = new URL(location.href);
    return url.searchParams.get(name);
  }

  const roomId = qp("room") || qp("roomId");
  const mode = qp("mode") || "group"; // 'private' or 'group'
  const ICE_CONFIG = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

  const videoGrid = document.getElementById("videoGrid");
  const roomTitle = document.getElementById("roomTitle");
  const roomMeta = document.getElementById("roomMeta");
  const btnCopy = document.getElementById("btnCopy");
  const btnLeave = document.getElementById("btnLeave");
  const toggleMute = document.getElementById("toggleMute");
  const toggleVideo = document.getElementById("toggleVideo");
  const shareScreen = document.getElementById("shareScreen");

  roomTitle.innerText = `Room: ${roomId}`;
  roomMeta.innerText = `Mode: ${mode} • Room ID: ${roomId}`;

  // Tiles: local tile id and map of peers
  const localTileId = "local-" + Math.random().toString(36).slice(2,8);
  let localStream = null;
  const peers = {}; // peerId -> RTCPeerConnection

  // create tile helper
  function createTile(id, label, isLocal=false) {
    if (document.getElementById(id)) return document.getElementById(id).querySelector("video");
    const tile = document.createElement("div");
    tile.className = "tile";
    tile.id = id;

    const video = document.createElement("video");
    video.autoplay = true;
    video.playsInline = true;
    if (isLocal) video.muted = true;

    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = label;

    tile.appendChild(video);
    tile.appendChild(meta);
    videoGrid.prepend(tile);
    return video;
  }

  function removeTile(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
  }

  async function startLocal() {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    } catch (err) {
      alert("Could not access camera/mic. Check permissions.");
      throw err;
    }
    const v = createTile(localTileId, "You", true);
    v.srcObject = localStream;
  }

  function createPeer(peerId, isInitiator) {
    if (peers[peerId]) return peers[peerId];

    const pc = new RTCPeerConnection(ICE_CONFIG);
    peers[peerId] = pc;

    // add local tracks
    if (localStream) localStream.getTracks().forEach(t => pc.addTrack(t, localStream));

    pc.addEventListener("track", (ev) => {
      const remoteStream = ev.streams && ev.streams[0];
      if (!remoteStream) return;
      const vid = createTile("tile-" + peerId, "Peer: " + peerId, false);
      vid.srcObject = remoteStream;
    });

    pc.addEventListener("icecandidate", (ev) => {
      if (ev.candidate) {
        socket.emit("ice-candidate", { to: peerId, candidate: ev.candidate });
      }
    });

    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        removeTile("tile-" + peerId);
        try { pc.close(); } catch {}
        delete peers[peerId];
      }
    });

    if (isInitiator) {
      (async () => {
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit("offer", { to: peerId, sdp: offer });
        } catch (err) {
          console.error("Error creating offer", err);
        }
      })();
    }

    return pc;
  }

  // socket handlers
  socket.on("connect", () => {
    console.log("socket connected", socket.id);
  });

  socket.on("existing-users", async ({ users }) => {
    // newcomer should create offers to each existing user
    for (const id of users) {
      createPeer(id, true);
    }
  });

  socket.on("new-user", ({ userId }) => {
    // prepare a PC so we can accept an offer
    createPeer(userId, false);
  });

  socket.on("offer", async ({ from, sdp }) => {
    const pc = createPeer(from, false);
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socket.emit("answer", { to: from, sdp: answer });
    } catch (err) {
      console.error(err);
    }
  });

  socket.on("answer", async ({ from, sdp }) => {
    const pc = peers[from];
    if (!pc) return;
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    } catch (err) {
      console.error(err);
    }
  });

  socket.on("ice-candidate", async ({ from, candidate }) => {
    const pc = peers[from];
    if (!pc) return;
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.warn("ICE add failed", err);
    }
  });

  socket.on("user-left", ({ userId }) => {
    removeTile("tile-" + userId);
    if (peers[userId]) {
      try { peers[userId].close(); } catch {}
      delete peers[userId];
    }
  });

  // join room after local media
  async function joinRoom() {
    await startLocal();
    socket.emit("join-room", { room: roomId });
  }

  // control UI handlers
  let muted = false;
  toggleMute.addEventListener("click", () => {
    if (!localStream) return;
    muted = !muted;
    localStream.getAudioTracks().forEach(t => t.enabled = !muted);
    toggleMute.textContent = muted ? "Unmute" : "Mute";
  });

  let videoOff = false;
  toggleVideo.addEventListener("click", () => {
    if (!localStream) return;
    videoOff = !videoOff;
    localStream.getVideoTracks().forEach(t => t.enabled = !videoOff);
    toggleVideo.textContent = videoOff ? "Start Video" : "Stop Video";
  });

  shareScreen.addEventListener("click", async () => {
    if (!navigator.mediaDevices.getDisplayMedia) return alert("Screen share not supported");
    try {
      const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = screenStream.getVideoTracks()[0];

      // replace sender tracks
      Object.keys(peers).forEach(peerId => {
        const pc = peers[peerId];
        const sender = pc.getSenders().find(s => s.track && s.track.kind === "video");
        if (sender) sender.replaceTrack(screenTrack);
      });

      // preview screen locally
      const localVideo = createTile(localTileId, "You", true);
      localVideo.srcObject = screenStream;

      screenTrack.onended = () => {
        if (!localStream) return;
        const camTrack = localStream.getVideoTracks()[0];
        Object.keys(peers).forEach(peerId => {
          const pc = peers[peerId];
          const sender = pc.getSenders().find(s => s.track && s.track.kind === "video");
          if (sender) sender.replaceTrack(camTrack);
        });
        localVideo.srcObject = localStream;
      };
    } catch (err) {
      console.warn("Screen share error", err);
    }
  });

  btnCopy.addEventListener("click", () => {
    const link = `${location.origin}/room.html?room=${roomId}`;
    navigator.clipboard.writeText(link).then(() => alert("Invite link copied"));
  });

  btnLeave.addEventListener("click", () => {
    // tell server, close peers, go home
    socket.emit("leave-room", { room: roomId });
    Object.values(peers).forEach(pc => {
      try { pc.close(); } catch {}
    });
    if (localStream) localStream.getTracks().forEach(t => t.stop());
    location.href = "/dashboard.html";
  });

  // Start: verify token and join
  (async () => {
    // ensure user is logged in
    const ok = await auth.verify();
    if (!ok) {
      alert("Not authenticated");
      location.href = "/";
      return;
    }
    try {
      await joinRoom();
    } catch (err) {
      console.error("Join room failed:", err);
    }
  })();

})();
