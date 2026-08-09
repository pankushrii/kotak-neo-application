// api/algoRoutes.js
const express = require("express");
const axios = require("axios");
const router = express.Router();

const { apiConfigs } = require("./kotakConfig");
const { placeOrder } = require("./kotakClient");

// --- Session & Header Helpers ---
function getSessionFromReq(req) {
  return {
    baseUrl: req.cookies.baseUrl,
    sessionToken: req.cookies.sessionToken,
    sessionSid: req.cookies.sessionSid,
    accountId: req.cookies.accountId || '1'
  };
}

function sessionHeadersOrThrow(session) {
  if (!session.sessionToken) throw new Error("No sessionToken. Login first.");
  
  const config = apiConfigs[session.accountId] || apiConfigs['1']; 
  if (!config) throw new Error(`Invalid Account Configuration for Account ID: ${session.accountId}`);

  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    "neo-fin-key": config.neoFinKey || "neotradeapi",
    Auth: session.sessionToken,
    Authorization: config.authorization,
    ...(session.sessionSid && session.sessionSid !== "none" && { sid: session.sessionSid })
  };
}

function parseExpiryFromToken(tokenStr) {
  const match = tokenStr.match(/(\d{2})([A-Z]{3})(\d{2})/);
  if (!match) return new Date(2099, 0, 1);
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  return new Date(2000 + parseInt(match[3]), months.indexOf(match[2]), parseInt(match[1]));
}

// 🎯 GET /api/algo/spot-price (Fetch Live NIFTY / SENSEX Spot Value)
router.get("/spot-price", async (req, res) => {
  console.log("──────────────────────────────────────────────────");
  console.log("📥 [Spot Price Route] GET /api/algo/spot-price called for symbol:", req.query.symbol);

  try {
    const { symbol = "NIFTY" } = req.query;
    const session = getSessionFromReq(req);
    const headers = sessionHeadersOrThrow(session);
    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");

    const cleanSymbol = symbol.toUpperCase();
    const isSensex = cleanSymbol === "SENSEX" || cleanSymbol === "BSX";

    // Build URL using verified working endpoints:
    // SENSEX: bse_cm|SENSEX/all
    // NIFTY:  nse_cm|Nifty 50/all
    const exch = isSensex ? "bse_cm" : "nse_cm";
    const symbolStr = isSensex ? "SENSEX" : "Nifty 50";

    const spotUrl = `${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${exch}%7C${encodeURIComponent(symbolStr)}/all`;
    console.log(`📤 [Spot Price GET Request] ${spotUrl}`);

    let response = await axios.get(spotUrl, { headers, timeout: 5000 }).catch(async (err) => {
      console.warn("⚠️ [Spot Price Primary Failed]:", err.response?.data || err.message);
      
      // Fallback: try numeric cash token nse_cm|26000/all
      if (!isSensex) {
        const fallbackUrl = `${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/nse_cm%7C26000/all`;
        console.log(`🔄 [Spot Price Fallback GET Request] ${fallbackUrl}`);
        return await axios.get(fallbackUrl, { headers, timeout: 5000 }).catch(() => null);
      }
      return null;
    });

    console.log("📥 [Spot Price Raw Response]:", JSON.stringify(response?.data || {}));

    const rawData = response?.data;
    const item = Array.isArray(rawData) ? rawData[0] : (rawData?.data || rawData);
    
    // Safely parse LTP from /all quote object
    const spotLtp = parseFloat(
      item?.ltp || 
      item?.lastPrice || 
      item?.stkPrc || 
      item?.close || 
      item?.c || 
      0
    );

    console.log(`💰 [Spot Price Parsed] Symbol: ${cleanSymbol} | Spot LTP: ₹${spotLtp}`);
    console.log("──────────────────────────────────────────────────");

    res.json({ success: true, symbol: cleanSymbol, spotPrice: spotLtp, raw: rawData });
  } catch (err) {
    console.error("❌ [Spot Price Route Error]:", err.message);
    res.status(500).json({ error: err.message });
  }
});

