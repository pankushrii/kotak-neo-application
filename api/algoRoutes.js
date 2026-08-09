// 🎯 GET /api/algo/spot-price (Fetch Live NIFTY / SENSEX Spot Value)
router.get("/spot-price", async (req, res) => {
  console.log("──────────────────────────────────────────────────");
  console.log("📥 [Spot Price Route] GET /api/algo/spot-price called for symbol:", req.query.symbol);

  try {
    const { symbol = "NIFTY" } = req.query;
    const session = getSessionFromReq(req);
    const headers = sessionHeadersOrThrow(session);
    const cleanBaseUrl = session.baseUrl.replace(/\/$/, "");

    const cleanSymbol = symbol.toUpperCase();
    const isSensex = cleanSymbol === "SENSEX" || cleanSymbol === "BSX";

    // Grab cached Scrip Master
    const cache = req.app.get("SCRIP_CACHE");
    let spotToken = isSensex ? "1" : "26000";
    let exch = isSensex ? "bse_idx" : "nse_idx"; // Index segment in Kotak Neo

    // Try finding exact Index Token from Scrip Master Cache if available
    if (cache && cache.rows && cache.rows.length) {
      const idxRow = cache.rows.find(r => {
        const name = (r.name || r.trdSymbol || "").toUpperCase();
        return isSensex 
          ? (name === "SENSEX" || name === "BSX" || name === "BSE SENSEX")
          : (name === "NIFTY" || name === "NIFTY 50" || name === "NIFTY50");
      });

      if (idxRow && (idxRow.token || idxRow.pSymbol)) {
        spotToken = idxRow.pSymbol || idxRow.token;
        exch = idxRow.exchSeg || exch;
        console.log(`🔎 [Spot Scrip Master Hit] Found token: ${spotToken} on exchange: ${exch}`);
      }
    }

    // Try primary index endpoint: e.g. nse_idx%7CNifty%2050 or nse_idx%7C26000
    const primaryUrl = `${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${exch}%7C${encodeURIComponent(spotToken)}/ltp`;
    console.log(`📤 [Spot Price Request] GET ${primaryUrl}`);

    let response = await axios.get(primaryUrl, { headers, timeout: 4000 }).catch(() => null);

    // Fallback 1: Try text symbol string 'Nifty 50' if numeric token gave 400
    if (!response || response.data?.fault || response.data?.error) {
      const altSymbol = isSensex ? "SENSEX" : "Nifty 50";
      const altUrl = `${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${isSensex ? "bse_idx" : "nse_idx"}%7C${encodeURIComponent(altSymbol)}/ltp`;
      console.log(`🔄 [Spot Price Fallback 1] GET ${altUrl}`);
      response = await axios.get(altUrl, { headers, timeout: 4000 }).catch(() => null);
    }

    // Fallback 2: Try standard cash market segment nse_cm
    if (!response || response.data?.fault || response.data?.error) {
      const altUrl = `${cleanBaseUrl}/script-details/1.0/quotes/neosymbol/${isSensex ? "bse_cm" : "nse_cm"}%7C${spotToken}/ltp`;
      console.log(`🔄 [Spot Price Fallback 2] GET ${altUrl}`);
      response = await axios.get(altUrl, { headers, timeout: 4000 }).catch(() => null);
    }

    console.log("📥 [Spot Price Raw Response]:", JSON.stringify(response?.data || {}));

    const rawData = response?.data;
    const item = Array.isArray(rawData) ? rawData[0] : (rawData?.data || rawData);
    const spotLtp = parseFloat(item?.ltp || item?.lastPrice || item?.stkPrc || 0);

    console.log(`💰 [Spot Price Parsed] Symbol: ${cleanSymbol} | Spot LTP: ₹${spotLtp}`);
    console.log("──────────────────────────────────────────────────");

    res.json({ success: true, symbol: cleanSymbol, spotPrice: spotLtp, raw: rawData });
  } catch (err) {
    console.error("❌ [Spot Price Route Error]:", err.message);
    res.status(500).json({ error: err.message });
  }
});
