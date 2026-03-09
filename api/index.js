const express = require("express");
const cors = require("cors");
const axios = require("axios");
const zlib = require("zlib");
const cookieParser = require("cookie-parser");

const { apiConfig } = require("./kotakConfig");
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
    sessionSid: req.cookies.sessionSid
  };
}

function sessionHeadersOrThrow(session) {
  if (!session.sessionToken) throw new Error("No sessionToken. Login first.");
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    "neo-fin-key": apiConfig.neoFinKey,
    Auth: session.sessionToken,
    Authorization: apiConfig.accessToken,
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

// Updated to grab both BSE and NSE files for Option Chains
function findAllFoScripUrls(candidates, baseUrl) {
  return candidates.filter(u => {
    const s = String(u).toLowerCase();
    // Fetch NSE and BSE derivatives files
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
    const foFile = urls.find(u => /nse_fo/i.test(u) || /nfo/i.test(u));
    if (foFile) return foFile;
  }
  return urls.find(u => /nse_cm/i.test(u) || /eq/i.test(u)) || urls[0];
}

/**
 * CORE PARSER: Extracts Index Options and Expiry
 */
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
    
    if (isOptionChain && instType !== "OPTIDX") return null;

    let expiry = "";
    if (isOptionChain && trdSymbol) {
      const match = trdSymbol.match(/\d{2}[A-Z1-9]{3}/);
      expiry = match ? match[0] : "";
    }

    return {
      trdSymbol,
      name: cols[iName] || "",
      expiry,
      // If the URL or data indicates BSE, tag it correctly, otherwise default NSE
      exchSeg: cols[iExch] || (trdSymbol.includes("BSX") ? "bse_fo" : "nse_fo"),
      token: cols[iToken] || "",
      pSymbol: cols[iPSymbol] || ""
    };
  }).filter(r => r !== null && r.trdSymbol);
}

async function fetchMasterScripCsvAndCache(force, session, isOptionChain = false) {
  console.log("fetchMasterScripCsvAndCache called");
  const now = Date.now();
  const targetType = isOptionChain ? "FO" : "CM";
  
  if (!force && SCRIP_CACHE.rows.length && SCRIP_CACHE.type === targetType && (now - SCRIP_CACHE.updatedAt < CACHE_DURATION_MS)) {
    console.log(`⚡ [Cache Hit]: Using ${targetType} data`);
    return SCRIP_CACHE;
  }

  const baseUrl = session.baseUrl;
  if (!baseUrl) throw new Error("No baseUrl in session. Login first.");
  const headers = sessionHeadersOrThrow(session);

  const filePathsUrl = `${baseUrl}/script-details/1.0/masterscrip/file-paths`;
  const filePathsResp = await axios.get(filePathsUrl, { headers });
  console.log("fetchMasterScripCsvAndCache Filepathresp");
  
  const candidates = [];
  extractStringsDeep(filePathsResp.data, candidates);
  
  // Use the updated function to grab both NSE and BSE files
  const urls = isOptionChain ? findAllFoScripUrls(candidates, baseUrl) : [chooseBestScripFileUrl(candidates, baseUrl, false)];

  let allRows = [];
  for (const url of urls) {
    try {
      console.log(`📥 Fetching Scrip File: ${url}`);
      const dl = await axios.get(url, { responseType: "arraybuffer", timeout: 120000 });
      let bin = Buffer.from(dl.data);
      let csvText = /\.gz$/i.test(url) ? zlib.gunzipSync(bin).toString("utf-8") : bin.toString("utf-8");
      
      const rows = parseScripMasterCsv(csvText, isOptionChain);
      allRows = [...allRows, ...rows];
    } catch (err) {
      console.error(`⚠️ Failed to fetch ${url}:`, err.message);
    }
  }

  SCRIP_CACHE = { 
    updatedAt: now, 
    rows: allRows, 
    type: targetType, 
    meta: { count: allRows.length } 
  };
  return SCRIP_CACHE;
}

/**
 * Helper to parse the 7-char date (e.g., 17MAR26 or 10MAR26) 
 */
function parseExpiryFromToken(tokenStr) {
  const match = tokenStr.match(/(\d{2})([A-Z]{3})(\d{2})/);
  if (!match) return new Date(2099, 0, 1);

  const day = parseInt(match[1]);
  const monthStr = match[2];
  const year = 2000 + parseInt(match[3]);

  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const monthIdx = months.indexOf(monthStr);

  return new Date(year, monthIdx, day);
}

