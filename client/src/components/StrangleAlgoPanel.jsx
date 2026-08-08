import React, { useState } from "react";
import { ApiClient } from "../apiClient";

export function StrangleAlgoPanel({ onOrderExecuted }) {
  const [indexSymbol, setIndexSymbol] = useState("NIFTY");
  const [spotPrice, setSpotPrice] = useState(indexSymbol === "NIFTY" ? "24500" : "80000");
  const [customQty, setCustomQty] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState(null);

  const handleIndexChange = (newSymbol) => {
    setIndexSymbol(newSymbol);
    setSpotPrice(newSymbol === "NIFTY" ? "24500" : "80000");
    setCustomQty("");
  };

  const handleExecute = async () => {
    if (!spotPrice || parseFloat(spotPrice) <= 0) {
      alert("Please enter a valid spot price.");
      return;
    }

    const defaultQty = indexSymbol === "NIFTY" ? 65 : 20;
    const finalQty = customQty ? parseInt(customQty) : defaultQty;

    const confirmMsg = `Execute 9:15 AM 0.1 Delta Strangle?\n\nIndex: ${indexSymbol}\nSpot Price: ₹${spotPrice}\nQuantity: ${finalQty} units (${finalQty / defaultQty} Lot)\nSide: SELL CE + SELL PE`;

    if (!window.confirm(confirmMsg)) return;

    setLoading(true);
    setStatus({ type: "info", text: "⚡ Finding 0.1 Delta strikes & placing SELL orders..." });

    try {
      const res = await ApiClient.executeStrangle01({
        symbol: indexSymbol,
        spotPrice: parseFloat(spotPrice),
        customQuantity: finalQty
      });

      setStatus({
        type: "success",
        text: `✅ ${res.message}\n• CE: ${res.details.CE.symbol}\n• PE: ${res.details.PE.symbol}`
      });

      if (onOrderExecuted) onOrderExecuted();
    } catch (err) {
      console.error(err);
      setStatus({
        type: "error",
        text: `❌ Execution Failed: ${err.response?.data?.error || err.message}`
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="card" style={{ marginBottom: "20px", border: "1px solid #3b82f6" }}>
      <div className="card-head">
        <h2>⚡ 9:15 AM Automated 0.1 Delta Strangle</h2>
        <span style={{ fontSize: "12px", color: "#94a3b8" }}>Sell OTM CE + Sell OTM PE</span>
      </div>

      <div className="form-grid">
        {/* Index Selector */}
        <div className="form-row">
          <label>Index Underlying</label>
          <div className="mode-toggle">
            <button
              className={indexSymbol === "NIFTY" ? "active" : ""}
              onClick={() => handleIndexChange("NIFTY")}
              type="button"
            >
              NIFTY (NSE)
            </button>
            <button
              className={indexSymbol === "SENSEX" ? "active" : ""}
              onClick={() => handleIndexChange("SENSEX")}
              type="button"
            >
              SENSEX (BSE)
            </button>
          </div>
        </div>

        {/* Spot Price Input */}
        <div className="form-row">
          <label>{indexSymbol} Spot Price (LTP)</label>
          <input
            type="number"
            value={spotPrice}
            onChange={(e) => setSpotPrice(e.target.value)}
            placeholder={`e.g. ${indexSymbol === "NIFTY" ? "24500" : "80000"}`}
          />
        </div>

        {/* Quantity / Lot Input */}
        <div className="form-row">
          <label>Quantity (Default: {indexSymbol === "NIFTY" ? "65" : "20"} / lot)</label>
          <input
            type="number"
            value={customQty}
            onChange={(e) => setCustomQty(e.target.value)}
            placeholder={`Default: ${indexSymbol === "NIFTY" ? "65" : "20"}`}
          />
        </div>

        {/* Execute Action */}
        <div className="form-row" style={{ justifyContent: "flex-end" }}>
          <label>&nbsp;</label>
          <button
            type="button"
            onClick={handleExecute}
            disabled={loading}
            style={{
              background: "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)",
              color: "white",
              padding: "12px 16px",
              borderRadius: "8px",
              border: "none",
              fontWeight: "700",
              cursor: loading ? "not-allowed" : "pointer",
              boxShadow: "0 4px 12px rgba(239, 68, 68, 0.3)"
            }}
          >
            {loading ? "⚡ Placing Orders..." : `⚡ Sell 0.1 Delta ${indexSymbol} Strangle`}
          </button>
        </div>
      </div>

      {/* Execution Feedback Banner */}
      {status && (
        <div className={`message ${status.type === "success" ? "success" : status.type === "error" ? "error" : ""}`} style={{ marginTop: "16px", whiteSpace: "pre-line" }}>
          {status.text}
        </div>
      )}
    </div>
  );
}
