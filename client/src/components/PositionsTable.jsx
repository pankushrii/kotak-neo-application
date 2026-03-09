import React, { useEffect, useState } from "react";
import { ApiClient } from "../apiClient";

export function PositionsTable() {
  const [positions, setPositions] = useState([]);
  const [ltps, setLtps] = useState({});
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState("");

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

  const fetchLivePrices = async (posData) => {
    try {
      const tokensPayload = posData.map(p => ({
        instrumentToken: p.tok,
        exchangeSegment: p.exSeg
      }));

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

    return { netQty, avgPrice, pnl, currentLtp };
  };

  // Clean formatting: NIFTY 24000 PE
  const formatSymbol = (pos) => {
    if (pos.sym && pos.stkPrc && pos.optTp) {
      return `${pos.sym} ${parseFloat(pos.stkPrc)} ${pos.optTp}`;
    }
    return pos.trdSym; 
  };

  // --- QUICK ACTIONS LOGIC ---
  const handleExit = async (pos, netQty) => {
    if (netQty === 0) return;
    
    const qtyToExit = Math.abs(netQty);
    const side = netQty > 0 ? "SELL" : "BUY";
    
    if (!window.confirm(`⚠️ Square off ${qtyToExit} qty of ${formatSymbol(pos)} at MARKET?`)) return;

    executeQuickOrder(pos.trdSym, qtyToExit, side, pos.prod);
  };

  const quickTrade = async (pos, side) => {
    const lotSize = parseInt(pos.lotSz || 1);
    if (!window.confirm(`Action: ${side} 1 Lot (${lotSize} qty) of ${formatSymbol(pos)} at MARKET?`)) return;
    
    executeQuickOrder(pos.trdSym, lotSize, side, pos.prod);
  };

  const executeQuickOrder = async (tradingSymbol, qty, side, product) => {
    setActionLoading(true);
    try {
      await ApiClient.placeOrder({
        trading_symbol: tradingSymbol,
        quantity: qty,
        side: side,
        product: product,
        priceType: "MKT",
        price: 0
      });
      alert(`✅ ${side} Order Submitted!`);
      fetchPositions(); // Refresh book
    } catch (err) {
      alert(`❌ Order Failed: ${err?.response?.data?.error || err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  if (loading && positions.length === 0) return <div className="card"><p style={{color: '#9ca3af'}}>Loading positions...</p></div>;
  if (error) return <div className="card"><p className="loss">{error}</p></div>;

  let totalPnL = 0;

  return (
    <div className="card basket-card" style={{ position: 'relative' }}>
      {actionLoading && <div className="loading-overlay">Processing Order...</div>}
      
      <div className="card-head">
        <h2>Your Positions</h2>
        <button className="clear-btn" onClick={fetchPositions}>↻ Refresh</button>
      </div>

      <div className="basket-table-container">
        <table className="trade-table pos-table">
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
            {positions.length === 0 ? (
              <tr><td colSpan="6" style={{textAlign: 'center', padding: '20px', color: '#64748b'}}>No open positions found.</td></tr>
            ) : (
              positions.map((pos, idx) => {
                const { netQty, avgPrice, pnl, currentLtp } = getMetrics(pos);
                totalPnL += pnl;
                
                // Hide fully closed positions that have near 0 PnL
                if (netQty === 0 && Math.abs(pnl) < 1) return null;

                const isProfit = pnl >= 0;

                return (
                  <tr key={idx} className={netQty === 0 ? "closed-pos" : ""}>
                    <td className="align-left">
                      <strong>{formatSymbol(pos)}</strong>
                      <br/>
                      <span className="seg-tag" style={{fontSize: '10px', marginTop: '4px', display: 'inline-block'}}>
                        {pos.prod} | {pos.exSeg.split('_')[0].toUpperCase()}
                      </span>
                    </td>
                    <td className="align-right">
                      <span style={{ color: netQty > 0 ? '#10b981' : netQty < 0 ? '#ef4444' : '#64748b', fontWeight: 'bold' }}>
                        {netQty > 0 ? `+${netQty}` : netQty}
                      </span>
                    </td>
                    <td className="align-right">{netQty === 0 ? '-' : `₹${avgPrice.toFixed(2)}`}</td>
                    <td className="align-right">
                      {currentLtp > 0 ? `₹${currentLtp.toFixed(2)}` : <span style={{color: '#64748b'}}>...</span>}
                    </td>
                    <td className={`align-right ${isProfit ? "profit" : "loss"}`}>
                      {isProfit ? "+" : ""}₹{pnl.toFixed(2)}
                    </td>
                    <td className="align-center action-cell">
                      {/* Action Buttons */}
                      <button onClick={() => quickTrade(pos, 'BUY')} className="btn-micro buy" title="Buy 1 Lot">B</button>
                      <button onClick={() => quickTrade(pos, 'SELL')} className="btn-micro sell" title="Sell 1 Lot">S</button>
                      {netQty !== 0 && (
                        <button onClick={() => handleExit(pos, netQty)} className="btn-micro exit" title="Square Off">EXIT</button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {positions.length > 0 && (
        <div style={{ marginTop: '16px', padding: '16px', background: '#111827', borderRadius: '8px', border: '1px solid #1f2937', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ color: '#9ca3af', fontWeight: 600 }}>Total P&L</span>
          <span className={totalPnL >= 0 ? "profit" : "loss"} style={{ fontSize: '24px', fontWeight: 700 }}>
            {totalPnL >= 0 ? "+" : ""}₹{totalPnL.toFixed(2)}
          </span>
        </div>
      )}
    </div>
  );
}
