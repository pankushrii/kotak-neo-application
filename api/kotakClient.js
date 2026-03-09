// api/kotakClient.js

const axios = require("axios");
const { apiConfig } = require("./kotakConfig");
const { setSession, getSession } = require("./sessionStore");

// From migration guide: fixed login base
const FIXED_LOGIN_BASE = "https://mis.kotaksecurities.com";
const TOTP_LOGIN_URL = `${FIXED_LOGIN_BASE}/login/1.0/tradeApiLogin`;
const MPIN_VALIDATE_URL = `${FIXED_LOGIN_BASE}/login/1.0/tradeApiValidate`;

// Access-token headers (short token from Neo dashboard)
function accessHeaders() {
  return {
    "Content-Type": "application/json", 
    "Accept": "application/json",
    // v2: plain token (no Bearer) in Authorization for access token
    Authorization: apiConfig.accessToken,
    "neo-fin-key": apiConfig.neoFinKey
  };
}

// api/kotakClient.js (Update these specific functions)

// Step 1: Login using mobile and mpin (which acts as the password)
// api/kotakClient.js

// Step 1: Login using UCC, Mobile, and TOTP
async function totpLogin(mobile, mpin, totp) {
  // Reverting to your exact original working payload structure!
  const payload = {
    ucc: apiConfig.ucc, // Pulled securely from your backend config
    mobileNumber: String(mobile),
    totp: String(totp)
  };

  console.log(`📤 [Kotak Client] Sending Login Payload:`, { 
    ucc: payload.ucc, 
    mobileNumber: payload.mobileNumber, 
    totp: "***" 
  });

  try {
    const res = await axios.post(TOTP_LOGIN_URL, payload, { headers: accessHeaders() });
    
    // Log the exact raw response to debug if tokens are missing
    console.log("📥 [Kotak Client] Raw Login Response:", JSON.stringify(res.data));
    
    const preAuthToken = res?.data?.data?.token || res?.data?.data?.Token || res?.data?.token;
    const preAuthSid = res?.data?.data?.sid || res?.data?.data?.Sid || res?.data?.sid;

    if (!preAuthToken) {
      throw new Error(`TOTP login succeeded but token was missing. Raw response: ${JSON.stringify(res.data)}`);
    }

    return { preAuthToken, preAuthSid };
  } catch (err) {
    if (err.response && err.response.data && err.response.data.error) {
      const kotakErrors = err.response.data.error;
      const errorMsg = Array.isArray(kotakErrors) 
        ? kotakErrors.map(e => e.message || JSON.stringify(e)).join(", ") 
        : JSON.stringify(kotakErrors);
        
      console.error(`❌ [Kotak API Rejection]:`, errorMsg);
      throw new Error(`Kotak API Error: ${errorMsg}`);
    }
    throw err;
  }
}
    
    throw err;
  }
}

// Step 2: MPIN validate (This step is sometimes skipped if step 1 returns a full session token, but we'll keep it for safety)
async function mpinValidate({ preAuthToken, preAuthSid, mpin }) {
  const payload = { mpin: String(mpin) };

  const headers = {
    ...accessHeaders(),
    Auth: preAuthToken
  };

  if (preAuthSid) headers.sid = preAuthSid;

  try {
    const res = await axios.post(MPIN_VALIDATE_URL, payload, { headers });

    const token = res?.data?.data?.token || res?.data?.token;
    const sid = res?.data?.data?.sid || res?.data?.sid;
    const baseUrl = res?.data?.data?.baseUrl || res?.data?.baseUrl;

    if (!token || !baseUrl) {
      // Sometimes Step 1 gives the final token directly. If Step 2 fails to return a new one, fallback to Step 1's data.
      console.warn("⚠️ MPIN validation didn't return a new token. Falling back to preAuth token.");
      return { token: preAuthToken, sid: preAuthSid, baseUrl: "https://gw-napi.kotaksecurities.com" }; // Fallback baseUrl if needed
    }
    
    console.log("✅ Setting Session:", { tokenLength: token.length, sid, baseUrl });
    setSession({ token, sid, baseUrl });

    return { token, sid, baseUrl };
  } catch (err) {
    if (err.response && err.response.data) {
       console.error("❌ [MPIN Validate Error]:", JSON.stringify(err.response.data));
       // If MPIN validation fails, throw the specific error back to the user
       const errMsg = err.response.data.message || err.response.data.error?.[0]?.message || "MPIN validation failed";
       throw new Error(`MPIN Error: ${errMsg}`);
    }
    throw err;
  }
}

// Public function for login from Express route
async function loginWithTotp(mobile, mpin, totp) {
  console.log(`🔐 [Kotak Client] Attempting login process...`);
  // Pass all three variables to Step 1
  const { preAuthToken, preAuthSid } = await totpLogin(mobile, mpin, totp);
  
  // Pass the data to Step 2
  return mpinValidate({ preAuthToken, preAuthSid, mpin });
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
    "neo-fin-key": apiConfig.neoFinKey,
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
  const res = await axios.get(url, { headers: sessionHeaders() });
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
