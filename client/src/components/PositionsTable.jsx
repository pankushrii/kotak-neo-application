import React, { useEffect, useState, useMemo } from "react";
import { ApiClient, getErrorMessage } from "../apiClient";

const formatInr = (val) => {
  const clean = Math.abs(val) < 0.005 ? 0 : val;
  const sign = clean > 0 ? "+" : clean < 0 ? "-" : "";
  return `${sign}₹${Math.abs(clean).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export function PositionsTable() {
  const [positions, setPositions] = useState([]);
  const [ltps, setLtps] = useState({});
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState("");
  const [banner, setBanner] = useState("");
  const [filter, setFilter] = useState("ALL"); // ALL | LONG | SHORT | <SYMBOL>
  const [expandedKey, setExpandedKey] = useState(null);
  const [confirmExitAll, setConfirmExitAll] = useState(false);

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
      pnl += netQty * currentLtp;
    }
    if (Math.abs(pnl) < 0.005) pnl = 0;

    const lotSize = parseInt(pos.lotSz || 1);
    const numLots = Math.abs(netQty) / lotSize;

    return { netQty, avgPrice, pnl, currentLtp, lotSize, numLots };
  };

  const { allProcessed, groupedPositions, totalPnL, openCount, longCount, shortCount, underlyingNames } = useMemo(() => {
    let tPnl = 0;
    let oCount = 0;
    let lCount = 0;
    let sCount = 0;

    const processed = positions
      .map(pos => ({ ...pos, metrics: getMetrics(pos) }))
      .filter(pos => !(pos.metrics.netQty === 0 && Math.abs(pos.metrics.pnl) < 1));

    processed.forEach(p => {
      tPnl += p.metrics.pnl;
      if (p.metrics.netQty !== 0) oCount++;
      if (p.metrics.netQty > 0) lCount++;
      if (p.metrics.netQty < 0) sCount++;
    });

    const filtered = processed.filter(p => {
      if (filter === "ALL") return true;
      if (filter === "LONG") return p.metrics.netQty > 0;
      if (filter === "SHORT") return p.metrics.netQty < 0;
      return (p.sym || "OTHER") === filter;
    });

    const grouped = filtered.reduce((acc, pos) => {
      const groupName = pos.sym || "OTHER";
      if (!acc[groupName]) acc[groupName] = [];
      acc[groupName].push(pos);
      return acc;
    }, {});

    const names = [...new Set(processed.map(p => p.sym || "OTHER"))].sort();

    return {
      allProcessed: processed,
      groupedPositions: grouped,
      totalPnL: Math.abs(tPnl) < 0.005 ? 0 : tPnl,
      openCount: oCount,
      longCount: lCount,
      shortCount: sCount,
      underlyingNames: names
    };
  }, [positions, ltps, filter]);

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
    setBanner("");

    try {
      await ApiClient.placeOrder({
        trading_symbol: pos.trdSym,
        quantity: Number(qty),
        side: finalSide,
        product: pos.prod || "NRML",
        priceType: priceType,
        price: priceType === "MKT" ? 0 : Number(price)
      });
      setBanner(`${finalSide} order placed for ${pos.trdSym}`);
      setTimeout(() => setBanner(""), 3000);
      fetchPositions();
    } catch (err) {
      setError(`Order Failed: ${getErrorMessage(err)}`);
    } finally {
      setActionLoading(false);
    }
  };

  const executeSquareOffAll = async () => {
    const openLegs = allProcessed.filter(p => p.metrics.netQty !== 0);
    if (openLegs.length === 0) return;

    setConfirmExitAll(false);
    setActionLoading(true);
    setError("");
    setBanner("");

    const results = await Promise.all(
      openLegs.map(async (p) => {
        try {
          await ApiClient.placeOrder({
            trading_symbol: p.trdSym,
            quantity: Math.abs(p.metrics.netQty),
            side: p.metrics.netQty > 0 ? "SELL" : "BUY",
            product: p.prod || "NRML",
            priceType: "MKT",
            price: 0
          });
          return { ok: true };
        } catch (err) {
          return { ok: false, err: getErrorMessage(err) };
        }
      })
    );

    setActionLoading(false);
    const failed = results.filter(r => !r.ok);
    if (failed.length > 0) {
      setError(`${failed.length}/${openLegs.length} exits failed: ${failed[0].err}`);
    } else {
      setBanner(`Squared off all ${openLegs.length} open positions.`);
      setTimeout(() => setBanner(""), 3000);
    }
    fetchPositions();
  };

  if (loading && positions.length === 0) {
    return (
      <div className="card" style={{ padding: "36px 20px", textAlign: "center" }}>
        <span className="pulse-dot" style={{ width: "10px", height: "10px", margin: "0 auto 10px" }} />
        <p style={{ color: "#94a3b8", fontSize: "0.85rem" }}>Syncing portfolio telemetry...</p>
      </div>
    );
  }

  const isNeg = totalPnL < 0;

  return (
    <div style={{ paddingBottom: "20px" }}>
      {error && (
        <div className="message error" style={{ marginBottom: "10px" }}>
          <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>error</span>
          <span style={{ flex: 1 }}>{error}</span>
          <button onClick={() => setError("")} style={{ background: "none", border: "none", color: "#f87171", fontSize: "16px" }}>✕</button>
        </div>
      )}

      {banner && (
        <div className="message success" style={{ marginBottom: "10px" }}>
          <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>check_circle</span>
          <span>{banner}</span>
        </div>
      )}

      {/* STITCH PORTFOLIO MTM P&L SUMMARY CARD */}
      {allProcessed.length > 0 && (
        <div style={{
          background: isNeg
            ? "linear-gradient(135deg, rgba(239, 68, 68, 0.14) 0%, #0d1424 65%)"
            : "linear-gradient(135deg, rgba(16, 185, 129, 0.14) 0%, #0d1424 65%)",
          border: `1px solid ${isNeg ? "rgba(239, 68, 68, 0.3)" : "rgba(16, 185, 129, 0.28)"}`,
          borderRadius: "14px",
          padding: "14px",
          marginBottom: "10px",
          boxShadow: "0 4px 18px rgba(0,0,0,0.4)"
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span style={{ fontSize: "0.68rem", color: "#94a3b8", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                Total MTM P&amp;L
              </span>
              <span style={{
                fontSize: "0.65rem",
                fontWeight: 700,
                fontFamily: "JetBrains Mono, monospace",
                background: "rgba(59, 130, 246, 0.15)",
                color: "#60a5fa",
                padding: "1px 6px",
                borderRadius: "5px"
              }}>
                {openCount} Open
              </span>
            </div>

            <button
              onClick={fetchPositions}
              disabled={loading || actionLoading}
              style={{
                background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(255,255,255,0.1)",
                color: "#94a3b8",
                padding: "4px 8px",
                borderRadius: "7px",
                display: "flex",
                alignItems: "center",
                gap: "4px",
                fontSize: "0.7rem",
                fontWeight: 700
              }}
              title="Refresh Positions & LTP"
            >
              <span className={`material-symbols-outlined ${loading ? "animate-spin" : ""}`} style={{ fontSize: "14px" }}>sync</span>
              <span>Sync</span>
            </button>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "10px" }}>
            <div style={{
              fontSize: "1.65rem",
              fontWeight: 900,
              color: isNeg ? "#f87171" : "#34d399",
              fontFamily: "JetBrains Mono, monospace",
              letterSpacing: "-0.02em",
              lineHeight: 1.1
            }}>
              {formatInr(totalPnL)}
            </div>

            {openCount > 0 && (
              <button
                onClick={() => setConfirmExitAll(true)}
                disabled={actionLoading}
                style={{
                  background: "rgba(239, 68, 68, 0.14)",
                  border: "1px solid rgba(239, 68, 68, 0.35)",
                  color: "#f87171",
                  padding: "6px 10px",
                  borderRadius: "8px",
                  fontSize: "0.72rem",
                  fontWeight: 800,
                  display: "flex",
                  alignItems: "center",
                  gap: "4px"
                }}
              >
                <span className="material-symbols-outlined" style={{ fontSize: "14px" }}>warning</span>
                <span>Square Off All</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* FILTER PILLS (SCROLLABLE TRACK) */}
      {allProcessed.length > 0 && (
        <div style={{
          display: "flex",
          gap: "6px",
          overflowX: "auto",
          paddingBottom: "8px",
          marginBottom: "4px",
          scrollbarWidth: "none"
        }}>
          {[
            { id: "ALL", label: `All (${allProcessed.length})` },
            ...underlyingNames.map(n => ({
              id: n,
              label: `${n} (${allProcessed.filter(p => (p.sym || "OTHER") === n).length})`
            })),
            { id: "LONG", label: `Long (${longCount})` },
            { id: "SHORT", label: `Short (${shortCount})` }
          ].map(pill => {
            const active = filter === pill.id;
            return (
              <button
                key={pill.id}
                onClick={() => setFilter(pill.id)}
                style={{
                  padding: "5px 12px",
                  borderRadius: "999px",
                  border: active ? "1px solid #3b82f6" : "1px solid rgba(255,255,255,0.08)",
                  background: active ? "#3b82f6" : "#0d1424",
                  color: active ? "#fff" : "#94a3b8",
                  fontSize: "0.72rem",
                  fontWeight: 700,
                  whiteSpace: "nowrap",
                  fontFamily: "JetBrains Mono, monospace"
                }}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      )}

      {/* POSITIONS BLOTTER */}
      {Object.keys(groupedPositions).length === 0 ? (
        <div className="card" style={{ padding: "40px 20px", textAlign: "center" }}>
          <span className="material-symbols-outlined" style={{ fontSize: "36px", color: "#64748b", marginBottom: "8px" }}>
            account_balance_wallet
          </span>
          <p style={{ color: "#fff", fontWeight: 700, fontSize: "0.95rem" }}>
            {allProcessed.length === 0 ? "No Open Positions" : "No Positions Match Filter"}
          </p>
          <p style={{ color: "#64748b", fontSize: "0.78rem", marginTop: "4px" }}>
            {allProcessed.length === 0
              ? "Tap B or S on the Option Chain to deploy your first position."
              : "Switch filter pills above to view other positions."}
          </p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {Object.keys(groupedPositions).sort().map(groupKey => {
            const groupRows = groupedPositions[groupKey];
            const groupPnl = groupRows.reduce((acc, r) => acc + r.metrics.pnl, 0);
            const gNeg = groupPnl < 0;

            return (
              <div key={groupKey} style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                {/* Group Subtotal Header */}
                <div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "5px 10px",
                  borderRadius: "8px",
                  background: "rgba(255,255,255,0.03)",
                  border: "1px solid rgba(255,255,255,0.05)"
                }}>
                  <span style={{ fontSize: "0.74rem", fontWeight: 800, color: "#93c5fd", fontFamily: "JetBrains Mono, monospace", letterSpacing: "0.05em" }}>
                    {groupKey} ({groupRows.length})
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    <span style={{ fontSize: "0.62rem", color: "#64748b", fontWeight: 700 }}>SUBTOTAL</span>
                    <span style={{ fontSize: "0.8rem", fontWeight: 800, color: gNeg ? "#f87171" : "#34d399", fontFamily: "JetBrains Mono, monospace" }}>
                      {formatInr(groupPnl)}
                    </span>
                  </div>
                </div>

                {/* Compact Tap-to-Expand Contract Cards */}
                {groupRows.map((pos, idx) => {
                  const { netQty, avgPrice, pnl, currentLtp, lotSize, numLots } = pos.metrics;
                  const rowNeg = pnl < 0;
                  const isOpen = netQty !== 0;
                  const rowKey = `${pos.trdSym}-${idx}`;
                  const isExpanded = expandedKey === rowKey;

                  return (
                    <div
                      key={rowKey}
                      style={{
                        background: isExpanded ? "#111a2e" : "#0d1424",
                        border: isExpanded ? "1px solid rgba(59, 130, 246, 0.45)" : "1px solid rgba(255, 255, 255, 0.07)",
                        borderRadius: "10px",
                        padding: "10px 12px",
                        transition: "all 0.15s ease"
                      }}
                    >
                      {/* Compact 2-Line Main Row */}
                      <div
                        onClick={() => setExpandedKey(isExpanded ? null : rowKey)}
                        style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer", gap: "8px" }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                            <strong style={{ fontSize: "0.9rem", color: "#fff", fontFamily: "JetBrains Mono, monospace" }}>
                              {pos.sym} {pos.stkPrc ? parseFloat(pos.stkPrc) : ""} {pos.optTp || ""}
                            </strong>
                            <span style={{
                              fontSize: "0.6rem",
                              fontWeight: 700,
                              padding: "1px 5px",
                              borderRadius: "4px",
                              background: "rgba(255,255,255,0.06)",
                              color: "#94a3b8"
                            }}>
                              {pos.prod || "NRML"}
                            </span>
                            <span style={{
                              fontSize: "0.66rem",
                              fontWeight: 800,
                              fontFamily: "JetBrains Mono, monospace",
                              padding: "1px 6px",
                              borderRadius: "4px",
                              background: netQty > 0 ? "rgba(16,185,129,0.14)" : netQty < 0 ? "rgba(239,68,68,0.14)" : "rgba(148,163,184,0.14)",
                              color: netQty > 0 ? "#34d399" : netQty < 0 ? "#f87171" : "#94a3b8"
                            }}>
                              {netQty > 0 ? `+${netQty}` : netQty} ({numLots}x)
                            </span>
                          </div>

                          <div style={{ fontSize: "0.72rem", color: "#64748b", marginTop: "4px", fontFamily: "JetBrains Mono, monospace" }}>
                            Avg <span style={{ color: "#cbd5e1" }}>₹{avgPrice.toFixed(2)}</span>
                            {" → "}
                            LTP <span style={{ color: "#34d399", fontWeight: 700 }}>₹{currentLtp ? currentLtp.toFixed(2) : "—"}</span>
                          </div>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
                          <div style={{ textAlign: "right" }}>
                            <div style={{
                              fontSize: "0.98rem",
                              fontWeight: 900,
                              color: rowNeg ? "#f87171" : "#34d399",
                              fontFamily: "JetBrains Mono, monospace"
                            }}>
                              {formatInr(pnl)}
                            </div>
                          </div>
                          <span
                            className="material-symbols-outlined"
                            style={{
                              fontSize: "18px",
                              color: "#64748b",
                              transform: isExpanded ? "rotate(180deg)" : "rotate(0deg)",
                              transition: "transform 0.15s ease"
                            }}
                          >
                            expand_more
                          </span>
                        </div>
                      </div>

                      {/* Tap-to-Expand Action Drawer */}
                      {isExpanded && (
                        <div style={{
                          display: "flex",
                          gap: "8px",
                          marginTop: "10px",
                          paddingTop: "10px",
                          borderTop: "1px solid rgba(255,255,255,0.06)"
                        }}>
                          <button
                            onClick={() => openOrderModal(pos, "BUY", lotSize)}
                            style={{
                              flex: 1, padding: "8px", background: "rgba(16, 185, 129, 0.15)", color: "#34d399",
                              border: "1px solid rgba(16, 185, 129, 0.35)", borderRadius: "8px", fontWeight: 800,
                              fontSize: "0.76rem", minHeight: "36px"
                            }}
                          >
                            + BUY
                          </button>
                          <button
                            onClick={() => openOrderModal(pos, "SELL", lotSize)}
                            style={{
                              flex: 1, padding: "8px", background: "rgba(239, 68, 68, 0.15)", color: "#f87171",
                              border: "1px solid rgba(239, 68, 68, 0.35)", borderRadius: "8px", fontWeight: 800,
                              fontSize: "0.76rem", minHeight: "36px"
                            }}
                          >
                            - SELL
                          </button>
                          {isOpen && (
                            <button
                              onClick={() => openOrderModal(pos, "EXIT", Math.abs(netQty))}
                              style={{
                                flex: 1.2, padding: "8px", background: "rgba(245, 158, 11, 0.2)",
                                color: "#fbbf24", border: "1px solid #f59e0b", borderRadius: "8px", fontWeight: 900,
                                fontSize: "0.76rem", minHeight: "36px"
                              }}
                            >
                              ⚡ EXIT
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {/* SQUARE OFF ALL CONFIRMATION SHEET */}
      {confirmExitAll && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)",
          backdropFilter: "blur(4px)", zIndex: 2050,
          display: "flex", flexDirection: "column", justifyContent: "flex-end"
        }} onClick={() => setConfirmExitAll(false)}>
          <div style={{
            background: "#0d1424", borderTop: "1px solid rgba(255,255,255,0.12)",
            borderTopLeftRadius: "20px", borderTopRightRadius: "20px",
            padding: "20px", paddingBottom: "max(26px, env(safe-area-inset-bottom))"
          }} onClick={e => e.stopPropagation()}>
            <div style={{ width: "40px", height: "4px", background: "rgba(255,255,255,0.2)", borderRadius: "2px", margin: "0 auto 14px" }} />
            <h3 style={{ fontSize: "1.05rem", fontWeight: 800, color: "#f87171", marginBottom: "6px" }}>
              Square Off All {openCount} Open Positions?
            </h3>
            <p style={{ fontSize: "0.82rem", color: "#94a3b8", marginBottom: "16px" }}>
              This will immediately send Market exit orders for all open legs.
            </p>
            <div style={{ display: "flex", gap: "10px" }}>
              <button
                onClick={() => setConfirmExitAll(false)}
                style={{
                  flex: 1, padding: "13px", background: "#121a2c", color: "#cbd5e1",
                  border: "1px solid rgba(255,255,255,0.08)", borderRadius: "10px", fontWeight: 700
                }}
              >
                Cancel
              </button>
              <button
                onClick={executeSquareOffAll}
                style={{
                  flex: 1.3, padding: "13px", background: "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)",
                  color: "#fff", border: "none", borderRadius: "10px", fontWeight: 900
                }}
              >
                CONFIRM EXIT ALL
              </button>
            </div>
          </div>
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