// 📈 Live Strangle Combination Preview
router.post("/strangle-preview", async (req, res) => {
  console.log("──────────────────────────────────────────────────");
  console.log("📥 [Algo Route] POST /api/algo/strangle-preview received payload:", JSON.stringify(req.body));

  try {
    const { 
      symbol = "NIFTY", 
      spotPrice, 
      ceOtmPercent = 3.5, 
      peOtmPercent = 3.5 
    } = req.body;

    const session = getSessionFromReq(req);
    if (!session.sessionToken) {
      console.error("❌ [Algo Route] Unauthorized: Missing sessionToken in cookies.");
      return res.status(401).json({ error: "Unauthorized. Please login." });
    }

    const spot = parseFloat(spotPrice);
    if (!spot || isNaN(spot)) {
      console.error("❌ [Algo Route] Invalid spot price provided:", spotPrice);
      return res.status(400).json({ error: "Valid spot price is required." });
    }

    const cleanSymbol = symbol.toUpperCase();
    const isSensex = cleanSymbol === "SENSEX" || cleanSymbol === "BSX";

    const cache = req.app.get("SCRIP_CACHE");
    if (!cache || !cache.rows || !cache.rows.length) {
      console.error("❌ [Algo Route] SCRIP_CACHE is empty or missing in Express app context.");
      return res.status(503).json({ error: "Scrip Master Cache is loading/empty. Please wait a moment." });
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
      return res.status(400).json({ error: "Could not locate matching contracts." });
    }

    const ceToken = selectedCE.pSymbol || selectedCE.token;
    const peToken = selectedPE.pSymbol || selectedPE.token;

    console.log(`🎯 [Algo Route] Selected Strikes -> CE: ${selectedCE.trdSymbol} (Token: ${ceToken}), PE: ${selectedPE.trdSymbol} (Token: ${peToken})`);

    const headers = sessionHeadersOrThrow(session);
    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");
    const exch = selectedCE.exchSeg || (isSensex ? "bse_fo" : "nse_fo");

    const ceQuoteUrl = `${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${exch}%7C${ceToken}/ltp`;
    const peQuoteUrl = `${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${exch}%7C${peToken}/ltp`;

    let ceLtp = 0;
    let peLtp = 0;

    try {
      const [ceRes, peRes] = await Promise.all([
        axios.get(ceQuoteUrl, { headers, timeout: 5000 }).catch(() => null),
        axios.get(peQuoteUrl, { headers, timeout: 5000 }).catch(() => null)
      ]);

      const ceItem = Array.isArray(ceRes?.data) ? ceRes.data[0] : (ceRes?.data?.data || ceRes?.data);
      const peItem = Array.isArray(peRes?.data) ? peRes.data[0] : (peRes?.data?.data || peRes?.data);

      ceLtp = parseFloat(ceItem?.ltp || ceItem?.lastPrice || 0);
      peLtp = parseFloat(peItem?.ltp || peItem?.lastPrice || 0);
    } catch (e) {
      console.error("❌ Quotes Fetch Exception:", e.message);
    }

    console.log(`💰 [Parsed LTP] CE LTP: ₹${ceLtp} | PE LTP: ₹${peLtp}`);
    const comboPrice = (ceLtp + peLtp).toFixed(2);
    console.log(`✨ [Combination Price] ₹${comboPrice}`);
    console.log("──────────────────────────────────────────────────");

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

// ⚡ Execute Strangle Route
router.post("/execute-strangle", async (req, res) => {
  console.log("──────────────────────────────────────────────────");
  console.log("🚀 [Execute Strangle] Incoming Order Request:", JSON.stringify(req.body));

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
    if (!session.sessionToken) return res.status(401).json({ error: "Unauthorized." });

    const spot = parseFloat(spotPrice);
    const cleanSymbol = symbol.toUpperCase();
    const isSensex = cleanSymbol === "SENSEX" || cleanSymbol === "BSX";
    const lotSize = isSensex ? 20 : 65;
    const orderQty = customQuantity ? parseInt(customQuantity) : lotSize;

    const cache = req.app.get("SCRIP_CACHE");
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

    const futureRows = processed.filter(r => r.dateObj.getTime() >= today.getTime()).sort((a, b) => a.dateObj - b.dateObj);
    const nearestExpiry = futureRows[0].dateObj.getTime();
    const nearestContracts = futureRows.filter(r => r.dateObj.getTime() === nearestExpiry);

    const targetCallStrike = spot * (1 + parseFloat(ceOtmPercent) / 100);
    const targetPutStrike = spot * (1 - parseFloat(peOtmPercent) / 100);

    const callContracts = nearestContracts.filter(r => r.type === "CE" && r.strike >= spot).sort((a, b) => Math.abs(a.strike - targetCallStrike) - Math.abs(b.strike - targetCallStrike));
    const putContracts = nearestContracts.filter(r => r.type === "PE" && r.strike <= spot).sort((a, b) => Math.abs(a.strike - targetPutStrike) - Math.abs(b.strike - targetPutStrike));

    const selectedCE = callContracts[0];
    const selectedPE = putContracts[0];

    let rawCeLtp = 0;
    let rawPeLtp = 0;
    const headers = sessionHeadersOrThrow(session);
    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");

    try {
      const exch = selectedCE.exchSeg || (isSensex ? "bse_fo" : "nse_fo");
      const ceToken = selectedCE.pSymbol || selectedCE.token;
      const peToken = selectedPE.pSymbol || selectedPE.token;

      const [ceRes, peRes] = await Promise.all([
        axios.get(`${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${exch}%7C${ceToken}/ltp`, { headers, timeout: 5000 }).catch(() => null),
        axios.get(`${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${exch}%7C${peToken}/ltp`, { headers, timeout: 5000 }).catch(() => null)
      ]);

      const ceItem = Array.isArray(ceRes?.data) ? ceRes.data[0] : (ceRes?.data?.data || ceRes?.data);
      const peItem = Array.isArray(peRes?.data) ? peRes.data[0] : (peRes?.data?.data || peRes?.data);

      rawCeLtp = parseFloat(ceItem?.ltp || ceItem?.lastPrice || 0);
      rawPeLtp = parseFloat(peItem?.ltp || peItem?.lastPrice || 0);
    } catch (quoteErr) {
      console.warn("⚠️ Execution Quotes lookup failed:", quoteErr.message);
    }

    const bufferFactor = 1 - (parseFloat(limitBufferPercent) / 100);
    const finalCePrice = rawCeLtp > 0 ? (rawCeLtp * bufferFactor).toFixed(2) : parseFloat(fallbackPrice).toFixed(2);
    const finalPePrice = rawPeLtp > 0 ? (rawPeLtp * bufferFactor).toFixed(2) : parseFloat(fallbackPrice).toFixed(2);

    console.log(`🚀 [Place Strangle Orders] CE=${selectedCE.trdSymbol} @ ₹${finalCePrice}, PE=${selectedPE.trdSymbol} @ ₹${finalPePrice}`);

    const ceOrderPayload = { trading_symbol: selectedCE.trdSymbol, quantity: String(orderQty), priceType: "L", price: finalCePrice, side: "SELL", product: "NRML" };
    const peOrderPayload = { trading_symbol: selectedPE.trdSymbol, quantity: String(orderQty), priceType: "L", price: finalPePrice, side: "SELL", product: "NRML" };

    // ⚡ Fast Sequential Strangle Execution (100ms Proxy Stagger to prevent socket collision)
    console.log(`🚀 [Order 1/2] Firing CE Order via Proxy: ${selectedCE.trdSymbol}...`);
    const ceOrderPromise = placeOrder(ceOrderPayload, session);

    // 100ms non-blocking stagger to allow static proxy port 8080 tunnel creation
    await new Promise(r => setTimeout(r, 100));

    console.log(`🚀 [Order 2/2] Firing PE Order via Proxy: ${selectedPE.trdSymbol}...`);
    const peOrderPromise = placeOrder(peOrderPayload, session);

    // Await both order responses
    const [ceResult, peResult] = await Promise.all([ceOrderPromise, peOrderPromise]);

    console.log("📥 [Order Responses Received Successfully]");
    console.log("──────────────────────────────────────────────────");

    res.json({
      success: true,
      message: `${cleanSymbol} Strangle Executed!`,
      details: {
        CE: { symbol: selectedCE.trdSymbol, limitPrice: finalCePrice, response: ceResult },
        PE: { symbol: selectedPE.trdSymbol, limitPrice: finalPePrice, response: peResult }
      }
    });

  } catch (err) {
    console.error("❌ [Execute Strangle Error]:", err.response?.data || err.message);
    res.status(500).json({ error: err.response?.data?.errMsg || err.message });
  }
});

module.exports = router;
