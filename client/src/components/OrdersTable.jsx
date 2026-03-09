import React from "react";

export function OrdersTable({ orders, loading }) {
  
  // Format Kotak's timestamp (usually "DD-MMM-YYYY HH:mm:ss" or standard ISO)
  const formatTime = (timeStr) => {
    if (!timeStr) return "-";
    try {
      const date = new Date(timeStr);
      if (isNaN(date)) return timeStr.split(" ")[1] || timeStr; // Fallback if format is weird
      return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      return timeStr;
    }
  };

  // Status Badge styling logic
  const getStatusBadge = (status) => {
    const s = (status || "").toLowerCase();
    if (s.includes("complete") || s.includes("traded")) return <span className="ord-status complete">COMPLETE</span>;
    if (s.includes("reject")) return <span className="ord-status rejected">REJECTED</span>;
    if (s.includes("cancel")) return <span className="ord-status cancelled">CANCELLED</span>;
    if (s.includes("open") || s.includes("pending")) return <span className="ord-status pending">PENDING</span>;
    return <span className="ord-status default">{status.toUpperCase()}</span>;
  };

  if (loading && orders.length === 0) {
    return <div className="card"><p style={{color: '#9ca3af', padding: '20px'}}>Loading orders...</p></div>;
  }

  // Sort orders by most recent first (assuming updTm or exchTm exists)
  const sortedOrders = [...orders].sort((a, b) => {
    const timeA = new Date(a.updTm || a.exchTm || 0).getTime();
    const timeB = new Date(b.updTm || b.exchTm || 0).getTime();
    return timeB - timeA;
  });

  return (
    <div className="card position-card">
      <div className="card-head">
        <h2>Order Book <span className="pos-count">({orders.length})</span></h2>
      </div>

      <div className="table-wrapper">
        <table className="spacious-table">
          <thead>
            <tr>
              <th className="align-left">Time</th>
              <th className="align-left">Instrument</th>
              <th className="align-center">Type</th>
              <th className="align-right">Qty (Filled/Total)</th>
              <th className="align-right">Price</th>
              <th className="align-center">Status</th>
            </tr>
          </thead>
          <tbody>
            {sortedOrders.length === 0 ? (
              <tr><td colSpan="6" className="empty-state">No orders placed today.</td></tr>
            ) : (
              sortedOrders.map((ord, idx) => {
                // Kotak fields: trdSym, trnsTp (B/S), ordQty, fldQty, prc, avgPrc, ordSt, rejRsn
                const isBuy = ord.trnsTp === "B" || ord.trnsTp === "BUY";
                const isRejected = (ord.ordSt || "").toLowerCase().includes("reject");
                
                // Format Name nicely
                let symName = ord.trdSym || ord.sym || "-";
                symName = symName.replace(/^[A-Z]+\d{5}/, ""); // Clean up options strings if needed

                return (
                  <tr key={idx} className={isRejected ? "row-rejected" : ""}>
                    
                    {/* Time Column */}
                    <td className="align-left" style={{ color: '#94a3b8', fontSize: '0.85rem' }}>
                      {formatTime(ord.updTm || ord.exchTm)}
                    </td>

                    {/* Instrument Column */}
                    <td className="align-left">
                      <div className="inst-group">
                        <span className="inst-name">{symName}</span>
                      </div>
                      <div className="inst-sub">
                        {ord.prod} | {ord.ordTp}
                      </div>
                    </td>

                    {/* Transaction Type Column */}
                    <td className="align-center">
                      <span className={`inst-type ${isBuy ? 'CE' : 'PE'}`} style={{ padding: '4px 10px' }}>
                        {isBuy ? "BUY" : "SELL"}
                      </span>
                    </td>

                    {/* Quantity Column */}
                    <td className="align-right">
                      <div className="qty-val">
                        <span style={{ color: ord.fldQty > 0 ? '#10b981' : '#f8fafc' }}>{ord.fldQty || 0}</span> 
                        <span style={{ color: '#64748b' }}> / {ord.ordQty || 0}</span>
                      </div>
                    </td>

                    {/* Price Column */}
                    <td className="align-right price-val">
                      <div>{ord.avgPrc > 0 ? `₹${parseFloat(ord.avgPrc).toFixed(2)}` : "-"}</div>
                      {ord.prc > 0 && ord.ordTp === "L" && (
                        <div className="inst-sub">Req: ₹{parseFloat(ord.prc).toFixed(2)}</div>
                      )}
                    </td>

                    {/* Status Column */}
                    <td className="align-center">
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                        {getStatusBadge(ord.ordSt)}
                        {isRejected && ord.rejRsn && (
                          <span className="reject-reason" title={ord.rejRsn}>
                            {ord.rejRsn.length > 25 ? ord.rejRsn.substring(0, 25) + '...' : ord.rejRsn}
                          </span>
                        )}
                      </div>
                    </td>

                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
