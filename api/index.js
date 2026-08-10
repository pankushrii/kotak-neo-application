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

function getScripUrlsToDownload(candidates, baseUrl, isOptionChain) {
  const urls = candidates.filter(Boolean).map(u => {
    const s = String(u).trim();
    return s.startsWith("http") ? s : `${baseUrl.replace(/\/$/, "")}/${s.replace(/^\//, "")}`;
  });

  if (isOptionChain) {
    const foUrls = urls.filter(u => /nse_fo|bse_fo|mcx_fo|nfo|bfo|mfo/i.test(u));
    console.log("[DEBUG - URLs] FO Scrip Master URLs selected:", foUrls);
    return foUrls;
  }
  
  const cmUrl = urls.find(u => /nse_cm/i.test(u) || /eq/i.test(u)) || urls[0];
  return [cmUrl];
}

// 1. UPDATED PARSER: Cleans stray semicolons and captures pInstType
function parseScripMasterCsv(csvText, isOptionChain, sourceUrl) {
  const lines = csvText.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];

  // FIX: Strip quotes AND stray semicolons (e.g. "dStrikePrice;")
  const header = lines[0].split(",").map(h => h.replace(/["';]/g, "").trim());
  
  const iTrd = header.findIndex(h => /trdSym|pTrdSymbol|trading_symbol/i.test(h));
  const iName = header.findIndex(h => /pSymbolName|name|pDesc/i.test(h));
  const iToken = header.findIndex(h => /pScripRefKey|token/i.test(h));
  const iExch = header.findIndex(h => /pExchSeg/i.test(h));
  const iPSymbol = header.findIndex(h => /pSymbol/i.test(h));
  const iExp = header.findIndex(h => /pExpiryDate|expDt|expiry_date/i.test(h)); 
  const iStrike = header.findIndex(h => /pStrikePrice|stkPrc|strike|dStrikePrice/i.test(h)); 
  const iOptTp = header.findIndex(h => /pOptionType|optTp|option_type/i.test(h)); 
  const iInst = header.findIndex(h => /pInstType|instrument_type/i.test(h)); 

  console.log(`[DEBUG - CSV] ${sourceUrl} Headers -> TrdSym[${iTrd}], Expiry[${iExp}], Strike[${iStrike}], OptTp[${iOptTp}], InstTp[${iInst}]`);

  return lines.slice(1).map(line => {
    const cols = line.split(",").map(v => v.replace(/^"|"$/g, "").trim());
    const trdSymbol = cols[iTrd] || "";
    const instType = iInst >= 0 ? cols[iInst].toUpperCase() : "";
    
    // Check Option Type explicitly
    let optType = iOptTp >= 0 ? cols[iOptTp].toUpperCase() : "";
    if (!optType) {
      if (/CE\s*$/i.test(trdSymbol)) optType = "CE";
      else if (/PE\s*$/i.test(trdSymbol)) optType = "PE";
    }

    // Is this an option contract? (Must be OPTIDX, OPTFUT, OPTCOM, or end in CE/PE)
    const isOption = optType === "CE" || optType === "PE" || /OPT/i.test(instType);
    if (isOptionChain && !isOption) return null;

    let detectedExch = iExch >= 0 ? cols[iExch] : "";
    if (!detectedExch) {
      if (trdSymbol.includes("BSX") || trdSymbol.includes("SENSEX")) detectedExch = "bse_fo";
      else if (trdSymbol.includes("CRUDEOIL") || trdSymbol.includes("SILVER") || trdSymbol.includes("GOLD")) detectedExch = "mcx_fo";
      else detectedExch = "nse_fo";
    }

    return {
      trdSymbol,
      name: iName >= 0 ? cols[iName] : trdSymbol,
      exchSeg: detectedExch.toLowerCase(),
      token: iToken >= 0 ? cols[iToken] : "",
      pSymbol: iPSymbol >= 0 ? cols[iPSymbol] : "",
      expStr: iExp >= 0 ? cols[iExp] : "",
      csvStrike: iStrike >= 0 ? cols[iStrike] : null,
      optType,
      instType
    };
  }).filter(r => r !== null && r.trdSymbol);
}

function parseExpiryFromToken(tokenStr) {
  const match = tokenStr.match(/(\d{2})([A-Z]{3})(\d{2})/);
  if (!match) return new Date(2099, 0, 1);
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const monthIdx = months.indexOf(match[2].toUpperCase());
  if (monthIdx === -1) return new Date(2099, 0, 1);
  return new Date(2000 + parseInt(match[3]), monthIdx, parseInt(match[1]));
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
  const urls = getScripUrlsToDownload(candidates, baseUrl, isOptionChain);

  let allRows = [];
  for (const url of urls) {
    try {
      const dl = await axios.get(url, { responseType: "arraybuffer", timeout: 120000 });
      let bin = Buffer.from(dl.data);
      let csvText = /\.gz$/i.test(url) ? zlib.gunzipSync(bin).toString("utf-8") : bin.toString("utf-8");
      
      const rows = parseScripMasterCsv(csvText, isOptionChain, url);
      allRows = [...allRows, ...rows];
    } catch (err) {
      console.error(`[ERROR - SCRIP DL] Failed to fetch/parse ${url}:`, err.message);
    }
  }

  SCRIP_CACHE = { updatedAt: now, rows: allRows, type: targetType, meta: { count: allRows.length } };
  return SCRIP_CACHE;
}

// Option Chain Route
app.get("/api/option-chain", async (req, res) => {
  try {
    const { symbol, spotPrice, exchangeSegment } = req.query;
    console.log(`\n[DEBUG - API] --- INCOMING OPTION CHAIN REQUEST ---`);
    console.log(`[DEBUG - API] Symbol: ${symbol}, SpotPrice: ${spotPrice}`);

    const session = getSessionFromReq(req);
    const cache = await fetchMasterScripCsvAndCache(false, session, true);

    const spot = parseFloat(spotPrice);
    const cleanSym = (symbol || "NIFTY").toUpperCase();
    
    // Determine search range window
    let range = 1500;
    if (cleanSym === "SENSEX") range = 4000;
    if (cleanSym === "CRUDEOIL") range = 500;
    if (cleanSym === "SILVERM" || cleanSym === "GOLDM" || cleanSym === "SILVER") range = 8000;

    // --- DEEP DUMP LOGGING: Show us exactly what MCX Options look like! ---
    const allSymbolMatches = cache.rows.filter(r => (r.trdSymbol || "").toUpperCase().includes(cleanSym));
    if (allSymbolMatches.length > 0) {
      console.log(`[DEBUG - API DUMP] Found ${allSymbolMatches.length} total rows for ${cleanSym}.`);
      console.log(`[DEBUG - API DUMP] First 3 Raw Rows:`, JSON.stringify(allSymbolMatches.slice(0, 3), null, 2));
    } else {
      console.log(`[DEBUG - API DUMP] WARNING: Zero rows found containing the string "${cleanSym}" in trdSymbol!`);
    }
    // -----------------------------------------------------------------------

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    let matchCount = 0;

    const processed = cache.rows.map((r) => {
      const trdSym = (r.trdSymbol || "").toUpperCase();

      // 1. Match symbol
      const isMatch = trdSym.includes(cleanSym) || (cleanSym === "SENSEX" && trdSym.includes("BSX"));
      if (!isMatch) return null;

      // 2. Validate Option Type (CE or PE)
      let optType = r.optType;
      if (!optType) {
        if (trdSym.endsWith("CE")) optType = "CE";
        else if (trdSym.endsWith("PE")) optType = "PE";
      }
      if (optType !== "CE" && optType !== "PE") return null;

      // 3. Forgiving Strike Price Extraction
      let strikeValue = null;
      if (r.csvStrike) {
        let val = parseFloat(r.csvStrike);
        // Correct Kotak's Paise formatting if needed (e.g. 620000 -> 6200)
        if (val > spot * 10) val = val / 100; 
        strikeValue = val;
      } 
      
      // Regex fallback if CSV column is still empty
      if (!strikeValue || isNaN(strikeValue)) {
        const strikeMatch = trdSym.match(/(\d+(?:\.\d+)?)\s*(?:CE|PE)$/i);
        if (strikeMatch) strikeValue = parseFloat(strikeMatch[1]);
      }

      // 4. Validate Strike Range
      const inRange = strikeValue && strikeValue >= (spot - range) && strikeValue <= (spot + range);
      if (!inRange) return null;

      // 5. Safe Date Parsing
      let expiryDate = new Date(2099, 0, 1);
      if (r.expStr) {
        expiryDate = new Date(r.expStr.replace(/-/g, " ")); // "19-AUG-2026" -> "19 AUG 2026"
      }
      if (isNaN(expiryDate.getTime())) {
        expiryDate = parseExpiryFromToken(trdSym);
      }

      matchCount++;
      return { 
        ...r, 
        strike: strikeValue, 
        type: optType, 
        dateObj: expiryDate,
        exchSeg: exchangeSegment || r.exchSeg || "nse_fo"
      };
    }).filter(Boolean);

    console.log(`[DEBUG - API] Total Contracts matching strike range: ${matchCount}`);

    const futureRows = processed.filter(r => r.dateObj.getTime() >= today.getTime()).sort((a, b) => a.dateObj - b.dateObj);
    const uniqueTimestamps = [...new Set(futureRows.map(r => r.dateObj.getTime()))].slice(0, 3);
    
    const finalData = futureRows.filter(r => uniqueTimestamps.includes(r.dateObj.getTime()));
    res.json(finalData);
  } catch (err) { 
    console.error("[ERROR - API] Option chain error:", err);
    res.status(500).json({ error: err.message }); 
  }
});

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
  } catch (err) { res.status(500).json({ error: "Failed to load account configs." }); }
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
  } catch (err) { res.status(401).json({ error: err.message }); }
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
    if (!pSymbol) return res.status(400).json({ error: "pSymbol is required" });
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
    const headers = { "Accept": "application/json", "Auth": session.sessionToken, "Sid": session.sessionSid || "", "neo-fin-key": config.neoFinKey };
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
    if (!session.sessionToken || !session.baseUrl) return res.status(401).json({ error: "Unauthorized. Please login again." });
    const config = apiConfigs[session.accountId] || apiConfigs['1'];
    const headers = { "Accept": "application/json", "Auth": session.sessionToken, "Sid": session.sessionSid || "", "neo-fin-key": config.neoFinKey };
    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");
    const url = `${cleanBaseUrl}/quick/user/orders`;
    const response = await axios.get(url, { headers });
    const orders = response.data?.data || response.data?.success || (Array.isArray(response.data) ? response.data : []);
    res.json(orders);
  } catch (err) { 
    if (err.response) return res.status(err.response.status).json(err.response.data);
    res.status(500).json({ error: err.message }); 
  }
});

module.exports = app;
