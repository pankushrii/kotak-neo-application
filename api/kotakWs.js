// api/kotakWs.js
const WebSocket = require("ws");

class KotakWebSocketManager {
  constructor() {
    this.ws = null;
    this.priceCache = {}; // Key: "exchange|pSymbol" -> Value: LTP
    this.isConnected = false;
  }

  // Initialize Kotak Neo HSM Feed WebSocket
  connect(session) {
    if (this.isConnected && this.ws) return;

    // Kotak HSM Feed URL format
    const wsUrl = `wss://feed.kotaksecurities.com/mdata?token=${session.sessionToken}&sid=${session.sessionSid}`;

    try {
      this.ws = new WebSocket(wsUrl);

      this.ws.on("open", () => {
        console.log("⚡ [Kotak WS] Real-time pricing feed connected.");
        this.isConnected = true;
      });

      this.ws.on("message", (data) => {
        try {
          const parsed = JSON.parse(data.toString());
          // Parse tick update format
          if (parsed && parsed.sf && parsed.ltp) {
            const key = parsed.sf; // e.g. "nse_fo|NIFTY26AUG24500CE"
            this.priceCache[key] = parseFloat(parsed.ltp);
          }
        } catch (e) {
          // Keep stream silent on non-JSON frames
        }
      });

      this.ws.on("close", () => {
        console.warn("⚠️ [Kotak WS] Disconnected. Reconnecting in 5s...");
        this.isConnected = false;
        setTimeout(() => this.connect(session), 5000);
      });

      this.ws.on("error", (err) => {
        console.error("❌ [Kotak WS Error]:", err.message);
      });
    } catch (err) {
      console.error("❌ [Kotak WS Initialization Failed]:", err.message);
    }
  }

  // Subscribe to specific option symbols
  subscribe(symbols = []) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const payload = {
      action: "sub",
      symbols: symbols // Array of strings like ["nse_fo|NIFTY26AUG24500CE", "nse_fo|NIFTY26AUG24000PE"]
    };

    this.ws.send(JSON.stringify(payload));
  }

  // Read current live cached price
  getLtp(symbolKey) {
    return this.priceCache[symbolKey] || null;
  }
}

module.exports = new KotakWebSocketManager();
