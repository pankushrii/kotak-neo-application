const express = require("express");
const cors = require("cors");
const axios = require("axios");
const zlib = require("zlib");
const cookieParser = require("cookie-parser");

// IMPORT MULTI-ACCOUNT CONFIG & CLIENT
const { apiConfigs } = require("./kotakConfig");
const { loginWithTotp, placeOrder, getOrders, getPositions } = require("./kotakClient");

const app = express();

app.use(cookieParser());
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

let SCRIP_CACHE = { updatedAt: 0, rows: [], type: null, meta: { sourceUrl: null, count: 0 } };
const CACHE_DURATION_MS = 24 * 60 * 60 * 1000;

// --- Session Helpers ---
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
  
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    "neo-fin-key": config.neoFinKey,
    Auth: session.sessionToken,
    Authorization: config.authorization,
    ...(session.sessionSid && { sid: session.sessionSid })
  };
}

// --- Scrip Master Utilities ---
function extractStringsDeep(x, out) {
  if (!x) return;
  if (typeof x === "string") { out.push(x); return; }
  if (Array.isArray(x)) { for (const v of x) extractStringsDeep(v, out); return; }
  if (typeof x === "object") { for (const k of Object.keys(x)) extractStringsDeep(x[k], out); }
}

function findAllFoScripUrls(candidates, baseUrl) {
  return candidates.filter(u => {
    const s = String(u).toLowerCase();
    return s.includes("nse_fo") || s.includes("nfo") || s.includes("bse_fo") || s.includes("bfo");
  }).map(u => {
    const s = String(u).trim();
    return s.startsWith("http") ? s : `${baseUrl.replace(/\/$/, "")}/${s.replace(/^\//, "")}`;
  });
}

function chooseBestScripFileUrl(candidates, baseUrl, isOptionChain) {
  const urls = candidates.filter(Boolean).map(u => {
    const s = String(u).trim();
    if (s.startsWith("http")) return s;
    return s.startsWith("/") ? `${baseUrl}${s}` : `${baseUrl}/${s}`;
  });

  if (isOptionChain) {
    const foFile = urls.find(u => /nse_fo|bse_fo|nfo|bfo/i.test(u));
    if (foFile) return foFile;
  }
  return urls.find(u => /nse_cm/i.test(u) || /eq/i.test(u)) || urls[0];
}

function parseScripMasterCsv(csvText, isOptionChain) {
  const lines = csvText.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];

  const header = lines[0].split(",").map(h => h.replace(/^"|"$/g, "").trim());
  const iTrd = header.findIndex(h => /trdSym|pTrdSymbol|trading_symbol/i.test(h));
  const iName = header.findIndex(h => /pSymbolName|name|pDesc/i.test(h));
  const iInst = header.findIndex(h => /pInstType|instrument_type/i.test(h));
  const iToken = header.indexOf("pScripRefKey");
  const iExch = header.indexOf("pExchSeg");
  const iPSymbol = header.indexOf("pSymbol");

  return lines.slice(1).map(line => {
    const cols = line.split(",").map(v => v.replace(/^"|"$/g, "").trim());
    const trdSymbol = cols[iTrd] || "";
    const instType = iInst >= 0 ? cols[iInst] : "";
    
    if (isOptionChain && instType !== "OPTIDX" && instType !== "IO") return null;

    return {
      trdSymbol,
      name: cols[iName] || "",
      exchSeg: cols[iExch] || (trdSymbol.includes("BSX") || trdSymbol.includes("SENSEX") ? "bse_fo" : "nse_fo"),
      token: cols[iToken] || "",
      pSymbol: cols[iPSymbol] || ""
    };
  }).filter(r => r !== null && r.trdSymbol);
}

async function fetchMasterScripCsvAndCache(force, session, isOptionChain = false) {
  const now = Date.now();
  const targetType = isOptionChain ? "FO" : "CM";
  
  if (!force && SCRIP_CACHE.rows.length && SCRIP_CACHE.type === targetType && (now - SCRIP_CACHE.updatedAt < CACHE_DURATION_MS)) {
    return SCRIP_CACHE;
  }

  const baseUrl = session.baseUrl;
  if (!baseUrl) throw new Error("No baseUrl in session. Login first.");
  const headers = sessionHeadersOrThrow(session);

  const filePathsUrl = `${baseUrl}/script-details/1.0/masterscrip/file-paths`;
  const filePathsResp = await axios.get(filePathsUrl, { headers });
  
  const candidates = [];
  extractStringsDeep(filePathsResp.data, candidates);
  
  const urls = isOptionChain ? findAllFoScripUrls(candidates, baseUrl) : [chooseBestScripFileUrl(candidates, baseUrl, false)];

  let allRows = [];
  for (const url of urls) {
    try {
      const dl = await axios.get(url, { responseType: "arraybuffer", timeout: 120000 });
      let bin = Buffer.from(dl.data);
      let csvText = /\.gz$/i.test(url) ? zlib.gunzipSync(bin).toString("utf-8") : bin.toString("utf-8");
      const rows = parseScripMasterCsv(csvText, isOptionChain);
      allRows = [...allRows, ...rows];
    } catch (err) {
      console.error(`⚠️ Failed to fetch ${url}:`, err.message);
    }
  }

  SCRIP_CACHE = { updatedAt: now, rows: allRows, type: targetType, meta: { count: allRows.length } };
  return SCRIP_CACHE;
}

