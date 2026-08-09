import React, { useState, useEffect } from "react";
import { ApiClient } from "../apiClient";

export function StrangleAlgoPanel({ onOrderExecuted }) {
  const [indexSymbol, setIndexSymbol] = useState("NIFTY");
  const [spotPrice, setSpotPrice] = useState("");
  const [isFetchingSpot, setIsFetchingSpot] = useState(false);
  const [ceDistance, setCeDistance] = useState("0.5");
  const [peDistance, setPeDistance] = useState("0.5");
  const [customQty, setCustomQty] = useState("");
  const [previewData, setPreviewData] = useState(null);
  const [executing, setExecuting] = useState(false);
  const [status, setStatus] = useState(null);

  // Fetch Live Spot Price from Kotak
  const fetchLiveSpot = async (sym) => {
    setIsFetchingSpot(true);
    console.log(`🔍 [UI] Requesting Live Spot Price for: ${sym}`);
    
    try {
      const res = await ApiClient.getSpotPrice(sym);
      console.log("📥 [UI Spot Price Response]:", res);

      const val = res?.spotPrice || res?.data?.spotPrice;
      
      if (val && !isNaN(parseFloat(val)) && parseFloat(val) > 0) {
        console.log(`✅ [UI Spot Price Set]: ₹${val}`);
        setSpotPrice(String(val));
      } else {
        console.warn("⚠️ [UI] Spot price was 0 or invalid in response. Using default fallback.");
        setSpotPrice(sym === "NIFTY" ? "24500" : "80000");
      }
    } catch (err) {
      console.error("❌ [UI Spot Price Error]:", err.message);
      setSpotPrice(sym === "NIFTY" ? "24500" : "80000");
    } finally {
      setIsFetchingSpot(false);
    }
  };

  const handleIndexChange = (newSymbol) => {
    setIndexSymbol(newSymbol);
    setCustomQty("");
    fetchLiveSpot(newSymbol);
  };

  // Fetch spot on initial load
  useEffect(() => {
    fetchLiveSpot(indexSymbol);
  }, []);

  // Poll option strangle preview every 2 seconds
  useEffect(() => {
    let interval;
    if (spotPrice && parseFloat(spotPrice) > 0) {
      const fetchPreview = async () => {
        try {
          const res = await ApiClient.getStranglePreview({
            symbol: indexSymbol,
            spotPrice: parseFloat(spotPrice),
            ceOtmPercent: parseFloat(ceDistance || 0),
            peOtmPercent: parseFloat(peDistance || 0)
          });
          setPreviewData(res.data);
        } catch (err) {
          // Keep loop smooth
        }
      };

      fetchPreview();
      interval = setInterval(fetchPreview, 2000);
    }
    return () => clearInterval(interval);
  }, [indexSymbol, spotPrice, ceDistance, peDistance]);

  const handleExecute = async () => {
    if (!spotPrice || parseFloat(spotPrice) <= 0) {
      alert("Please enter or fetch a valid spot price.");
      return;
    }

    const defaultLot = indexSymbol === "NIFTY" ? 65 : 20;
    const finalQty = customQty ? parseInt(customQty) : defaultLot;

    const confirmMsg = `Execute Strangle Algo?\n\nIndex: ${indexSymbol}\nSpot: ₹${spotPrice}\nCE Distance: ${ceDistance}% OTM\nPE Distance: ${peDistance}% OTM\nQuantity: ${finalQty}\nCombination Premium: ₹${previewData?.comboPrice || '0.00'}`;

    if (!window.confirm(confirmMsg)) return;

    setExecuting(true);
    setStatus({ type: "info", text: "⚡ Placing Strangle Limit Orders..." });

    try {
      const res = await ApiClient.executeStrangle({
        symbol: indexSymbol,
        spotPrice: parseFloat(spotPrice),
        ceOtmPercent: parseFloat(ceDistance),
        peOtmPercent: parseFloat(peDistance),
        customQuantity: finalQty
      });

      setStatus({
        type: "success",
        text: `✅ ${res.message}\n• CE: ${res.details.CE.symbol} @ ₹${res.details.CE.limitPrice}\n• PE: ${res.details.PE.symbol} @ ₹${res.details.PE.limitPrice}`
      });

      if (onOrderExecuted) onOrderExecuted();
    } catch (err) {
      setStatus({
        type: "error",
        text: `❌ Execution Failed: ${err.response?.data?.error || err.message}`
      });
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="card" style={{ marginBottom: "20px", border: "1px solid #3b82f6" }}>
      <div className="card-head">
        <h2>⚡ 9:15 AM Live Algo Monitor</h2>
        <span className="status-badge online">● REAL-TIME SPOT STREAM</span>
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

        {/* Spot Price with Live Sync Button */}
        <div className="form-row">
          <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>{indexSymbol} Spot Price</span>
            <button 
              type="button"
              onClick={() => fetchLiveSpot(indexSymbol)}
              style={{ background: "none", border: "none", color: "#3b82f6", cursor: "pointer", fontSize: "0.8rem" }}
            >
              {isFetchingSpot ? "↻ Fetching..." : "↻ Sync Live Spot"}
            </button>
          </label>
          <input
            type="number"
            value={spotPrice}
            onChange={(e) => setSpotPrice(e.target.value)}
            placeholder={isFetchingSpot ? "Fetching live spot..." : "e.g. 24500"}
          />
        </div>

        {/* CE Distance % */}
        <div className="form-row">
          <label>CE Distance (% OTM)</label>
          <input
            type="number"
            step="0.1"
            value={ceDistance}
            onChange={(e) => setCeDistance(e.target.value)}
          />
        </div>

        {/* PE Distance % */}
        <div className="form-row">
          <label>PE Distance (% OTM)</label>
          <input
            type="number"
            step="0.1"
            value={peDistance}
            onChange={(e) => setPeDistance(e.target.value)}
          />
        </div>

        {/* Quantity */}
        <div className="form-row">
          <label>Quantity (Default: {indexSymbol === "NIFTY" ? "65" : "20"})</label>
          <input
            type="number"
            value={customQty}
            onChange={(e) => setCustomQty(e.target.value)}
            placeholder={`Default: ${indexSymbol === "NIFTY" ? "65" : "20"}`}
          />
        </div>
      </div>

      {/* COMBINATION TICKER BOX */}
      {previewData && (
        <div style={{ background: "#111827", padding: "16px", borderRadius: "8px", margin: "16px 0", border: "1px solid #1e293b" }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px", fontSize: "0.9rem" }}>
            <span>CE: <strong>{previewData.CE.symbol}</strong> (Strike {previewData.CE.strike}) — <span style={{ color: "#10b981", fontWeight: "bold" }}>₹{previewData.CE.ltp || "0.00"}</span></span>
            <span>PE: <strong>{previewData.PE.symbol}</strong> (Strike {previewData.PE.strike}) — <span style={{ color: "#10b981", fontWeight: "bold" }}>₹{previewData.PE.ltp || "0.00"}</span></span>
          </div>
          <div style={{ fontSize: "1.3rem", fontWeight: "bold", textAlign: "center", color: "#10b981", borderTop: "1px dashed #334155", paddingTop: "8px" }}>
            Combination Trading Price: ₹{previewData.comboPrice}
          </div>
        </div>
      )}

      {/* EXECUTE BUTTON */}
      <button
        type="button"
        onClick={handleExecute}
        disabled={executing || !previewData}
        style={{
          width: "100%",
          padding: "14px",
          background: "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)",
          color: "white",
          fontWeight: "700",
          fontSize: "1rem",
          borderRadius: "8px",
          border: "none",
          cursor: executing ? "not-allowed" : "pointer",
          boxShadow: "0 4px 12px rgba(239, 68, 68, 0.3)"
        }}
      >
        {executing ? "⚡ Placing Orders..." : `⚡ Sell Strangle @ Combined ₹${previewData?.comboPrice || "0.00"}`}
      </button>

      {status && (
        <div className={`message ${status.type === "success" ? "success" : status.type === "error" ? "error" : ""}`} style={{ marginTop: "16px", whiteSpace: "pre-line" }}>
          {status.text}
        </div>
      )}
    </div>
  );
}
