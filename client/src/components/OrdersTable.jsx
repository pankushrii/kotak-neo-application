import React from "react";
import { ApiClient } from "../apiClient";

export function OrdersTable({ orders, loading, onRefresh }) {
  
  const formatTime = (timeStr) => {
    if (!timeStr) return "-";
    try {
      const date = new Date(timeStr);
      if (isNaN(date)) return timeStr.split(" ")[1] || timeStr;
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
      return <span style={{ background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b', padding: '4px 10px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 'bold' }}>PENDING</span>;
    }
    return <span style={{ background: 'rgba(255, 255, 255, 0.1)', color: '#fff', padding: '4px 10px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: 'bold' }}>{status.toUpperCase()}</span>;
  };

  if (loading && orders.length === 0) {
    return <div className="card"><p style={{ color: '#94a3b8', padding: '20px', textAlign: 'center' }}>Loading order book...</p></div>;
  }

  // Sort orders: Most recent first
  const sortedOrders = [...orders].sort((a, b) => {
    const timeA = new Date(a.updTm || a.exchTm || 0).getTime();
    const timeB = new Date(b.updTm || b.exchTm || 0).getTime();
    return timeB - timeA;
  });

  return (
    <div className="card">
      <div className="card-head">
        <h2>Order Book ({orders.length})</h2>
        <button 
          onClick={onRefresh} 
          style={{ background: 'transparent', border: '1px solid var(--border-subtle)', color: '#fff', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '0.8rem' }}
        >
          ↻ Refresh Orders
        </button>
      </div>

      {sortedOrders.length === 0 ? (
        <div style={{ padding: '40px 20px', textAlign: 'center', color: '#94a3b8' }}>
          No orders placed today.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {sortedOrders.map((ord, idx) => {
            const isBuy = ord.trnsTp === "B" || ord.trnsTp === "BUY";
            const isPending = (ord.ordSt || "").toLowerCase().includes("open") || (ord.ordSt || "").toLowerCase().includes("pending");
            const isRejected = (ord.ordSt || "").toLowerCase().includes("reject");
            let symName = ord.trdSym || ord.sym || "-";

            return (
              <div 
                key={idx} 
                style={{
                  background: '#141c2e',
                  border: isPending ? '1px solid #f59e0b' : '1px solid rgba(255,255,255,0.08)',
                  borderRadius: '8px',
                  padding: '12px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px'
                }}
              >
                {/* Header Row: Symbol, Side, Status */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ 
                      background: isBuy ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)', 
                      color: isBuy ? '#10b981' : '#ef4444', 
                      padding: '2px 8px', 
                      borderRadius: '4px', 
                      fontWeight: 'bold', 
                      fontSize: '0.75rem' 
                    }}>
                      {isBuy ? "BUY" : "SELL"}
                    </span>
                    <strong style={{ fontSize: '0.95rem' }}>{symName.replace(/^[A-Z]+\d+/, "")}</strong>
                  </div>
                  <div>{getStatusBadge(ord.ordSt)}</div>
                </div>

                {/* Data Row: Price & Quantity details */}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem', color: '#94a3b8' }}>
                  <div>
                    Qty: <strong style={{ color: '#fff' }}>{ord.fldQty || 0} / {ord.ordQty || 0}</strong>
                  </div>
                  <div>
                    Price: <strong style={{ color: '#fff' }}>{ord.avgPrc > 0 ? `₹${parseFloat(ord.avgPrc).toFixed(2)}` : ord.prc > 0 ? `₹${parseFloat(ord.prc).toFixed(2)} (Limit)` : 'MKT'}</strong>
                  </div>
                  <div>Time: {formatTime(ord.updTm || ord.exchTm)}</div>
                </div>

                {/* Show Rejection Reason if failed */}
                {isRejected && ord.rejRsn && (
                  <div style={{ fontSize: '0.75rem', color: '#ef4444', background: 'rgba(239, 68, 68, 0.1)', padding: '6px 8px', borderRadius: '4px', marginTop: '2px' }}>
                    ⚠️ {ord.rejRsn}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
