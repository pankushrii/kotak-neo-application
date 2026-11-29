import React, { useEffect, useState, useMemo } from "react";
import { ApiClient, getErrorMessage } from "../apiClient";

export function PositionsTable() {
  const [positions, setPositions] = useState([]);
  const [ltps, setLtps] = useState({});
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState("");

  const [orderModal, setOrderModal] = useState(null);

  useEffect(() => {
    fetchPositions();
  }, []);

  const fetchPositions = async () => {
    try {
      setLoading(true);
      setError("");
      const data = await ApiClient.getPositions();
      setPositions(data || []);
      if (data && data.length > 0) {
        fetchLivePrices(data);
      }
    } catch (err) {
      setError(getErrorMessage(err, "Failed to load positions."));
    } finally {
      setLoading(false);
    }
  };

  const fetchLivePrices = async (posData) => {
    try {
      const tokensPayload = posData.map(p => ({
        instrumentToken: p.tok,
        exchangeSegment: p.exSeg || "nse_fo"
      }));
      const res = await ApiClient.getStrikePrices(tokensPayload);
      if (res?.prices) {
        setLtps(prev => ({ ...prev, ...res.prices }));
      } else {
        const priceArray = res?.success || res?.data || res || [];
        const newLtps = {};
        if (Array.isArray(priceArray)) {
          priceArray.forEach(p => {
            const tokenKey = p.instrumentToken || p.instrument_token || p.tok;
            const livePrice = parseFloat(p.ltp || p.last_price || 0);
            if (tokenKey) newLtps[tokenKey] = livePrice;
          });
        }
        setLtps(prev => ({ ...prev, ...newLtps }));
      }
    } catch (err) {
      console.error("Failed to fetch live position prices", err);
    }
  };

  const getMetrics = (pos) => {
    const buyQty = parseInt(pos.cfBuyQty || 0) + parseInt(pos.flBuyQty || 0);
    const sellQty = parseInt(pos.cfSellQty || 0) + parseInt(pos.flSellQty || 0);
    const netQty = buyQty - sellQty;

    const buyAmt = parseFloat(pos.cfBuyAmt || 0) + parseFloat(pos.buyAmt || 0);
    const sellAmt = parseFloat(pos.cfSellAmt || 0) + parseFloat(pos.sellAmt || 0);

    let avgPrice = 0;
    if (netQty > 0 && buyQty > 0) avgPrice = buyAmt / buyQty;
    else if (netQty < 0 && sellQty > 0) avgPrice = sellAmt / sellQty;

    const currentLtp = ltps[pos.tok] || 0;
    
    let pnl = sellAmt - buyAmt; 
    if (netQty !== 0 && currentLtp > 0) {
      pnl += (netQty * currentLtp);
    }

    const lotSize = parseInt(pos.lotSz || 1);
    const numLots = Math.abs(netQty) / lotSize;

    return { netQty, avgPrice, pnl, currentLtp, lotSize, numLots };
  };

  const { groupedPositions, totalPnL } = useMemo(() => {
    let tPnl = 0;
    const processed = positions.map(pos => ({ ...pos, metrics: getMetrics(pos) }))
      .filter(pos => !(pos.metrics.netQty === 0 && Math.abs(pos.metrics.pnl) < 1));
      
    const grouped = processed.reduce((acc, pos) => {
      const groupName = pos.sym || "OTHER";
      if (!acc[groupName]) acc[groupName] = [];
      acc[groupName].push(pos);
      tPnl += pos.metrics.pnl;
      return acc;
    }, {});
    
    return { groupedPositions: grouped, totalPnL: tPnl };
  }, [positions, ltps]);

  const openOrderModal = async (pos, actionType, defaultQty) => {
    let liveLtp = ltps[pos.tok] || 0;

    if (!liveLtp && pos.tok) {
      try {
        const res = await ApiClient.getPrice(pos.tok, pos.exSeg || "nse_fo");
        liveLtp = parseFloat(res?.success?.[0]?.ltp || res?.data?.[0]?.ltp || res?.[0]?.ltp || 0);
      } catch (e) {
        liveLtp = 0;
      }
    }

    setOrderModal({
      pos,
      actionType,
      qty: defaultQty,
      priceType: "MKT",
      price: liveLtp ? liveLtp.toFixed(2) : "",
      currentLtp: liveLtp
    });
  };

  const confirmModalOrder = async () => {
    if (!orderModal) return;
    const { pos, actionType, qty, priceType, price } = orderModal;
    
    let finalSide = actionType;
    if (actionType === "EXIT") {
      finalSide = pos.metrics.netQty > 0 ? "SELL" : "BUY";
    }

    setActionLoading(true);
    setOrderModal(null);
    setError("");
    
    try {
      await ApiClient.placeOrder({
        trading_symbol: pos.trdSym,
        quantity: Number(qty),
        side: finalSide,
        product: pos.prod || "NRML",
        priceType: priceType,
        price: priceType === "MKT" ? 0 : Number(price)
      });
      fetchPositions(); 
    } catch (err) {
      setError(`Order Failed: ${getErrorMessage(err)}`);
    } finally {
      setActionLoading(false);
    }
  };

  if (loading && positions.length === 0) {
    return (
      <div className="card" style={{ padding: "30px", textAlign: "center" }}>
        <span className="pulse-dot" style={{ width: "10px", height: "10px", margin: "0 auto 10px" }} />
        <p style={{ color: "#94a3b8", fontSize: "0.85rem" }}>Syncing portfolio telemetry...</p>
      </div>
    );
  }

  const isPositive = totalPnL >= 0;

  return (
    <div style={{ paddingBottom: "20px" }}>
      {error && (
        <div className="message error" style={{ marginBottom: "12px" }}>
          <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>error</span>
          <span style={{ flex: 1 }}>{error}</span>
          <button onClick={() => setError("")} style={{ background: "none", border: "none", color: "#f87171", fontSize: "16px" }}>✕</button>
        </div>
      )}
      
      {/* MOBILE TOTAL NET P&L BANNER */}
      {Object.keys(groupedPositions).length > 0 && (
        <div className="card" style={{
          background: isPositive ? "linear-gradient(135deg, rgba(16, 185, 129, 0.15) 0%, rgba(13, 20, 36, 0.95) 100%)" : "linear-gradient(135deg, rgba(239, 68, 68, 0.15) 0%, rgba(13, 20, 36, 0.95) 100%)",
          border: isPositive ? "1px solid rgba(16, 185, 129, 0.3)" : "1px solid rgba(239, 68, 68, 0.3)",
          padding: "16px",
          marginBottom: "12px"
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <span style={{ fontSize: "0.7rem", color: "#94a3b8", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                TOTAL PORTFOLIO P&L
              </span>
              <div style={{
                fontSize: "1.6rem",
                fontWeight: 900,
                color: isPositive ? "#34d399" : "#f87171",
                fontFamily: "JetBrains Mono, monospace",
                marginTop: "2px"
              }}>
                {isPositive ? "+" : ""}₹{totalPnL.toFixed(2)}
              </div>
            </div>
            <button
              onClick={fetchPositions}
              style={{
                background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(255,255,255,0.1)",
                color: "#94a3b8",
                width: "36px",
                height: "36px",
                borderRadius: "10px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center"
              }}
            >
              <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>refresh</span>
            </button>
          </div>
        </div>
      )}

      {/* POSITIONS LIST */}
      {Object.keys(groupedPositions).length === 0 ? (
        <div className="card" style={{ padding: "40px 20px", textAlign: "center" }}>
          <span className="material-symbols-outlined" style={{ fontSize: "36px", color: "#64748b", marginBottom: "8px" }}>
            check_circle
          </span>
          <p style={{ color: "#fff", fontWeight: 700, fontSize: "0.95rem" }}>No Open Positions</p>
          <p style={{ color: "#64748b", fontSize: "0.78rem", marginTop: "4px" }}>
            Execute trades from the Option Chain or Algo panel to monitor live positions.
          </p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {Object.keys(groupedPositions).sort().map(groupKey => (
            <div key={groupKey} style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              
              <div style={{
                fontSize: "0.7rem",
                fontWeight: 800,
                color: "#60a5fa",
                letterSpacing: "0.06em",
                padding: "2px 8px",
                fontFamily: "JetBrains Mono, monospace"
              }}>
                {groupKey}
              </div>

              {groupedPositions[groupKey].map((pos, idx) => {
                const { netQty, avgPrice, pnl, currentLtp, lotSize, numLots } = pos.metrics;
                const isProfit = pnl >= 0;
                const isOpen = netQty !== 0;

                return (
                  <div 
                    key={pos.trdSym + idx}
                    className="card"
                    style={{ padding: "14px", margin: 0 }}
                  >
                    {/* Top Row: Symbol & P&L */}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <strong style={{ fontSize: "0.95rem", color: "#fff", fontFamily: "JetBrains Mono, monospace" }}>
                            {pos.sym} {pos.stkPrc ? parseFloat(pos.stkPrc) : ''} {pos.optTp || ''}
                          </strong>
                        </div>
                        <div style={{ fontSize: "0.72rem", color: "#64748b", marginTop: "4px" }}>
                          Avg: ₹{avgPrice.toFixed(2)} · LTP: <span style={{ color: "#34d399", fontWeight: 700 }}>₹{currentLtp ? currentLtp.toFixed(2) : "..."}</span>
                        </div>
                      </div>

                      <div style={{ textAlign: "right" }}>
                        <div style={{
                          fontSize: "1.1rem",
                          fontWeight: 900,
                          color: isProfit ? "#34d399" : "#f87171",
                          fontFamily: "JetBrains Mono, monospace"
                        }}>
                          {isProfit ? "+" : ""}₹{pnl.toFixed(2)}
                        </div>
                        <div style={{
                          fontSize: "0.72rem",
                          color: netQty > 0 ? "#34d399" : netQty < 0 ? "#f87171" : "#64748b",
                          fontWeight: 800,
                          marginTop: "2px"
                        }}>
                          {netQty > 0 ? `+${netQty}` : netQty} Qty ({numLots}x)
                        </div>
                      </div>
                    </div>

                    {/* Bottom Row: Quick Mobile Touch Actions */}
                    <div style={{ display: "flex", gap: "8px", marginTop: "12px", paddingTop: "10px", borderTop: "1px solid rgba(255,255,255,0.06)" }}>
                      <button 
                        onClick={() => openOrderModal(pos, 'BUY', lotSize)}
                        style={{
                          flex: 1, padding: "8px", background: "rgba(16, 185, 129, 0.12)", color: "#34d399",
                          border: "1px solid rgba(16, 185, 129, 0.3)", borderRadius: "8px", fontWeight: 800,
                          fontSize: "0.78rem", minHeight: "38px"
                        }}
                      >
                        + BUY
                      </button>

                      <button 
                        onClick={() => openOrderModal(pos, 'SELL', lotSize)}
                        style={{
                          flex: 1, padding: "8px", background: "rgba(239, 68, 68, 0.12)", color: "#f87171",
                          border: "1px solid rgba(239, 68, 68, 0.3)", borderRadius: "8px", fontWeight: 800,
                          fontSize: "0.78rem", minHeight: "38px"
                        }}
                      >
                        - SELL
                      </button>

                      {isOpen && (
                        <button 
                          onClick={() => openOrderModal(pos, 'EXIT', Math.abs(netQty))}
                          style={{
                            flex: 1.2, padding: "8px", background: "linear-gradient(135deg, rgba(245, 158, 11, 0.25) 0%, rgba(217, 119, 6, 0.15) 100%)",
                            color: "#fbbf24", border: "1px solid #f59e0b", borderRadius: "8px", fontWeight: 900,
                            fontSize: "0.78rem", minHeight: "38px"
                          }}
                        >
                          ⚡ EXIT
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* QUICK ORDER MODAL BOTTOM SHEET */}
      {orderModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)",
          backdropFilter: "blur(4px)", zIndex: 2000,
          display: "flex", flexDirection: "column", justifyContent: "flex-end"
        }} onClick={() => setOrderModal(null)}>
          
          <div style={{
            background: "#0d1424", borderTop: "1px solid rgba(255,255,255,0.12)",
            borderTopLeftRadius: "20px", borderTopRightRadius: "20px",
            padding: "18px", paddingBottom: "max(24px, env(safe-area-inset-bottom))"
          }} onClick={e => e.stopPropagation()}>
            
            <div style={{ width: "40px", height: "4px", background: "rgba(255,255,255,0.2)", borderRadius: "2px", margin: "0 auto 12px" }} />

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
              <div>
                <span style={{ fontSize: "0.7rem", color: "#60a5fa", fontWeight: 800, textTransform: "uppercase" }}>ORDER CONFIRMATION</span>
                <h3 style={{ fontSize: "1.05rem", fontWeight: 800, color: "#fff", marginTop: "2px" }}>
                  {orderModal.actionType} {orderModal.pos.trdSym}
                </h3>
              </div>
              <button onClick={() => setOrderModal(null)} style={{ background: "none", border: "none", color: "#94a3b8", fontSize: "20px" }}>✕</button>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "14px" }}>
              <div>
                <label>Quantity</label>
                <input
                  type="number"
                  value={orderModal.qty}
                  onChange={e => setOrderModal({ ...orderModal, qty: e.target.value })}
                />
              </div>
              <div>
                <label>Order Type</label>
                <select
                  value={orderModal.priceType}
                  onChange={e => setOrderModal({ ...orderModal, priceType: e.target.value })}
                >
                  <option value="MKT">MKT (Market)</option>
                  <option value="LMT">LMT (Limit)</option>
                </select>
              </div>
            </div>

            {orderModal.priceType === "LMT" && (
              <div style={{ marginBottom: "14px" }}>
                <label>Limit Price (₹)</label>
                <input
                  type="number"
                  step="0.05"
                  value={orderModal.price}
                  onChange={e => setOrderModal({ ...orderModal, price: e.target.value })}
                />
              </div>
            )}

            <button
              onClick={confirmModalOrder}
              disabled={actionLoading}
              style={{
                width: "100%", padding: "15px",
                background: orderModal.actionType === "BUY" ? "linear-gradient(135deg, #10b981 0%, #059669 100%)" : "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)",
                color: "#fff", border: "none", borderRadius: "10px",
                fontWeight: 900, fontSize: "0.95rem", minHeight: "50px"
              }}
            >
              {actionLoading ? "SUBMITTING..." : `CONFIRM ${orderModal.actionType}`}
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
