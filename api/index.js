const express = require("express");
const cors = require("cors");
const axios = require("axios");
const zlib = require("zlib");
const cookieParser = require("cookie-parser");

const { apiConfigs } = require("./kotakConfig");
const { loginWithTotp, placeOrder, modifyOrder, cancelOrder, getOrders, getPositions } = require("./kotakClient");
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
  if (lines.length < 2) {
    console.warn("⚠️ [Scrip Parser] CSV contains fewer than 2 lines!");
    return [];
  }

  const header = lines[0].split(",").map(h => h.replace(/^"|"$/g, "").trim());
  const iTrd = header.findIndex(h => /trdSym|pTrdSymbol|trading_symbol/i.test(h));
  const iName = header.findIndex(h => /pSymbolName|name|pDesc/i.test(h));
  const iInst = header.findIndex(h => /pInstType|instrument_type/i.test(h));
  const iToken = header.indexOf("pScripRefKey");
  const iExch = header.indexOf("pExchSeg");
  const iPSymbol = header.indexOf("pSymbol");

  console.log(`📊 [Scrip Parser] Headers detected -> trdSym idx: ${iTrd}, name idx: ${iName}, instType idx: ${iInst}`);

  let parsedCount = 0;
  const results = lines.slice(1).map(line => {
    const cols = line.split(",").map(v => v.replace(/^"|"$/g, "").trim());
    const trdSymbol = cols[iTrd] || "";
    const instType = iInst >= 0 ? cols[iInst] : "";

    if (isOptionChain) {
      const upperInst = instType.toUpperCase();
      if (upperInst && !["OPTIDX", "IO", "OI", "OPTSTK"].includes(upperInst)) {
        return null;
      }
      if (!trdSymbol.endsWith("CE") && !trdSymbol.endsWith("PE")) {
        return null;
      }
    }

    parsedCount++;
    return {
      trdSymbol,
      name: cols[iName] || "",
      exchSeg: cols[iExch] || (trdSymbol.includes("BSX") || trdSymbol.includes("SENSEX") ? "bse_fo" : "nse_fo"),
      token: cols[iToken] || "",
      pSymbol: cols[iPSymbol] || trdSymbol
    };
  }).filter(r => r !== null && r.trdSymbol);

  console.log(`✅ [Scrip Parser] Parsed ${parsedCount} valid rows from file.`);
  return results;
}

async function fetchMasterScripCsvAndCache(force, session, isOptionChain = false) {
  const now = Date.now();
  const targetType = isOptionChain ? "FO" : "CM";
  
  if (!force && SCRIP_CACHE.rows.length > 0 && SCRIP_CACHE.type === targetType && (now - SCRIP_CACHE.updatedAt < CACHE_DURATION_MS)) {
    console.log(`⚡ [Scrip Cache HIT] Returning cached ${SCRIP_CACHE.rows.length} rows (Type: ${SCRIP_CACHE.type}). Updated ${(now - SCRIP_CACHE.updatedAt) / 1000}s ago.`);
    return SCRIP_CACHE;
  }

  console.log(`🔄 [Scrip Cache MISS / REFRESH] Fetching fresh master scrip CSV from Kotak... (Force: ${force})`);

  const baseUrl = session.baseUrl;
  if (!baseUrl) throw new Error("No baseUrl in session. Login first.");
  const headers = sessionHeadersOrThrow(session);

  const filePathsUrl = `${baseUrl}/script-details/1.0/masterscrip/file-paths`;
  console.log(`📥 [Scrip Master] Requesting file paths: ${filePathsUrl}`);
  
  const filePathsResp = await axios.get(filePathsUrl, { headers });
  
  const candidates = [];
  extractStringsDeep(filePathsResp.data, candidates);
  console.log(`📥 [Scrip Master] Discovered file path candidates:`, candidates);
  
  const urls = isOptionChain ? findAllFoScripUrls(candidates, baseUrl) : [chooseBestScripFileUrl(candidates, baseUrl, false)];
  console.log(`📥 [Scrip Master] Target CSV URLs to download:`, urls);

  let allRows = [];
  for (const url of urls) {
    try {
      console.log(`📥 [Scrip Master] Downloading CSV: ${url}...`);
      const dl = await axios.get(url, { responseType: "arraybuffer", timeout: 120000 });
      let bin = Buffer.from(dl.data);
      let csvText = /\.gz$/i.test(url) ? zlib.gunzipSync(bin).toString("utf-8") : bin.toString("utf-8");
      
      console.log(`📄 [Scrip Master] Download complete. File length: ${csvText.length} bytes.`);
      const rows = parseScripMasterCsv(csvText, isOptionChain);
      allRows = [...allRows, ...rows];
    } catch (err) {
      console.error(`⚠️ Failed to fetch/parse ${url}:`, err.message);
    }
  }

  console.log(`💾 [Scrip Cache UPDATED] Total active rows cached: ${allRows.length}`);
  SCRIP_CACHE = { updatedAt: now, rows: allRows, type: targetType, meta: { count: allRows.length } };
  return SCRIP_CACHE;
}

