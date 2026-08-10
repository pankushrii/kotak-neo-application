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
    const matched = urls.filter(u => /nse_fo|bse_fo|mcx_fo|nfo|bfo|mfo/i.test(u));
    console.log(`[LOG - URLs] Filtered ${matched.length} FO URLs for download:`, matched);
    return matched;
  }
  return [urls.find(u => /nse_cm/i.test(u) || /eq/i.test(u)) || urls[0]];
}

// Safe CSV Splitter (Ignores commas inside quotes)
function splitCsvLine(line) {
  let result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim().replace(/^"|"$/g, ""));
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim().replace(/^"|"$/g, ""));
  return result;
}

function parseScripMasterCsv(csvText, isOptionChain, sourceUrl) {
  const lines = csvText.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];

  const header = splitCsvLine(lines[0]).map(h => h.replace(/;/g, "").trim());
  
  const iTrd = header.findIndex(h => /trdSym|pTrdSymbol|trading_symbol/i.test(h));
  const iName = header.findIndex(h => /pSymbolName|name|pDesc/i.test(h));
  const iToken = header.findIndex(h => /pScripRefKey|token/i.test(h));
  const iExch = header.findIndex(h => /pExchSeg/i.test(h));
  const iPSymbol = header.findIndex(h => /pSymbol/i.test(h));
  const iExp = header.findIndex(h => /pExpiryDate|expDt|expiry_date|lExpiryDate/i.test(h)); 
  const iStrike = header.findIndex(h => /pStrikePrice|stkPrc|strike|dStrikePrice/i.test(h)); 
  const iOptTp = header.findIndex(h => /pOptionType|optTp|option_type/i.test(h)); 
  const iInst = header.findIndex(h => /pInstType|instrument_type/i.test(h)); 

  let count = 0;
  const rows = lines.slice(1).map(line => {
    const cols = splitCsvLine(line);
    const trdSymbol = cols[iTrd] || "";
    const instType = iInst >= 0 ? cols[iInst].toUpperCase() : "";
    
    let optType = iOptTp >= 0 ? cols[iOptTp].toUpperCase() : "";
    if (!optType) {
      if (/CE\s*$/i.test(trdSymbol)) optType = "CE";
      else if (/PE\s*$/i.test(trdSymbol)) optType = "PE";
    }

    const isOption = optType === "CE" || optType === "PE" || /OPT/i.test(instType);
    if (isOptionChain && !isOption) return null;

    let detectedExch = iExch >= 0 ? cols[iExch] : "";
    if (!detectedExch) {
      if (trdSymbol.includes("BSX") || trdSymbol.includes("SENSEX")) detectedExch = "bse_fo";
      else if (trdSymbol.includes("CRUDEOIL") || trdSymbol.includes("SILVER") || trdSymbol.includes("GOLD")) detectedExch = "mcx_fo";
      else detectedExch = "nse_fo";
    }

    count++;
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

  console.log(`[LOG - CSV PARSE] Parsed ${sourceUrl.split('/').pop()} -> Total Lines: ${lines.length}, Valid Options Extracted: ${rows.length}`);
  return rows;
}

function parseExpiryFromToken(tokenStr) {
  const match = tokenStr.match(/(\d{2})([A-Z]{3})(\d{2})/);
  if (!match) return new Date(2099, 0, 1);
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const monthIdx = months.indexOf(match[2].toUpperCase());
  if (monthIdx === -1) return new Date(2099, 0, 1);
  return new Date(2000 + parseInt(match[3]), monthIdx, parseInt(match[1]));
}

async function fetchMasterScripFresh(session, isOptionChain = false) {
  console.log(`\n[LOG - DL START] Fetching fresh master scrip files from Kotak (CACHE DISABLED)...`);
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
      console.log(`[LOG - DL] Downloading: ${url}`);
      const dl = await axios.get(url, { responseType: "arraybuffer", timeout: 120000 });
      let bin = Buffer.from(dl.data);
      let csvText = /\.gz$/i.test(url) ? zlib.gunzipSync(bin).toString("utf-8") : bin.toString("utf-8");
      const rows = parseScripMasterCsv(csvText, isOptionChain, url);
      allRows = [...allRows, ...rows];
    } catch (err) {
      console.error(`[ERROR - DL] Failed to download/parse ${url}:`, err.message);
    }
  }

  console.log(`[LOG - DL END] Total merged option rows extracted across all CSVs: ${allRows.length}\n`);
  return allRows;
}

