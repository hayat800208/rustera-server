// Rustera istemci ağ modülü — src/ klasörüne kopyala, sunucu listesi "KATIL" tuşundan çağır.
export class Net {
  constructor(url) {
    this.url = url;            // örn. "wss://rustera.onrender.com"
    this.ws = null;
    this.id = null;
    this.handlers = {};        // on("welcome"|"join"|"leave"|"state"|"edit"|"chat"|"snap"|"close", fn)
    this.lastSend = 0;
  }
  on(type, fn) { this.handlers[type] = fn; return this; }
  emit(type, data) { this.handlers[type]?.(data); }

  connect(name, skin) {
    return new Promise((resolve, reject) => {
      const ws = (this.ws = new WebSocket(this.url));
      const timer = setTimeout(() => { ws.close(); reject(new Error("timeout")); }, 15000); // Render uyanma süresi
      ws.onopen = () => ws.send(JSON.stringify({ t: "join", name, skin }));
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.t === "welcome") { this.id = m.id; clearTimeout(timer); resolve(m); }
        if (m.t === "full") { clearTimeout(timer); reject(new Error("full")); }
        this.emit(m.t, m);
      };
      ws.onerror = () => { clearTimeout(timer); reject(new Error("connect")); };
      ws.onclose = () => this.emit("close");
    });
  }
  // oyun döngüsünde her karede çağır; saniyede ~10 kez gönderir
  sendMove(x, y, z, ry) {
    const now = performance.now();
    if (now - this.lastSend < 100 || this.ws?.readyState !== 1) return;
    this.lastSend = now;
    this.ws.send(JSON.stringify({ t: "move", x, y, z, ry }));
  }
  sendEdit(key) { this.ws?.readyState === 1 && this.ws.send(JSON.stringify({ t: "edit", key })); }
  sendChat(text) { this.ws?.readyState === 1 && this.ws.send(JSON.stringify({ t: "chat", text })); }
  close() { this.ws?.close(); }
}
