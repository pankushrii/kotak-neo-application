// api/httpClient.js
const https = require("https");
const axios = require("axios");
const { HttpsProxyAgent } = require("https-proxy-agent");

const PROXY_URL =
  process.env.PROXY_URL ||
  "http://mykotakuser:superpowers@2047@140.245.254.194:7378";

// Persistent HTTPS agent for direct Market Data & Read APIs (eliminates TCP/TLS handshake overhead)
const directHttpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 30,
  maxFreeSockets: 10,
  keepAliveMsecs: 30000,
});

// Persistent Proxy agent for SEBI static-IP Order Execution & Auth
let proxyAgentInstance = null;
function getProxyAgent() {
  if (!proxyAgentInstance) {
    const parsed = new URL(PROXY_URL);
    proxyAgentInstance = new HttpsProxyAgent(parsed.href, {
      keepAlive: true,
      maxSockets: 15,
      keepAliveMsecs: 30000,
      timeout: 7000,
    });
  }
  return proxyAgentInstance;
}

const directClient = axios.create({
  httpsAgent: directHttpsAgent,
  timeout: 8000,
});

function getProxyAxiosConfig(timeout = 7000) {
  const agent = getProxyAgent();
  return {
    httpsAgent: agent,
    httpAgent: agent,
    proxy: false,
    timeout,
  };
}

// Short-TTL Cache + Single-Flight Coalescing (prevents duplicate concurrent Kotak calls)
const ttlCache = new Map();
const inFlight = new Map();

async function coalesce(key, ttlMs, fetcher) {
  const now = Date.now();
  const cached = ttlCache.get(key);
  if (cached && now - cached.ts < ttlMs) {
    return cached.data;
  }

  if (inFlight.has(key)) {
    return inFlight.get(key);
  }

  const promise = Promise.resolve()
    .then(fetcher)
    .then((data) => {
      ttlCache.set(key, { data, ts: Date.now() });
      inFlight.delete(key);
      return data;
    })
    .catch((err) => {
      inFlight.delete(key);
      throw err;
    });

  inFlight.set(key, promise);
  return promise;
}

module.exports = {
  directClient,
  getProxyAxiosConfig,
  coalesce,
};
