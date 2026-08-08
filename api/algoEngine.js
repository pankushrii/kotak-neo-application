// api/algoEngine.js
const { placeOrder } = require("./kotakClient");
const axios = require("axios");

class OptionAlgoEngine {
  constructor() {
    this.isRunning = false;
    this.intervalId = null;
    this.config = {
      underlying: "NIFTY",
      targetPnl: 2000,      // Total profit target in INR
      stopLossPnl: -1000,   // Total stop loss in INR
      pollIntervalMs: 3000, // Check every 3 seconds
    };
    this.activeTrade = null; // Stores current algo position state
  }

  // Start the automated strategy loop
  start(session, strategyConfig = {}) {
    if (this.isRunning) return { success: false, message: "Algo is already running" };

    this.config = { ...this.config, ...strategyConfig };
    this.isRunning = true;

    console.log(`🚀 [Algo Engine] Started strategy on ${this.config.underlying}`);

    this.intervalId = setInterval(() => {
      this.evaluateStrategy(session).catch((err) => {
        console.error("❌ [Algo Loop Error]:", err.message);
      });
    }, this.config.pollIntervalMs);

    return { success: true, message: "Algo strategy started" };
  }

  // Stop the automated strategy loop
  stop() {
    if (!this.isRunning) return { success: false, message: "Algo is not running" };

    clearInterval(this.intervalId);
    this.intervalId = null;
    this.isRunning = false;

    console.log("⏹️ [Algo Engine] Stopped strategy");
    return { success: true, message: "Algo strategy stopped" };
  }

  // Status check
  getStatus() {
    return {
      isRunning: this.isRunning,
      config: this.config,
      activeTrade: this.activeTrade,
    };
  }

  // Main evaluation logic (e.g., Short Straddle with Stop Loss / Target)
  async evaluateStrategy(session) {
    if (!this.isRunning) return;

    try {
      // 1. Fetch current spot price / LTP
      const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");
      const headers = {
        Accept: "application/json",
        "Content-Type": "application/json",
        "neo-fin-key": "neotradeapi",
        Auth: session.sessionToken,
        ...(session.sessionSid && { sid: session.sessionSid }),
      };

      // 2. Example Strategy: Short ATM Call & Put (Short Straddle)
      if (!this.activeTrade) {
        console.log("🔍 Scanning entry conditions...");
        
        // --- ENTRY LOGIC HERE ---
        // For example: Entry at market start / timed condition
        // Define your execution payload:
        /*
        const ceOrder = await placeOrder({
          trading_symbol: "NIFTY26AUG24500CE",
          quantity: "50",
          priceType: "MKT",
          side: "SELL",
          product: "NRML"
        }, session);

        const peOrder = await placeOrder({
          trading_symbol: "NIFTY26AUG24500PE",
          quantity: "50",
          priceType: "MKT",
          side: "SELL",
          product: "NRML"
        }, session);

        this.activeTrade = { ceOrder, peOrder, entryTime: new Date() };
        */
      } else {
        // --- EXIT / STOP-LOSS / TAKE-PROFIT MONITORING ---
        console.log("📊 Monitoring open algo positions...");
        
        // Fetch current positions & check if total PnL crosses stopLoss or target
        const posRes = await axios.get(`${cleanBaseUrl}/quick/user/positions`, { headers });
        const positions = posRes.data?.data || [];

        let currentPnl = 0;
        positions.forEach((p) => {
          currentPnl += parseFloat(p.pnl || 0);
        });

        if (currentPnl >= this.config.targetPnl) {
          console.log(`🎯 Target achieved (₹${currentPnl}). Exiting all positions!`);
          await this.squareOffAll(session, positions);
          this.stop();
        } else if (currentPnl <= this.config.stopLossPnl) {
          console.log(`⚠️ Stop loss hit (₹${currentPnl}). Exiting all positions!`);
          await this.squareOffAll(session, positions);
          this.stop();
        }
      }
    } catch (err) {
      console.error("⚠️ [Algo Engine Exception]:", err.message);
    }
  }

  // Emergency / Strategy Square-off helper
  async squareOffAll(session, positions) {
    for (const pos of positions) {
      const netQty = parseInt(pos.netQty || pos.netQuantity || 0);
      if (netQty === 0) continue;

      const exitSide = netQty > 0 ? "SELL" : "BUY";
      const exitQty = Math.abs(netQty);

      console.log(`🚪 Exiting ${pos.tradingSymbol || pos.trdSym} | Side: ${exitSide} | Qty: ${exitQty}`);

      await placeOrder(
        {
          trading_symbol: pos.tradingSymbol || pos.trdSym,
          quantity: String(exitQty),
          priceType: "MKT",
          side: exitSide,
          product: pos.product || "NRML",
        },
        session
      );
    }
    this.activeTrade = null;
  }
}

module.exports = new OptionAlgoEngine();
