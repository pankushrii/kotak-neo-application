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

    const lotSize = parseInt(pos.lotSz || 1);
    const numLots = Math.abs(netQty) / lotSize;

    return { netQty, avgPrice, pnl, currentLtp, lotSize, numLots };
  };

  // --- QUICK ACTIONS LOGIC ---
  const handleExit = async (pos, netQty) => {
    if (netQty === 0) return;
    const qtyToExit = Math.abs(netQty);
    const side = netQty > 0 ? "SELL" : "BUY";
    const displayName = `${pos.sym} ${parseFloat(pos.stkPrc)} ${pos.optTp}`;
    
    if (!window.confirm(`⚠️ SQUARE OFF: ${side} ${qtyToExit} qty of ${displayName} at MARKET?`)) return;
    executeQuickOrder(pos.trdSym, qtyToExit, side, pos.prod);
  };

  const quickTrade = async (pos, side) => {
    const lotSize = parseInt(pos.lotSz || 1);
    const displayName = `${pos.sym} ${parseFloat(pos.stkPrc)} ${pos.optTp}`;
    
    if (!window.confirm(`Action: ${side} 1 Lot (${lotSize} qty) of ${displayName} at MARKET?`)) return;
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
      fetchPositions(); 
    } catch (err) {
      alert(`❌ Order Failed: ${err?.response?.data?.error || err.message}`);
    } finally {
      setActionLoading(false);
    }
  };

  if (loading && positions.length === 0) return <div className="card"><p style={{color: '#9ca3af', padding: '20px'}}>Loading positions...</p></div>;
  if (error) return <div className="card"><p className="loss" style={{padding: '20px'}}>{error}</p></div>;

  let totalPnL = 0;

  // Process and sort positions: Open positions first, then closed
  const processedPositions = positions.map(pos => {
    const metrics = getMetrics(pos);
    return { ...pos, metrics };
  }).filter(pos => {
    // Hide closed positions with 0 PnL to prevent clutter
    if (pos.metrics.netQty === 0 && Math.abs(pos.metrics.pnl) < 1) return false;
    return true;
  }).sort((a, b) => {
    // Sort: Open positions (netQty !== 0) come first
    const aOpen = a.metrics.netQty !== 0 ? 1 : 0;
    const bOpen = b.metrics.netQty !== 0 ? 1 : 0;
    return bOpen - aOpen;
  });

  processedPositions.forEach(pos => { totalPnL += pos.metrics.pnl; });

  return (
    <div className="card position-card">
      {actionLoading && <div className="loading-overlay"><div className="spinner"></div>Processing Order...</div>}
      
      <div className="card-head">
        <h2>Position Book <span className="pos-count">({processedPositions.length})</span></h2>
        <button className="refresh-btn" onClick={fetchPositions}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 2v6h-6"></path><path d="M3 12a9 9 0 1 0 2.81-6.63L21 8"></path><path d="M3 22v-6h6"></path><path d="M21 12a9 9 0 1 0-2.81 6.63L3 16"></path></svg>
          Refresh
        </button>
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
              processedPositions.map((pos, idx) => {
                const { netQty, avgPrice, pnl, currentLtp, numLots } = pos.metrics;
                const isProfit = pnl >= 0;
                const isOpen = netQty !== 0;

                return (
                  <tr key={idx} className={!isOpen ? "row-closed" : "row-open"}>
                    
                    {/* 1. Instrument Column */}
                    <td className="align-left">
                      <div className="inst-group">
                        <span className="inst-name">{pos.sym || pos.trdSym.replace(/^[A-Z]+\d{5}/, "")}</span>
                        {pos.stkPrc && <span className="inst-strike">{parseFloat(pos.stkPrc)}</span>}
                        {pos.optTp && <span className={`inst-type ${pos.optTp}`}>{pos.optTp}</span>}
                      </div>
                      <div className="inst-sub">
                        {pos.prod} | {pos.exSeg.split('_')[0].toUpperCase()}
                      </div>
                    </td>

                    {/* 2. Quantity Column */}
                    <td className="align-right">
                      <div className={`qty-val ${netQty > 0 ? 'long' : netQty < 0 ? 'short' : 'flat'}`}>
                        {netQty > 0 ? `+${netQty}` : netQty}
                      </div>
                      {isOpen && <div className="lot-val">({numLots}x)</div>}
                    </td>

                    {/* 3. Avg Price Column */}
                    <td className="align-right price-val">
                      {netQty === 0 ? '-' : `₹${avgPrice.toFixed(2)}`}
                    </td>

                    {/* 4. LTP Column */}
                    <td className="align-right price-val">
                      {currentLtp > 0 ? `₹${currentLtp.toFixed(2)}` : <span className="muted">...</span>}
                    </td>

                    {/* 5. P&L Column */}
                    <td className={`align-right pnl-val ${isProfit ? "profit" : "loss"}`}>
                      {isProfit ? "+" : ""}₹{pnl.toFixed(2)}
                    </td>

                    {/* 6. Actions Column */}
                    <td className="align-center">
                      <div className="action-group">
                        <button onClick={() => quickTrade(pos, 'BUY')} className="btn-act buy" title="Buy 1 Lot">B</button>
                        <button onClick={() => quickTrade(pos, 'SELL')} className="btn-act sell" title="Sell 1 Lot">S</button>
                        {isOpen && (
                          <button onClick={() => handleExit(pos, netQty)} className="btn-act exit" title="Square Off">EXIT</button>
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

      {/* --- TOTAL PNL FOOTER --- */}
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