app.get("/api/option-chain", async (req, res) => {
  try {
    const { symbol, spotPrice } = req.query;
    const session = getSessionFromReq(req);
    const cache = await fetchMasterScripCsvAndCache(false, session, true);

    const spot = parseFloat(spotPrice);
    const range = 2000;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const processed = cache.rows.map((r) => {
      const rowName = (r.name || "").toString().toUpperCase();
      const targetName = symbol.toUpperCase();

      // Handle standard NSE names and SENSEX/BSX variations
      const isMatch = rowName === targetName || 
                     (targetName === "SENSEX" && (rowName === "BSX" || rowName === "BSE SENSEX"));

      if (!isMatch) return null;

      const tokenStr = (r.token || "").toUpperCase();
      
      const match = tokenStr.match(/(\d{2}[A-Z]{3}\d{2})(\d+)(?:\.\d+)?(CE|PE)$/);
      
      if (!match) return null;

      const strikeValue = parseFloat(match[2]);
      
      if (strikeValue < (spot - range) || strikeValue > (spot + range)) return null;

      return {
        ...r,
        strike: strikeValue,
        type: match[3],
        dateObj: parseExpiryFromToken(match[1]) 
      };
    }).filter(Boolean);

    console.log(`✅ [Step 1] Rows passing Name/Strike/Regex: ${processed.length}`);

    const futureRows = processed
      .filter(r => r.dateObj.getTime() >= today.getTime())
      .sort((a, b) => a.dateObj - b.dateObj);

    const uniqueTimestamps = [...new Set(futureRows.map(r => r.dateObj.getTime()))].slice(0, 2);
    const finalData = futureRows.filter(r => uniqueTimestamps.includes(r.dateObj.getTime()));

    console.log(`🎯 [Final] Found ${finalData.length} contracts for dates:`, 
      uniqueTimestamps.map(ts => new Date(ts).toDateString())
    );

    res.json(finalData);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    // Extract dynamic credentials from frontend
    const { mobile, mpin, totp } = req.body;

    if (!mobile || !mpin || !totp) {
      return res.status(400).json({ error: "Mobile, MPIN, and TOTP are required." });
    }

    const data = await loginWithTotp(mobile, mpin, totp);
    console.log("Data while login", data);
    
    const opt = { httpOnly: true, secure: true, sameSite: "none", maxAge: 24 * 60 * 60 * 1000 };
    res.cookie("sessionToken", data.token || data.sessionToken, opt);
    res.cookie("baseUrl", data.baseUrl, opt);
    res.cookie("sessionSid", data.sid || "none", opt);
    if (data.sessionSid) res.cookie("sessionSid", data.sessionSid, opt);
    
    res.json({ success: true });
  } catch (err) { 
    console.error("Error while logging", err);
    res.status(500).json({ error: err.message }); 
  }
});

