import React, { useEffect, useState, useMemo } from "react";
import { ApiClient } from "../apiClient";

export function PositionsTable() {
  const [positions, setPositions] = useState([]);
  const [ltps, setLtps] = useState({});
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState("");

  // Modal State for Buy / Sell / Exit
  const [orderModal, setOrderModal] = useState(null);

  useEffect(() => {
    fetchPositions();
  }, []);

  const fetchPositions = async () => {
    try {
      setLoading(true);
      const data = await ApiClient.getPositions();
      setPositions(data || []);
      if (data && data.length > 0) {
        fetchLivePrices(data);
      }
    } catch (err) {
      setError("Failed to load positions.");
    } finally {
      setLoading(false);
    }
  };

  // Fetch Live Prices for Open Positions
  const fetchLivePrices = async (posData) => {
    try {
      const tokensPayload = posData.map(p => ({
        instrumentToken: p.tok,
        exchangeSegment: p.exSeg || "nse_fo"
      }));
      const res = await ApiClient.getStrikePrices(tokensPayload);
      const priceArray = res?.success || res?.data || res || [];
      
      const newLtps = {};
      priceArray.forEach(p => {
        const tokenKey = p.instrumentToken || p.instrument_token || p.tok;
        const livePrice = parseFloat(p.ltp || p.last_price || 0);
        if (tokenKey) newLtps[tokenKey] = livePrice;
      });
      setLtps(newLtps);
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

  // Memoize positions calculation & total P&L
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

  // Open Order / Exit Modal & Auto-Fill Live LTP
  const openOrderModal = async (pos, actionType, defaultQty) => {
    let liveLtp = ltps[pos.tok] || 0;

    // Fetch fresh price on demand if missing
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
      actionType, // 'BUY', 'SELL', or 'EXIT'
      qty: defaultQty,
      priceType: "MKT",
      price: liveLtp ? liveLtp.toFixed(2) : "",
      currentLtp: liveLtp
    });
  };

  const confirmModalOrder = async () => {
    if (!orderModal) return;
    const { pos, actionType, qty, priceType, price } = orderModal;
    
    // Reverse side on EXIT
    let finalSide = actionType;
    if (actionType === "EXIT") {
      finalSide = pos.metrics.netQty > 0 ? "SELL" : "BUY";
    }

    setActionLoading(true);
    setOrderModal(null);
    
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
      alert(`❌ Order Failed: ${err?.response?.data?.error || err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  if (loading && positions.length === 0) {
    return <div className="card"><p style={{ padding: '20px', color: '#94a3b8', textAlign: 'center' }}>Loading positions...</p></div>;
  }

  return (
    <div className="card">
      {actionLoading && <div className="loading-overlay"><div className="spinner"></div>Processing Order...</div>}
      
      {/* ORDER / EXIT MODAL */}
      {orderModal && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(4px)',
          zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px'
        }}>
          <div style={{
            background: '#0d1322', border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: '12px', width: '100%', maxWidth: '400px', overflow: 'hidden'
          }}>
            {/* Modal Header */}
            <div style={{
              padding: '14px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              background: orderModal.actionType === 'EXIT' ? 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)' :
                          orderModal.actionType === 'BUY' ? 'linear-gradient(135deg, #10b981 0%, #059669 100%)' :
                          'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
              color: '#fff', fontWeight: 'bold'
            }}>
              <span>{orderModal.actionType} {orderModal.pos.sym} {parseFloat(orderModal.pos.stkPrc || 0)} {orderModal.pos.optTp || ''}</span>
              <button onClick={() => setOrderModal(null)} style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer', fontSize: '1.2rem' }}>✕</button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', background: '#141c2e', padding: '10px 12px', borderRadius: '6px', fontSize: '0.85rem' }}>
                <span style={{ color: '#94a3b8' }}>Live Market LTP:</span>
                <strong style={{ color: '#10b981' }}>{orderModal.currentLtp ? `₹${parseFloat(orderModal.currentLtp).toFixed(2)}` : 'Fetching...'}</strong>
              </div>

              <div style={{ display: 'flex', gap: '10px' }}>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <label style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Quantity</label>
                  <input 
                    type="number" 
                    value={orderModal.qty} 
                    onChange={e => setOrderModal({ ...orderModal, qty: e.target.value })}
                    style={{ padding: '8px', background: '#141c2e', border: '1px solid rgba(255,255,255,0.1)', color: '#fff', borderRadius: '6px' }}
                  />
                </div>

                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <label style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Order Type</label>
                  <select 
                    value={orderModal.priceType} 
                    onChange={e => {
                      const newType = e.target.value;
                      setOrderModal({
                        ...orderModal,
                        priceType: newType,
                        price: newType === "LMT" ? (orderModal.price || orderModal.currentLtp) : ""
                      });
                    }}
                    style={{ padding: '8px', background: '#141c2e', border: '1px solid rgba(255,255,255,0.1)', color: '#fff', borderRadius: '6px' }}
                  >
                    <option value="MKT">Market</option>
                    <option value="LMT">Limit</option>
                  </select>
                </div>
              </div>

              {/* Price Field */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <label style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Execution Price</label>
                <input 
                  type="number" 
                  step="0.05"
                  disabled={orderModal.priceType === "MKT"}
                  value={orderModal.priceType === "MKT" ? "" : orderModal.price} 
                  placeholder={orderModal.priceType === "MKT" ? `At Market Price (₹${orderModal.currentLtp || 'LTP'})` : "Enter Limit Price"}
                  onChange={e => setOrderModal({ ...orderModal, price: e.target.value })}
                  style={{ padding: '8px', background: '#141c2e', border: '1px solid rgba(255,255,255,0.1)', color: '#fff', borderRadius: '6px', opacity: orderModal.priceType === 'MKT' ? 0.6 : 1 }}
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div style={{ padding: '12px 16px', background: '#090e1a', display: 'flex', gap: '10px' }}>
              <button onClick={() => setOrderModal(null)} style={{ flex: 1, padding: '10px', background: 'transparent', border: '1px solid rgba(255,255,255,0.1)', color: '#cbd5e1', borderRadius: '6px', cursor: 'pointer' }}>Cancel</button>
              <button onClick={confirmModalOrder} style={{ flex: 2, padding: '10px', background: orderModal.actionType === 'EXIT' ? '#f59e0b' : orderModal.actionType === 'BUY' ? '#10b981' : '#ef4444', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}>
                CONFIRM {orderModal.actionType}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* HEADER */}
      <div className="card-head">
        <h2>Position Book</h2>
        <button onClick={fetchPositions} style={{ background: 'transparent', border: '1px solid var(--border-subtle)', color: '#fff', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer', fontSize: '0.8rem' }}>
          ↻ Refresh
        </button>
      </div>

      {/* POSITION CARDS LIST */}
      {Object.keys(groupedPositions).length === 0 ? (
        <div style={{ padding: '40px 20px', textAlign: 'center', color: '#94a3b8' }}>No open positions.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {Object.keys(groupedPositions).sort().map(groupKey => (
            <div key={groupKey} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              
              {/* Group Section Banner */}
              <div style={{ fontSize: '0.75rem', fontWeight: 'bold', color: '#94a3b8', letterSpacing: '0.5px', padding: '4px 8px', background: 'rgba(255,255,255,0.03)', borderRadius: '4px' }}>
                {groupKey}
              </div>

              {groupedPositions[groupKey].map((pos, idx) => {
                const { netQty, avgPrice, pnl, currentLtp, lotSize, numLots } = pos.metrics;
                const isProfit = pnl >= 0;
                const isOpen = netQty !== 0;

                return (
                  <div 
                    key={pos.trdSym + idx}
                    style={{
                      background: '#141c2e',
                      border: '1px solid rgba(255,255,255,0.08)',
                      borderRadius: '8px',
                      padding: '12px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px'
                    }}
                  >
                    {/* Row 1: Symbol Name & P&L */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <strong style={{ fontSize: '0.95rem', color: '#fff' }}>
                          {pos.sym} {pos.stkPrc ? parseFloat(pos.stkPrc) : ''} {pos.optTp || ''}
                        </strong>
                        <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '2px' }}>
                          Avg: ₹{avgPrice.toFixed(2)} | LTP: <span style={{ color: '#10b981' }}>{currentLtp ? `₹${currentLtp.toFixed(2)}` : '...'}</span>
                        </div>
                      </div>

                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '1.05rem', fontWeight: 'bold', color: isProfit ? '#10b981' : '#ef4444' }}>
                          {isProfit ? '+' : ''}₹{pnl.toFixed(2)}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: netQty > 0 ? '#10b981' : netQty < 0 ? '#ef4444' : '#64748b', fontWeight: 'bold' }}>
                          {netQty > 0 ? `+${netQty}` : netQty} Qty ({numLots}x)
                        </div>
                      </div>
                    </div>

                    {/* Row 2: Clean Custom Action Buttons */}
                    <div style={{ display: 'flex', gap: '8px', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '8px' }}>
                      <button 
                        onClick={() => openOrderModal(pos, 'BUY', lotSize)}
                        style={{ flex: 1, padding: '6px', background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', border: '1px solid rgba(16, 185, 129, 0.3)', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.8rem' }}
                      >
                        + BUY
                      </button>

                      <button 
                        onClick={() => openOrderModal(pos, 'SELL', lotSize)}
                        style={{ flex: 1, padding: '6px', background: 'rgba(239, 68, 68, 0.15)', color: '#ef4444', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.8rem' }}
                      >
                        - SELL
                      </button>

                      {isOpen && (
                        <button 
                          onClick={() => openOrderModal(pos, 'EXIT', Math.abs(netQty))}
                          style={{ flex: 1.2, padding: '6px', background: 'rgba(245, 158, 11, 0.2)', color: '#f59e0b', border: '1px solid #f59e0b', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer', fontSize: '0.8rem' }}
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

      {/* TOTAL REALIZED + UNREALIZED P&L FOOTER */}
      {Object.keys(groupedPositions).length > 0 && (
        <div style={{ marginTop: '16px', padding: '16px', background: '#090e1a', borderRadius: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: '1px solid rgba(255,255,255,0.08)' }}>
          <span style={{ color: '#94a3b8', fontWeight: 'bold', fontSize: '0.9rem' }}>TOTAL NET P&L</span>
          <span style={{ fontSize: '1.4rem', fontWeight: 'bold', color: totalPnL >= 0 ? '#10b981' : '#ef4444' }}>
            {totalPnL >= 0 ? '+' : ''}₹{totalPnL.toFixed(2)}
          </span>
        </div>
      )}
    </div>
  );
}
