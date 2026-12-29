// Zagon lokalno:  node server.js
// Online: nastavi spremenljivko API_KEY (lokalno ni obvezna). PORT nastavi gostitelj.
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.API_KEY || "";   // prazno = brez preverjanja ključa
const TIMEOUT_MS = 20000;

const state = {
  white: null,       // surove vrednosti bele reference {r,g,b,c}
  busy: null,        // "calibrate" | "measure" | null
  busySince: 0,
  pending: null,     // ukaz, ki čaka, da ga ESP32 prevzame
  latest: null,      // zadnja surova meritev {r,g,b,c,time}
  lastPoll: 0,
  error: null,
};

const authOk = req => !API_KEY || req.headers["x-api-key"] === API_KEY;
const send = (res, code, obj) => {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
};
const readJson = (req, cb) => {
  let body = "";
  req.on("data", c => (body += c));
  req.on("end", () => { try { cb(JSON.parse(body || "{}")); } catch { cb(null); } });
};
const rawOk = d => ["r", "g", "b", "c"].every(k => Number.isFinite(d[k]));

http.createServer((req, res) => {
  const now = Date.now();

  // Brskalnik: pritisk na gumb
  if (req.method === "POST" && req.url === "/command") {
    return readJson(req, d => {
      if (!d || !["calibrate", "measure"].includes(d.cmd)) return send(res, 400, { error: "bad command" });
      if (state.busy) return send(res, 409, { error: "busy" });
      if (d.cmd === "measure" && !state.white) return send(res, 400, { error: "calibrate first" });
      state.pending = d.cmd;
      state.busy = d.cmd;
      state.busySince = now;
      state.error = null;
      send(res, 200, { ok: true });
    });
  }

  // ESP32: vpraša, ali ima delo
  if (req.method === "GET" && req.url === "/poll") {
    if (!authOk(req)) return send(res, 401, { error: "unauthorized" });
    state.lastPoll = now;
    const cmd = state.pending;
    state.pending = null;
    return send(res, 200, { cmd });
  }

  // ESP32: pošlje surove vrednosti
  if (req.method === "POST" && req.url === "/data") {
    if (!authOk(req)) return send(res, 401, { error: "unauthorized" });
    return readJson(req, d => {
      if (!d || !rawOk(d)) return send(res, 400, { error: "bad data" });
      const raw = { r: d.r, g: d.g, b: d.b, c: d.c };
      if (d.type === "calibrated") {
        state.white = raw; state.latest = null; state.busy = null;
      } else if (d.type === "measurement") {
        state.latest = { ...raw, time: now }; state.busy = null;
      } else {
        return send(res, 400, { error: "bad type" });
      }
      send(res, 200, { ok: true });
    });
  }

  // Brskalnik: trenutno stanje
  if (req.url === "/state") {
    if (state.busy && now - state.busySince > TIMEOUT_MS) {
      state.busy = null; state.pending = null;
      state.error = "ESP32 se ni odzval. Preveri napajanje in WiFi povezavo.";
    }
    return send(res, 200, {
      calibrated: !!state.white,
      white: state.white,
      latest: state.latest,
      busy: state.busy,
      online: now - state.lastPoll < 10000,
      error: state.error,
    });
  }
  // Slika
  if (req.url.split("?")[0] === "/color-wheel.png") {
    return fs.readFile(path.join(__dirname, "color-wheel.png"), (err, img) => {
      if (err) return send(res, 404, { error: "image not found" });
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(img);
    });
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(fs.readFileSync(path.join(__dirname, "index.html")));
}).listen(PORT, () => console.log("Posluša na vratih " + PORT));