function parseExpiryFromToken(tokenStr) {
  const match = tokenStr.match(/(\d{2})([A-Z]{3})(\d{2})/);
  if (!match) return new Date(2099, 0, 1);
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  return new Date(2000 + parseInt(match[3]), months.indexOf(match[2]), parseInt(match[1]));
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

// 🎯 GET /api/option-chain (With Logging & ?force=true override)
app.get("/api/option-chain", async (req, res) => {
  console.log("──────────────────────────────────────────────────");
  console.log("📥 [Option Chain Route] GET /api/option-chain requested:", req.query);

  try {
    const { symbol = "NIFTY", spotPrice, force } = req.query;
    const session = getSessionFromReq(req);
    
    const isForce = force === "true" || force === "1";
    const cache = await fetchMasterScripCsvAndCache(isForce, session, true);

    const spot = parseFloat(spotPrice);
    if (!spot || isNaN(spot)) {
      console.error("❌ [Option Chain] Invalid or missing spotPrice:", spotPrice);
      return res.status(400).json({ error: "Valid spotPrice is required" });
    }

    const targetName = symbol.toUpperCase();
    const range = targetName === "SENSEX" ? 4000 : 2000;

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    startOfToday.setDate(startOfToday.getDate() - 1); // 1-day margin for timezone handling

    console.log(`🔍 [Option Chain Filter] Total cache rows: ${cache.rows.length} | Target Symbol: ${targetName} | Spot: ${spot} | Range ±${range}`);

    let matchSymbolCount = 0;
    let matchStrikeCount = 0;

    const processed = cache.rows.map((r) => {
      const rowName = (r.name || "").toString().toUpperCase();
      const trdSym = (r.trdSymbol || "").toUpperCase();

      const isMatch = rowName === targetName || 
                      trdSym.startsWith(targetName) || 
                      (targetName === "SENSEX" && (rowName === "BSX" || rowName === "BSE SENSEX"));
      
      if (!isMatch) return null;
      matchSymbolCount++;

      // Match token layout: NIFTY26AUG24500CE or 26AUG24500CE or NIFTY2481124300CE
      const strToParse = (r.token || trdSym).toUpperCase();
      const match = strToParse.match(/(\d{2}[A-Z]{3}\d{2}|\d{6})(\d+(?:\.\d+)?)(CE|PE)$/);

      if (!match) return null;

      const strikeValue = parseFloat(match[2]);
      if (isNaN(strikeValue) || strikeValue < (spot - range) || strikeValue > (spot + range)) {
        return null;
      }
      matchStrikeCount++;

      const parsedDate = parseExpiryFromToken(match[1]);

      return { 
        ...r, 
        strike: strikeValue, 
        type: match[3], 
        dateObj: parsedDate 
      };
    }).filter(Boolean);

    console.log(`📊 [Option Chain Filter] Matched Symbol Name: ${matchSymbolCount} | Matched Strike Range: ${matchStrikeCount}`);

    const futureRows = processed
      .filter(r => r.dateObj.getTime() >= startOfToday.getTime())
      .sort((a, b) => a.dateObj - b.dateObj);

    if (!futureRows.length) {
      console.warn(`⚠️ [Option Chain] 0 contracts remained after expiry filtering. StartOfToday: ${startOfToday.toISOString()}`);
      console.log("──────────────────────────────────────────────────");
      return res.json([]);
    }

    const uniqueTimestamps = [...new Set(futureRows.map(r => r.dateObj.getTime()))].slice(0, 3);
    const finalData = futureRows.filter(r => uniqueTimestamps.includes(r.dateObj.getTime()));

    console.log(`✅ [Option Chain Success] Returning ${finalData.length} options contracts across ${uniqueTimestamps.length} expiries.`);
    console.log("──────────────────────────────────────────────────");

    res.json(finalData);
  } catch (err) { 
    console.error("❌ [Option Chain Error]:", err.message);
    console.log("──────────────────────────────────────────────────");
    res.status(500).json({ error: err.message }); 
  }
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

app.post("/api/modify-order", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    const orderData = req.body; 
    const result = await modifyOrder(orderData, session);
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post("/api/cancel-order", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    const { orderId } = req.body; 
    const result = await cancelOrder(orderId, session);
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

app.post("/api/batch-ltp", async (req, res) => {
  try {
    const { items = [] } = req.body;
    const session = getSessionFromReq(req);
    const headers = sessionHeadersOrThrow(session);

    if (!Array.isArray(items) || items.length === 0) {
      return res.json({ success: true, prices: {} });
    }

    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");
    const prices = {};

    // Chunk into blocks of 40 (Kotak allows up to 50)
    const chunkSize = 40;
    const chunks = [];
    for (let i = 0; i < items.length; i += chunkSize) {
      chunks.push(items.slice(i, i + chunkSize));
    }

    await Promise.all(
      chunks.map(async (chunk) => {
        try {
          const queryParts = chunk.map((it) => {
            const sym = typeof it === "string" ? it : it.pSymbol;
            const exch = (typeof it === "object" && it.exchSeg) ? it.exchSeg : "nse_fo";
            return `${exch}|${sym}`;
          });

          const queryString = queryParts.join(",");
          const fullUrl = `${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${queryString}/ltp`;
          const response = await axios.get(fullUrl, { headers, timeout: 6000 });
          const list = Array.isArray(response.data) ? response.data : (response.data?.data || []);

          list.forEach((q) => {
            const token = q.exchange_token || q.pSymbol || q.token;
            const price = parseFloat(q.ltp || q.lastPrice || 0);
            if (token) {
              prices[token] = price;
            }
          });
        } catch (err) {
          console.warn("⚠️ [Batch LTP Chunk Error]:", err.response?.data || err.message);
        }
      })
    );

    res.json({ success: true, prices });
  } catch (err) {
    console.error("❌ [Batch LTP Route Error]:", err.message);
    res.status(500).json({ error: err.message });
  }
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
