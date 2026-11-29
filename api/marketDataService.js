// api/marketDataService.js
const { directClient, coalesce } = require("./httpClient");
const { apiConfigs } = require("./kotakConfig");

function getAuthHeaders(session) {
  const config = apiConfigs[session?.accountId] || apiConfigs["1"];
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    "neo-fin-key": config.neoFinKey || "neotradeapi",
    Authorization: config.authorization,
    ...(session?.sessionToken ? { Auth: session.sessionToken } : {}),
    ...(session?.sessionSid && session.sessionSid !== "none" ? { sid: session.sessionSid } : {}),
  };
}

function getBaseUrl(session) {
  return (session?.baseUrl || "https://e21.kotaksecurities.com").replace(/\/$/, "");
}

function getExchangeForUnderlying(symbol) {
  const s = String(symbol || "NIFTY").toUpperCase();
  return s === "SENSEX" || s === "BSX" ? "bse_fo" : "nse_fo";
}

function parseTickerItem(item) {
  const ltp = parseFloat(item?.ltp || item?.lastPrice || 0);
  const prevClose = parseFloat(item?.ohlc?.close || 0);
  let change = parseFloat(item?.change || 0);
  let perChange = parseFloat(item?.per_change || 0);

  if (change === 0 && prevClose > 0 && ltp > 0) {
    change = ltp - prevClose;
    perChange = (change / prevClose) * 100;
  }

  return {
    ltp,
    change,
    perChange,
    open: parseFloat(item?.ohlc?.open || 0),
    high: parseFloat(item?.ohlc?.high || 0),
    low: parseFloat(item?.ohlc?.low || 0),
    close: prevClose,
  };
}

/**
 * Fetch NIFTY 50, BANKNIFTY, and SENSEX in a single batched Kotak Quotes call.
 */
async function getTickerSnapshot(session) {
  const baseUrl = getBaseUrl(session);
  const headers = getAuthHeaders(session);

  return coalesce("ticker:all", 1500, async () => {
    const query = [
      "nse_cm|Nifty 50",
      "nse_cm|Nifty Bank",
      "bse_cm|SENSEX",
    ]
      .map((s) => encodeURIComponent(s))
      .join(",");

    const url = `${baseUrl}/script-details/1.0/quotes/neosymbol/${query}/all`;
    const res = await directClient.get(url, { headers });
    const list = Array.isArray(res.data) ? res.data : res.data?.data || [];

    const out = { NIFTY: null, BANKNIFTY: null, SENSEX: null, ts: Date.now() };
    list.forEach((item) => {
      const tok = String(item?.exchange_token || "").toLowerCase();
      if (tok.includes("nifty 50")) out.NIFTY = parseTickerItem(item);
      else if (tok.includes("nifty bank")) out.BANKNIFTY = parseTickerItem(item);
      else if (tok.includes("sensex")) out.SENSEX = parseTickerItem(item);
    });

    return out;
  });
}

/**
 * Fetch available expiry dates via Kotak Native Expiries API (cached 10 min).
 */
async function getExpiries(symbol, session) {
  const cleanSymbol = String(symbol || "NIFTY").toUpperCase();
  const exchange = getExchangeForUnderlying(cleanSymbol);
  const baseUrl = getBaseUrl(session);
  const headers = getAuthHeaders(session);

  return coalesce(`expiries:${cleanSymbol}`, 10 * 60 * 1000, async () => {
    const url = `${baseUrl}/market-data/1.0/watchlist/expiries?underlying=${encodeURIComponent(
      cleanSymbol
    )}&exchange=${exchange}`;
    const res = await directClient.get(url, { headers });
    const expiries = res.data?.expiries || res.data?.data?.expiries || [];
    return expiries;
  });
}

function normalizeOptionLeg(leg, exSegFallback) {
  if (!leg || !leg.inst) return null;
  const neoSym = String(leg.inst.neoSymbol || "");
  const parts = neoSym.split("|");
  const exchSeg = parts[0] || exSegFallback;
  const pSymbol = parts[1] || leg.inst.symbol;

  const ltp = parseFloat(leg.quote?.ltp || 0);
  const prevClose = parseFloat(leg.quote?.pc || leg.quote?.prevClose || 0);
  const chgPct = prevClose > 0 && ltp > 0 ? ((ltp - prevClose) / prevClose) * 100 : 0;

  return {
    trdSymbol: leg.inst.symbol,
    pSymbol,
    exchSeg,
    strike: parseFloat(leg.inst.strkPrc || leg.inst.strikePrice || 0),
    type: leg.inst.optType || leg.inst.optionType,
    expiry: leg.inst.exp,
    moneyness: String(leg.inst.moneyness || "").toLowerCase(),
    ltp,
    prevClose,
    chgPct,
    oi: Number(leg.oi?.cur || leg.openInterest?.current || 0),
    oiChgPct: parseFloat(leg.oi?.chgPct || leg.openInterest?.changePct || 0),
  };
}

