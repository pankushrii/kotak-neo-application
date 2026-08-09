// api/algoRoutes.js
const express = require("express");
const axios = require("axios");
const router = express.Router();
const { placeOrder } = require("./kotakClient");

function getSessionFromReq(req) {
  return {
    baseUrl: req.cookies.baseUrl,
    sessionToken: req.cookies.sessionToken,
    sessionSid: req.cookies.sessionSid,
    accountId: req.cookies.accountId || '1'
  };
}

function parseExpiryFromToken(tokenStr) {
  const match = tokenStr.match(/(\d{2})([A-Z]{3})(\d{2})/);
  if (!match) return new Date(2099, 0, 1);
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  return new Date(2000 + parseInt(match[3]), months.indexOf(match[2]), parseInt(match[1]));
}

// 📈 Live Strangle Combination Preview (POST /api/algo/strangle-preview)
router.post("/strangle-preview", async (req, res) => {
  try {
    const { 
      symbol = "NIFTY", 
      spotPrice, 
      ceOtmPercent = 3.5, 
      peOtmPercent = 3.5 
    } = req.body;

    const session = getSessionFromReq(req);
    if (!session.sessionToken) {
      return res.status(401).json({ error: "Unauthorized. Please login." });
    }

    const spot = parseFloat(spotPrice);
    if (!spot || isNaN(spot)) {
      return res.status(400).json({ error: "Valid spot price is required." });
    }

    const cleanSymbol = symbol.toUpperCase();
    const isSensex = cleanSymbol === "SENSEX" || cleanSymbol === "BSX";

    // Grab cached Scrip Master from express app instance
    const cache = req.app.get("SCRIP_CACHE");
    if (!cache || !cache.rows || !cache.rows.length) {
      return res.status(503).json({ error: "Scrip Master Cache is loading/empty. Please retry in a few seconds." });
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const processed = cache.rows.map((r) => {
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
        dateObj: parseExpiryFromToken(match[1])
      };
    }).filter(Boolean);

    const futureRows = processed
      .filter(r => r.dateObj.getTime() >= today.getTime())
      .sort((a, b) => a.dateObj - b.dateObj);

    if (!futureRows.length) {
      return res.status(404).json({ error: `No option contracts found for ${cleanSymbol}.` });
    }

    const nearestExpiry = futureRows[0].dateObj.getTime();
    const nearestContracts = futureRows.filter(r => r.dateObj.getTime() === nearestExpiry);

    // Target Strike Calculations based on individual distance sliders
    const targetCallStrike = spot * (1 + parseFloat(ceOtmPercent) / 100);
    const targetPutStrike = spot * (1 - parseFloat(peOtmPercent) / 100);

    const callContracts = nearestContracts
      .filter(r => r.type === "CE" && r.strike >= spot)
      .sort((a, b) => Math.abs(a.strike - targetCallStrike) - Math.abs(b.strike - targetCallStrike));

    const putContracts = nearestContracts
      .filter(r => r.type === "PE" && r.strike <= spot)
      .sort((a, b) => Math.abs(a.strike - targetPutStrike) - Math.abs(b.strike - targetPutStrike));

    const selectedCE = callContracts[0];
    const selectedPE = putContracts[0];

    if (!selectedCE || !selectedPE) {
      return res.status(400).json({ error: "Could not locate matching contracts." });
    }

    // Fetch Live Prices for the selected strikes
    let ceLtp = 0;
    let peLtp = 0;
    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");
    const headers = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "neo-fin-key": "neotradeapi",
      Auth: session.sessionToken,
      ...(session.sessionSid && { sid: session.sessionSid })
    };

    try {
      const exch = selectedCE.exchSeg || (isSensex ? "bse_fo" : "nse_fo");
      const [ceRes, peRes] = await Promise.all([
        axios.get(`${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${exch}|${selectedCE.pSymbol || selectedCE.trdSymbol}/ltp`, { headers, timeout: 3000 }).catch(() => null),
        axios.get(`${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${exch}|${selectedPE.pSymbol || selectedPE.trdSymbol}/ltp`, { headers, timeout: 3000 }).catch(() => null)
      ]);

      ceLtp = parseFloat(ceRes?.data?.data?.ltp || ceRes?.data?.ltp || 0);
      peLtp = parseFloat(peRes?.data?.data?.ltp || peRes?.data?.ltp || 0);
    } catch (e) {
      console.warn("⚠️ Preview price lookup warning:", e.message);
    }

    const comboPrice = (ceLtp + peLtp).toFixed(2);

    res.json({
      success: true,
      data: {
        symbol: cleanSymbol,
        expiry: selectedCE.dateObj.toISOString().split("T")[0],
        CE: { symbol: selectedCE.trdSymbol, strike: selectedCE.strike, ltp: ceLtp },
        PE: { symbol: selectedPE.trdSymbol, strike: selectedPE.strike, ltp: peLtp },
        comboPrice: comboPrice
      }
    });

  } catch (err) {
    console.error("❌ [Strangle Preview Error]:", err.message);
    res.status(500).json({ error: err.message });
  }
});

