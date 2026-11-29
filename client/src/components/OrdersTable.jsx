import React, { useState } from "react";
import { ApiClient, getErrorMessage } from "../apiClient";

export function OrdersTable({ orders, loading, onRefresh }) {
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [modifyModal, setModifyModal] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState("");

  const getOrderId = (ord) => {
    if (!ord) return "";
    return (
      ord.nOdrNo || 
      ord.nOrderNo || 
      ord.ordNo || 
      ord.orderId || 
      ord.ordId || 
      ord.nOdrNum || 
      ""
    );
  };

  const formatTime = (timeStr) => {
    if (!timeStr) return "-";
    try {
      const date = new Date(timeStr);
      if (isNaN(date)) return timeStr;
      return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      return timeStr;
    }
  };

  const getStatusBadge = (status) => {
    const s = (status || "").toLowerCase();
    if (s.includes("complete") || s.includes("traded")) {
      return <span style={{ background: "rgba(16, 185, 129, 0.15)", color: "#34d399", padding: "3px 8px", borderRadius: "5px", fontSize: "0.7rem", fontWeight: 800 }}>COMPLETE</span>;
    }
    if (s.includes("reject")) {
      return <span style={{ background: "rgba(239, 68, 68, 0.15)", color: "#f87171", padding: "3px 8px", borderRadius: "5px", fontSize: "0.7rem", fontWeight: 800 }}>REJECTED</span>;
    }
    if (s.includes("cancel")) {
      return <span style={{ background: "rgba(148, 163, 184, 0.15)", color: "#94a3b8", padding: "3px 8px", borderRadius: "5px", fontSize: "0.7rem", fontWeight: 800 }}>CANCELLED</span>;
    }
    if (s.includes("open") || s.includes("pending")) {
      return <span style={{ background: "rgba(245, 158, 11, 0.15)", color: "#fbbf24", padding: "3px 8px", borderRadius: "5px", fontSize: "0.7rem", fontWeight: 800 }}>OPEN</span>;
    }
    return <span style={{ background: "rgba(255, 255, 255, 0.1)", color: "#fff", padding: "3px 8px", borderRadius: "5px", fontSize: "0.7rem", fontWeight: 800 }}>{status.toUpperCase()}</span>;
  };

  const getCleanSymbol = (ord) => {
    if (ord.trdSym) return ord.trdSym;
    if (ord.sym) {
      const strike = ord.stkPrc || ord.strike || "";
      const optType = ord.optTp || ord.type || "";
      return `${ord.sym} ${strike} ${optType}`.trim();
    }
    return "UNKNOWN CONTRACT";
  };

  const handleCancelOrder = async (ord) => {
    const targetOrderId = getOrderId(ord);
    if (!targetOrderId) {
      setError("Could not determine valid Order ID to cancel.");
      return;
    }

    if (!window.confirm(`Cancel order for ${getCleanSymbol(ord)}?`)) return;
    setActionLoading(true);
    setError("");
    try {
      await ApiClient.cancelOrder(targetOrderId);
      if (onRefresh) onRefresh();
    } catch (err) {
      setError(`Cancel Failed: ${getErrorMessage(err)}`);
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmModify = async () => {
    if (!modifyModal) return;
    const targetOrderId = getOrderId(modifyModal);

    if (!targetOrderId) {
      setError("Could not determine valid Order ID for modification.");
      return;
    }

    setActionLoading(true);
    setError("");
    try {
      await ApiClient.modifyOrder({
        orderId: String(targetOrderId),
        price: modifyModal.priceType === "MKT" ? 0 : Number(modifyModal.price),
        quantity: Number(modifyModal.quantity),
        priceType: modifyModal.priceType,
        trading_symbol: modifyModal.trdSym || modifyModal.trading_symbol || getCleanSymbol(modifyModal)
      });
      setModifyModal(null);
      if (onRefresh) onRefresh();
    } catch (err) {
      setError(`Modification Failed: ${getErrorMessage(err)}`);
    } finally {
      setActionLoading(false);
    }
  };

  if (loading && orders.length === 0) {
    return (
      <div className="card" style={{ padding: "30px", textAlign: "center" }}>
        <span className="pulse-dot" style={{ width: "10px", height: "10px", margin: "0 auto 10px" }} />
        <p style={{ color: "#94a3b8", fontSize: "0.85rem" }}>Loading order telemetry...</p>
      </div>
    );
  }

  const sortedOrders = [...orders].sort((a, b) => {
    const timeA = new Date(a.updTm || a.exchTm || a.ordTm || 0).getTime();
    const timeB = new Date(b.updTm || b.exchTm || b.ordTm || 0).getTime();
    return timeB - timeA;
  });

  return (
    <div style={{ paddingBottom: "20px" }}>
      {error && (
        <div className="message error" style={{ marginBottom: "12px" }}>
          <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>error</span>
          <span style={{ flex: 1 }}>{error}</span>
          <button onClick={() => setError("")} style={{ background: "none", border: "none", color: "#f87171", fontSize: "16px" }}>✕</button>
        </div>
      )}
      
      {/* HEADER WITH SYNC */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", padding: "0 4px" }}>
        <div>
          <h2 style={{ fontSize: "1.05rem", fontWeight: 800, color: "#fff" }}>Order Book ({orders.length})</h2>
          <span style={{ fontSize: "0.72rem", color: "#64748b" }}>Audited executions & broker transmissions</span>
        </div>
        <button
          onClick={onRefresh}
          style={{
            background: "rgba(255,255,255,0.06)",
            border: "1px solid rgba(255,255,255,0.1)",
            color: "#94a3b8",
            padding: "6px 12px",
            borderRadius: "8px",
            fontSize: "0.75rem",
            fontWeight: 700,
            display: "flex",
            alignItems: "center",
            gap: "4px"
          }}
        >
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>sync</span>
          <span>Refresh</span>
        </button>
      </div>

      {sortedOrders.length === 0 ? (
        <div className="card" style={{ padding: "40px 20px", textAlign: "center" }}>
          <span className="material-symbols-outlined" style={{ fontSize: "36px", color: "#64748b", marginBottom: "8px" }}>
            receipt_long
          </span>
          <p style={{ color: "#fff", fontWeight: 700, fontSize: "0.95rem" }}>No orders placed today</p>
          <p style={{ color: "#64748b", fontSize: "0.78rem", marginTop: "4px" }}>
            Your executions will appear here in chronological order.
          </p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          {sortedOrders.map((ord, idx) => {
            const trdType = (ord.trdType || ord.trdTyp || ord.transType || "").toUpperCase();
            const isBuy = trdType.includes("B") || (ord.side && ord.side.toUpperCase() === "BUY");
            
            const ordStatus = (ord.ordSt || ord.status || "").toLowerCase();
            const isOpen = ordStatus.includes("open") || ordStatus.includes("pending");
            const isRejected = ordStatus.includes("reject");
            const isTraded = ordStatus.includes("complete") || ordStatus.includes("traded");

            const symbolDisplay = getCleanSymbol(ord);
            const filledQty = ord.fldQty || (isTraded ? (ord.ordQty || ord.qty) : 0);
            const totalQty = ord.ordQty || ord.qty || 0;
            const priceDisplay = parseFloat(ord.avgPrc || ord.prc || ord.price || 0).toFixed(2);
            const timeDisplay = formatTime(ord.updTm || ord.exchTm || ord.ordTm);

            return (
              <div 
                key={idx} 
                className="card"
                style={{ padding: "14px", margin: 0, border: isOpen ? "1px solid #f59e0b" : "1px solid rgba(255,255,255,0.08)" }}
              >
                {/* Top Row: Side, Full Symbol, Status Badge */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ 
                      background: isBuy ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.15)", 
                      color: isBuy ? "#34d399" : "#f87171", 
                      padding: "2px 6px", 
                      borderRadius: "4px", 
                      fontWeight: 900, 
                      fontSize: "0.7rem",
                      fontFamily: "JetBrains Mono, monospace"
                    }}>
                      {isBuy ? "BUY" : "SELL"}
                    </span>

                    <strong style={{ fontSize: "0.95rem", color: "#f8fafc", fontFamily: "JetBrains Mono, monospace" }}>
                      {symbolDisplay}
                    </strong>
                  </div>

                  <div>{getStatusBadge(ord.ordSt)}</div>
                </div>

                {/* Data Row */}
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.78rem", color: "#94a3b8", marginTop: "10px" }}>
                  <div>Qty: <strong style={{ color: "#fff", fontFamily: "JetBrains Mono, monospace" }}>{filledQty} / {totalQty}</strong></div>
                  <div>Price: <strong style={{ color: "#fff", fontFamily: "JetBrains Mono, monospace" }}>₹{priceDisplay}</strong></div>
                  <div>Time: <strong style={{ color: "#fff", fontFamily: "JetBrains Mono, monospace" }}>{timeDisplay}</strong></div>
                </div>

                {/* Rejection reason banner */}
                {isRejected && ord.rejRsn && (
                  <div style={{ fontSize: "0.72rem", color: "#f87171", background: "rgba(239, 68, 68, 0.1)", padding: "6px 10px", borderRadius: "6px", marginTop: "8px" }}>
                    ⚠️ {ord.rejRsn}
                  </div>
                )}

                {/* Action Buttons */}
                <div style={{ display: "flex", gap: "8px", borderTop: "1px solid rgba(255,255,255,0.05)", paddingTop: "10px", marginTop: "10px" }}>
                  {isOpen && (
                    <>
                      <button 
                        onClick={() => {
                          const orderId = getOrderId(ord);
                          setModifyModal({
                            ...ord,
                            orderId: orderId,
                            nOdrNo: orderId,
                            priceType: ord.prcTp === "MKT" || ord.priceType === "MKT" ? "MKT" : "LMT",
                            price: ord.prc || ord.price || "0",
                            quantity: totalQty
                          });
                        }}
                        style={{ flex: 1, padding: "8px", background: "rgba(245, 158, 11, 0.15)", color: "#fbbf24", border: "1px solid #f59e0b", borderRadius: "8px", fontWeight: 800, fontSize: "0.78rem", minHeight: "36px" }}
                      >
                        ✎ MODIFY
                      </button>

                      <button 
                        onClick={() => handleCancelOrder(ord)}
                        style={{ flex: 1, padding: "8px", background: "rgba(239, 68, 68, 0.15)", color: "#f87171", border: "1px solid rgba(239, 68, 68, 0.3)", borderRadius: "8px", fontWeight: 800, fontSize: "0.78rem", minHeight: "36px" }}
                      >
                        ✕ CANCEL
                      </button>
                    </>
                  )}

                  <button 
                    onClick={() => setSelectedOrder(ord)}
                    style={{ flex: 1, padding: "8px", background: "rgba(255, 255, 255, 0.05)", color: "#cbd5e1", border: "1px solid rgba(255, 255, 255, 0.1)", borderRadius: "8px", fontWeight: 700, fontSize: "0.78rem", minHeight: "36px" }}
                  >
                    DETAILS
                  </button>
                </div>

              </div>
            );
          })}
        </div>
      )}

      {/* DETAIL MODAL BOTTOM SHEET */}
      {selectedOrder && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)",
          backdropFilter: "blur(4px)", zIndex: 2000,
          display: "flex", flexDirection: "column", justifyContent: "flex-end"
        }} onClick={() => setSelectedOrder(null)}>
          <div style={{
            background: "#0d1424", borderTop: "1px solid rgba(255,255,255,0.12)",
            borderTopLeftRadius: "20px", borderTopRightRadius: "20px",
            padding: "18px", paddingBottom: "max(24px, env(safe-area-inset-bottom))",
            maxHeight: "80vh", overflowY: "auto"
          }} onClick={e => e.stopPropagation()}>
            <div style={{ width: "40px", height: "4px", background: "rgba(255,255,255,0.2)", borderRadius: "2px", margin: "0 auto 12px" }} />
            
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
              <h3 style={{ fontSize: "1.05rem", fontWeight: 800, color: "#fff" }}>Order Telemetry Details</h3>
              <button onClick={() => setSelectedOrder(null)} style={{ background: "none", border: "none", color: "#94a3b8", fontSize: "20px" }}>✕</button>
            </div>

            <pre style={{
              background: "#090e1a", padding: "12px", borderRadius: "10px",
              border: "1px solid rgba(255,255,255,0.06)", color: "#94a3b8",
              fontSize: "0.72rem", overflowX: "auto", fontFamily: "JetBrains Mono, monospace"
            }}>
              {JSON.stringify(selectedOrder, null, 2)}
            </pre>
          </div>
        </div>
      )}

      {/* MODIFY MODAL BOTTOM SHEET */}
      {modifyModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)",
          backdropFilter: "blur(4px)", zIndex: 2000,
          display: "flex", flexDirection: "column", justifyContent: "flex-end"
        }} onClick={() => setModifyModal(null)}>
          <div style={{
            background: "#0d1424", borderTop: "1px solid rgba(255,255,255,0.12)",
            borderTopLeftRadius: "20px", borderTopRightRadius: "20px",
            padding: "18px", paddingBottom: "max(24px, env(safe-area-inset-bottom))"
          }} onClick={e => e.stopPropagation()}>
            <div style={{ width: "40px", height: "4px", background: "rgba(255,255,255,0.2)", borderRadius: "2px", margin: "0 auto 12px" }} />

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
              <h3 style={{ fontSize: "1.05rem", fontWeight: 800, color: "#fff" }}>Modify Pending Order</h3>
              <button onClick={() => setModifyModal(null)} style={{ background: "none", border: "none", color: "#94a3b8", fontSize: "20px" }}>✕</button>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "14px" }}>
              <div>
                <label>Quantity</label>
                <input
                  type="number"
                  value={modifyModal.quantity}
                  onChange={e => setModifyModal({ ...modifyModal, quantity: e.target.value })}
                />
              </div>
              <div>
                <label>Order Type</label>
                <select
                  value={modifyModal.priceType}
                  onChange={e => setModifyModal({ ...modifyModal, priceType: e.target.value })}
                >
                  <option value="MKT">MKT</option>
                  <option value="LMT">LMT</option>
                </select>
              </div>
            </div>

            {modifyModal.priceType === "LMT" && (
              <div style={{ marginBottom: "14px" }}>
                <label>Price (₹)</label>
                <input
                  type="number"
                  step="0.05"
                  value={modifyModal.price}
                  onChange={e => setModifyModal({ ...modifyModal, price: e.target.value })}
                />
              </div>
            )}

            <button
              onClick={handleConfirmModify}
              disabled={actionLoading}
              style={{
                width: "100%", padding: "14px",
                background: "linear-gradient(135deg, #f59e0b 0%, #d97706 100%)",
                color: "#fff", border: "none", borderRadius: "10px",
                fontWeight: 900, fontSize: "0.95rem", minHeight: "50px"
              }}
            >
              {actionLoading ? "MODIFYING..." : "CONFIRM MODIFICATION"}
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
