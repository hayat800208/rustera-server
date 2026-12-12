// Rustera çok oyunculu sunucu (Node.js + WebSocket)
const http = require("http");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 8080;
const MAX_PLAYERS = 20;
const TICK_MS = 100;            // 10 Hz durum yayını
const MAX_SPEED = 14;           // birim/sn (hız hilesi sınırı)
const SEED = Number(process.env.WORLD_SEED) || 1337;

const players = new Map();      // id -> oyuncu
const edits = new Map();        // "tip:x:y:z" -> true (kesilen ağaç / kazılan taş)
let nextId = 1;

const server = http.createServer((req, res) => {
  if (req.url === "/health") { res.writeHead(200); return res.end("ok"); }
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end(`Rustera sunucusu — ${players.size}/${MAX_PLAYERS} oyuncu`);
});
const wss = new WebSocketServer({ server, maxPayload: 2048 });

const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));
const broadcast = (msg, except) => {
  const data = JSON.stringify(msg);
  for (const p of players.values())
    if (p.ws !== except && p.ws.readyState === 1) p.ws.send(data);
};
const clean = (s, n) => String(s ?? "").replace(/[<>]/g, "").trim().slice(0, n);
const num = (v) => (Number.isFinite(v) ? v : 0);

wss.on("connection", (ws) => {
  let me = null;
  ws.isAlive = true;
  ws.on("pong", () => (ws.isAlive = true));
  let bucket = 30, last = Date.now();           // basit hız sınırı (mesaj/sn)

  ws.on("message", (raw) => {
    const now = Date.now();
    bucket = Math.min(30, bucket + (now - last) / 1000 * 20); last = now;
    if (--bucket < 0) return ws.close(1008, "rate");

    let m; try { m = JSON.parse(raw); } catch { return; }

    if (m.t === "join" && !me) {
      if (players.size >= MAX_PLAYERS) return send(ws, { t: "full" }), ws.close();
      me = {
        id: nextId++, ws,
        name: clean(m.name, 16) || "Oyuncu",
        skin: m.skin && typeof m.skin === "object" ? m.skin : {},
        x: 0, y: 0, z: 0, ry: 0, lastMove: now,
      };
      players.set(me.id, me);
      send(ws, {
        t: "welcome", id: me.id, seed: SEED,
        players: [...players.values()].filter(p => p !== me).map(pub),
        edits: [...edits.keys()],
      });
      broadcast({ t: "join", p: pub(me) }, ws);
      return;
    }
    if (!me) return;

    if (m.t === "move") {
      const nx = num(m.x), ny = num(m.y), nz = num(m.z);
      const dt = Math.max((now - me.lastMove) / 1000, 0.05);
      const dist = Math.hypot(nx - me.x, nz - me.z);
      if (dist / dt > MAX_SPEED * 3) {          // ışınlanma: eski konuma çek
        return send(ws, { t: "snap", x: me.x, y: me.y, z: me.z });
      }
      me.x = nx; me.y = ny; me.z = nz; me.ry = num(m.ry); me.lastMove = now;
    } else if (m.t === "edit") {
      const key = clean(m.key, 40);
      if (key && !edits.has(key)) {
        edits.set(key, true);
        broadcast({ t: "edit", key, by: me.id });
      }
    } else if (m.t === "chat") {
      const text = clean(m.text, 120);
      if (text) broadcast({ t: "chat", id: me.id, name: me.name, text });
    }
  });

  ws.on("close", () => {
    if (!me) return;
    players.delete(me.id);
    broadcast({ t: "leave", id: me.id });
  });
  ws.on("error", () => {});
});

const pub = (p) => ({ id: p.id, name: p.name, skin: p.skin, x: p.x, y: p.y, z: p.z, ry: p.ry });

setInterval(() => {
  if (!players.size) return;
  const list = [...players.values()].map(p => [p.id, +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +p.ry.toFixed(2)]);
  broadcast({ t: "state", p: list });
}, TICK_MS);

// ölü bağlantıları temizle
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
}, 30000);

server.listen(PORT, () => console.log("Rustera sunucusu port", PORT));
