// Rustera çok oyunculu sunucu (Node.js + WebSocket)
// Dünya her istemcide aynı tohumdan üretilir; sunucu oyuncuları ve ağaç/kaya durumunu (düğüm numarası) taşır.
const http = require("http");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 8080;
const MAX_PLAYERS = 20;
const TICK_MS = 100;            // 10 Hz konum yayını
const MAX_SPEED = 14;           // m/sn (koşma 7.5; ışınlanma/hız hilesi sınırı)
const MAX_NODE = 20000;         // düğüm numarası üst sınırı
const PALETTE = { skin: 6, hair: 6, shirt: 8, pants: 6 };

const players = new Map();      // id -> oyuncu
const nodes = new Map();        // düğüm no -> { amount, until(ms, 0 = süresiz) }
let nextId = 1;

const server = http.createServer((req, res) => {
  if (req.url === "/health") { res.writeHead(200); return res.end("ok"); }
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(`Rustera sunucusu - ${players.size}/${MAX_PLAYERS} oyuncu`);
});
const wss = new WebSocketServer({ server, maxPayload: 2048 });

const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));
const broadcast = (msg, except) => {
  const data = JSON.stringify(msg);
  for (const p of players.values()) if (p.ws !== except && p.ws.readyState === 1) p.ws.send(data);
};
const cleanName = (s, id) => {
  const n = String(s ?? "").replace(/[^\p{L}\p{N} _-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 16);
  return n.length >= 3 ? n : "Oyuncu" + id;
};
const cleanLook = (l) => {
  const out = {};
  for (const k of Object.keys(PALETTE)) {
    const v = l && Number.isInteger(l[k]) ? l[k] : 0;
    out[k] = v >= 0 && v < PALETTE[k] ? v : 0;
  }
  return out;
};
const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const pub = (p) => ({ id: p.id, name: p.name, look: p.look, x: p.x, y: p.y, z: p.z, ry: p.ry });

// Süresi dolan (yeniden doğmuş) düğümleri sunucu belleğinden sil.
function pruneNodes(now = Date.now()) {
  for (const [k, v] of nodes) if (v.until && v.until <= now) nodes.delete(k);
}
const nodeList = (now) => [...nodes].map(([k, v]) => [k, v.amount, v.until ? Math.max(1, Math.ceil((v.until - now) / 1000)) : 0]);

wss.on("connection", (ws) => {
  let me = null;
  ws.isAlive = true;
  ws.on("pong", () => (ws.isAlive = true));
  let bucket = 30, last = Date.now();   // mesaj hız sınırı

  ws.on("message", (raw) => {
    const now = Date.now();
    bucket = Math.min(30, bucket + ((now - last) / 1000) * 20); last = now;
    if (--bucket < 0) return ws.close(1008, "rate");

    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== "object") return;

    if (m.t === "join" && !me) {
      if (players.size >= MAX_PLAYERS) { send(ws, { t: "full" }); return ws.close(); }
      const id = nextId++;
      me = { id, ws, name: cleanName(m.name, id), look: cleanLook(m.look), x: 0, y: 0, z: 0, ry: 0, lastMove: now, moved: false };
      players.set(id, me);
      pruneNodes(now);
      send(ws, { t: "welcome", id, players: [...players.values()].filter((p) => p !== me).map(pub), nodes: nodeList(now) });
      broadcast({ t: "join", p: pub(me) }, ws);
      return;
    }
    if (!me) return;

    if (m.t === "move") {
      const nx = num(m.x), ny = num(m.y), nz = num(m.z);
      if (me.moved) {
        const dt = Math.max((now - me.lastMove) / 1000, 0.1);
        if (Math.hypot(nx - me.x, nz - me.z) / dt > MAX_SPEED * 3) return send(ws, { t: "snap", x: me.x, y: me.y, z: me.z });
      }
      me.x = nx; me.y = ny; me.z = nz; me.ry = num(m.ry); me.lastMove = now; me.moved = true;
    } else if (m.t === "node") {
      // Bir ağaç/kaya vuruldu. Miktar sadece azalabilir (yeniden doğunca sunucu kaydı silinir).
      const k = m.k, amount = m.amount;
      if (!Number.isInteger(k) || k < 0 || k > MAX_NODE || !Number.isInteger(amount) || amount < 0 || amount > 5000) return;
      const wait = Math.min(400, Math.max(0, num(m.wait)));
      pruneNodes(now);
      const old = nodes.get(k);
      if (old && amount >= old.amount) return;
      nodes.set(k, { amount, until: amount === 0 ? now + Math.max(wait, 1) * 1000 : 0 });
      broadcast({ t: "node", k, amount, wait: amount === 0 ? Math.max(wait, 1) : 0 }, ws);
    } else if (m.t === "chat") {
      const text = String(m.text ?? "").replace(/[<>]/g, "").trim().slice(0, 120);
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

setInterval(() => {
  if (players.size < 2) return;   // tek oyuncuysa yayın gereksiz
  const list = [...players.values()].map((p) => [p.id, +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +p.ry.toFixed(2)]);
  broadcast({ t: "state", p: list });
}, TICK_MS);

// Ölü bağlantıları temizle + süresi dolan düğümleri sil
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
  pruneNodes();
}, 30000);

server.listen(PORT, () => console.log("Rustera sunucusu port", PORT));
