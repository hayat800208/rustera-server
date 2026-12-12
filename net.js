// Rustera istemci ağ modülü — src/ klasörüne kopyala, sunucu listesi "KATIL" tuşundan çağır.
// Sunucu protokolü (server.js) ile uyumludur.
export class Net {
  constructor(url) {
    this.url = url;            // örn. "wss://rustera-server.onrender.com"
    this.ws = null;
    this.id = null;
    // on("welcome"|"join"|"leave"|"state"|"node"|"chat"|"snap"|"full"|"close", fn)
    this.handlers = {};
    this.lastSend = 0;
  }
  on(type, fn) { this.handlers[type] = fn; return this; }
  emit(type, data) { this.handlers[type]?.(data); }

  // look: { skin, hair, shirt, pants } (tam sayı indeksleri)
  connect(name, look = {}) {
    return new Promise((resolve, reject) => {
      const ws = (this.ws = new WebSocket(this.url));
      let joined = false;
      const timer = setTimeout(() => { ws.close(); reject(new Error("timeout")); }, 45000); // Render uyanma süresi
      ws.onopen = () => ws.send(JSON.stringify({ t: "join", name, look }));
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (m.t === "welcome") {
          this.id = m.id; joined = true; clearTimeout(timer); resolve(m);
        } else if (m.t === "full") {
          clearTimeout(timer); reject(new Error("full"));
        } else if (m.t === "state") {
          // kendi satırını ayıkla: [id, x, y, z, ry]
          m.p = m.p.filter((r) => r[0] !== this.id);
        }
        this.emit(m.t, m);
      };
      ws.onerror = () => { clearTimeout(timer); if (!joined) reject(new Error("connect")); };
      ws.onclose = () => { clearTimeout(timer); if (!joined) reject(new Error("closed")); this.emit("close"); };
    });
  }

  // oyun döngüsünde her karede çağır; saniyede ~10 kez gönderir
  sendMove(x, y, z, ry) {
    const now = performance.now();
    if (now - this.lastSend < 100 || this.ws?.readyState !== 1) return;
    this.lastSend = now;
    this.ws.send(JSON.stringify({ t: "move", x, y, z, ry }));
  }

  // Ağaç/kaya vuruldu: k = düğüm no, amount = kalan miktar (0 = bitti),
  // wait = yeniden doğma süresi (sn, amount 0 ise)
  sendNode(k, amount, wait = 0) {
    this.ws?.readyState === 1 && this.ws.send(JSON.stringify({ t: "node", k, amount, wait }));
  }

  sendChat(text) {
    this.ws?.readyState === 1 && this.ws.send(JSON.stringify({ t: "chat", text }));
  }

  close() { this.ws?.close(); }
}
