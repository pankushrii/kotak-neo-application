// api/kotakClient.js

const axios = require("axios");
const { HttpsProxyAgent } = require("https-proxy-agent");
const { apiConfigs } = require("./kotakConfig");
const { setSession } = require("./sessionStore");

// ---------- SEBI MANDATE PROXY CONFIGURATION WITH AUTH ----------
const PROXY_URL = process.env.PROXY_URL || "http://mykotakuser:superpowers@2047@140.245.254.194:7378";

// Helper to safely parse proxy URL with Basic Auth credentials
function createFreshProxyAgent() {
  const parsedProxyUrl = new URL(PROXY_URL);

  return new HttpsProxyAgent(parsedProxyUrl.href, {
    keepAlive: false,
    timeout: 7000 // 7s strict timeout
  });
}

// Global agent for standard login/queries
const globalProxyAgent = createFreshProxyAgent();
const globalProxyConfig = {
  httpsAgent: globalProxyAgent,
  httpAgent: globalProxyAgent,
  proxy: false
};
// -----------------------------------------------------------------

// Fixed login base
const FIXED_LOGIN_BASE = "https://mis.kotaksecurities.com";
const TOTP_LOGIN_URL = `${FIXED_LOGIN_BASE}/login/1.0/tradeApiLogin`;
const MPIN_VALIDATE_URL = `${FIXED_LOGIN_BASE}/login/1.0/tradeApiValidate`;