function parseExpiryFromToken(tokenStr) {
  const match = tokenStr.match(/(\d{2})([A-Z]{3})(\d{2})/);
  if (!match) return new Date(2099, 0, 1);
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  return new Date(2000 + parseInt(match[3]), months.indexOf(match[2]), parseInt(match[1]));
}

// --- API ROUTES ---

app.get("/api/auth/accounts", (req, res) => {
  try {
    const accounts = Object.keys(apiConfigs).map(key => {
      const mobile = apiConfigs[key].mobileNumber;
      return {
        id: key,
        ucc: apiConfigs[key].ucc,
        maskedMobile: `${mobile.substring(0, 5)}****${mobile.substring(mobile.length - 2)}`
      };
    });
    res.json(accounts);
  } catch (err) {
    res.status(500).json({ error: "Failed to load account configs." });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const { accountId, mpin, totp } = req.body;
    if (!accountId || !mpin || !totp) return res.status(400).json({ error: "Account, MPIN, and TOTP are required." });

    const data = await loginWithTotp(accountId, mpin, totp);
    
    const opt = { httpOnly: true, secure: true, sameSite: "none", maxAge: 24 * 60 * 60 * 1000 };
    res.cookie("sessionToken", data.token || data.sessionToken, opt);
    res.cookie("baseUrl", data.baseUrl, opt);
    res.cookie("sessionSid", data.sid || "none", opt);
    res.cookie("accountId", accountId, opt);
    
    res.json({ success: true });
  } catch (err) { 
    res.status(401).json({ error: err.message }); 
  }
});

app.post("/api/auth/logout", (req, res) => {
  const opt = { httpOnly: true, secure: true, sameSite: "none", path: "/" };
  res.clearCookie("sessionToken", opt);
  res.clearCookie("baseUrl", opt);
  res.clearCookie("sessionSid", opt);
  res.clearCookie("accountId", opt);
  res.json({ success: true });
});

app.get("/api/auth/session", (req, res) => {
  const s = getSessionFromReq(req);
  res.json({ hasSession: !!(s.sessionToken && s.baseUrl), accountId: s.accountId });
});

