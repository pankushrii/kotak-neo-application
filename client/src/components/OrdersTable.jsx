import React, { useState } from "react";
import { ApiClient } from "../apiClient";

export function OrdersTable({ orders, loading, onRefresh }) {
  const [selectedOrder, setSelectedOrder] = useState(null); // Detail modal
  const [modifyModal, setModifyModal] = useState(null);     // Modify modal
  const [actionLoading, setActionLoading] = useState(false);

  // Helper to extract Order ID reliably across all Kotak Neo API schema formats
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
      return <span style={{ background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', padding: '4px 10px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 'bold' }}>COMPLETE</span>;
    }
    if (s.includes("reject")) {
      return <span style={{ background: 'rgba(239, 68, 68, 0.15)', color: '#ef4444', padding: '4px 10px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 'bold' }}>REJECTED</span>;
    }
    if (s.includes("cancel")) {
      return <span style={{ background: 'rgba(148, 163, 184, 0.15)', color: '#94a3b8', padding: '4px 10px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 'bold' }}>CANCELLED</span>;
    }
    if (s.includes("open") || s.includes("pending")) {
      return <span style={{ background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b', padding: '4px 10px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 'bold' }}>OPEN / PENDING</span>;
    }
    return <span style={{ background: 'rgba(255, 255, 255, 0.1)', color: '#fff', padding: '4px 10px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 'bold' }}>{status.toUpperCase()}</span>;
  };

  // Helper to construct clear symbol name (e.g., NIFTY 24500 CE)
  const getCleanSymbol = (ord) => {
    if (ord.trdSym) return ord.trdSym;
    if (ord.sym) {
      const strike = ord.stkPrc || ord.strike || "";
      const optType = ord.optTp || ord.type || "";
      return `${ord.sym} ${strike} ${optType}`.trim();
    }
    return "UNKNOWN CONTRACT";
  };

  // Handle Cancel Order
  const handleCancelOrder = async (ord) => {
    const targetOrderId = getOrderId(ord);
    if (!targetOrderId) {
      alert("❌ Error: Could not determine valid Order ID to cancel.");
      return;
    }

    if (!window.confirm(`Cancel order for ${getCleanSymbol(ord)}?`)) return;
    setActionLoading(true);
    try {
      await ApiClient.cancelOrder(targetOrderId);
      alert("✅ Cancel request submitted successfully.");
      if (onRefresh) onRefresh();
    } catch (err) {
      alert(`❌ Cancel Failed: ${err?.response?.data?.error || err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // Handle Modify Order Submission
  const handleConfirmModify = async () => {
    if (!modifyModal) return;

    const targetOrderId = getOrderId(modifyModal);

    if (!targetOrderId) {
      alert("❌ Error: Could not determine valid Order ID for modification.");
      return;
    }

    setActionLoading(true);
    try {
      await ApiClient.modifyOrder({
        orderId: String(targetOrderId),
        price: modifyModal.priceType === "MKT" ? 0 : Number(modifyModal.price),
        quantity: Number(modifyModal.quantity),
        priceType: modifyModal.priceType,
        trading_symbol: modifyModal.trdSym || modifyModal.trading_symbol || getCleanSymbol(modifyModal)
      });
      alert("✅ Order modified successfully!");
      setModifyModal(null);
      if (onRefresh) onRefresh();
    } catch (err) {
      alert(`❌ Modification Failed: ${err?.response?.data?.error || err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  if (loading && orders.length === 0) {
    return <div className="card"><p style={{ color: '#94a3b8', padding: '20px', textAlign: 'center' }}>Loading order book...</p></div>;
  }

  const sortedOrders = [...orders].sort((a, b) => {
    const timeA = new Date(a.updTm || a.exchTm || a.ordTm || 0).getTime();
    const timeB = new Date(b.updTm || b.exchTm || b.ordTm || 0).getTime();
    return timeB - timeA;
  });

  return (
    <div className="card">
      {actionLoading && <div className="loading-overlay"><div className="spinner"></div>Processing Request...</div>}

      {/* 1. ORDER MODIFY MODAL */}
      {modifyModal && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(4px)',
          zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px'
        }}>
          <div style={{
            background: '#0d1322', border: '1px solid #f59e0b',
            borderRadius: '12px', width: '100%', maxWidth: '420px', overflow: 'hidden'
          }}>
            <div style={{ padding: '14px 16px', background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)', color: '#fff', fontWeight: 'bold', display: 'flex', justifyContent: 'space-between' }}>
              <span>MODIFY ORDER</span>
              <button onClick={() => setModifyModal(null)} style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer' }}>✕</button>
            </div>

            <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <strong style={{ fontSize: '1rem' }}>{getCleanSymbol(modifyModal)}</strong>
                <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>Order ID: {getOrderId(modifyModal) || '-'}</div>
              </div>

              <div style={{ display: 'flex', gap: '10px' }}>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <label style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Quantity</label>
                  <input 
                    type="number" 
                    value={modifyModal.quantity} 
                    onChange={e => setModifyModal({ ...modifyModal, quantity: e.target.value })}
                    style={{ padding: '8px', background: '#141c2e', border: '1px solid rgba(255,255,255,0.1)', color: '#fff', borderRadius: '6px' }}
                  />
                </div>

                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <label style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Price Type</label>
                  <select 
                    value={modifyModal.priceType} 
                    onChange={e => setModifyModal({ ...modifyModal, priceType: e.target.value })}
                    style={{ padding: '8px', background: '#141c2e', border: '1px solid rgba(255,255,255,0.1)', color: '#fff', borderRadius: '6px' }}
                  >
                    <option value="LMT">Limit</option>
                    <option value="MKT">Market</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <label style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Limit Price</label>
                <input 
                  type="number" 
                  step="0.05"
                  disabled={modifyModal.priceType === "MKT"}
                  value={modifyModal.priceType === "MKT" ? "" : modifyModal.price} 
                  placeholder={modifyModal.priceType === "MKT" ? "Market Price" : "Enter New Price"}
                  onChange={e => setModifyModal({ ...modifyModal, price: e.target.value })}
                  style={{ padding: '8px', background: '#141c2e', border: '1px solid rgba(255,255,255,0.1)', color: '#fff', borderRadius: '6px', opacity: modifyModal.priceType === "MKT" ? 0.5 : 1 }}
                />
              </div>
            </div>

            <div style={{ padding: '12px 16px', background: '#090e1a', display: 'flex', gap: '10px' }}>
              <button onClick={() => setModifyModal(null)} style={{ flex: 1, padding: '10px', background: 'transparent', border: '1px solid rgba(255,255,255,0.1)', color: '#cbd5e1', borderRadius: '6px', cursor: 'pointer' }}>Cancel</button>
              <button onClick={handleConfirmModify} style={{ flex: 2, padding: '10px', background: '#f59e0b', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}>UPDATE ORDER</button>
            </div>
          </div>
        </div>
      )}

      {/* 2. ORDER DETAILS MODAL */}
      {selectedOrder && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(4px)',
          zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px'
        }}>
          <div style={{
            background: '#0d1322', border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: '12px', width: '100%', maxWidth: '480px', padding: '20px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', borderBottom: '1px solid rgba(255,255,255,0.08)', paddingBottom: '10px' }}>
              <h3>Order Audit Trail</h3>
              <button onClick={() => setSelectedOrder(null)} style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1.2rem' }}>✕</button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '0.85rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#94a3b8' }}>Contract:</span><strong>{getCleanSymbol(selectedOrder)}</strong></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#94a3b8' }}>Order ID:</span><code>{getOrderId(selectedOrder) || '-'}</code></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#94a3b8' }}>Status:</span>{getStatusBadge(selectedOrder.ordSt)}</div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#94a3b8' }}>Side / Product:</span><strong>{selectedOrder.trnsTp || selectedOrder.side} | {selectedOrder.prd || selectedOrder.product || 'NRML'}</strong></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#94a3b8' }}>Filled / Total Qty:</span><strong>{selectedOrder.fldQty || 0} / {selectedOrder.ordQty || selectedOrder.quantity || 0}</strong></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#94a3b8' }}>Average Execution Price:</span><strong>₹{parseFloat(selectedOrder.avgPrc || selectedOrder.prc || 0).toFixed(2)}</strong></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#94a3b8' }}>Exchange Time:</span><strong>{selectedOrder.exchTm || selectedOrder.updTm || selectedOrder.ordTm || '-'}</strong></div>
              {selectedOrder.rejRsn && (
                <div style={{ background: 'rgba(239,68,68,0.15)', color: '#ef4444', padding: '10px', borderRadius: '6px', marginTop: '8px' }}>
                  <strong>Rejection Reason:</strong> {selectedOrder.rejRsn}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* HEADER */}
      <div className="card-head">
        <h2>Order Book ({orders.length})</h2>
        <button 
          onClick={onRefresh} 
          style={{ background: 'transparent', border: '1px solid var(--border-subtle)', color: '#fff', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '0.8rem' }}
        >
          ↻ Refresh Orders
        </button>
      </div>

      {/* ORDER CARDS */}
      {sortedOrders.length === 0 ? (
        <div style={{ padding: '40px 20px', textAlign: 'center', color: '#94a3b8' }}>
          No orders placed today.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {sortedOrders.map((ord, idx) => {
            const isBuy = ord.trnsTp === "B" || ord.trnsTp === "BUY";
            const ordStatus = (ord.ordSt || "").toLowerCase();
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
                style={{
                  background: '#141c2e',
                  border: isOpen ? '1px solid #f59e0b' : '1px solid rgba(255,255,255,0.08)',
                  borderRadius: '8px',
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px'
                }}
              >
                {/* Header Row: Side, Full Symbol, Status Badge */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ 
                      background: isBuy ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)', 
                      color: isBuy ? '#10b981' : '#ef4444', 
                      padding: '3px 8px', 
                      borderRadius: '4px', 
                      fontWeight: 'bold', 
                      fontSize: '0.75rem' 
                    }}>
                      {isBuy ? "BUY" : "SELL"}
                    </span>

                    <strong style={{ fontSize: '1rem', color: '#f8fafc' }}>
                      {symbolDisplay}
                    </strong>
                  </div>

                  <div>{getStatusBadge(ord.ordSt)}</div>
                </div>

                {/* Data Row: Quantity, Execution Price, Timestamp */}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: '#94a3b8' }}>
                  <div>Qty: <strong style={{ color: '#fff' }}>{filledQty} / {totalQty}</strong></div>
                  <div>Price: <strong style={{ color: '#fff' }}>₹{priceDisplay}</strong></div>
                  <div>Time: <strong style={{ color: '#fff' }}>{timeDisplay}</strong></div>
                </div>

                {/* Rejection Message if present */}
                {isRejected && ord.rejRsn && (
                  <div style={{ fontSize: '0.75rem', color: '#ef4444', background: 'rgba(239, 68, 68, 0.1)', padding: '6px 8px', borderRadius: '4px' }}>
                    ⚠️ {ord.rejRsn}
                  </div>
                )}

                {/* Action Buttons: Modify / Cancel for Pending, Details for All */}
                <div style={{ display: 'flex', gap: '8px', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '8px' }}>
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
                        style={{ flex: 1, padding: '6px', background: 'rgba(245, 158, 11, 0.2)', color: '#f59e0b', border: '1px solid #f59e0b', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.8rem' }}
                      >
                        ✎ MODIFY
                      </button>

                      <button 
                        onClick={() => handleCancelOrder(ord)}
                        style={{ flex: 1, padding: '6px', background: 'rgba(239, 68, 68, 0.15)', color: '#ef4444', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.8rem' }}
                      >
                        ✕ CANCEL
                      </button>
                    </>
                  )}

                  <button 
                    onClick={() => setSelectedOrder(ord)}
                    style={{ flex: 1, padding: '6px', background: 'rgba(255, 255, 255, 0.05)', color: '#cbd5e1', border: '1px solid rgba(255, 255, 255, 0.1)', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.8rem' }}
                  >
                    🔍 DETAILS
                  </button>
                </div>

              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
