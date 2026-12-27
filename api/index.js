const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");

const { apiConfigs } = require("./kotakConfig");
const { directClient } = require("./httpClient");
const {
  loginWithTotp,
  placeOrder,
  modifyOrder,
  cancelOrder,
} = require("./kotakClient");
const {
  getTickerSnapshot,
  getExpiries,
  getNativeOptionChain,
  getBatchLtp,
  getAuthHeaders,
  getBaseUrl,
} = require("./marketDataService");
const {
  getAlertsState,
  syncAlertsState,
  evaluateAlertsAgainstTicker,
  sendNtfyPush,
} = require("./alertService");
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
    accountId: req.cookies.accountId || "1",
  };
}

function sendApiError(res, err, fallbackStatus = 500) {
  const status = err.statusCode || err.response?.status || fallbackStatus;
  const data = err.kotakData || err.response?.data;
  const message =
    data?.errMsg ||
    data?.emsg ||
    data?.message ||
    (Array.isArray(data?.error) ? data.error.map((e) => e.message || e).join(", ") : null) ||
    err.message ||
    "Unexpected server error";

  return res.status(status).json({
    error: message,
    code: data?.stCode || status,
    details: data || null,
  });
}

function extractNameFromJwt(token) {
  try {
    if (!token || !token.includes(".")) return "";
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64").toString("utf8"));
    return payload.greetingName || payload.name || payload.clientName || payload.firstName || "";
  } catch {
    return "";
  }
}

// Mount Algo Routes
app.use("/api/algo", algoRoutes);

// ============================================================================
// AUTHENTICATION ROUTES
// ============================================================================
app.get("/api/auth/accounts", (req, res) => {
  try {
    const accounts = Object.keys(apiConfigs).map((key) => {
      const mobile = apiConfigs[key].mobileNumber;
      return {
        id: key,
        name: apiConfigs[key].name || apiConfigs[key].ucc,
        ucc: apiConfigs[key].ucc,
        maskedMobile: `${mobile.substring(0, 5)}****${mobile.substring(mobile.length - 2)}`,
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
    if (!accountId || !mpin || !totp) {
      return res.status(400).json({ error: "Account, MPIN, and TOTP are required." });
    }

    const data = await loginWithTotp(accountId, mpin, totp);

    const opt = { httpOnly: true, secure: true, sameSite: "none", maxAge: 24 * 60 * 60 * 1000 };
    res.cookie("sessionToken", data.token || data.sessionToken, opt);
    res.cookie("baseUrl", data.baseUrl, opt);
    res.cookie("sessionSid", data.sid || "none", opt);
    res.cookie("accountId", accountId, opt);
    if (data.greetingName) {
      res.cookie("userName", data.greetingName, opt);
    }

    res.json({ success: true });
  } catch (err) {
    return sendApiError(res, err, 401);
  }
});

app.post("/api/auth/logout", (req, res) => {
  const opt = { httpOnly: true, secure: true, sameSite: "none", path: "/" };
  res.clearCookie("sessionToken", opt);
  res.clearCookie("baseUrl", opt);
  res.clearCookie("sessionSid", opt);
  res.clearCookie("accountId", opt);
  res.clearCookie("userName", opt);
  res.json({ success: true });
});

app.get("/api/auth/session", (req, res) => {
  const s = getSessionFromReq(req);
  const cfg = apiConfigs[s.accountId] || apiConfigs["1"];
  const userName = cfg?.name || req.cookies.userName || extractNameFromJwt(s.sessionToken) || cfg?.ucc || s.accountId;
  res.json({
    hasSession: !!(s.sessionToken && s.baseUrl),
    accountId: s.accountId,
    ucc: cfg?.ucc || s.accountId,
    userName,
  });
});

// ============================================================================
// REAL-TIME MARKET DATA ROUTES (Native Kotak v2 APIs + Keep-Alive + Coalescing)
// ============================================================================

// Live 3-Index Ticker (NIFTY, BANKNIFTY, SENSEX) in 1 single Kotak call
app.get("/api/market/ticker", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    const ticker = await getTickerSnapshot(session);
    const triggeredAlerts = evaluateAlertsAgainstTicker(ticker);
    res.json({ ...ticker, triggeredAlerts });
  } catch (err) {
    return sendApiError(res, err, 500);
  }
});

// ============================================================================
// PRICE ALERTS & NOTIFICATION SERVICE
// ============================================================================
app.get("/api/alerts", (req, res) => {
  res.json(getAlertsState());
});

app.post("/api/alerts/sync", (req, res) => {
  const { alerts, ntfyTopic } = req.body || {};
  const state = syncAlertsState({ alerts, ntfyTopic });
  res.json({ success: true, ...state });
});

app.post("/api/alerts/test-push", async (req, res) => {
  const { topic } = req.body || {};
  const result = await sendNtfyPush({
    topic,
    title: "Neo Trader Test Alert",
    message: "Notifications are active for NIFTY, BANKNIFTY & SENSEX!",
  });
  res.json(result);
});

// Native Expiries List
app.get("/api/market/expiries", async (req, res) => {
  try {
    const { symbol = "NIFTY" } = req.query;
    const session = getSessionFromReq(req);
    const expiries = await getExpiries(symbol, session);
    res.json({ symbol: symbol.toUpperCase(), expiries });
  } catch (err) {
    return sendApiError(res, err, 500);
  }
});

// Native Option Chain (Strikes + Live LTP + OI + Expiries in 1 fast call)
app.get("/api/market/option-chain", async (req, res) => {
  try {
    const { symbol = "NIFTY", expiry = "", count = 40 } = req.query;
    const session = getSessionFromReq(req);
    const data = await getNativeOptionChain({
      symbol,
      expiry,
      count: Math.min(80, Math.max(20, parseInt(count, 10) || 40)),
      session,
    });
    res.json(data);
  } catch (err) {
    return sendApiError(res, err, 500);
  }
});

// Server-Sent Events (SSE) Real-Time Stream for Ticker + Active Option Chain
app.get("/api/stream/market", async (req, res) => {
  const { symbol = "NIFTY", expiry = "", count = 40 } = req.query;
  const session = getSessionFromReq(req);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  let closed = false;
  req.on("close", () => {
    closed = true;
  });

  const pushUpdate = async () => {
    if (closed) return;
    try {
      const [ticker, optionChain] = await Promise.all([
        getTickerSnapshot(session),
        getNativeOptionChain({ symbol, expiry, count: parseInt(count, 10) || 40, session }),
      ]);
      if (!closed) {
        res.write(`data: ${JSON.stringify({ ticker, optionChain })}\n\n`);
      }
    } catch (err) {
      if (!closed) {
        res.write(`event: error\ndata: ${JSON.stringify({ error: err.message })}\n\n`);
      }
    }
  };

  await pushUpdate();
  const timer = setInterval(pushUpdate, 2000);
  req.on("close", () => clearInterval(timer));
});

// Single / Batch LTP Quote Endpoints
app.get("/api/get-ltp", async (req, res) => {
  try {
    const { pSymbol, exchange = "nse_fo" } = req.query;
    if (!pSymbol) return res.status(400).json({ error: "pSymbol query parameter is required" });

    const session = getSessionFromReq(req);
    const headers = getAuthHeaders(session);
    const baseUrl = getBaseUrl(session);
    const url = `${baseUrl}/script-details/1.0/quotes/neosymbol/${exchange}|${pSymbol}/ltp`;
    const response = await directClient.get(url, { headers });
    res.json(response.data);
  } catch (err) {
    return sendApiError(res, err, 500);
  }
});

app.post("/api/batch-ltp", async (req, res) => {
  try {
    const { items = [] } = req.body;
    const session = getSessionFromReq(req);
    const prices = await getBatchLtp(items, session);
    res.json({ success: true, prices });
  } catch (err) {
    return sendApiError(res, err, 500);
  }
});

// ============================================================================
// ORDER EXECUTION & PORTFOLIO ROUTES
// ============================================================================
app.post("/api/place-order", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    const result = await placeOrder(req.body, session);
    res.json(result);
  } catch (err) {
    return sendApiError(res, err, 500);
  }
});

