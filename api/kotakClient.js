// api/kotakClient.js

const axios = require("axios");
const { HttpsProxyAgent } = require("https-proxy-agent"); // Added for SEBI Compliance
const { apiConfigs } = require("./kotakConfig");
const { setSession, getSession } = require("./sessionStore");

// ---------- SEBI MANDATE PROXY CONFIGURATION ----------
// Pull the string from Vercel environment variables, or fallback to your verified Oracle Static IP
const PROXY_URL = process.env.PROXY_URL || "http://140.245.254.194:8080";
const proxyAgent = new HttpsProxyAgent(PROXY_URL);

// Apply proxy settings natively to Axios instances globally or via default configs
axios.defaults.httpsAgent = proxyAgent;
axios.defaults.httpAgent = proxyAgent;
axios.defaults.proxy = false; // Disables Axios built-in proxy engine to enforce the custom agent
// ------------------------------------------------------

// From migration guide: fixed login base
const FIXED_LOGIN_BASE = "https://kotaksecurities.com";
const TOTP_LOGIN_URL = `${FIXED_LOGIN_BASE}/login/1.0/tradeApiLogin`;
const MPIN_VALIDATE_URL = `${FIXED_LOGIN_BASE}/login/1.0/tradeApiValidate`;

// Access-token headers (short token from Neo dashboard)
function accessHeaders() {
  return {
    "Content-Type": "application/json", 
    "Accept": "application/json",
    // v2: plain token (no Bearer) in Authorization for access token
    Authorization: apiConfigs.accessToken,
    "neo-fin-key": apiConfigs.neoFinKey
  };
}

function accessHeaders(accountId) {
  // 1. Force accountId to be a string just to be safe
  const config = apiConfigs[String(accountId)];
  
  if (!config) {
    throw new Error(`Invalid Account Configuration for ID: ${accountId}`);
  }
  
  // 2. Support BOTH the old name (accessToken) and new name (authorization)
  const token = config.authorization || config.accessToken;
  const finKey = config.neoFinKey || "neotradeapi"; // Safe fallback

  if (!token) {
    throw new Error(`Missing authorization token in config for account ${accountId}`);
  }

  // 3. Return exact header names Kotak expects
  return {
    "Content-Type": "application/json", 
    "Accept": "application/json",
    "Authorization": token,
    "neo-fin-key": finKey
  };
}

// Step 1: Login using configured UCC and Mobile
async function totpLogin(accountId, mpin, totp) {
   try {
  const config = apiConfigs[accountId];
  
  const payload = {
    ucc: config.ucc,
    mobileNumber: config.mobileNumber,
    totp: String(totp)
  };

  console.log(`📤 [Kotak Client] Sending Login for UCC: ${config.ucc}`);

    const res = await axios.post(TOTP_LOGIN_URL, payload, { headers: accessHeaders(accountId) });
    
    const preAuthToken = res?.data?.data?.token || res?.data?.data?.Token || res?.data?.token;
    const preAuthSid = res?.data?.data?.sid || res?.data?.data?.Sid || res?.data?.sid;

    if (!preAuthToken) throw new Error("TOTP login succeeded but token was missing.");

    return { preAuthToken, preAuthSid };
  } catch (err) {
    if (err.response?.data?.error) {
      const errorMsg = Array.isArray(err.response.data.error) 
        ? err.response.data.error.map(e => e.message).join(", ") 
        : JSON.stringify(err.response.data.error);
      throw new Error(`Kotak API Error: ${errorMsg}`);
    }
    throw err;
  }
}

// Step 2: MPIN validate
async function mpinValidate({ preAuthToken, preAuthSid, mpin, accountId }) {
  const payload = { mpin: String(mpin) };
  const headers = { ...accessHeaders(accountId), Auth: preAuthToken };
  if (preAuthSid) headers.sid = preAuthSid;

  try {
    const res = await axios.post(MPIN_VALIDATE_URL, payload, { headers });

    const token = res?.data?.data?.token || res?.data?.token;
    const sid = res?.data?.data?.sid || res?.data?.sid;
    const baseUrl = res?.data?.data?.baseUrl || res?.data?.baseUrl;

    if (!token || !baseUrl) {
      console.warn("⚠️ Falling back to preAuth token.");
      return { token: preAuthToken, sid: preAuthSid, baseUrl: "https://kotaksecurities.com" }; 
    }
    
    setSession({ token, sid, baseUrl });
    return { token, sid, baseUrl };
  } catch (err) {
    if (err.response?.data) {
       const errMsg = err.response.data.message || err.response.data.error?.[0]?.message || "MPIN failed";
       throw new Error(`MPIN Error: ${errMsg}`);
    }
    throw err;
  }
}

// Public login function
async function loginWithTotp(accountId, mpin, totp) {
  const { preAuthToken, preAuthSid } = await totpLogin(accountId, mpin, totp);
  return mpinValidate({ preAuthToken, preAuthSid, mpin, accountId });
}

// Session-based headers for quick APIs
function sessionHeaders(session) {
  const token = session?.sessionToken;
  const sid = session?.sessionSid;

  if (!token) {
    throw new Error("No session. Login first.");
  }

  return {
    "Content-Type": "application/json",
    "Accept": "application/json",
    "neo-fin-key": "neotradeapi", // Fixed typo apiConfig fallback to safe string
    Auth: token,
    ...(sid && sid !== "none" && { sid })
  };
}

