import React, { useEffect, useState, useMemo } from "react";
import { ApiClient } from "../apiClient";

export function PositionsTable() {
  const [positions, setPositions] = useState([]);
  const [ltps, setLtps] = useState({});
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState("");
  const [orderModal, setOrderModal] = useState(null);

  useEffect(() => { fetchPositions(); }, []);

  const fetchPositions = async () => {
    try {
      setLoading(true);
      const data = await ApiClient.getPositions();
      setPositions(data || []);
      if (data && data.length > 0) fetchLivePrices(data);
    } catch (err) { setError("Failed to load positions."); } 
    finally { setLoading(false); }
  };

  const fetchLivePrices = async (posData) => {
    try {
      const tokensPayload = posData.map(p => ({ instrumentToken: p.tok, exchangeSegment: p.exSeg }));
      const res = await ApiClient.getStrikePrices(tokensPayload);
      const priceArray = res?.success || res?.data || res || [];
      const newLtps = {};
      priceArray.forEach(p => { newLtps[p.instrumentToken || p.instrument_token] = parseFloat(p.ltp || p.last_price || 0); });
      setLtps(newLtps);
    } catch (err) {}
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
    if (netQty !== 0 && currentLtp > 0) { pnl += (netQty * currentLtp); }
    const lotSize = parseInt(pos.lotSz || 1);
    const numLots = Math.abs(netQty) / lotSize;
    return { netQty, avgPrice, pnl, currentLtp, lotSize, numLots };
  };

  // Performance enhancement: Memoize grouped positions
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

  const confirmModalOrder = async () => {
    const { pos, actionType, qty, priceType, price } = orderModal;
    let finalSide = actionType;
    if (actionType === "EXIT") { finalSide = pos.metrics.netQty > 0 ? "SELL" : "BUY"; }
    setActionLoading(true); setOrderModal(null);
    try {
      await ApiClient.placeOrder({
        trading_symbol: pos.trdSym, quantity: Number(qty), side: finalSide,
        product: pos.prod, priceType: priceType, price: priceType === "MKT" ? 0 : Number(price)
      });
      fetchPositions(); 
    } catch (err) { alert(`Order Failed: ${err?.response?.data?.error || err.message}`); } 
    finally { setActionLoading(false); }
  };

  if (loading && positions.length === 0) return <div className="card"><p style={{padding: '20px', color: '#94a3b8'}}>Loading positions...</p></div>;

  return (
    <div className="card position-card">
      {actionLoading && <div className="loading-overlay"><div className="spinner"></div></div>}
      
      {orderModal && (
        <div className="modal-backdrop" style={{ padding: '16px', overflowY: 'auto' }}>
          <div className="order-modal" style={{ width: '100%', maxWidth: '420px', margin: 'auto' }}>
            <div className={`modal-header ${orderModal.actionType === 'EXIT' ? 'bg-exit' : orderModal.actionType === 'BUY' ? 'bg-buy' : 'bg-sell'}`}>
              <h3>{orderModal.actionType} {orderModal.pos.sym} {parseFloat(orderModal.pos.stkPrc)} {orderModal.pos.optTp}</h3>
              <button className="close-x" onClick={() => setOrderModal(null)} style={{ padding: '10px' }}>✕</button>
            </div>
            <div className="modal-body">
              <div style={{ display: 'flex', gap: '12px', marginBottom: '16px' }}>
                <div style={{ flex: 1 }}><label>Quantity</label><input type="number" value={orderModal.qty} step={orderModal.pos.metrics.lotSize} min={orderModal.pos.metrics.lotSize} onChange={e => setOrderModal({...orderModal, qty: e.target.value})}/></div>
                <div style={{ flex: 1 }}><label>Type</label><select value={orderModal.priceType} onChange={e => setOrderModal({...orderModal, priceType: e.target.value})}><option value="MKT">Market</option><option value="LMT">Limit</option></select></div>
              </div>
              <div style={{ marginBottom: '16px' }}><label>Price</label><input type="number" step="0.05" value={orderModal.price} disabled={orderModal.priceType === "MKT"} onChange={e => setOrderModal({...orderModal, price: e.target.value})}/></div>
            </div>
            <div className="modal-footer">
              <button className="cancel-btn" onClick={() => setOrderModal(null)}>Cancel</button>
              <button className={`confirm-btn ${orderModal.actionType === 'EXIT' ? 'bg-exit' : orderModal.actionType === 'BUY' ? 'bg-buy' : 'bg-sell'}`} onClick={confirmModalOrder}>CONFIRM</button>
            </div>
          </div>
        </div>
      )}

      <div className="card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2>Position Book</h2>
        <button onClick={fetchPositions} style={{ background: 'transparent', border: '1px solid rgba(255,255,255,0.2)', color: 'white', padding: '8px 16px', borderRadius: '8px', cursor: 'pointer' }}>↻ Refresh</button>
      </div>

      <div className="table-wrapper">
        <table className="spacious-table" style={{ width: '100%' }}>
          <thead><tr><th className="align-left">Instrument</th><th className="align-right">Net Qty</th><th className="align-right">P&L</th><th className="align-center">Actions</th></tr></thead>
          <tbody>
            {Object.keys(groupedPositions).sort().map(groupKey => (
              <React.Fragment key={groupKey}>
                <tr className="group-header"><td colSpan="4" style={{ background: 'rgba(255,255,255,0.03)', padding: '8px', color: '#94a3b8', fontSize: '0.8rem' }}>{groupKey}</td></tr>
                {groupedPositions[groupKey].map((pos, idx) => (
                  <tr key={idx} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                    <td className="align-left">
                      <strong style={{ color: 'white', display: 'block' }}>{pos.sym} {parseFloat(pos.stkPrc)} {pos.optTp}</strong>
                      <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Avg: {pos.metrics.avgPrice.toFixed(2)} | LTP: {pos.metrics.currentLtp || '...'}</span>
                    </td>
                    <td className="align-right" style={{ color: pos.metrics.netQty > 0 ? '#10b981' : pos.metrics.netQty < 0 ? '#ef4444' : '#94a3b8' }}>
                      {pos.metrics.netQty}
                    </td>
                    <td className="align-right" style={{ color: pos.metrics.pnl >= 0 ? '#10b981' : '#ef4444', fontWeight: 'bold' }}>
                      {pos.metrics.pnl >= 0 ? "+" : ""}₹{pos.metrics.pnl.toFixed(2)}
                    </td>
                    <td className="align-center" style={{ display: 'flex', gap: '8px', justifyContent: 'center', alignItems: 'center', padding: '10px 0' }}>
                       <button onClick={() => setOrderModal({pos, actionType:'BUY', qty:pos.metrics.lotSize, priceType:'MKT', price:pos.metrics.currentLtp})} className="btn-act buy">B</button>
                       <button onClick={() => setOrderModal({pos, actionType:'SELL', qty:pos.metrics.lotSize, priceType:'MKT', price:pos.metrics.currentLtp})} className="btn-act sell">S</button>
                       {pos.metrics.netQty !== 0 && <button onClick={() => setOrderModal({pos, actionType:'EXIT', qty:Math.abs(pos.metrics.netQty), priceType:'MKT', price:pos.metrics.currentLtp})} className="btn-act exit">EXIT</button>}
                    </td>
                  </tr>
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ marginTop: '20px', padding: '20px', background: 'rgba(0,0,0,0.2)', borderRadius: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: '1px solid rgba(255,255,255,0.05)' }}>
        <span style={{ color: '#94a3b8', fontWeight: 'bold' }}>Total P&L</span>
        <span style={{ fontSize: '1.5rem', fontWeight: 'bold', color: totalPnL >= 0 ? '#10b981' : '#ef4444' }}>
          {totalPnL >= 0 ? "+" : ""}₹{totalPnL.toFixed(2)}
        </span>
      </div>
    </div>
  );
}