app.post("/api/modify-order", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    const result = await modifyOrder(req.body, session);
    res.json(result);
  } catch (err) {
    return sendApiError(res, err, 500);
  }
});

app.post("/api/cancel-order", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    const result = await cancelOrder(req.body.orderId, session);
    res.json(result);
  } catch (err) {
    return sendApiError(res, err, 500);
  }
});

app.get("/api/positions", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    if (!session.sessionToken) return res.status(401).json({ error: "Unauthorized" });

    const config = apiConfigs[session.accountId] || apiConfigs["1"];
    const headers = {
      Accept: "application/json",
      Auth: session.sessionToken,
      Sid: session.sessionSid || "",
      "neo-fin-key": config.neoFinKey,
    };

    const url = `${getBaseUrl(session)}/quick/user/positions`;
    const response = await directClient.get(url, { headers });
    const positions =
      response.data?.data || response.data?.success || (Array.isArray(response.data) ? response.data : []);
    res.json(positions);
  } catch (err) {
    return sendApiError(res, err, 500);
  }
});

app.get("/api/orders", async (req, res) => {
  try {
    const session = getSessionFromReq(req);
    if (!session.sessionToken || !session.baseUrl) {
      return res.status(401).json({ error: "Unauthorized. Please login again." });
    }

    const config = apiConfigs[session.accountId] || apiConfigs["1"];
    const headers = {
      Accept: "application/json",
      Auth: session.sessionToken,
      Sid: session.sessionSid || "",
      "neo-fin-key": config.neoFinKey,
    };

    const url = `${getBaseUrl(session)}/quick/user/orders`;
    const response = await directClient.get(url, { headers });
    const orders =
      response.data?.data || response.data?.success || (Array.isArray(response.data) ? response.data : []);
    res.json(orders);
  } catch (err) {
    return sendApiError(res, err, 500);
  }
});

module.exports = app;