app.get("/api/auth/session", (req, res) => {
  const s = getSessionFromReq(req);
  res.json({ hasSession: !!(s.sessionToken && s.baseUrl) });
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

    console.log("🌐 [LTP Request] URL:", fullUrl);
    
    const payload = {
      instrumentTokens: instrumentTokens.map(t => ({
        instrumentToken: String(t.instrument_token || t.instrumentToken),
        exchangeSegment: t.exchange_segment || t.exchangeSegment
      })),
      quoteType: "ltp" 
    };

    const response = await axios.post(fullUrl, payload, { headers });
    res.json(response.data);

  } catch (err) {
    if (err.response) {
      console.error("❌ [Kotak API Error]:", err.response.status, JSON.stringify(err.response.data));
      return res.status(err.response.status).json(err.response.data);
    }
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/place-order", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    const orderData = req.body; 

    console.log("🍪 [Incoming Cookies]:", JSON.stringify(req.cookies));
    console.log("👤 [Parsed Session]:", {
      hasToken: !!session.sessionToken,
      hasBaseUrl: !!session.baseUrl,
      sid: session.sessionSid || 'none'
    });
    console.log("📦 [API]: Placing order for", orderData.trading_symbol);
    
    // Call Kotak Client logic
    const result = await placeOrder(orderData, session);
    console.log("📦 [API]: Placing order Results", result);
    res.json(result);
  } catch (err) {
    console.log("[Order Error]", err.message);
    console.error("❌ [Order Error]:", err.message);
    res.status(500).json({ error: err.message });
  }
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

    console.log("🌐 [LTP Request] URL:", fullUrl);

    const response = await axios.get(fullUrl, { headers });

    console.log("✅ [LTP Response] Status:", response.status);
    res.json(response.data);

  } catch (err) {
    if (err.response) {
      console.error("❌ [Kotak API Error]:", err.response.status, err.response.data);
      return res.status(err.response.status).json(err.response.data);
    }
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/positions", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    
    if (!session.sessionToken || !session.baseUrl) {
      return res.status(401).json({ error: "Unauthorized. Please login again." });
    }

    // 1. Strict Headers matching your CURL
    const headers = {
      "Accept": "application/json",
      "Auth": session.sessionToken,
      "Sid": session.sessionSid || "", // Capital 'S' as requested
      "neo-fin-key": apiConfig.neoFinKey
    };
    
    // 2. Exact URL from your CURL
    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");
    const url = `${cleanBaseUrl}/quick/user/positions`;
    
    console.log("📂 [Positions] Fetching from:", url);

    const response = await axios.get(url, { headers });
    
    // 3. Log the exact shape of the data so we can map the frontend
    console.log("📥 [Positions] Raw Keys:", Object.keys(response.data));
    
    // Kotak typically nests the array in `.data` or `.success`
    const positions = response.data?.data || 
                      response.data?.success || 
                      (Array.isArray(response.data) ? response.data : []);

    console.log(`✅ [Positions] Found ${positions.length || 0} items.`);
    
    res.json(positions);
  } catch (err) {
    if (err.response) {
      console.error("❌ [Positions API Error] Status:", err.response.status);
      console.error("❌ [Positions API Error] Body:", JSON.stringify(err.response.data));
      return res.status(err.response.status).json(err.response.data);
    }
    console.error("❌ [Positions Local Error]:", err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/debug-cache", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    const cache = await fetchMasterScripCsvAndCache(false, session, true);
    
    const firstTen = cache.rows.slice(0, 200);
    
    console.log("🐞 [Debug] Total Rows in Cache:", cache.rows.length);
    console.log("🐞 [Debug] Sample Rows:", firstTen);

    res.json({
      totalRows: cache.rows.length,
      sample: firstTen
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- ADD THIS TO api/index.js ---
app.post("/api/auth/logout", (req, res) => {
  // Must match the exact options used when creating the cookies
  const opt = { httpOnly: true, secure: true, sameSite: "none", path: "/" };
  
  // Instruct the browser to clear these specific cookies
  res.clearCookie("sessionToken", opt);
  res.clearCookie("baseUrl", opt);
  res.clearCookie("sessionSid", opt);
  
  console.log("🔒 [Auth]: User logged out, cookies cleared.");
  res.json({ success: true, message: "Logged out successfully" });
});

// NEW ROUTE: Fetch available accounts safely (hiding sensitive tokens)
app.get("/api/auth/accounts", (req, res) => {
  const accounts = Object.keys(apiConfig).map(key => {
    const mobile = apiConfig[key].mobileNumber;
    return {
      id: key,
      ucc: apiConfig[key].ucc,
      maskedMobile: `${mobile.substring(0, 5)}****${mobile.substring(mobile.length - 3)}`
    };
  });
  res.json(accounts);
});

// UPDATED LOGIN ROUTE
app.post("/api/auth/login", async (req, res) => {
  try {
    const { accountId, mpin, totp } = req.body;

    if (!accountId || !mpin || !totp) {
      return res.status(400).json({ error: "Account, MPIN, and TOTP are required." });
    }

    const data = await loginWithTotp(accountId, mpin, totp);
    
    const opt = { httpOnly: true, secure: true, sameSite: "none", maxAge: 24 * 60 * 60 * 1000 };
    res.cookie("sessionToken", data.token || data.sessionToken, opt);
    res.cookie("baseUrl", data.baseUrl, opt);
    res.cookie("sessionSid", data.sid || "none", opt);
    
    res.json({ success: true });
  } catch (err) { 
    res.status(401).json({ error: err.message }); 
  }
});
module.exports = app;