// ⚡ Execute 0.1 / Dynamic Strangle (POST /api/algo/execute-strangle)
router.post("/execute-strangle", async (req, res) => {
  try {
    const { 
      symbol = "NIFTY", 
      spotPrice, 
      customQuantity, 
      ceOtmPercent = 3.5,
      peOtmPercent = 3.5,
      limitBufferPercent = 1,
      fallbackPrice = 5
    } = req.body;

    const session = getSessionFromReq(req);
    if (!session.sessionToken) {
      return res.status(401).json({ error: "Unauthorized." });
    }

    const spot = parseFloat(spotPrice);
    if (!spot || isNaN(spot)) {
      return res.status(400).json({ error: "Valid spotPrice is required." });
    }

    const cleanSymbol = symbol.toUpperCase();
    const isSensex = cleanSymbol === "SENSEX" || cleanSymbol === "BSX";
    const lotSize = isSensex ? 20 : 65;
    const orderQty = customQuantity ? parseInt(customQuantity) : lotSize;

    const cache = req.app.get("SCRIP_CACHE");
    if (!cache || !cache.rows || !cache.rows.length) {
      return res.status(503).json({ error: "Scrip Cache empty. Please wait." });
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const processed = cache.rows.map((r) => {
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
        dateObj: parseExpiryFromToken(match[1])
      };
    }).filter(Boolean);

    const futureRows = processed
      .filter(r => r.dateObj.getTime() >= today.getTime())
      .sort((a, b) => a.dateObj - b.dateObj);

    if (!futureRows.length) {
      return res.status(404).json({ error: `No option contracts found for ${cleanSymbol}.` });
    }

    const nearestExpiry = futureRows[0].dateObj.getTime();
    const nearestContracts = futureRows.filter(r => r.dateObj.getTime() === nearestExpiry);

    const targetCallStrike = spot * (1 + parseFloat(ceOtmPercent) / 100);
    const targetPutStrike = spot * (1 - parseFloat(peOtmPercent) / 100);

    const callContracts = nearestContracts
      .filter(r => r.type === "CE" && r.strike >= spot)
      .sort((a, b) => Math.abs(a.strike - targetCallStrike) - Math.abs(b.strike - targetCallStrike));

    const putContracts = nearestContracts
      .filter(r => r.type === "PE" && r.strike <= spot)
      .sort((a, b) => Math.abs(a.strike - targetPutStrike) - Math.abs(b.strike - targetPutStrike));

    const selectedCE = callContracts[0];
    const selectedPE = putContracts[0];

    if (!selectedCE || !selectedPE) {
      return res.status(400).json({ error: "Could not identify Call/Put contracts." });
    }

    let rawCeLtp = 0;
    let rawPeLtp = 0;
    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");
    const headers = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "neo-fin-key": "neotradeapi",
      Auth: session.sessionToken,
      ...(session.sessionSid && { sid: session.sessionSid })
    };

    try {
      const exch = selectedCE.exchSeg || (isSensex ? "bse_fo" : "nse_fo");
      const [ceRes, peRes] = await Promise.all([
        axios.get(`${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${exch}|${selectedCE.pSymbol || selectedCE.trdSymbol}/ltp`, { headers }).catch(() => null),
        axios.get(`${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${exch}|${selectedPE.pSymbol || selectedPE.trdSymbol}/ltp`, { headers }).catch(() => null)
      ]);

      rawCeLtp = parseFloat(ceRes?.data?.data?.ltp || ceRes?.data?.ltp || 0);
      rawPeLtp = parseFloat(peRes?.data?.data?.ltp || peRes?.data?.ltp || 0);
    } catch (quoteErr) {
      console.warn("⚠️ Quotes lookup skipped/failed:", quoteErr.message);
    }

    const bufferFactor = 1 - (parseFloat(limitBufferPercent) / 100);
    const finalCePrice = rawCeLtp > 0 ? (rawCeLtp * bufferFactor).toFixed(2) : parseFloat(fallbackPrice).toFixed(2);
    const finalPePrice = rawPeLtp > 0 ? (rawPeLtp * bufferFactor).toFixed(2) : parseFloat(fallbackPrice).toFixed(2);

    console.log(`🚀 [Algo] Executing Strangle: CE=${selectedCE.trdSymbol} @ ₹${finalCePrice}, PE=${selectedPE.trdSymbol} @ ₹${finalPePrice}`);

    const ceOrderPayload = {
      trading_symbol: selectedCE.trdSymbol,
      quantity: String(orderQty),
      priceType: "L",
      price: finalCePrice,
      side: "SELL",
      product: "NRML"
    };

    const peOrderPayload = {
      trading_symbol: selectedPE.trdSymbol,
      quantity: String(orderQty),
      priceType: "L",
      price: finalPePrice,
      side: "SELL",
      product: "NRML"
    };

    const [ceResult, peResult] = await Promise.all([
      placeOrder(ceOrderPayload, session),
      placeOrder(peOrderPayload, session)
    ]);

    res.json({
      success: true,
      message: `${cleanSymbol} Strangle Executed (Limit Orders)!`,
      details: {
        symbol: cleanSymbol,
        CE: { symbol: selectedCE.trdSymbol, strike: selectedCE.strike, limitPrice: finalCePrice, response: ceResult },
        PE: { symbol: selectedPE.trdSymbol, strike: selectedPE.strike, limitPrice: finalPePrice, response: peResult }
      }
    });

  } catch (err) {
    console.error("❌ [Strangle Execution Error]:", err.response?.data || err.message);
    res.status(500).json({ error: err.response?.data?.errMsg || err.message });
  }
});

module.exports = router;
