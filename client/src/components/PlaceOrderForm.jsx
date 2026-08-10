import React, { useEffect, useState, useRef } from "react";
import { ApiClient } from "../apiClient";

export function PlaceOrderForm({ onOrderPlaced }) {
  const [exchangeType, setExchangeType] = useState("mcx_fo"); // Lowercase for Kotak API ("mcx_fo", "nse_fo", "bse_fo")
  const [optionIndex, setOptionIndex] = useState("CRUDEOIL");
  const [spotPrice, setSpotPrice] = useState(6200);
  const [isFetchingSpot, setIsFetchingSpot] = useState(false);
  const [lotSize, setLotSize] = useState(100);
  const [chainData, setChainData] = useState([]);
  const [activeExpiry, setActiveExpiry] = useState(null); 
  const [message, setMessage] = useState({ text: "", type: "" }); 

  // Multi-select Basket State
  const [basket, setBasket] = useState([]);
  const [isExecutingBasket, setIsExecutingBasket] = useState(false);

  const atmRowRef = useRef(null);

  // Handle Instrument Switch & Apply Appropriate Default Price Ranges / Lot Sizes
  const handleInstrumentChange = (symbol) => {
    setOptionIndex(symbol);
    
    if (symbol === "CRUDEOIL") {
      setExchangeType("mcx_fo");
      setLotSize(100); // 1 Lot = 100 Barrels
      setSpotPrice(6200); 
    } else if (symbol === "SILVERM") {
      setExchangeType("mcx_fo");
      setLotSize(5); // 1 Lot = 5 Kg
      setSpotPrice(85000);
    } else if (symbol === "GOLDM") {
      setExchangeType("mcx_fo");
      setLotSize(10); // 1 Lot = 10 Grams
      setSpotPrice(72000);
    } else if (symbol === "BANKNIFTY") {
      setExchangeType("nse_fo");
      setLotSize(30);
      setSpotPrice(50000);
    } else if (symbol === "SENSEX") {
      setExchangeType("bse_fo");
      setLotSize(20);
      setSpotPrice(75000);
    } else {
      setExchangeType("nse_fo");
      setLotSize(65);
      setSpotPrice(24500);
    }
  };

  // 1. Fetch Real-time Spot or Futures Price
  const fetchRealTimeSpot = async (sym) => {
    setIsFetchingSpot(true);
    try {
      const res = await ApiClient.getSpotPrice(sym);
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

  useEffect(() => { 
    fetchRealTimeSpot(optionIndex); 
  }, [optionIndex]);

  // 2. Fetch Option / Commodity Chain Data
  useEffect(() => {
    if (!spotPrice || spotPrice <= 0) return;
    const fetchChain = async () => {
      try {
        const seg = exchangeType.toLowerCase();
        const data = await ApiClient.getOptionChain(optionIndex, spotPrice, seg);
        setChainData(data || []);
      } catch (err) { 
        setMessage({ text: "Failed to load option chain.", type: "error" }); 
      }
    };
    fetchChain();
  }, [optionIndex, spotPrice, exchangeType]);

  useEffect(() => {
    if (chainData.length > 0) {
      const uniqueDates = [...new Set(chainData.map(o => new Date(o.dateObj).getTime()))].sort((a, b) => a - b);
      setActiveExpiry(uniqueDates[0]);
    } else { 
      setActiveExpiry(null); 
    }
  }, [chainData]);

  // Auto-scroll to ATM Strike Row
  useEffect(() => {
    if (atmRowRef.current) {
      atmRowRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [chainData, activeExpiry, spotPrice]);

  // Handle Multi-selection from Chain directly into Basket
  const handleChainClick = async (contract, defaultSide = "BUY") => {
    if (!contract) return;

    const exists = basket.some(item => item.trading_symbol === contract.trdSymbol);
    if (exists) {
      setBasket(prev => prev.filter(item => item.trading_symbol !== contract.trdSymbol));
      return;
    }

    const legId = Date.now().toString() + Math.random().toString(36).substring(2, 5);
    const segment = (contract.exchSeg || exchangeType).toLowerCase();

    const newLeg = {
      id: legId,
      trading_symbol: contract.trdSymbol,
      pSymbol: contract.pSymbol,
      exchSeg: segment,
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

    // Fetch Live Price for Selected Contract
    if (contract.pSymbol) {
      try {
        const res = await ApiClient.getPrice(contract.pSymbol, segment);
        const fetchedLtp = res?.success?.[0]?.ltp || res?.data?.[0]?.ltp || res?.[0]?.ltp;
        if (fetchedLtp) {
          setBasket(prev => prev.map(item => item.id === legId ? { ...item, ltp: fetchedLtp, price: item.price || fetchedLtp } : item));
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

  // Execute all Basket Orders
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
          exchSeg: item.exchSeg,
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

  const structuredChain = getStructuredChain(chainData, activeExpiry);
  let closestAtmStrike = null;
  if (structuredChain.length > 0 && spotPrice) {
    closestAtmStrike = structuredChain.reduce((prev, curr) => {
      return Math.abs(curr.strike - spotPrice) < Math.abs(prev.strike - spotPrice) ? curr : prev;
    })?.strike;
  }

  return (
    <div className="desktop-split">
      
      {/* LEFT COLUMN: OPTION & COMMODITY CHAIN */}
      <div className="card">
        <div className="card-head">
          <h2>Option & Commodity Chain</h2>
          <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Segment: {exchangeType.toUpperCase()}</span>
        </div>

        <div className="form-grid">
          {/* Instrument Selector */}
          <div style={{ display: 'flex', gap: '8px' }}>
            <div className="form-row" style={{ flex: 1.3 }}>
              <label>Underlying Instrument</label>
              <select value={optionIndex} onChange={(e) => handleInstrumentChange(e.target.value)}>
                <optgroup label="MCX Commodities 🛢️">
                  <option value="CRUDEOIL">CRUDE OIL (100 BBL)</option>
                  <option value="SILVERM">SILVERM (5 Kg)</option>
                  <option value="GOLDM">GOLDM (10 Gm)</option>
                </optgroup>
                <optgroup label="NSE / BSE Equity Indices">
                  <option value="NIFTY">NIFTY 50</option>
                  <option value="BANKNIFTY">BANKNIFTY</option>
                  <option value="SENSEX">SENSEX (BSE)</option>
                </optgroup>
              </select>
            </div>

            <div className="form-row" style={{ flex: 1 }}>
              <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>Spot / Futures</span>
                <span onClick={() => fetchRealTimeSpot(optionIndex)} style={{ color: '#3b82f6', cursor: 'pointer', fontSize: '0.7rem' }}>
                  {isFetchingSpot ? "↻ Sync..." : "↻ Sync"}
                </span>
              </label>
              <input 
                type="number" 
                value={spotPrice} 
                onChange={(e) => setSpotPrice(Number(e.target.value))} 
                placeholder={isFetchingSpot ? "Syncing..." : "Spot Price"}
              />
            </div>
          </div>

          {/* Option Chain Display Table */}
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
                        style={{ background: isAtm ? 'rgba(59, 130, 246, 0.15)' : 'transparent' }}
                      >
                        <td 
                          className={`trade-cell ${isCeSelected ? "selected" : ""}`} 
                          onClick={() => handleChainClick(row.CE)}
                        >
                          {row.CE ? (isCeSelected ? "✓ CE" : "CE") : "-"}
                        </td>
                        <td className="strike-cell">
                          {row.strike}
                          {isAtm && <span style={{ fontSize: '0.6rem', color: '#3b82f6', display: 'block' }}>ATM</span>}
                        </td>
                        <td 
                          className={`trade-cell ${isPeSelected ? "selected" : ""}`} 
                          onClick={() => handleChainClick(row.PE)}
                        >
                          {row.PE ? (isPeSelected ? "✓ PE" : "PE") : "-"}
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
          <div style={{ padding: '30px 10px', textAlign: 'center', color: '#94a3b8', fontSize: '0.85rem' }}>
            Tap any CE or PE strikes from the chain to add them to your basket.
          </div>
        ) : (
          <div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '350px', overflowY: 'auto' }}>
              {basket.map((item) => {
                const currentLots = Number(item.lots) || 1;

                return (
                  <div 
                    key={item.id} 
                    style={{ 
                      background: '#141c2e', 
                      padding: '10px', 
                      borderRadius: '6px', 
                      border: '1px solid rgba(255,255,255,0.08)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: '0.85rem' }}>{item.trading_symbol}</strong>
                      <button onClick={() => removeFromBasket(item.id)} style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: '1rem' }}>✕</button>
                    </div>

                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <select 
                        value={item.side} 
                        onChange={(e) => updateBasketItem(item.id, "side", e.target.value)}
                        style={{ flex: 1, padding: '4px', fontSize: '0.8rem', fontWeight: 'bold', color: item.side === 'BUY' ? '#10b981' : '#ef4444' }}
                      >
                        <option value="BUY">BUY</option>
                        <option value="SELL">SELL</option>
                      </select>

                      <input 
                        type="text" 
                        inputMode="numeric"
                        value={item.lots} 
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === "" || /^\d+$/.test(val)) updateBasketItem(item.id, "lots", val);
                        }}
                        onBlur={() => {
                          if (!item.lots || Number(item.lots) < 1) updateBasketItem(item.id, "lots", "1");
                        }}
                        style={{ width: '55px', padding: '4px', fontSize: '0.8rem', textAlign: 'center' }}
                      />

                      <select 
                        value={item.priceType} 
                        onChange={(e) => updateBasketItem(item.id, "priceType", e.target.value)}
                        style={{ flex: 1, padding: '4px', fontSize: '0.8rem' }}
                      >
                        <option value="MKT">MKT</option>
                        <option value="LMT">LMT</option>
                      </select>

                      <input 
                        type="number" 
                        step="0.05"
                        disabled={item.priceType === "MKT"}
                        value={item.priceType === "MKT" ? "" : item.price} 
                        placeholder={item.ltp ? `${item.ltp}` : "Price"}
                        onChange={(e) => updateBasketItem(item.id, "price", e.target.value)}
                        style={{ flex: 1.2, padding: '4px', fontSize: '0.8rem', opacity: item.priceType === "MKT" ? 0.6 : 1 }}
                      />
                    </div>

                    <div style={{ fontSize: '0.7rem', color: '#64748b', display: 'flex', justifyContent: 'space-between' }}>
                      <span>Total Qty: <strong style={{ color: '#f8fafc' }}>{currentLots * item.lotSize}</strong></span>
                      {item.status !== "PENDING" && <span style={{ color: item.status === "SUCCESS" ? "#10b981" : "#ef4444" }}>{item.msg}</span>}
                    </div>
                  </div>
                );
              })}
            </div>

            <button 
              onClick={executeBasket} 
              disabled={isExecutingBasket}
              style={{
                width: '100%',
                padding: '14px',
                background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                color: '#fff',
                border: 'none',
                borderRadius: '6px',
                fontWeight: 'bold',
                cursor: 'pointer',
                marginTop: '12px'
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
