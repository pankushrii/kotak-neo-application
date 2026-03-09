import axios from "axios";

// CRITICAL: withCredentials: true ensures cookies are sent/received in every request
const api = axios.create({ 
  baseURL: "/api",
  withCredentials: true 
});

export const ApiClient = {

  // Add this new function
  getAccounts() {
    return api.get("/auth/accounts").then((r) => r.data);
  },
  // --- UPDATED LOGIN METHOD ---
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
    console.log("placeOrder from apiClient",body);
    return api.post("/place-order", body).then((r) => r.data);
  },

  getPositions() {
    return api.get("/positions").then((r) => r.data);
  },

  getOrders() {
    return api.get("/orders").then((r) => r.data);
  },

  searchSymbols(query) {
    return api
      .get("/symbols", { params: { q: query } })
      .then((r) => r.data);
  }, 

  getOptionChain(symbol, spotPrice) {
    console.log(`📈 [Frontend]: Fetching Option Chain for ${symbol}...`);
    return api
      .get("/option-chain", { params: { symbol: symbol, spotPrice: spotPrice} })
      .then((r) => r.data);
  },

  getPrice(pSymbol, seg = "nse_fo") {
    return api
      .get("/get-ltp", { 
        params: { 
          pSymbol: pSymbol, 
          exchange: seg 
        } 
      })
      .then((r) => r.data);
  }
};
