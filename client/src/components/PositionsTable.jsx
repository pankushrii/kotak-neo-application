import React, { useEffect, useState } from "react";
import { ApiClient } from "../apiClient";

export function PositionsTable() {
  const [positions, setPositions] = useState([]);
  const [ltps, setLtps] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchPositions();
  }, []);

  const fetchPositions = async () => {
    try {
      setLoading(true);
      // Fetch positions from your backend
      const data = await ApiClient.getPositions();
      setPositions(data || []);

      // If we have positions, fetch live prices for all of them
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
      // Kotak's token is stored in "tok" and exchange in "exSeg"
      const tokensPayload = posData.map(p => ({
        instrumentToken: p.tok,
        exchangeSegment: p.exSeg
      }));

      // Call your existing bulk LTP route
      const res = await ApiClient.getStrikePrices(tokensPayload);
      
      // Kotak's response usually looks like { success: [ { instrumentToken, ltp }, ... ] }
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

  // Helper to calculate row-level metrics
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
    
    // Total P&L Formula: Sell Value - Buy Value + (Net Qty * LTP)
    let pnl = sellAmt - buyAmt; 
    if (netQty !== 0 && currentLtp > 0) {
      pnl += (netQty * currentLtp);
    }

    return { netQty, avgPrice, pnl, currentLtp };
  };

  if (loading) return <div className="card"><p style={{color: '#9ca3af'}}>Loading positions...</p></div>;
  if (error) return <div className="card"><p className="loss">{error}</p></div>;

  let totalPnL = 0;

  return (
    <div className="card basket-card">
      <div className="card-head">
        <h2>Your Positions</h2>
        <button className="clear-btn" onClick={fetchPositions}>↻ Refresh</button>
      </div>

      <div className="basket-table-container">
        <table className="trade-table">
          <thead>
            <tr>
              <th>Symbol</th>
              <th>Net Qty</th>
              <th>Avg Price</th>
              <th>LTP</th>
              <th>P&L</th>
            </tr>
          </thead>
          <tbody>
            {positions.length === 0 ? (
              <tr><td colSpan="5" style={{textAlign: 'center', padding: '20px', color: '#64748b'}}>No open positions found.</td></tr>
            ) : (
              positions.map((pos, idx) => {
                const { netQty, avgPrice, pnl, currentLtp } = getMetrics(pos);
                totalPnL += pnl;
                
                // Hide fully closed positions that have 0 PnL (optional)
                if (netQty === 0 && Math.abs(pnl) < 1) return null;

                const isProfit = pnl >= 0;

                return (
                  <tr key={idx}>
                    <td>
                      <strong>{pos.trdSym.replace(/^[A-Z]+\d{5}/, "")}</strong>
                      <br/>
                      <span className="seg-tag" style={{fontSize: '10px', marginTop: '4px', display: 'inline-block'}}>
                        {pos.prod} | {pos.exSeg.split('_')[0].toUpperCase()}
                      </span>
                    </td>
                    <td>
                      <span style={{ color: netQty > 0 ? '#10b981' : netQty < 0 ? '#ef4444' : '#9ca3af', fontWeight: 'bold' }}>
                        {netQty > 0 ? `+${netQty}` : netQty}
                      </span>
                    </td>
                    <td>{netQty === 0 ? '-' : `₹${avgPrice.toFixed(2)}`}</td>
                    <td>
                      {currentLtp > 0 ? `₹${currentLtp.toFixed(2)}` : <span style={{color: '#64748b'}}>...</span>}
                    </td>
                    <td className={isProfit ? "profit" : "loss"}>
                      {isProfit ? "+" : ""}₹{pnl.toFixed(2)}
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
          <span className={totalPnL >= 0 ? "profit" : "loss"} style={{ fontSize: '20px' }}>
            {totalPnL >= 0 ? "+" : ""}₹{totalPnL.toFixed(2)}
          </span>
        </div>
      )}
    </div>
  );
}