// Updated baseUrl to accept a session object
function baseUrlOrThrow(session) {
  if (!session || !session.baseUrl) {
    throw new Error("No baseUrl. Login first.");
  }
  return session.baseUrl;
}

// ---------- Trading APIs ----------

async function placeOrder(uiPayload, session) {

  console.log("🚀 [Kotak Client]: placeOrder called with session:", {
    baseUrl: session?.baseUrl,
    tokenLength: session?.sessionToken?.length || 0
  });

  const baseUrl = baseUrlOrThrow(session);
  const url = `${baseUrl}/quick/order/rule/ms/place`;

  // Map UI payload to exact Kotak V2 requirements
  const isBseOption = uiPayload.trading_symbol.includes("SENSEX") || uiPayload.trading_symbol.includes("BSX");
  const isNseOption = uiPayload.trading_symbol.endsWith("CE") || uiPayload.trading_symbol.endsWith("PE");

  const jData = {
    am: 'NO', 
    dq: '0',  
    // Dynamically route SENSEX to BSE, other options to NSE, and stocks to NSE Cash
    es: isBseOption ? "bse_fo" : (isNseOption ? "nse_fo" : "nse_cm"),
    mp: '0',  
    pc: uiPayload.product || 'NRML', 
    pf: 'N',
    pr: uiPayload.priceType === "MKT" ? "0" : String(uiPayload.price), 
    pt: uiPayload.priceType === "MKT" ? "MKT" : "L", 
    qt: String(uiPayload.quantity), 
    rt: 'DAY', 
    tp: '0',   
    ts: uiPayload.trading_symbol,
    tt: uiPayload.side === "BUY" ? "B" : "S", 
  };
  
  // 2. Handle Bracket Order (BO) fields if necessary
  if (uiPayload.orderType === 'BO') {
    jData.sot = 'LIMIT';
    jData.slt = uiPayload.slt || 'Absolute';
    jData.slv = uiPayload.slv || '0';
    jData.sov = 'LIMIT';
    jData.tlt = uiPayload.tlt || 'N';
    jData.tsv = uiPayload.tsv || '0';
  }
  
  // 3. Form Encoding logic exactly like your working example
  const formBody = new URLSearchParams({
    jData: JSON.stringify(jData),
  }).toString();

  // --- LOGGING HEADERS ---
  const headers_const = {
    "Content-Type": "application/x-www-form-urlencoded",
    "Accept": "application/json",
    "neo-fin-key": "neotradeapi",
    "Auth": session.sessionToken,
    "Sid": session.sessionSid || ""
  };

  console.log("📤 [OUTGOING HEADERS]:", JSON.stringify(headers_const, null, 2));
  console.log("📦 [OUTGOING BODY]:", formBody);
  console.log("🚀 [Kotak Client]: Sending jData:", JSON.stringify(jData));
  console.log('🚀 [Kotak Client] Sending formBody:', formBody);

  try {
    const res = await axios.post(url, formBody, { 
      headers: headers_const
    });
    return res.data;
  } catch (err) {
    console.error("❌ [Kotak Rejection]:", JSON.stringify(err.response?.data || err.message));
    throw err;
  }
}

async function getOrders(session) {
  const baseUrl = baseUrlOrThrow(session);
  const url = `${baseUrl}/quick/user/orders`; // v2 endpoint
  const res = await axios.get(url, { headers: sessionHeaders(session) });
  return res.data;
}

async function getPositions(session) {
  console.log("getPositions inside KotakCLient");
  const baseUrl = baseUrlOrThrow(session);
  const url = `${baseUrl}/quick/user/positions`; // v2 endpoint
  const res = await axios.get(url, { headers: sessionHeaders(session) }); // Added session tracking here
  return res.data;
}

// ---------- Scrip Search (for autosuggest) ----------

async function searchScrip({ exchange_segment = "nse_cm", symbol }) {
  console.log("🔍 searchScrip called with:", { exchange_segment, symbol });

  const baseUrl = baseUrlOrThrow();
  console.log("📍 baseUrl from session:", baseUrl);

  const url = `${baseUrl}/scrip/1.0/masterscrip/file-paths`;
  console.log("🌐 Full search URL:", url);

  const payload = {
    exchange_segment,
    symbol,
    expiry: "",
    option_type: "",
    strike_price: ""
  };
  console.log("📤 Request payload:", payload);

  const headers = sessionHeaders();
  console.log("📤 Request headers:", {
    Auth: headers.Auth ? "present" : "missing",
    "neo-fin-key": headers["neo-fin-key"],
    sid: headers.sid ? "present" : "missing"
  });

  try {
    console.log("🚀 Sending POST to Kotak...");
    const res = await axios.post(url, payload, { headers });
    console.log("✅ Kotak response status:", res.status);
    console.log("📥 Kotak response data keys:", Object.keys(res.data || {}));
    return res.data;
  } catch (err) {
    console.error("❌ Kotak error status:", err.response?.status);
    console.error("❌ Kotak error data:", JSON.stringify(err.response?.data || err.message));
    console.error("❌ Full error:", err.message);
    throw err;
  }
}

module.exports = {
  loginWithTotp,
  placeOrder,
  getOrders,
  getPositions,
  searchScrip
};
