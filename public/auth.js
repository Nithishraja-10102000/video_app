// auth.js - lightweight client-side auth helpers (stores token in localStorage)
const auth = (function() {
  const API = {
    signup: "/api/signup",
    login: "/api/login",
    verify: "/api/verify"
  };

  async function signup(email, password) {
    try {
      const res = await fetch(API.signup, {
        method: "POST",
        headers: {"Content-Type":"application/json"},
        body: JSON.stringify({ email, password })
      });
      const j = await res.json();
      if (!j.success) return alert(j.msg || "Signup failed");
      alert("Registered successfully — please sign in");
      window.location = "/";
    } catch (err) {
      console.error(err);
      alert("Signup error");
    }
  }

  async function login(email, password) {
    try {
      const res = await fetch(API.login, {
        method: "POST",
        headers: {"Content-Type":"application/json"},
        body: JSON.stringify({ email, password })
      });
      const j = await res.json();
      if (!j.success) return alert(j.msg || "Login failed");
      localStorage.setItem("token", j.token);
      window.location = "/dashboard.html";
    } catch (err) {
      console.error(err);
      alert("Login error");
    }
  }

  function logout() {
    localStorage.removeItem("token");
  }

  async function verify() {
    const token = localStorage.getItem("token");
    if (!token) return false;
    try {
      const res = await fetch(API.verify, { headers: { Authorization: token } });
      const j = await res.json();
      return !!j.success;
    } catch {
      return false;
    }
  }

  return { signup, login, logout, verify };
})();