function accessHeaders(accountId) {
  const config = apiConfigs[String(accountId)];
  if (!config) throw new Error(`Invalid Account Configuration for ID: ${accountId}`);
  
  const token = config.authorization || config.accessToken;
  const finKey = config.neoFinKey || "neotradeapi";

  if (!token) throw new Error(`Missing authorization token in config for account ${accountId}`);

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

    console.log(`📤 [Kotak Client] Sending Login for UCC: ${config.ucc} via Authenticated Proxy`);

    const res = await axios.post(TOTP_LOGIN_URL, payload, { 
      headers: accessHeaders(accountId),
      ...globalProxyConfig 
    });
    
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
    const res = await axios.post(MPIN_VALIDATE_URL, payload, { 
      headers,
      ...globalProxyConfig 
    });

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

function sessionHeaders(session) {
  const token = session?.sessionToken;
  const sid = session?.sessionSid;

  if (!token) throw new Error("No session. Login first.");

  return {
    "Content-Type": "application/json",
    "Accept": "application/json",
    "neo-fin-key": "neotradeapi",
    Auth: token,
    ...(sid && sid !== "none" && { sid })
  };
}

function baseUrlOrThrow(session) {
  if (!session || !session.baseUrl) throw new Error("No baseUrl. Login first.");
  return session.baseUrl;
}

// ---------- Trading APIs ----------

async function placeOrder(uiPayload, session, retries = 1) {
  console.log(`🚀 [Kotak Client Authenticated Proxy]: Placing ${uiPayload.trading_symbol}...`);

  const baseUrl = baseUrlOrThrow(session);
  const url = `${baseUrl}/quick/order/rule/ms/place`;

  const isBseOption = uiPayload.trading_symbol.includes("SENSEX") || uiPayload.trading_symbol.includes("BSX");
  const isNseOption = uiPayload.trading_symbol.endsWith("CE") || uiPayload.trading_symbol.endsWith("PE");

  const jData = {
    am: 'NO', 
    dq: '0',  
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
  
  const formBody = new URLSearchParams({ jData: JSON.stringify(jData) }).toString();

  const headers_const = {
    "Content-Type": "application/x-www-form-urlencoded",
    "Accept": "application/json",
    "neo-fin-key": "neotradeapi",
    "Auth": session.sessionToken,
    "Sid": session.sessionSid || ""
  };

  const freshAgent = createFreshProxyAgent();

  try {
    const res = await axios.post(url, formBody, { 
      headers: headers_const,
      httpsAgent: freshAgent,
      httpAgent: freshAgent,
      proxy: false,
      timeout: 7000
    });
    return res.data;
  } catch (err) {
    const isTimeout = err.code === "ETIMEDOUT" || err.code === "ECONNABORTED" || err.message.includes("timeout");

    if (isTimeout && retries > 0) {
      console.warn(`⚠️ [Proxy Timeout] Retrying ${uiPayload.trading_symbol} immediately...`);
      return placeOrder(uiPayload, session, retries - 1);
    }

    console.error("❌ [Kotak Rejection]:", JSON.stringify(err.response?.data || err.message));
    throw err;
  }
}



async function modifyOrder(uiPayload, session, retries = 1) {
  console.log(`🚀 [Kotak Client Authenticated Proxy]: Modifying Order ID ${uiPayload.orderId}...`);

  const baseUrl = baseUrlOrThrow(session);
  // Correct Kotak Neo endpoint for order modifications
  const url = `${baseUrl}/orders/2.0/orders/modify`;

  const isBseOption = uiPayload.trading_symbol?.includes("SENSEX") || uiPayload.trading_symbol?.includes("BSX");
  const isNseOption = uiPayload.trading_symbol?.endsWith("CE") || uiPayload.trading_symbol?.endsWith("PE");

  const jData = {
    am: "NO",
    dq: "0",
    es: isBseOption ? "bse_fo" : (isNseOption ? "nse_fo" : "nse_cm"),
    mp: "0",
    on: String(uiPayload.orderId),
    pc: uiPayload.product || "NRML",
    pf: "N",
    pr: uiPayload.priceType === "MKT" ? "0" : String(uiPayload.price),
    pt: uiPayload.priceType === "MKT" ? "MKT" : "L",
    qt: String(uiPayload.quantity),
    rt: "DAY",
    tp: "0"
  };

  const formBody = new URLSearchParams({ jData: JSON.stringify(jData) }).toString();

  const headers_const = {
    "Content-Type": "application/x-www-form-urlencoded",
    "Accept": "application/json",
    "neo-fin-key": "neotradeapi",
    "Auth": session.sessionToken,
    "Sid": session.sessionSid || ""
  };

  const freshAgent = createFreshProxyAgent();

  try {
    const res = await axios.post(url, formBody, {
      headers: headers_const,
      httpsAgent: freshAgent,
      httpAgent: freshAgent,
      proxy: false,
      timeout: 7000
    });
    return res.data;
  } catch (err) {
    const isTimeout = err.code === "ETIMEDOUT" || err.code === "ECONNABORTED" || err.message.includes("timeout");

    if (isTimeout && retries > 0) {
      console.warn(`⚠️ [Proxy Timeout] Retrying modify order ${uiPayload.orderId}...`);
      return modifyOrder(uiPayload, session, retries - 1);
    }

    console.error("❌ [Kotak Modify Rejection]:", JSON.stringify(err.response?.data || err.message));
    throw err;
  }
}

async function cancelOrder(orderId, session, retries = 1) {
  console.log(`🚀 [Kotak Client Authenticated Proxy]: Cancelling Order ID ${orderId}...`);

  const baseUrl = baseUrlOrThrow(session);
  // Correct Kotak Neo endpoint for order cancellation
  const url = `${baseUrl}/orders/2.0/orders/cancel`;

  const jData = {
    on: String(orderId),
    am: "NO"
  };

  const formBody = new URLSearchParams({ jData: JSON.stringify(jData) }).toString();

  const headers_const = {
    "Content-Type": "application/x-www-form-urlencoded",
    "Accept": "application/json",
    "neo-fin-key": "neotradeapi",
    "Auth": session.sessionToken,
    "Sid": session.sessionSid || ""
  };

  const freshAgent = createFreshProxyAgent();

  try {
    const res = await axios.post(url, formBody, {
      headers: headers_const,
      httpsAgent: freshAgent,
      httpAgent: freshAgent,
      proxy: false,
      timeout: 7000
    });
    return res.data;
  } catch (err) {
    const isTimeout = err.code === "ETIMEDOUT" || err.code === "ECONNABORTED" || err.message.includes("timeout");

    if (isTimeout && retries > 0) {
      console.warn(`⚠️ [Proxy Timeout] Retrying cancel order ${orderId}...`);
      return cancelOrder(orderId, session, retries - 1);
    }

    console.error("❌ [Kotak Cancel Rejection]:", JSON.stringify(err.response?.data || err.message));
    throw err;
  }
}

async function getOrders(session) {
  const baseUrl = baseUrlOrThrow(session);
  const url = `${baseUrl}/quick/user/orders`;
  const res = await axios.get(url, { 
    headers: sessionHeaders(session),
    ...globalProxyConfig
  });
  return res.data;
}

async function getPositions(session) {
  const baseUrl = baseUrlOrThrow(session);
  const url = `${baseUrl}/quick/user/positions`;
  const res = await axios.get(url, { 
    headers: sessionHeaders(session),
    ...globalProxyConfig
  });
  return res.data;
}

async function searchScrip({ exchange_segment = "nse_cm", symbol }) {
  const baseUrl = baseUrlOrThrow();
  const url = `${baseUrl}/scrip/1.0/masterscrip/file-paths`;
  const payload = { exchange_segment, symbol, expiry: "", option_type: "", strike_price: "" };

  try {
    const res = await axios.post(url, payload, { 
      headers: sessionHeaders(),
      ...globalProxyConfig
    });
    return res.data;
  } catch (err) {
    throw err;
  }
}

module.exports = {
  loginWithTotp,
  placeOrder,
  modifyOrder,
  cancelOrder,
  getOrders,
  getPositions,
  searchScrip
};
