import React, { useState, useEffect, useCallback } from "react";
import { ApiClient } from "../apiClient";

export function MultiLegAlgoPanel({ onOrderExecuted }) {
  const [indexSymbol, setIndexSymbol] = useState("NIFTY");
  const [spotPrice, setSpotPrice] = useState("24570.65");
  const [isFetchingSpot, setIsFetchingSpot] = useState(false);
  
  // Strategy Selection
  const [strategy, setStrategy] = useState("SHORT_STRADDLE");
  const [distance1, setDistance1] = useState("0.5"); // CE OTM% or Spread Width
  const [distance2, setDistance2] = useState("0.5"); // PE OTM%
  const [ratio, setRatio] = useState("1:2");         // Ratio Multiplier
  
  const [customQty, setCustomQty] = useState("");
  const [previewData, setPreviewData] = useState(null);
  const [isFetchingPreview, setIsFetchingPreview] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [status, setStatus] = useState(null);

  const STRATEGIES = [
    { id: "SHORT_STRANGLE", label: "Short Strangle", reqDist1: true, reqDist2: true, reqRatio: false },
    { id: "SHORT_STRADDLE", label: "Short Straddle", reqDist1: false, reqDist2: false, reqRatio: false },
    { id: "BULL_CALL", label: "Bull Call Spread", reqDist1: true, reqDist2: false, reqRatio: false },
    { id: "BEAR_PUT", label: "Bear Put Spread", reqDist1: true, reqDist2: false, reqRatio: false },
    { id: "CALL_RATIO", label: "Call Ratio Spread", reqDist1: true, reqDist2: false, reqRatio: true },
  ];

  const activeStratConfig = STRATEGIES.find(s => s.id === strategy);

  // 1. Live Spot Price Fetching
  const fetchLiveSpot = async (sym) => {
    setIsFetchingSpot(true);
    try {
      const res = await ApiClient.getSpotPrice(sym);
      const val = res?.spotPrice || res?.data?.spotPrice || res;
      if (val && !isNaN(parseFloat(val)) && parseFloat(val) > 0) {
        setSpotPrice(String(val));
      }
    } catch (err) {
      console.error("Spot Price Error:", err.message);
    } finally {
      setIsFetchingSpot(false);
    }
  };

  // Helper to round strike to standard index step sizes (NIFTY: 50, BANKNIFTY: 100, SENSEX: 100)
  const roundStrike = (price, symbol) => {
    const step = symbol === "BANKNIFTY" || symbol === "SENSEX" ? 100 : 50;
    return Math.round(price / step) * step;
  };

  // 2. Client-side Strategy Leg Calculation Generator
  const calculateStrategyLegs = useCallback((strat, spot, sym, dist1, dist2, ratioStr) => {
    const s = parseFloat(spot);
    if (!s || isNaN(s) || s <= 0) return null;

    const atmStrike = roundStrike(s, sym);
    const d1 = parseFloat(dist1) || 0.5;
    const d2 = parseFloat(dist2) || 0.5;

    let legs = [];
    let maxProfit = "Variable Premium";
    let maxLoss = "Defined / Risk Managed";

    switch (strat) {
      case "SHORT_STRADDLE": {
        legs = [
          { action: "SELL", symbol: `${sym} ATM CE (${atmStrike})`, strike: atmStrike, ltp: 0, qtyMultiplier: 1 },
          { action: "SELL", symbol: `${sym} ATM PE (${atmStrike})`, strike: atmStrike, ltp: 0, qtyMultiplier: 1 }
        ];
        maxProfit = "Combined Premium Received";
        maxLoss = "Unlimited";
        break;
      }

      case "SHORT_STRANGLE": {
        const ceStrike = roundStrike(s * (1 + d1 / 100), sym);
        const peStrike = roundStrike(s * (1 - d2 / 100), sym);
        legs = [
          { action: "SELL", symbol: `${sym} OTM CE (${ceStrike})`, strike: ceStrike, ltp: 0, qtyMultiplier: 1 },
          { action: "SELL", symbol: `${sym} OTM PE (${peStrike})`, strike: peStrike, ltp: 0, qtyMultiplier: 1 }
        ];
        maxProfit = "Combined Premium Received";
        maxLoss = "Unlimited";
        break;
      }

      case "BULL_CALL": {
        const buyStrike = atmStrike;
        const sellStrike = roundStrike(s * (1 + d1 / 100), sym);
        legs = [
          { action: "BUY", symbol: `${sym} ATM CE (${buyStrike})`, strike: buyStrike, ltp: 0, qtyMultiplier: 1 },
          { action: "SELL", symbol: `${sym} OTM CE (${sellStrike})`, strike: sellStrike, ltp: 0, qtyMultiplier: 1 }
        ];
        maxProfit = `Spread Width (${sellStrike - buyStrike}) - Net Debit`;
        maxLoss = "Net Debit Paid";
        break;
      }

      case "BEAR_PUT": {
        const buyStrike = atmStrike;
        const sellStrike = roundStrike(s * (1 - d1 / 100), sym);
        legs = [
          { action: "BUY", symbol: `${sym} ATM PE (${buyStrike})`, strike: buyStrike, ltp: 0, qtyMultiplier: 1 },
          { action: "SELL", symbol: `${sym} OTM PE (${sellStrike})`, strike: sellStrike, ltp: 0, qtyMultiplier: 1 }
        ];
        maxProfit = `Spread Width (${buyStrike - sellStrike}) - Net Debit`;
        maxLoss = "Net Debit Paid";
        break;
      }

      case "CALL_RATIO": {
        const buyStrike = atmStrike;
        const sellStrike = roundStrike(s * (1 + d1 / 100), sym);
        const sellRatio = parseInt(ratioStr.split(":")[1]) || 2;
        legs = [
          { action: "BUY", symbol: `${sym} ATM CE (${buyStrike})`, strike: buyStrike, ltp: 0, qtyMultiplier: 1 },
          { action: "SELL", symbol: `${sym} OTM CE (${sellStrike})`, strike: sellStrike, ltp: 0, qtyMultiplier: sellRatio }
        ];
        maxProfit = `Spread Width + Net Credit`;
        maxLoss = "Uncapped above upper breakeven";
        break;
      }

      default:
        return null;
    }

    return { legs, maxProfit, maxLoss };
  }, []);

  // 3. Fetch Preview / Update Legs dynamically
  const fetchPreview = useCallback(async () => {
    if (!spotPrice || parseFloat(spotPrice) <= 0) return;
    setIsFetchingPreview(true);

    try {
      // First attempt backend strategy preview if route exists
      const res = await ApiClient.getStrategyPreview({
        strategy,
        symbol: indexSymbol,
        spotPrice: parseFloat(spotPrice),
        param1: parseFloat(distance1 || 0),
        param2: parseFloat(distance2 || 0),
        ratio: ratio
      });

      const data = res?.data || res;
      if (data && data.legs) {
        setPreviewData(data);
        setIsFetchingPreview(false);
        return;
      }
    } catch (e) {
      // Fallback to client-side strategy leg generator
    }

    const calculated = calculateStrategyLegs(strategy, spotPrice, indexSymbol, distance1, distance2, ratio);
    setPreviewData(calculated);
    setIsFetchingPreview(false);
  }, [strategy, indexSymbol, spotPrice, distance1, distance2, ratio, calculateStrategyLegs]);

  useEffect(() => { fetchLiveSpot(indexSymbol); }, [indexSymbol]);
  useEffect(() => { fetchPreview(); }, [fetchPreview]);

  // 4. Handle Execution
  const handleExecute = async () => {
    if (!spotPrice || !previewData || !previewData.legs) return;
    const defaultLot = indexSymbol === "NIFTY" ? 65 : 20;
    const baseQty = customQty ? parseInt(customQty) : defaultLot;

    if (!window.confirm(`Execute ${activeStratConfig.label}?\nBase Qty: ${baseQty}`)) return;

    setExecuting(true);
    setStatus({ type: "info", text: `⚡ Firing ${activeStratConfig.label} Orders...` });

    try {
      const res = await ApiClient.executeStrategy({
        strategy,
        symbol: indexSymbol,
        spotPrice: parseFloat(spotPrice),
        baseQuantity: baseQty,
        legs: previewData.legs
      });

      setStatus({ type: "success", text: `✅ ${res?.message || 'Strategy Executed Successfully!'}` });
      if (onOrderExecuted) onOrderExecuted();
    } catch (err) {
      setStatus({ type: "error", text: `❌ Execution Failed: ${err.response?.data?.error || err.message}` });
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="card" style={{ marginBottom: "20px", border: "1px solid #3b82f6" }}>
      <div className="card-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h2>⚡ Advanced Algo Builder</h2>
        <button 
          type="button"
          onClick={() => { fetchLiveSpot(indexSymbol); fetchPreview(); }} 
          disabled={isFetchingPreview || isFetchingSpot} 
          style={{ background: "#1e293b", color: "#38bdf8", border: "1px solid #38bdf8", padding: "6px 12px", borderRadius: "6px", cursor: "pointer", fontWeight: "600", fontSize: "0.85rem" }}
        >
          {isFetchingPreview || isFetchingSpot ? "↻ Refreshing..." : "↻ Refresh Preview"}
        </button>
      </div>

      <div className="form-grid" style={{ marginBottom: '20px' }}>
        {/* Strategy Selector Tabs */}
        <div className="form-row" style={{ gridColumn: '1 / -1' }}>
          <label>Strategy Type</label>
          <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '4px' }}>
            {STRATEGIES.map(s => (
              <button 
                key={s.id} 
                type="button"
                onClick={() => setStrategy(s.id)}
                style={{
                  padding: '10px 16px', borderRadius: '8px', border: '1px solid', whiteSpace: 'nowrap', cursor: 'pointer', fontWeight: '600', transition: 'all 0.2s',
                  background: strategy === s.id ? 'rgba(59, 130, 246, 0.15)' : '#0d1322',
                  borderColor: strategy === s.id ? '#3b82f6' : 'rgba(255,255,255,0.1)',
                  color: strategy === s.id ? '#3b82f6' : '#94a3b8'
                }}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Index Selector */}
        <div className="form-row">
          <label>Index Underlying</label>
          <select value={indexSymbol} onChange={(e) => setIndexSymbol(e.target.value)}>
            <option value="NIFTY">NIFTY (NSE)</option>
            <option value="BANKNIFTY">BANKNIFTY (NSE)</option>
            <option value="SENSEX">SENSEX (BSE)</option>
          </select>
        </div>

        {/* Spot Price Input */}
        <div className="form-row">
          <label style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Spot Price</span>
            <span style={{ color: '#3b82f6', cursor: 'pointer', fontSize: '12px' }} onClick={() => fetchLiveSpot(indexSymbol)}>↻ Sync Spot</span>
          </label>
          <input type="number" value={spotPrice} onChange={(e) => setSpotPrice(e.target.value)} />
        </div>

        {/* Dynamic Parameter Inputs Based on Selected Strategy */}
        {activeStratConfig.reqDist1 && (
          <div className="form-row">
            <label>{strategy.includes('SPREAD') ? 'Spread Width (% OTM)' : 'CE Distance (% OTM)'}</label>
            <input type="number" step="0.1" value={distance1} onChange={(e) => setDistance1(e.target.value)} />
          </div>
        )}
        
        {activeStratConfig.reqDist2 && (
          <div className="form-row">
            <label>PE Distance (% OTM)</label>
            <input type="number" step="0.1" value={distance2} onChange={(e) => setDistance2(e.target.value)} />
          </div>
        )}

        {activeStratConfig.reqRatio && (
          <div className="form-row">
            <label>Leg Ratio (Buy:Sell)</label>
            <select value={ratio} onChange={(e) => setRatio(e.target.value)}>
              <option value="1:2">1 : 2</option>
              <option value="1:3">1 : 3</option>
              <option value="2:3">2 : 3</option>
            </select>
          </div>
        )}

        <div className="form-row">
          <label>Base Lots (Default: {indexSymbol === "NIFTY" ? "65" : "20"})</label>
          <input type="text" inputMode="numeric" value={customQty} onChange={(e) => setCustomQty(e.target.value)} placeholder={`Default: ${indexSymbol === "NIFTY" ? "65" : "20"}`} />
        </div>
      </div>

      {/* MULTI-LEG PREVIEW BOX */}
      {previewData && previewData.legs ? (
        <div style={{ background: "#111827", padding: "16px", borderRadius: "8px", margin: "16px 0", border: "1px solid rgba(255,255,255,0.08)" }}>
          <h4 style={{ color: '#94a3b8', fontSize: '0.85rem', marginBottom: '12px', textTransform: 'uppercase' }}>Execution Legs</h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {previewData.legs.map((leg, i) => {
              const isBuy = leg.action === 'BUY';
              return (
                <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: 'center', background: 'rgba(0,0,0,0.25)', padding: '10px 12px', borderRadius: '6px' }}>
                  <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                    <span style={{ 
                      background: isBuy ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)', 
                      color: isBuy ? '#10b981' : '#ef4444', 
                      padding: '4px 8px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 'bold' 
                    }}>
                      {leg.action} {leg.qtyMultiplier}x
                    </span>
                    <strong style={{ fontSize: '0.95rem' }}>{leg.symbol}</strong>
                  </div>
                  <span style={{ fontFamily: 'monospace', fontSize: '0.9rem', color: '#10b981', fontWeight: 'bold' }}>
                    {leg.ltp > 0 ? `₹${leg.ltp.toFixed(2)}` : 'At Market Price'}
                  </span>
                </div>
              );
            })}
          </div>
          
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '16px', paddingTop: '16px', borderTop: '1px dashed #334155' }}>
            <div style={{ display: 'flex', gap: '16px', fontSize: '0.8rem', color: '#94a3b8' }}>
              <div>Max Profit: <strong style={{ color: '#10b981' }}>{previewData.maxProfit}</strong></div>
              <div>Max Loss: <strong style={{ color: '#ef4444' }}>{previewData.maxLoss}</strong></div>
            </div>
          </div>
        </div>
      ) : (
        <div style={{ padding: '20px', textAlign: 'center', color: '#64748b', background: '#111827', borderRadius: '8px', border: '1px dashed #334155' }}>
          Configure strategy parameters to view execution legs.
        </div>
      )}

      {/* EXECUTE BUTTON */}
      <button
        type="button"
        onClick={handleExecute}
        disabled={executing || !previewData || !previewData.legs}
        style={{
          width: "100%", padding: "16px", marginTop: "10px", borderRadius: "8px", border: "none", color: "white", fontWeight: "700", fontSize: "1rem", cursor: executing || !previewData ? "not-allowed" : "pointer",
          background: strategy.includes("SHORT") ? "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)" : "linear-gradient(135deg, #10b981 0%, #059669 100%)",
          boxShadow: "0 4px 14px rgba(0,0,0,0.3)"
        }}
      >
        {executing ? "⚡ Processing Orders..." : `⚡ Execute ${activeStratConfig.label}`}
      </button>

      {status && (
        <div className={`message ${status.type === "success" ? "success" : status.type === "error" ? "error" : ""}`} style={{ marginTop: "16px" }}>
          {status.text}
        </div>
      )}
    </div>
  );
}
