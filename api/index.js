const express = require("express");
const cors = require("cors");
const axios = require("axios");
const zlib = require("zlib");
const cookieParser = require("cookie-parser");

const { apiConfigs } = require("./kotakConfig");
const { loginWithTotp, placeOrder, getOrders, getPositions } = require("./kotakClient");
const algoRoutes = require("./algoRoutes");

const app = express();

app.use(cookieParser());
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

let SCRIP_CACHE = { updatedAt: 0, rows: [], type: null, meta: { sourceUrl: null, count: 0 } };
const CACHE_DURATION_MS = 24 * 60 * 60 * 1000;

// Share context across app routes
app.use((req, res, next) => {
  req.app.set("SCRIP_CACHE", SCRIP_CACHE);
  next();
});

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

function extractStringsDeep(x, out) {
  if (!x) return;
  if (typeof x === "string") { out.push(x); return; }
  if (Array.isArray(x)) { for (const v of x) extractStringsDeep(v, out); return; }
  if (typeof x === "object") { for (const k of Object.keys(x)) extractStringsDeep(x[k], out); }
}

// 1. UPDATED: Include MCX FO files in candidate matching
function findAllFoScripUrls(candidates, baseUrl) {
  return candidates.filter(u => {
    const s = String(u).toLowerCase();
    return s.includes("nse_fo") || s.includes("nfo") || s.includes("bse_fo") || s.includes("bfo") || s.includes("mcx_fo") || s.includes("mfo");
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
    const foFile = urls.find(u => /nse_fo|bse_fo|mcx_fo|nfo|bfo|mfo/i.test(u));
    if (foFile) return foFile;
  }
  return urls.find(u => /nse_cm/i.test(u) || /eq/i.test(u)) || urls[0];
}

// 2. UPDATED: Include MCX Instrument types (OPTFUT, FUTCOM, etc.)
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
    
    // Allow Index Options (OPTIDX, IO) AND Commodity Options (OPTFUT, OPTCOM)
    if (isOptionChain && !["OPTIDX", "IO", "OPTFUT", "OPTCOM"].includes(instType.toUpperCase())) {
      return null;
    }

    let detectedExch = cols[iExch] || "";
    if (!detectedExch) {
      if (trdSymbol.includes("BSX") || trdSymbol.includes("SENSEX")) detectedExch = "bse_fo";
      else if (trdSymbol.includes("CRUDEOIL") || trdSymbol.includes("SILVER") || trdSymbol.includes("GOLD")) detectedExch = "mcx_fo";
      else detectedExch = "nse_fo";
    }

    return {
      trdSymbol,
      name: cols[iName] || "",
      exchSeg: detectedExch.toLowerCase(),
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

// 3. UPDATED: Flexible expiry token parser supporting standard & MCX patterns
function parseExpiryFromToken(tokenStr) {
  const match = tokenStr.match(/(\d{2})([A-Z]{3})(\d{2})/);
  if (!match) return new Date(2099, 0, 1);
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const monthIdx = months.indexOf(match[2].toUpperCase());
  if (monthIdx === -1) return new Date(2099, 0, 1);
  return new Date(2000 + parseInt(match[3]), monthIdx, parseInt(match[1]));
}

// MOUNT ALGO ROUTES
app.use("/api/algo", algoRoutes);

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

// 4. UPDATED: Dynamic option chain filter supporting MCX ranges & symbols
app.get("/api/option-chain", async (req, res) => {
  try {
    const { symbol, spotPrice, exchangeSegment } = req.query;
    const session = getSessionFromReq(req);
    const cache = await fetchMasterScripCsvAndCache(false, session, true);

    const spot = parseFloat(spotPrice);
    const cleanSym = symbol.toUpperCase();
    
    // Set dynamic range window for strike matching
    let range = 2000;
    if (cleanSym === "SENSEX") range = 4000;
    if (cleanSym === "CRUDEOIL") range = 500;
    if (cleanSym === "SILVERM" || cleanSym === "GOLDM") range = 8000;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const processed = cache.rows.map((r) => {
      const rowName = (r.name || "").toString().toUpperCase();
      const trdSym = (r.trdSymbol || "").toString().toUpperCase();

      // Check symbol match
      const isMatch = rowName === cleanSym || trdSym.startsWith(cleanSym);
      if (!isMatch) return null;

      const tokenStr = (r.token || trdSym).toUpperCase();
      
      // Match strikes and option types (CE or PE)
      const match = tokenStr.match(/(\d{2}[A-Z]{3}\d{2})?.*?(\d+)(?:\.\d+)?(CE|PE)$/);
      if (!match) return null;

      const strikeValue = parseFloat(match[2]);
      if (strikeValue < (spot - range) || strikeValue > (spot + range)) return null;

      const expiryDate = match[1] ? parseExpiryFromToken(match[1]) : new Date();

      return { 
        ...r, 
        strike: strikeValue, 
        type: match[3], 
        dateObj: expiryDate,
        exchSeg: exchangeSegment || r.exchSeg || "mcx_fo"
      };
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
      return res.status(err.response.status).json(err.response.data);
    }
    res.status(500).json({ error: err.message }); 
  }
});

module.exports = app;
