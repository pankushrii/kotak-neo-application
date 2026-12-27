import axios from "axios";

const api = axios.create({ 
  baseURL: "/api",
  withCredentials: true 
});

export function getErrorMessage(err, fallback = "Request failed") {
  const data = err?.response?.data;
  if (data) {
    if (typeof data.error === "string" && data.error) return data.error;
    if (typeof data.errMsg === "string" && data.errMsg) return data.errMsg;
    if (typeof data.message === "string" && data.message) return data.message;
    if (Array.isArray(data.error)) return data.error.map((e) => e.message || e).join(", ");
  }
  return err?.message || fallback;
}

export const ApiClient = {

  getAccounts() {
    return api.get("/auth/accounts").then((r) => r.data);
  },

  login(credentials) {
    return api.post("/auth/login", credentials).then((r) => r.data);
  },

  getSession() {
    return api.get("/auth/session").then((r) => r.data);
  },

  logout() {
    return api.post("/auth/logout").then((r) => r.data);
  },

  placeOrder(body) {
    return api.post("/place-order", body).then((r) => r.data);
  },

  modifyOrder(body) {
    return api.post("/modify-order", body).then((r) => r.data);
  },

  cancelOrder(orderId) {
    return api.post("/cancel-order", { orderId }).then((r) => r.data);
  },

  getPositions() {
    return api.get("/positions").then((r) => r.data);
  },

  getOrders() {
    return api.get("/orders").then((r) => r.data);
  },

  searchSymbols(query) {
    return api.get("/symbols", { params: { q: query } }).then((r) => r.data);
  }, 

  getOptionChain(symbol, spotPrice) {
    return api.get("/option-chain", { params: { symbol, spotPrice } }).then((r) => r.data);
  },

  getNativeOptionChain(symbol = "NIFTY", expiry = "", count = 40) {
    return api.get("/market/option-chain", { params: { symbol, expiry, count } }).then((r) => r.data);
  },

  getTicker() {
    return api.get("/market/ticker").then((r) => r.data);
  },

  getAlerts() {
    return api.get("/alerts").then((r) => r.data);
  },

  syncAlerts(alerts, ntfyTopic) {
    return api.post("/alerts/sync", { alerts, ntfyTopic }).then((r) => r.data);
  },

  testPushAlert(topic) {
    return api.post("/alerts/test-push", { topic }).then((r) => r.data);
  },

  getPrice(pSymbol, seg = "nse_fo") {
    return api.get("/get-ltp", { params: { pSymbol, exchange: seg } }).then((r) => r.data);
  },

  getBatchPrices(items) {
    return api.post("/batch-ltp", { items }).then((r) => r.data);
  },

  getStrikePrices(tokensPayload) {
    const formatted = (tokensPayload || []).map(p => ({
      pSymbol: p.instrumentToken || p.tok || p.pSymbol,
      exchSeg: p.exchangeSegment || p.exSeg || "nse_fo"
    }));
    return api.post("/batch-ltp", { items: formatted }).then((r) => r.data);
  },

  // ⚡ ALGO & LIVE SPOT METHODS
  getSpotPrice(symbol = "NIFTY") {
    return api.get("/algo/spot-price", { params: { symbol } }).then((r) => r.data);
  },

  getStranglePreview(payload) {
    return api.post("/algo/strangle-preview", payload).then((r) => r.data);
  },

  executeStrangle(payload) {
    return api.post("/algo/execute-strangle", payload).then((r) => r.data);
  }
};
