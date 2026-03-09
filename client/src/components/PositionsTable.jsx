import React, { useEffect, useState } from "react";
import { ApiClient } from "../apiClient";

export function PositionsTable() {
  const [positions, setPositions] = useState([]);
  const [ltps, setLtps] = useState({});
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState("");

  // --- MODAL STATE ---
  const [orderModal, setOrderModal] = useState(null);

  useEffect(() => {
    fetchPositions();
  }, []);

  const fetchPositions = async () => {
    try {
      setLoading(true);
      const data = await ApiClient.getPositions();
      setPositions(data || []);
      if (data && data.length > 0) fetchLivePrices(data);
    } catch (err) {
      setError("Failed to load positions.");
    } finally {
      setLoading(false);
    }
  };

  const fetchLivePrices = async (posData) => {
    try {
      const tokensPayload = posData.map(p => ({ instrumentToken: p.tok, exchangeSegment: p.exSeg }));
      const res = await ApiClient.getStrikePrices(tokensPayload);
      const priceArray = res?.success || res?.data || res || [];
      
      const newLtps = {};
      priceArray.forEach(p => {
        newLtps[p.instrumentToken || p.instrument_token] = parseFloat(p.ltp || p.last_price || 0);
      });
      setLtps(newLtps);
    } catch (err) {
      console.error("Failed to fetch live prices", err);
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

  // --- MODAL & ORDER LOGIC ---
  const openOrderModal = (pos, actionType, defaultQty) => {
    setOrderModal({
      pos,
      actionType, // 'BUY', 'SELL', or 'EXIT'
      qty: defaultQty,
      priceType: "MKT",
      price: ltps[pos.tok] || 0
    });
  };

  const closeOrderModal = () => setOrderModal(null);

  const confirmModalOrder = async () => {
    const { pos, actionType, qty, priceType, price } = orderModal;
    
    // Determine exact API side. If EXIT, do the opposite of what we hold.
    let finalSide = actionType;
    if (actionType === "EXIT") {
      finalSide = pos.metrics.netQty > 0 ? "SELL" : "BUY";
    }

    setActionLoading(true);
    closeOrderModal();
    
    try {
      await ApiClient.placeOrder({
        trading_symbol: pos.trdSym,
        quantity: Number(qty),
        side: finalSide,
        product: pos.prod,
        priceType: priceType,
        price: priceType === "MKT" ? 0 : Number(price)
      });
      alert(`✅ ${finalSide} Order Submitted!`);
      fetchPositions(); 
    } catch (err) {
      alert(`❌ Order Failed: ${err?.response?.data?.error || err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  if (loading && positions.length === 0) return <div className="card"><p style={{color: '#9ca3af', padding: '20px'}}>Loading positions...</p></div>;
  if (error) return <div className="card"><p className="loss" style={{padding: '20px'}}>{error}</p></div>;

  // Process & Sort Data
  let totalPnL = 0;
  const processedPositions = positions.map(pos => ({ ...pos, metrics: getMetrics(pos) }))
    .filter(pos => !(pos.metrics.netQty === 0 && Math.abs(pos.metrics.pnl) < 1)); // Hide 0 PnL closed

  // --- GROUP POSITIONS BY INDEX ---
  const groupedPositions = processedPositions.reduce((acc, pos) => {
    const groupName = pos.sym || "OTHER";
    if (!acc[groupName]) acc[groupName] = [];
    acc[groupName].push(pos);
    return acc;
  }, {});

  // Sort groups alphabetically (BANKNIFTY, NIFTY, SENSEX)
  const sortedGroupKeys = Object.keys(groupedPositions).sort();

  return (
    <div className="card position-card">
      {actionLoading && <div className="loading-overlay"><div className="spinner"></div>Processing Order...</div>}
      
      {/* --- THE ORDER MODAL --- */}
      {orderModal && (
        <div className="modal-backdrop">
          <div className="order-modal">
            <div className={`modal-header ${orderModal.actionType === 'EXIT' ? 'bg-exit' : orderModal.actionType === 'BUY' ? 'bg-buy' : 'bg-sell'}`}>
              <h3>
                {orderModal.actionType} {orderModal.pos.sym} {parseFloat(orderModal.pos.stkPrc)} {orderModal.pos.optTp}
              </h3>
              <button className="close-x" onClick={closeOrderModal}>✕</button>
            </div>
            
            <div className="modal-body">
              <div className="modal-ltp-row">
                <span>Current LTP:</span>
                <strong className={ltps[orderModal.pos.tok] ? 'flash-update' : ''}>
                  ₹{ltps[orderModal.pos.tok] || 'Fetching...'}
                </strong>
              </div>

              <div className="modal-input-group">
                <div className="input-col">
                  <label>Quantity <small>(Lot: {orderModal.pos.metrics.lotSize})</small></label>
                  <input 
                    type="number" 
                    value={orderModal.qty} 
                    step={orderModal.pos.metrics.lotSize}
                    min={orderModal.pos.metrics.lotSize}
                    onChange={e => setOrderModal({...orderModal, qty: e.target.value})}
                  />
                </div>
                <div className="input-col">
                  <label>Order Type</label>
                  <select 
                    value={orderModal.priceType} 
                    onChange={e => setOrderModal({...orderModal, priceType: e.target.value})}
                  >
                    <option value="MKT">Market</option>
                    <option value="LMT">Limit</option>
                  </select>
                </div>
              </div>

              <div className="modal-input-group">
                <div className="input-col" style={{ width: '100%' }}>
                  <label>Limit Price</label>
                  <input 
                    type="number" 
                    step="0.05"
                    value={orderModal.price} 
                    onChange={e => setOrderModal({...orderModal, price: e.target.value})}
                    disabled={orderModal.priceType === "MKT"}
                    className={orderModal.priceType === "MKT" ? "disabled-input" : ""}
                  />
                </div>
              </div>
            </div>

            <div className="modal-footer">
              <button className="cancel-btn" onClick={closeOrderModal}>Cancel</button>
              <button 
                className={`confirm-btn ${orderModal.actionType === 'EXIT' ? 'bg-exit' : orderModal.actionType === 'BUY' ? 'bg-buy' : 'bg-sell'}`} 
                onClick={confirmModalOrder}
              >
                CONFIRM {orderModal.actionType}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="card-head">
        <h2>Position Book</h2>
        <button className="refresh-btn" onClick={fetchPositions}>↻ Refresh</button>
      </div>

      <div className="table-wrapper">
        <table className="spacious-table">
          <thead>
            <tr>
              <th className="align-left">Instrument</th>
              <th className="align-right">Net Qty</th>
              <th className="align-right">Avg Price</th>
              <th className="align-right">LTP</th>
              <th className="align-right">P&L</th>
              <th className="align-center">Actions</th>
            </tr>
          </thead>
          <tbody>
            {processedPositions.length === 0 ? (
              <tr><td colSpan="6" className="empty-state">No open positions found.</td></tr>
            ) : (
              sortedGroupKeys.map(groupKey => {
                const groupPositions = groupedPositions[groupKey];
                
                // Sort within the group: Open first
                groupPositions.sort((a, b) => {
                  const aOpen = a.metrics.netQty !== 0 ? 1 : 0;
                  const bOpen = b.metrics.netQty !== 0 ? 1 : 0;
                  return bOpen - aOpen;
                });

                return (
                  <React.Fragment key={groupKey}>
                    {/* --- GROUP HEADER ROW --- */}
                    <tr className="group-header">
                      <td colSpan="6">{groupKey}</td>
                    </tr>

                    {/* --- POSITIONS --- */}
                    {groupPositions.map((pos, idx) => {
                      const { netQty, avgPrice, pnl, currentLtp, lotSize, numLots } = pos.metrics;
                      const isProfit = pnl >= 0;
                      const isOpen = netQty !== 0;
                      totalPnL += pnl;

                      return (
                        <tr key={pos.trdSym + idx} className={!isOpen ? "row-closed" : "row-open"}>
                          <td className="align-left">
                            <div className="inst-group">
                              <span className="inst-name">{pos.sym}</span>
                              {pos.stkPrc && <span className="inst-strike">{parseFloat(pos.stkPrc)}</span>}
                              {pos.optTp && <span className={`inst-type ${pos.optTp}`}>{pos.optTp}</span>}
                            </div>
                            <div className="inst-sub">
                              {pos.prod} | {pos.exSeg.split('_')[0].toUpperCase()}
                            </div>
                          </td>
                          <td className="align-right">
                            <div className={`qty-val ${netQty > 0 ? 'long' : netQty < 0 ? 'short' : 'flat'}`}>
                              {netQty > 0 ? `+${netQty}` : netQty}
                            </div>
                            {isOpen && <div className="lot-val">({numLots}x)</div>}
                          </td>
                          <td className="align-right price-val">
                            {netQty === 0 ? '-' : `₹${avgPrice.toFixed(2)}`}
                          </td>
                          <td className="align-right price-val">
                            {currentLtp > 0 ? `₹${currentLtp.toFixed(2)}` : <span className="muted">...</span>}
                          </td>
                          <td className={`align-right pnl-val ${isProfit ? "profit" : "loss"}`}>
                            {isProfit ? "+" : ""}₹{pnl.toFixed(2)}
                          </td>
                          <td className="align-center">
                            <div className="action-group">
                              <button onClick={() => openOrderModal(pos, 'BUY', lotSize)} className="btn-act buy" title="Buy 1 Lot">B</button>
                              <button onClick={() => openOrderModal(pos, 'SELL', lotSize)} className="btn-act sell" title="Sell 1 Lot">S</button>
                              {isOpen && (
                                <button onClick={() => openOrderModal(pos, 'EXIT', Math.abs(netQty))} className="btn-act exit" title="Square Off">EXIT</button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {processedPositions.length > 0 && (
        <div className="pnl-footer">
          <div className="pnl-label">Total Realized + Unrealized P&L</div>
          <div className={`pnl-total ${totalPnL >= 0 ? "profit" : "loss"}`}>
            {totalPnL >= 0 ? "+" : ""}₹{totalPnL.toFixed(2)}
          </div>
        </div>
      )}
    </div>
  );
}