// 🎯 OPTION CHAIN ROUTE
app.get("/api/option-chain", async (req, res) => {
  try {
    const { symbol, spotPrice, exchangeSegment } = req.query;
    console.log(`=======================================================`);
    console.log(`[LOG - REQUEST] /api/option-chain | Symbol: ${symbol} | Spot: ${spotPrice} | Seg: ${exchangeSegment}`);
    console.log(`=======================================================`);

    const session = getSessionFromReq(req);
    
    // NO CACHE: Always download fresh from Kotak
    const rows = await fetchMasterScripFresh(session, true);

    const spot = parseFloat(spotPrice);
    const cleanSym = (symbol || "NIFTY").toUpperCase();
    
    let range = 2000;
    if (cleanSym === "SENSEX") range = 5000;
    if (cleanSym === "CRUDEOIL") range = 600;
    if (cleanSym === "SILVERM" || cleanSym === "GOLDM" || cleanSym === "SILVER") range = 10000;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let matchSymbolCount = 0;
    let matchRangeCount = 0;

    const processed = rows.map((r) => {
      const trdSym = (r.trdSymbol || "").toUpperCase();

      // Flexible symbol matching
      let isMatch = false;
      if (cleanSym === "SENSEX") {
        isMatch = trdSym.startsWith("SENSEX") || trdSym.startsWith("BSX");
      } else {
        isMatch = trdSym.startsWith(cleanSym) && !trdSym.startsWith(cleanSym + "IT");
      }
      if (!isMatch) return null;
      matchSymbolCount++;

      let optType = r.optType;
      if (optType !== "CE" && optType !== "PE") return null;

      // Extract Strike safely
      let strikeValue = null;
      if (r.csvStrike !== null && r.csvStrike !== undefined) {
        let val = Number(r.csvStrike);
        if (!isNaN(val) && val > 0) {
          if (val > spot * 10) val = val / 100;
          strikeValue = val;
        }
      } 

      if (!strikeValue || isNaN(strikeValue)) {
        const strikeMatch = trdSym.match(/(\d+(?:\.\d+)?)\s*(?:CE|PE)$/i);
        if (strikeMatch) strikeValue = parseFloat(strikeMatch[1]);
      }

      if (!strikeValue || strikeValue < (spot - range) || strikeValue > (spot + range)) return null;
      matchRangeCount++;

      // Safe Expiry Date Parser
      let expiryDate = new Date(2099, 0, 1);
      if (r.expStr) {
        const numExp = Number(r.expStr);
        if (!isNaN(numExp) && numExp > 100000000) {
          expiryDate = new Date(numExp * 1000);
        } else {
          expiryDate = new Date(r.expStr.replace(/-/g, " "));
        }
      }
      if (isNaN(expiryDate.getTime())) {
        expiryDate = parseExpiryFromToken(trdSym);
      }

      return { 
        ...r, 
        strike: strikeValue, 
        type: optType, 
        dateObj: expiryDate,
        exchSeg: exchangeSegment || r.exchSeg || "nse_fo"
      };
    }).filter(Boolean);

    console.log(`[LOG - FILTER] ${cleanSym} Symbol Matches: ${matchSymbolCount} | Inside Strike Range (±${range}): ${matchRangeCount}`);

    // Sort by date starting from today
    const futureRows = processed.filter(r => r.dateObj.getTime() >= today.getTime()).sort((a, b) => a.dateObj - b.dateObj);
    const uniqueTimestamps = [...new Set(futureRows.map(r => r.dateObj.getTime()))].slice(0, 3);
    
    console.log(`[LOG - EXPIRIES] Expiries selected:`, uniqueTimestamps.map(ts => new Date(ts).toDateString()));

    // Extract nearest 15 ATM strikes per expiry
    let finalData = [];
    uniqueTimestamps.forEach(ts => {
      const legsForExpiry = futureRows.filter(r => r.dateObj.getTime() === ts);
      const uniqueStrikes = [...new Set(legsForExpiry.map(r => r.strike))];
      
      const closestStrikes = uniqueStrikes.sort((a, b) => Math.abs(a - spot) - Math.abs(b - spot)).slice(0, 15);
      finalData.push(...legsForExpiry.filter(r => closestStrikes.includes(r.strike)));
    });

    console.log(`[LOG - RESPONSE] Returning ${finalData.length} total options legs to client.\n`);
    res.json(finalData);
  } catch (err) { 
    console.error("[ERROR - ROUTE] Option chain error:", err);
    res.status(500).json({ error: err.message }); 
  }
});

app.use("/api/algo", algoRoutes);

app.get("/api/auth/accounts", (req, res) => {
  try {
    const accounts = Object.keys(apiConfigs).map(key => {
      const mobile = apiConfigs[key].mobileNumber;
      return { id: key, ucc: apiConfigs[key].ucc, maskedMobile: `${mobile.substring(0, 5)}****${mobile.substring(mobile.length - 2)}` };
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
    const rows = await fetchMasterScripFresh(session, false);
    const matches = rows.filter(r => r.trdSymbol.toUpperCase().includes(q)).slice(0, 15);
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
