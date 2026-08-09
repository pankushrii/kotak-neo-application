// api/algoRoutes.js
const express = require("express");
const router = express.Router();
const wsManager = require("./kotakWs");
const { placeOrder } = require("./kotakClient");

// Calculate dynamic strangle strikes and fetch real-time ticks
router.post("/strangle-preview", async (req, res) => {
  try {
    const { 
      symbol = "NIFTY", 
      spotPrice, 
      ceOtmPercent = 3.5, 
      peOtmPercent = 3.5 
    } = req.body;

    const spot = parseFloat(spotPrice);
    if (!spot || isNaN(spot)) {
      return res.status(400).json({ error: "Valid spot price required." });
    }

    const cleanSymbol = symbol.toUpperCase();
    const isSensex = cleanSymbol === "SENSEX" || cleanSymbol === "BSX";

    // Target Strike Calculations based on individual distance sliders
    const targetCallStrike = spot * (1 + parseFloat(ceOtmPercent) / 100);
    const targetPutStrike = spot * (1 - parseFloat(peOtmPercent) / 100);

    // Grab cache from app instance
    const cache = req.app.get("SCRIP_CACHE") || [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const processed = cache.rows?.map((r) => {
      const rowName = (r.name || "").toString().toUpperCase();
      const isMatch = isSensex 
        ? (rowName === "BSX" || rowName === "BSE SENSEX" || rowName === "SENSEX")
        : (rowName === "NIFTY");

      if (!isMatch) return null;

      const tokenStr = (r.token || "").toUpperCase();
      const match = tokenStr.match(/(\d{2}[A-Z]{3}\d{2})(\d+)(?:\.\d+)?(CE|PE)$/);
      if (!match) return null;

      return {
        ...r,
        strike: parseFloat(match[2]),
        type: match[3],
        dateObj: new Date(2000 + parseInt(match[1].substring(4, 6)), ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"].indexOf(match[1].substring(2, 5)), parseInt(match[1].substring(0, 2)))
      };
    }).filter(Boolean) || [];

    const futureRows = processed.filter(r => r.dateObj.getTime() >= today.getTime()).sort((a, b) => a.dateObj - b.dateObj);
    if (!futureRows.length) return res.status(404).json({ error: "No matching option contracts found." });

    const nearestExpiry = futureRows[0].dateObj.getTime();
    const nearestContracts = futureRows.filter(r => r.dateObj.getTime() === nearestExpiry);

    const callContracts = nearestContracts
      .filter(r => r.type === "CE" && r.strike >= spot)
      .sort((a, b) => Math.abs(a.strike - targetCallStrike) - Math.abs(b.strike - targetCallStrike));

    const putContracts = nearestContracts
      .filter(r => r.type === "PE" && r.strike <= spot)
      .sort((a, b) => Math.abs(a.strike - targetPutStrike) - Math.abs(b.strike - targetPutStrike));

    const selectedCE = callContracts[0];
    const selectedPE = putContracts[0];

    if (!selectedCE || !selectedPE) return res.status(400).json({ error: "Could not locate matching contracts." });

    // Request WebSocket subscription for tick updates
    const ceKey = `${selectedCE.exchSeg}|${selectedCE.pSymbol || selectedCE.trdSymbol}`;
    const peKey = `${selectedPE.exchSeg}|${selectedPE.pSymbol || selectedPE.trdSymbol}`;
    wsManager.subscribe([ceKey, peKey]);

    // Check Live Prices from WebSocket Cache (Fallback to zero if cold)
    const ceLtp = wsManager.getLtp(ceKey) || 0;
    const peLtp = wsManager.getLtp(peKey) || 0;
    const comboPrice = (ceLtp + peLtp).toFixed(2);

    res.json({
      success: true,
      data: {
        CE: { symbol: selectedCE.trdSymbol, strike: selectedCE.strike, ltp: ceLtp, key: ceKey },
        PE: { symbol: selectedPE.trdSymbol, strike: selectedPE.strike, ltp: peLtp, key: peKey },
        comboPrice: comboPrice
      }
    });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
