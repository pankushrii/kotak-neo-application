// api/algoRoutes.js
const express = require("express");
const router = express.Router();

const { placeOrder } = require("./kotakClient");
const { getTickerSnapshot, getNativeOptionChain } = require("./marketDataService");

function getSessionFromReq(req) {
  return {
    baseUrl: req.cookies.baseUrl,
    sessionToken: req.cookies.sessionToken,
    sessionSid: req.cookies.sessionSid,
    accountId: req.cookies.accountId || "1",
  };
}

async function selectStrangleLegs({ symbol, spotPrice, ceOtmPercent, peOtmPercent, session }) {
  const cleanSymbol = String(symbol || "NIFTY").toUpperCase();
  const spot = parseFloat(spotPrice);
  if (!spot || isNaN(spot)) throw new Error("Valid spotPrice is required.");

  const chain = await getNativeOptionChain({ symbol: cleanSymbol, count: 60, session });
  const rows = chain.rows || [];
  if (rows.length === 0) throw new Error(`No option contracts returned for ${cleanSymbol}.`);

  const targetCallStrike = spot * (1 + Number(ceOtmPercent) / 100);
  const targetPutStrike = spot * (1 - Number(peOtmPercent) / 100);

  const callCandidates = rows
    .filter((r) => r.CE && r.strike >= spot)
    .sort((a, b) => Math.abs(a.strike - targetCallStrike) - Math.abs(b.strike - targetCallStrike));

  const putCandidates = rows
    .filter((r) => r.PE && r.strike <= spot)
    .sort((a, b) => Math.abs(a.strike - targetPutStrike) - Math.abs(b.strike - targetPutStrike));

  const selectedCE = callCandidates[0]?.CE;
  const selectedPE = putCandidates[0]?.PE;

  if (!selectedCE || !selectedPE) {
    throw new Error("Could not locate matching OTM CE/PE contracts.");
  }

  return {
    symbol: cleanSymbol,
    expiry: chain.activeExpiry,
    mktLot: chain.mktLot,
    selectedCE,
    selectedPE,
  };
}

// 🎯 GET /api/algo/spot-price
router.get("/spot-price", async (req, res) => {
  try {
    const cleanSymbol = String(req.query.symbol || "NIFTY").toUpperCase();
    const session = getSessionFromReq(req);
    const ticker = await getTickerSnapshot(session);
    const item = ticker[cleanSymbol] || ticker.NIFTY;
    const spotPrice = item?.ltp || 0;

    res.json({ success: true, symbol: cleanSymbol, spotPrice, ticker: item });
  } catch (err) {
    console.error("❌ [Spot Price Route Error]:", err.message);
    res.status(500).json({ error: err.message });
  }
});

// 📈 Live Strangle Combination Preview
router.post("/strangle-preview", async (req, res) => {
  try {
    const { symbol = "NIFTY", spotPrice, ceOtmPercent = 3.5, peOtmPercent = 3.5 } = req.body;
    const session = getSessionFromReq(req);
    if (!session.sessionToken) {
      return res.status(401).json({ error: "Unauthorized. Please login." });
    }

    const { symbol: cleanSymbol, expiry, selectedCE, selectedPE } = await selectStrangleLegs({
      symbol,
      spotPrice,
      ceOtmPercent,
      peOtmPercent,
      session,
    });

    const ceLtp = selectedCE.ltp || 0;
    const peLtp = selectedPE.ltp || 0;

    res.json({
      success: true,
      data: {
        symbol: cleanSymbol,
        expiry,
        CE: { symbol: selectedCE.trdSymbol, strike: selectedCE.strike, ltp: ceLtp },
        PE: { symbol: selectedPE.trdSymbol, strike: selectedPE.strike, ltp: peLtp },
        comboPrice: (ceLtp + peLtp).toFixed(2),
      },
    });
  } catch (err) {
    console.error("❌ [Strangle Preview Error]:", err.message);
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

// ⚡ Execute Short Strangle
router.post("/execute-strangle", async (req, res) => {
  try {
    const {
      symbol = "NIFTY",
      spotPrice,
      ceOtmPercent = 3.5,
      peOtmPercent = 3.5,
      lots = 1,
      side = "SELL",
      product = "NRML",
      priceType = "MKT",
      limitBuffer = 0,
    } = req.body;

    const session = getSessionFromReq(req);
    if (!session.sessionToken) {
      return res.status(401).json({ error: "Unauthorized. Please login." });
    }

    const { symbol: cleanSymbol, mktLot, selectedCE, selectedPE } = await selectStrangleLegs({
      symbol,
      spotPrice,
      ceOtmPercent,
      peOtmPercent,
      session,
    });

    const lotSize = mktLot || (cleanSymbol === "SENSEX" ? 20 : cleanSymbol === "BANKNIFTY" ? 30 : 65);
    const quantity = Number(lots) * lotSize;
    const buffer = parseFloat(limitBuffer) || 0;

    const ceFinalPrice =
      priceType === "LMT"
        ? Math.max(0.05, Number((selectedCE.ltp + (side === "BUY" ? buffer : -buffer)).toFixed(2)))
        : 0;
    const peFinalPrice =
      priceType === "LMT"
        ? Math.max(0.05, Number((selectedPE.ltp + (side === "BUY" ? buffer : -buffer)).toFixed(2)))
        : 0;

    const [ceOrderResult, peOrderResult] = await Promise.all([
      placeOrder(
        {
          trading_symbol: selectedCE.trdSymbol,
          quantity,
          side,
          product,
          priceType,
          price: ceFinalPrice,
        },
        session
      ),
      placeOrder(
        {
          trading_symbol: selectedPE.trdSymbol,
          quantity,
          side,
          product,
          priceType,
          price: peFinalPrice,
        },
        session
      ),
    ]);

    res.json({
      success: true,
      message: `Short Strangle ${side} Executed!`,
      legs: { CE: selectedCE.trdSymbol, PE: selectedPE.trdSymbol },
      results: { ceOrderResult, peOrderResult },
    });
  } catch (err) {
    console.error("❌ [Execute Strangle Error]:", err.message);
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

module.exports = router;
