import React, { useEffect, useState, useRef } from "react";
import { ApiClient } from "../apiClient";

export function PlaceOrderForm({ onOrderPlaced }) {
  const [optionIndex, setOptionIndex] = useState("NIFTY");
  const [spotPrice, setSpotPrice] = useState("");
  const [isFetchingSpot, setIsFetchingSpot] = useState(false);
  const [lotSize, setLotSize] = useState(65);
  const [chainData, setChainData] = useState([]);
  const [activeExpiry, setActiveExpiry] = useState(null); 
  const [message, setMessage] = useState({ text: "", type: "" }); 

  // Multi-select Basket State
  const [basket, setBasket] = useState([]);
  const [isExecutingBasket, setIsExecutingBasket] = useState(false);

  // Ref to automatically scroll to the ATM strike row
  const atmRowRef = useRef(null);

  // 1. Fetch Real-time Spot Price from API when Index changes
  const fetchRealTimeSpot = async (indexSym) => {
    setIsFetchingSpot(true);
    try {
      const res = await ApiClient.getSpotPrice(indexSym);
      const liveSpot = res?.spotPrice || res?.data?.spotPrice || res;
      if (liveSpot && !isNaN(parseFloat(liveSpot)) && parseFloat(liveSpot) > 0) {
        setSpotPrice(parseFloat(liveSpot));
      }
    } catch (err) {
      console.error("Failed to fetch live spot price:", err);
    } finally {
      setIsFetchingSpot(false);
    }
  };

  // Trigger live spot fetch on component mount & when index changes
  useEffect(() => {
    fetchRealTimeSpot(optionIndex);
  }, [optionIndex]);

  // 2. Fetch Option Chain Data based on current Spot Price
  useEffect(() => {
    if (!spotPrice) return;
    const fetchChain = async () => {
      try {
        const data = await ApiClient.getOptionChain(optionIndex, spotPrice);
        setChainData(data || []);
      } catch (err) { 
        setMessage({ text: "Failed to load option chain.", type: "error" }); 
      }
    };
    fetchChain();
  }, [optionIndex, spotPrice]);

  useEffect(() => {
    if (chainData.length > 0) {
      const uniqueDates = [...new Set(chainData.map(o => new Date(o.dateObj).getTime()))].sort((a, b) => a - b);
      setActiveExpiry(uniqueDates[0]);
    } else { 
      setActiveExpiry(null); 
    }
  }, [chainData]);

  // 3. Auto-scroll to the highlighted ATM row when option chain renders
  useEffect(() => {
    if (atmRowRef.current) {
      atmRowRef.current.scrollIntoView({
        behavior: "smooth",
        block: "center"
      });
    }
  }, [chainData, activeExpiry, spotPrice]);

  // Handle Selection from Option Chain & Fetch Live LTP
  const handleChainClick = async (contract, defaultSide = "BUY") => {
    if (!contract) return;

    // Toggle off if clicked again
    const exists = basket.some(item => item.trading_symbol === contract.trdSymbol);
    if (exists) {
      setBasket(prev => prev.filter(item => item.trading_symbol !== contract.trdSymbol));
      return;
    }

    const legId = Date.now().toString() + Math.random().toString(36).substring(2, 5);

    const newLeg = {
      id: legId,
      trading_symbol: contract.trdSymbol,
      pSymbol: contract.pSymbol,
      exchSeg: contract.exchSeg || "nse_fo",
      strike: contract.strike,
      type: contract.type,
      side: defaultSide,
      lots: "1",                        
      lotSize: lotSize,
      priceType: "MKT",
      price: contract.ltp || "", 
      ltp: contract.ltp || null,
      status: "PENDING"
    };

    setBasket(prev => [...prev, newLeg]);

    // Fetch Live Price immediately
    if (contract.pSymbol) {
      try {
        const res = await ApiClient.getPrice(contract.pSymbol, contract.exchSeg || "nse_fo");
        const fetchedLtp = res?.success?.[0]?.ltp || res?.data?.[0]?.ltp || res?.[0]?.ltp;
        
        if (fetchedLtp) {
          setBasket(prev => prev.map(item => {
            if (item.id === legId) {
              return { 
                ...item, 
                ltp: fetchedLtp, 
                price: item.price || fetchedLtp
              };
            }
            return item;
          }));
        }
      } catch (err) {
        console.error("LTP fetch error:", err);
      }
    }
  };

  const updateBasketItem = (id, field, value) => {
    setBasket(prev => prev.map(item => {
      if (item.id === id) {
        const updated = { ...item, [field]: value };
        if (field === "priceType" && value === "LMT" && !updated.price && updated.ltp) {
          updated.price = updated.ltp;
        }
        return updated;
      }
      return item;
    }));
  };

  const removeFromBasket = (id) => setBasket(prev => prev.filter(item => item.id !== id));

  const executeBasket = async () => {
    if (basket.length === 0) return;
    setIsExecutingBasket(true);
    setMessage({ text: `Executing ${basket.length} orders...`, type: "info" });

    const executionPromises = basket.map(async (item) => {
      try {
        const numLots = Number(item.lots) > 0 ? Number(item.lots) : 1;
        const payload = {
          trading_symbol: item.trading_symbol,
          pSymbol: item.pSymbol,
          quantity: numLots * Number(item.lotSize),
          side: item.side,
          product: "NRML",
          priceType: item.priceType,
          price: item.priceType === "MKT" ? 0 : Number(item.price || item.ltp || 0)
        };
        const res = await ApiClient.placeOrder(payload);
        return { id: item.id, success: true, res };
      } catch (err) {
        return { id: item.id, success: false, error: err?.response?.data?.error || err.message };
      }
    });

    const results = await Promise.allSettled(executionPromises);
    let successCount = 0;

    const updatedBasket = basket.map((item, index) => {
      const result = results[index].value;
      if (result.success) {
        successCount++;
        return { ...item, status: "SUCCESS", msg: "Confirmed" };
      } else {
        return { ...item, status: "ERROR", msg: result.error };
      }
    });

    setBasket(updatedBasket);
    setIsExecutingBasket(false);

    if (successCount === basket.length) {
      setMessage({ text: `All ${successCount} orders placed successfully!`, type: "success" });
    } else {
      setMessage({ text: `Partial execution. Check basket for details.`, type: "error" });
    }

    if (successCount > 0 && onOrderPlaced) onOrderPlaced();
  };

  const getStructuredChain = (data, selectedExpiry) => {
    if (!selectedExpiry) return [];
    const filteredByDate = data.filter(opt => new Date(opt.dateObj).getTime() === selectedExpiry);
    const grouped = {};
    filteredByDate.forEach((opt) => {
      if (!grouped[opt.strike]) grouped[opt.strike] = { strike: opt.strike };
      if (opt.type === "CE") grouped[opt.strike].CE = opt;
      if (opt.type === "PE") grouped[opt.strike].PE = opt;
    });
    return Object.values(grouped).sort((a, b) => a.strike - b.strike);
  };

  // Find the strike closest to the current spot price
  const structuredChain = getStructuredChain(chainData, activeExpiry);
  let closestAtmStrike = null;
  if (structuredChain.length > 0 && spotPrice) {
    closestAtmStrike = structuredChain.reduce((prev, curr) => {
      return Math.abs(curr.strike - spotPrice) < Math.abs(prev.strike - spotPrice) ? curr : prev;
    })?.strike;
  }

  return (
    <div className="desktop-split">
      
      {/* LEFT COLUMN: OPTION CHAIN SELECTION */}
      <div className="card">
        <div className="card-head">
          <h2>Option Chain</h2>
          <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>Click CE / PE to add to basket</span>
        </div>

        <div className="form-grid">
          {/* Index & Spot Price Controls */}
          <div style={{ display: 'flex', gap: '12px' }}>
            <div className="form-row" style={{ flex: 1 }}>
              <label>Index</label>
              <select value={optionIndex} onChange={(e) => { 
                const sel = e.target.value; 
                setOptionIndex(sel);
                if (sel === "BANKNIFTY") { setLotSize(30); }
                else if (sel === "SENSEX") { setLotSize(20); }
                else { setLotSize(65); }
              }}>
                <option value="NIFTY">NIFTY</option>
                <option value="BANKNIFTY">BANKNIFTY</option>
                <option value="SENSEX">SENSEX</option>
              </select>
            </div>

            <div className="form-row" style={{ flex: 1 }}>
              <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Spot Price</span>
                <span 
                  onClick={() => fetchRealTimeSpot(optionIndex)} 
                  style={{ color: '#3b82f6', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 'normal' }}
                >
                  {isFetchingSpot ? "↻ Syncing..." : "↻ Live Sync"}
                </span>
              </label>
              <input 
                type="number" 
                value={spotPrice} 
                onChange={(e) => setSpotPrice(Number(e.target.value))} 
                placeholder={isFetchingSpot ? "Fetching Live..." : "Enter Spot"}
              />
            </div>
          </div>

          {/* Option Chain Display */}
          <div className="option-chain-ui">
            <div className="expiry-tabs">
              {[...new Set(chainData.map(o => new Date(o.dateObj).getTime()))].map((timestamp) => {
                const dateStr = new Date(timestamp).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
                return (
                  <button key={timestamp} className={`tab-btn ${activeExpiry === timestamp ? "active" : ""}`} onClick={() => setActiveExpiry(timestamp)}>
                    {dateStr}
                  </button>
                );
              })}
            </div>

            <div className="chain-table-container">
              <table className="chain-table">
                <thead>
                  <tr>
                    <th style={{ width: '35%' }}>CALLS (CE)</th>
                    <th style={{ width: '30%' }}>STRIKE</th>
                    <th style={{ width: '35%' }}>PUTS (PE)</th>
                  </tr>
                </thead>
                <tbody>
                  {structuredChain.map((row) => {
                    const isCeSelected = basket.some(b => b.trading_symbol === row.CE?.trdSymbol);
                    const isPeSelected = basket.some(b => b.trading_symbol === row.PE?.trdSymbol);
                    const isAtm = row.strike === closestAtmStrike;

                    return (
                      <tr 
                        key={row.strike} 
                        ref={isAtm ? atmRowRef : null}
                        className={isAtm ? "atm-row" : ""}
                        style={{
                          background: isAtm ? 'rgba(59, 130, 246, 0.15)' : 'transparent',
                          transition: 'background 0.3s'
                        }}
                      >
                        <td 
                          className={`trade-cell ${isCeSelected ? "selected" : ""}`} 
                          onClick={() => handleChainClick(row.CE)}
                        >
                          {row.CE ? (isCeSelected ? "✓ CE Selected" : "CE") : "-"}
                        </td>
                        <td className="strike-cell" style={{ position: 'relative' }}>
                          {row.strike}
                          {isAtm && (
                            <span style={{ 
                              position: 'absolute', right: '4px', top: '50%', transform: 'translateY(-50%)', 
                              fontSize: '0.65rem', background: '#3b82f6', color: '#fff', padding: '1px 4px', borderRadius: '3px', fontWeight: 'bold' 
                            }}>
                              ATM
                            </span>
                          )}
                        </td>
                        <td 
                          className={`trade-cell ${isPeSelected ? "selected" : ""}`} 
                          onClick={() => handleChainClick(row.PE)}
                        >
                          {row.PE ? (isPeSelected ? "✓ PE Selected" : "PE") : "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: MULTI-LEG EDITABLE BASKET */}
      <div className="card">
        <div className="card-head">
          <h2>Basket ({basket.length})</h2>
          {basket.length > 0 && (
            <button onClick={() => setBasket([])} style={{ background: 'transparent', color: '#ef4444', border: 'none', cursor: 'pointer' }}>Clear All</button>
          )}
        </div>

        {basket.length === 0 ? (
          <div style={{ padding: '60px 20px', textAlign: 'center', color: '#94a3b8' }}>
            Click on any CE or PE strikes from the chain to add them to your multi-leg basket.
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxHeight: '420px', overflowY: 'auto' }}>
              {basket.map((item) => {
                const currentLots = Number(item.lots) || 1;

                return (
                  <div 
                    key={item.id} 
                    style={{ 
                      background: '#141c2e', 
                      padding: '12px', 
                      borderRadius: '8px', 
                      border: '1px solid rgba(255,255,255,0.08)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px'
                    }}
                  >
                    {/* Top Row: Symbol & Delete Button */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: '0.95rem' }}>{item.trading_symbol.replace(/^[A-Z]+\d+/, "")}</strong>
                      <button onClick={() => removeFromBasket(item.id)} style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: '1rem' }}>✕</button>
                    </div>

                    {/* Config Row: Action Side | Lots | Price Type | Price Field */}
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      {/* Side Toggle */}
                      <select 
                        value={item.side} 
                        onChange={(e) => updateBasketItem(item.id, "side", e.target.value)}
                        style={{ flex: 1, padding: '6px', fontSize: '0.85rem', fontWeight: 'bold', color: item.side === 'BUY' ? '#10b981' : '#ef4444' }}
                      >
                        <option value="BUY">BUY</option>
                        <option value="SELL">SELL</option>
                      </select>

                      {/* Lots Field */}
                      <input 
                        type="text" 
                        inputMode="numeric"
                        value={item.lots} 
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === "" || /^\d+$/.test(val)) {
                            updateBasketItem(item.id, "lots", val);
                          }
                        }}
                        onBlur={() => {
                          if (!item.lots || Number(item.lots) < 1) {
                            updateBasketItem(item.id, "lots", "1");
                          }
                        }}
                        style={{ width: '65px', padding: '6px', fontSize: '0.85rem', textAlign: 'center' }}
                        title="Lots"
                      />

                      {/* Price Type (MKT / LMT) */}
                      <select 
                        value={item.priceType} 
                        onChange={(e) => updateBasketItem(item.id, "priceType", e.target.value)}
                        style={{ flex: 1, padding: '6px', fontSize: '0.85rem' }}
                      >
                        <option value="MKT">MKT</option>
                        <option value="LMT">LMT</option>
                      </select>

                      {/* Dynamic Price Box */}
                      <input 
                        type="number" 
                        step="0.05"
                        disabled={item.priceType === "MKT"}
                        value={item.priceType === "MKT" ? "" : item.price} 
                        placeholder={item.ltp ? `${item.ltp}` : "Price"}
                        onChange={(e) => updateBasketItem(item.id, "price", e.target.value)}
                        style={{ flex: 1.2, padding: '6px', fontSize: '0.85rem', opacity: item.priceType === "MKT" ? 0.6 : 1 }}
                      />
                    </div>

                    <div style={{ fontSize: '0.75rem', color: '#64748b', display: 'flex', justifyContent: 'space-between' }}>
                      <span>Total Qty: <strong style={{ color: '#f8fafc' }}>{currentLots * item.lotSize}</strong></span>
                      {item.status !== "PENDING" && (
                        <span style={{ color: item.status === "SUCCESS" ? "#10b981" : "#ef4444" }}>{item.msg}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Execute Button */}
            <button 
              onClick={executeBasket} 
              disabled={isExecutingBasket}
              style={{
                width: '100%',
                padding: '16px',
                background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                color: '#fff',
                border: 'none',
                borderRadius: '8px',
                fontWeight: 'bold',
                cursor: 'pointer',
                marginTop: '16px',
                boxShadow: '0 4px 14px rgba(16, 185, 129, 0.3)'
              }}
            >
              {isExecutingBasket ? "Executing..." : `EXECUTE ALL (${basket.length} LEGS)`}
            </button>
          </div>
        )}
      </div>

    </div>
  );
}
