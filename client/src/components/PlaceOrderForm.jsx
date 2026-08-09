import React, { useEffect, useState } from "react";
import { ApiClient } from "../apiClient";

export function PlaceOrderForm({ onOrderPlaced }) {
  const [optionIndex, setOptionIndex] = useState("NIFTY");
  const [spotPrice, setSpotPrice] = useState(25000); 
  const [lotSize, setLotSize] = useState(65);
  const [chainData, setChainData] = useState([]);
  const [activeExpiry, setActiveExpiry] = useState(null); 
  const [message, setMessage] = useState({ text: "", type: "" }); 

  // Multi-select Basket State
  const [basket, setBasket] = useState([]);
  const [isExecutingBasket, setIsExecutingBasket] = useState(false);

  // Fetch Option Chain Data
  useEffect(() => {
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

    // Initial item added with placeholder LTP
    const newLeg = {
      id: legId,
      trading_symbol: contract.trdSymbol,
      pSymbol: contract.pSymbol,
      exchSeg: contract.exchSeg || "nse_fo",
      strike: contract.strike,
      type: contract.type,
      side: defaultSide,
      lots: 1,
      lotSize: lotSize,
      priceType: "MKT",
      price: contract.ltp || "", 
      ltp: contract.ltp || null,
      isFetchingLtp: true,
      status: "PENDING"
    };

    setBasket(prev => [...prev, newLeg]);

    // Fetch Live Price immediately if pSymbol exists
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
                price: item.price || fetchedLtp, // Auto-fill price field with LTP
                isFetchingLtp: false 
              };
            }
            return item;
          }));
        }
      } catch (err) {
        setBasket(prev => prev.map(item => item.id === legId ? { ...item, isFetchingLtp: false } : item));
      }
    }
  };

  // Update specific fields inside the Basket
  const updateBasketItem = (id, field, value) => {
    setBasket(prev => prev.map(item => {
      if (item.id === id) {
        const updated = { ...item, [field]: value };
        
        // Auto-fill price with LTP if switching from MKT to LMT and price is empty
        if (field === "priceType" && value === "LMT" && !updated.price && updated.ltp) {
          updated.price = updated.ltp;
        }
        return updated;
      }
      return item;
    }));
  };

  const removeFromBasket = (id) => setBasket(prev => prev.filter(item => item.id !== id));

  // Execute all legs in the basket
  const executeBasket = async () => {
    if (basket.length === 0) return;
    setIsExecutingBasket(true);
    setMessage({ text: `Executing ${basket.length} orders...`, type: "info" });

    const executionPromises = basket.map(async (item) => {
      try {
        const finalLots = Number(item.lots) > 0 ? Number(item.lots) : 1;
        const payload = {
          trading_symbol: item.trading_symbol,
          pSymbol: item.pSymbol,
          quantity: finalLots * Number(item.lotSize),
          side: item.side,
          product: "NRML",
          priceType: item.priceType,
          price: item.priceType === "MKT" ? 0 : Number(item.price)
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
                if (sel === "BANKNIFTY") { setSpotPrice(60000); setLotSize(30); }
                else if (sel === "SENSEX") { setSpotPrice(75000); setLotSize(20); }
                else { setSpotPrice(25000); setLotSize(65); }
              }}>
                <option value="NIFTY">NIFTY</option>
                <option value="BANKNIFTY">BANKNIFTY</option>
                <option value="SENSEX">SENSEX</option>
              </select>
            </div>

            <div className="form-row" style={{ flex: 1 }}>
              <label>Spot Price</label>
              <input type="number" value={spotPrice} onChange={(e) => setSpotPrice(Number(e.target.value))} />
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
                  {getStructuredChain(chainData, activeExpiry).map((row) => {
                    const isCeSelected = basket.some(b => b.trading_symbol === row.CE?.trdSymbol);
                    const isPeSelected = basket.some(b => b.trading_symbol === row.PE?.trdSymbol);

                    return (
                      <tr key={row.strike} className={Math.abs(row.strike - spotPrice) < 50 ? "atm-row" : ""}>
                        <td 
                          className={`trade-cell ${isCeSelected ? "selected" : ""}`} 
                          onClick={() => handleChainClick(row.CE)}
                        >
                          {row.CE ? (isCeSelected ? "✓ CE Selected" : "CE") : "-"}
                        </td>
                        <td className="strike-cell">{row.strike}</td>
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
              {basket.map((item) => (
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
                  {/* Top Row: Symbol, Live LTP Badge & Remove Button */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <strong style={{ fontSize: '0.95rem' }}>{item.trading_symbol.replace(/^[A-Z]+\d+/, "")}</strong>
                      
                      {/* LTP Indicator Badge */}
                      <span style={{ fontSize: '0.75rem', padding: '2px 6px', borderRadius: '4px', background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', fontWeight: '600' }}>
                        {item.isFetchingLtp ? "Fetching LTP..." : item.ltp ? `LTP: ₹${item.ltp}` : "LTP: N/A"}
                      </span>
                    </div>

                    <button onClick={() => removeFromBasket(item.id)} style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: '1rem' }}>✕</button>
                  </div>

                  {/* Config Row: Action Side | Lots | Price Type | Limit Value */}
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
                      type="number" 
                      min="1" 
                      value={item.lots} 
                      onChange={(e) => {
                        const val = e.target.value;
                        updateBasketItem(item.id, "lots", val === "" ? "" : Math.max(1, parseInt(val) || 1));
                      }}
                      onBlur={() => {
                        if (!item.lots || Number(item.lots) < 1) {
                          updateBasketItem(item.id, "lots", 1);
                        }
                      }}
                      style={{ width: '65px', padding: '6px', fontSize: '0.85rem' }}
                      title="Lots"
                    />

                    {/* Price Type */}
                    <select 
                      value={item.priceType} 
                      onChange={(e) => updateBasketItem(item.id, "priceType", e.target.value)}
                      style={{ flex: 1, padding: '6px', fontSize: '0.85rem' }}
                    >
                      <option value="MKT">MKT</option>
                      <option value="LMT">LMT</option>
                    </select>

                    {/* Price Input - Auto-populated with LTP */}
                    <input 
                      type="number" 
                      step="0.05"
                      disabled={item.priceType === "MKT"}
                      value={item.priceType === "MKT" ? "" : item.price} 
                      placeholder={item.priceType === "MKT" ? "Market" : item.ltp ? `₹${item.ltp}` : "Price"}
                      onChange={(e) => updateBasketItem(item.id, "price", e.target.value)}
                      style={{ flex: 1.2, padding: '6px', fontSize: '0.85rem', opacity: item.priceType === "MKT" ? 0.5 : 1 }}
                    />
                  </div>

                  <div style={{ fontSize: '0.75rem', color: '#64748b', display: 'flex', justifyContent: 'space-between' }}>
                    <span>Total Qty: <strong style={{ color: '#f8fafc' }}>{(Number(item.lots) || 1) * item.lotSize}</strong></span>
                    {item.status !== "PENDING" && (
                      <span style={{ color: item.status === "SUCCESS" ? "#10b981" : "#ef4444" }}>{item.msg}</span>
                    )}
                  </div>
                </div>
              ))}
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