app.get("/api/option-chain", async (req, res) => {
  try {
    const { symbol, spotPrice } = req.query;
    const session = getSessionFromReq(req);
    const cache = await fetchMasterScripCsvAndCache(false, session, true);

    const spot = parseFloat(spotPrice);
    const range = symbol.toUpperCase() === "SENSEX" ? 4000 : 2000;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const processed = cache.rows.map((r) => {
      const rowName = (r.name || "").toString().toUpperCase();
      const targetName = symbol.toUpperCase();
      const isMatch = rowName === targetName || (targetName === "SENSEX" && (rowName === "BSX" || rowName === "BSE SENSEX"));
      if (!isMatch) return null;

      const tokenStr = (r.token || "").toUpperCase();
      const match = tokenStr.match(/(\d{2}[A-Z]{3}\d{2})(\d+)(?:\.\d+)?(CE|PE)$/);
      if (!match) return null;

      const strikeValue = parseFloat(match[2]);
      if (strikeValue < (spot - range) || strikeValue > (spot + range)) return null;

      return { ...r, strike: strikeValue, type: match[3], dateObj: parseExpiryFromToken(match[1]) };
    }).filter(Boolean);

    const futureRows = processed.filter(r => r.dateObj.getTime() >= today.getTime()).sort((a, b) => a.dateObj - b.dateObj);
    const uniqueTimestamps = [...new Set(futureRows.map(r => r.dateObj.getTime()))].slice(0, 3);
    const finalData = futureRows.filter(r => uniqueTimestamps.includes(r.dateObj.getTime()));

    res.json(finalData);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/symbols", async (req, res) => {
  try {
    const q = (req.query.q || "").toUpperCase();
    const session = getSessionFromReq(req);
    const cache = await fetchMasterScripCsvAndCache(false, session, false);
    const matches = cache.rows.filter(r => r.trdSymbol.toUpperCase().includes(q)).slice(0, 15);
    res.json(matches);
  } catch (err) { res.status(401).json({ error: err.message }); }
});

app.post("/api/get-strike-prices", async (req, res) => {
  try {
    const { instrumentTokens } = req.body; 
    const session = getSessionFromReq(req);
    const headers = sessionHeadersOrThrow(session);

    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");
    const fullUrl = `${cleanBaseUrl}/quotes/v1/quotes`;
    
    const payload = {
      instrumentTokens: instrumentTokens.map(t => ({
        instrumentToken: String(t.instrument_token || t.instrumentToken),
        exchangeSegment: t.exchange_segment || t.exchangeSegment
      })),
      quoteType: "ltp" 
    };

    const response = await axios.post(fullUrl, payload, { headers });
    res.json(response.data);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post("/api/place-order", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    const orderData = req.body; 
    const result = await placeOrder(orderData, session);
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/get-ltp", async (req, res) => {
  try {
    const { pSymbol, exchange = "nse_fo" } = req.query;
    const session = getSessionFromReq(req);
    const headers = sessionHeadersOrThrow(session);

    if (!pSymbol) {
      return res.status(400).json({ error: "pSymbol query parameter is required" });
    }

    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");
    const fullUrl = `${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${exchange}|${pSymbol}/ltp`;
    const response = await axios.get(fullUrl, { headers });
    res.json(response.data);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/positions", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    if (!session.sessionToken) return res.status(401).json({ error: "Unauthorized" });

    const config = apiConfigs[session.accountId] || apiConfigs['1'];
    
    const headers = {
      "Accept": "application/json",
      "Auth": session.sessionToken,
      "Sid": session.sessionSid || "", 
      "neo-fin-key": config.neoFinKey
    };
    
    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");
    const url = `${cleanBaseUrl}/quick/user/positions`;
    
    const response = await axios.get(url, { headers });
    const positions = response.data?.data || response.data?.success || (Array.isArray(response.data) ? response.data : []);
    res.json(positions);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get("/api/orders", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    if (!session.sessionToken || !session.baseUrl) {
      return res.status(401).json({ error: "Unauthorized. Please login again." });
    }

    const config = apiConfigs[session.accountId] || apiConfigs['1'];
    
    const headers = {
      "Accept": "application/json",
      "Auth": session.sessionToken,
      "Sid": session.sessionSid || "", 
      "neo-fin-key": config.neoFinKey
    };
    
    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");
    const url = `${cleanBaseUrl}/quick/user/orders`;
    
    const response = await axios.get(url, { headers });
    const orders = response.data?.data || response.data?.success || (Array.isArray(response.data) ? response.data : []);
    
    res.json(orders);
  } catch (err) { 
    if (err.response) {
      console.error("❌ [Orders API Error]:", err.response.status, JSON.stringify(err.response.data));
      return res.status(err.response.status).json(err.response.data);
    }
    res.status(500).json({ error: err.message }); 
  }
});

// --- 9:15 AM AUTOMATED STRANGLE (0.1 DELTA) ALGO FIX ---
app.post("/api/algo/execute-strangle-01", async (req, res) => {
  try {
    const { 
      symbol = "NIFTY", 
      spotPrice, 
      customQuantity, 
      orderType = "L", // Default to LIMIT to prevent stCode 1041
      limitBufferPercent = 1,
      fallbackPrice = 5 // Fallback price (in ₹) if LTP is 0 or unavailable
    } = req.body;

    const session = getSessionFromReq(req);
    
    if (!session.sessionToken) {
      return res.status(401).json({ error: "Unauthorized. Please login." });
    }

    const spot = parseFloat(spotPrice);
    if (!spot || isNaN(spot)) {
      return res.status(400).json({ error: "Valid spotPrice is required." });
    }

    const cleanSymbol = symbol.toUpperCase();
    const isSensex = cleanSymbol === "SENSEX" || cleanSymbol === "BSX";

    const lotSize = isSensex ? 20 : 65;
    const orderQty = customQuantity ? parseInt(customQuantity) : lotSize;

    // 1. Fetch Master Option Chain Scrip
    const cache = await fetchMasterScripCsvAndCache(false, session, true);
    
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

    const nearestExpiryTime = futureRows[0].dateObj.getTime();
    const nearestContracts = futureRows.filter(r => r.dateObj.getTime() === nearestExpiryTime);

    // Distance offset for ~0.1 Delta
    const otmOffsetPercent = isSensex ? 0.030 : 0.035; 
    const targetCallStrike = spot * (1 + otmOffsetPercent);
    const targetPutStrike = spot * (1 - otmOffsetPercent);

    const callContracts = nearestContracts
      .filter(r => r.type === "CE" && r.strike >= spot)
      .sort((a, b) => Math.abs(a.strike - targetCallStrike) - Math.abs(b.strike - targetCallStrike));

    const putContracts = nearestContracts
      .filter(r => r.type === "PE" && r.strike <= spot)
      .sort((a, b) => Math.abs(a.strike - targetPutStrike) - Math.abs(b.strike - targetPutStrike));

    const selectedCE = callContracts[0];
    const selectedPE = putContracts[0];

    if (!selectedCE || !selectedPE) {
      return res.status(400).json({ error: "Could not identify 0.1 Delta Call/Put contracts." });
    }

    // 2. Fetch LTP for selected CE & PE via standard quotes API
    let rawCeLtp = 0;
    let rawPeLtp = 0;

    try {
      const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");
      const headers = sessionHeadersOrThrow(session);
      const quotesUrl = `${cleanBaseUrl}/quotes/v1/quotes`;

      const quotesPayload = {
        instrumentTokens: [
          { instrumentToken: String(selectedCE.token || selectedCE.pSymbol), exchangeSegment: selectedCE.exchSeg || (isSensex ? "bse_fo" : "nse_fo") },
          { instrumentToken: String(selectedPE.token || selectedPE.pSymbol), exchangeSegment: selectedPE.exchSeg || (isSensex ? "bse_fo" : "nse_fo") }
        ],
        quoteType: "ltp"
      };

      const quotesRes = await axios.post(quotesUrl, quotesPayload, { headers });
      const quoteItems = quotesRes.data?.data || quotesRes.data || [];

      if (Array.isArray(quoteItems)) {
        quoteItems.forEach((item) => {
          const ltpVal = parseFloat(item.ltp || item.lastPrice || 0);
          if (String(item.instrumentToken) === String(selectedCE.token) || String(item.pSymbol) === String(selectedCE.pSymbol)) {
            rawCeLtp = ltpVal;
          }
          if (String(item.instrumentToken) === String(selectedPE.token) || String(item.pSymbol) === String(selectedPE.pSymbol)) {
            rawPeLtp = ltpVal;
          }
        });
      }
    } catch (quoteErr) {
      console.warn("⚠️ Quotes API failed, applying fallback price:", quoteErr.message);
    }

    // Calculate Limit Prices for SELL orders (apply buffer below LTP or fallback price)
    const bufferFactor = 1 - (parseFloat(limitBufferPercent) / 100);

    const finalCePrice = rawCeLtp > 0 
      ? (rawCeLtp * bufferFactor).toFixed(2) 
      : parseFloat(fallbackPrice).toFixed(2);

    const finalPePrice = rawPeLtp > 0 
      ? (rawPeLtp * bufferFactor).toFixed(2) 
      : parseFloat(fallbackPrice).toFixed(2);

    console.log(`🚀 [Algo] Executing 0.1 Delta Strangle: CE=${selectedCE.trdSymbol} @ ₹${finalCePrice}, PE=${selectedPE.trdSymbol} @ ₹${finalPePrice}`);

    // Construct LIMIT SELL Payloads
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

    // Execute Sell CE and Sell PE simultaneously
    const [ceResult, peResult] = await Promise.all([
      placeOrder(ceOrderPayload, session),
      placeOrder(peOrderPayload, session)
    ]);

    res.json({
      success: true,
      message: `${cleanSymbol} 0.1 Delta Strangle Executed (Limit Orders)!`,
      details: {
        symbol: cleanSymbol,
        orderType: "L",
        CE: { symbol: selectedCE.trdSymbol, strike: selectedCE.strike, limitPrice: finalCePrice, response: ceResult },
        PE: { symbol: selectedPE.trdSymbol, strike: selectedPE.strike, limitPrice: finalPePrice, response: peResult }
      }
    });

  } catch (err) {
    console.error("❌ [Strangle Execution Error]:", err.response?.data || err.message);
    res.status(500).json({ error: err.response?.data?.errMsg || err.message });
  }
});


app.get("/api/debug-cache", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    const cache = await fetchMasterScripCsvAndCache(false, session, true);
    res.json({ totalRows: cache.rows.length, sample: cache.rows.slice(0, 200) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = app;