/**
 * Fetch Option Chain + Expiries natively in 1 fast call (no 10MB CSV download!).
 */
async function getNativeOptionChain({ symbol = "NIFTY", expiry = "", count = 40, session }) {
  const cleanSymbol = String(symbol).toUpperCase();
  const exchange = getExchangeForUnderlying(cleanSymbol);
  const baseUrl = getBaseUrl(session);
  const headers = getAuthHeaders(session);
  const cacheKey = `oc:${cleanSymbol}:${expiry || "nearest"}:${count}`;

  return coalesce(cacheKey, 1500, async () => {
    let ocUrl = `${baseUrl}/market-data/1.0/watchlist/option-chain?exchange=${exchange}&underlying=${encodeURIComponent(
      cleanSymbol
    )}&count=${count}`;
    if (expiry) {
      ocUrl += `&expiry=${encodeURIComponent(expiry)}`;
    }

    const [ocRes, expiriesList] = await Promise.all([
      directClient.get(ocUrl, { headers }),
      getExpiries(cleanSymbol, session).catch(() => []),
    ]);

    const payload = ocRes.data?.data || ocRes.data || {};
    const common = payload.common_data || {};
    const calls = Array.isArray(payload.call) ? payload.call : [];
    const puts = Array.isArray(payload.put) ? payload.put : [];

    const strikeMap = new Map();
    for (const c of calls) {
      const norm = normalizeOptionLeg(c, exchange);
      if (!norm) continue;
      if (!strikeMap.has(norm.strike)) {
        strikeMap.set(norm.strike, { strike: norm.strike, isAtm: norm.moneyness === "atm", CE: null, PE: null });
      }
      const entry = strikeMap.get(norm.strike);
      entry.CE = norm;
      if (norm.moneyness === "atm") entry.isAtm = true;
    }

    for (const p of puts) {
      const norm = normalizeOptionLeg(p, exchange);
      if (!norm) continue;
      if (!strikeMap.has(norm.strike)) {
        strikeMap.set(norm.strike, { strike: norm.strike, isAtm: norm.moneyness === "atm", CE: null, PE: null });
      }
      const entry = strikeMap.get(norm.strike);
      entry.PE = norm;
      if (norm.moneyness === "atm") entry.isAtm = true;
    }

    const rows = Array.from(strikeMap.values()).sort((a, b) => a.strike - b.strike);
    const upcomingExpiries = (expiriesList || []).slice(0, 6);

    return {
      symbol: cleanSymbol,
      exchange,
      mktLot: parseInt(common.mktLot || (cleanSymbol === "NIFTY" ? 65 : cleanSymbol === "SENSEX" ? 20 : 30), 10),
      activeExpiry: common.expiryDt || upcomingExpiries[0] || "",
      expiries: upcomingExpiries,
      rows,
      ts: Date.now(),
    };
  });
}

/**
 * Batch LTP quotes (up to 50 instruments per Kotak request, with fallback on 400).
 */
async function getBatchLtp(items, session) {
  if (!Array.isArray(items) || items.length === 0) return {};

  const validItems = items
    .map((it) => {
      const pSymbol = String(typeof it === "string" ? it : it?.pSymbol || "").trim();
      const exchSeg = String((typeof it === "object" && it?.exchSeg) ? it.exchSeg : "nse_fo").trim();
      return { pSymbol, exchSeg };
    })
    .filter((it) => it.pSymbol && it.pSymbol !== "undefined" && it.pSymbol !== "null");

  if (validItems.length === 0) return {};

  const baseUrl = getBaseUrl(session);
  const headers = getAuthHeaders(session);
  const prices = {};

  const fetchChunk = async (chunk) => {
    const query = chunk.map((it) => `${it.exchSeg}|${encodeURIComponent(it.pSymbol)}`).join(",");
    const url = `${baseUrl}/script-details/1.0/quotes/neosymbol/${query}/ltp`;
    const res = await directClient.get(url, { headers });
    const list = Array.isArray(res.data) ? res.data : res.data?.data || [];
    list.forEach((q) => {
      const token = q.exchange_token || q.pSymbol || q.token;
      const ltp = parseFloat(q.ltp || q.lastPrice || 0);
      if (token) prices[token] = ltp;
    });
  };

  const chunkSize = 50;
  const chunks = [];
  for (let i = 0; i < validItems.length; i += chunkSize) {
    chunks.push(validItems.slice(i, i + chunkSize));
  }

  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        await fetchChunk(chunk);
      } catch (err) {
        // If batch fails (e.g. one invalid/expired token in chunk -> 400), fall back individually
        if (chunk.length > 1) {
          await Promise.allSettled(chunk.map((single) => fetchChunk([single])));
        } else {
          console.warn("⚠️ [Batch LTP Item Error]:", chunk[0], err.response?.data || err.message);
        }
      }
    })
  );

  return prices;
}

module.exports = {
  getTickerSnapshot,
  getExpiries,
  getNativeOptionChain,
  getBatchLtp,
  getAuthHeaders,
  getBaseUrl,
};
