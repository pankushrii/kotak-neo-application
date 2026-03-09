import React, { useEffect, useRef, useState } from "react";
import { ApiClient } from "../apiClient";

export function PlaceOrderForm({ onOrderPlaced }) {
  // --- Core Form State ---
  const [symbol, setSymbol] = useState("");
  const [lots, setLots] = useState(1);
  const [lotSize, setLotSize] = useState(65); 
  const [side, setSide] = useState("BUY");
  const [product, setProduct] = useState("NRML"); // Default to NRML for Options
  const [priceType, setPriceType] = useState("MKT");
  const [price, setPrice] = useState("");
  const [ltp, setLtp] = useState(null);

  // --- UI & View State ---
  const [viewMode, setViewMode] = useState("OPTION_CHAIN"); // Default to Option Chain
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState({ text: "", type: "" }); 

  // --- Option Chain State ---
  const [optionIndex, setOptionIndex] = useState("NIFTY");
  const [spotPrice, setSpotPrice] = useState(25000); 
  const [chainData, setChainData] = useState([]);
  const [activeExpiry, setActiveExpiry] = useState(null); 

  // --- Search & Suggestion State ---
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const debounceRef = useRef(null);

  // --- BASKET STATE ---
  const [basket, setBasket] = useState([]);
  const [isExecutingBasket, setIsExecutingBasket] = useState(false);

  // 1. Symbol Search Logic (Debounced)
  useEffect(() => {
    if (viewMode !== "SEARCH") return;
    const q = symbol.trim();
    if (!q || q.length < 2) {
      setSuggestions([]);
      setShowSuggestions(false);
      return;
    }
    
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const data = await ApiClient.searchSymbols(q);
        setSuggestions(data || []);
        setShowSuggestions(true);
      } catch (err) {
        setSuggestions([]);
      }
    }, 250);
    
    return () => debounceRef.current && clearTimeout(debounceRef.current);
  }, [symbol, viewMode]);

  // 2. Option Chain Fetching
  useEffect(() => {
    if (viewMode !== "OPTION_CHAIN") return;
    const fetchChain = async () => {
      try {
        const data = await ApiClient.getOptionChain(optionIndex, spotPrice);
        setChainData(data || []);
      } catch (err) {
        setMessage({ text: "Failed to load option chain.", type: "error" });
      }
    };
    fetchChain();
  }, [optionIndex, viewMode, spotPrice]);

  useEffect(() => {
    if (chainData.length > 0) {
      const uniqueDates = [...new Set(chainData.map(o => new Date(o.dateObj).getTime()))].sort((a, b) => a - b);
      setActiveExpiry(uniqueDates[0]);
    } else {
      setActiveExpiry(null);
    }
  }, [chainData]);

  // 3. Live LTP Fetching
  useEffect(() => {
    if (!symbol) {
      setLtp(null);
      setPrice("");
      return;
    }
    const fetchPrice = async () => {
      try {
        const selectedOpt = viewMode === "OPTION_CHAIN" 
          ? chainData.find(o => o.trdSymbol === symbol) 
          : suggestions.find(o => o.trdSymbol === symbol);

        if (!selectedOpt || !selectedOpt.pSymbol) return;

        setLtp("...");
        const res = await ApiClient.getPrice(selectedOpt.pSymbol, selectedOpt.exchSeg || "nse_fo");
        const latestPrice = res?.success?.[0]?.ltp || res?.data?.[0]?.ltp || res?.[0]?.ltp;

        if (latestPrice) {
          setLtp(latestPrice);
          setPrice(latestPrice);
        } else {
          setLtp("N/A");
        }
      } catch (err) {
        setLtp("Error");
      }
    };
    fetchPrice();
  }, [symbol, chainData, suggestions, viewMode]);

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

  // --- BASKET LOGIC ---
  const addToBasket = () => {
    if (!symbol) return;
    
    const selected = viewMode === "OPTION_CHAIN" 
      ? chainData.find(o => o.trdSymbol === symbol) 
      : suggestions.find(o => o.trdSymbol === symbol);

    const totalQuantity = Number(lots) * Number(lotSize);
    
    const newOrder = {
      id: Date.now().toString(), // unique id for list rendering
      trading_symbol: symbol.trim(),
      pSymbol: selected?.pSymbol,
      quantity: totalQuantity,
      lots: Number(lots),
      side,
      product,
      priceType,
      price: priceType === "MKT" ? 0 : Number(price),
      ltp,
      status: "PENDING" // PENDING, SUCCESS, ERROR
    };

    setBasket([...basket, newOrder]);
    setMessage({ text: `${symbol.replace(/^[A-Z]+\d+/, "")} added to basket!`, type: "success" });
  };

  const removeFromBasket = (id) => {
    setBasket(basket.filter(item => item.id !== id));
  };

  // 4. Execute Basket
  const executeBasket = async () => {
    if (basket.length === 0) return;
    setIsExecutingBasket(true);
    setMessage({ text: `Executing ${basket.length} orders...`, type: "info" });

    // We execute all orders in parallel using Promise.allSettled
    const executionPromises = basket.map(async (order) => {
      try {
        const res = await ApiClient.placeOrder(order);
        return { id: order.id, success: true, res };
      } catch (err) {
        return { id: order.id, success: false, error: err?.response?.data?.error || err.message };
      }
    });

    const results = await Promise.allSettled(executionPromises);
    
    // Update the basket state with success/error flags
    let successCount = 0;
    const updatedBasket = basket.map((order, index) => {
      const result = results[index].value;
      if (result.success) {
        successCount++;
        return { ...order, status: "SUCCESS", msg: `ID: ${result.res.data?.success?.NSE?.orderId || 'Confirmed'}` };
      } else {
        return { ...order, status: "ERROR", msg: result.error };
      }
    });

    setBasket(updatedBasket);
    setIsExecutingBasket(false);

    if (successCount === basket.length) {
      setMessage({ text: `All ${successCount} orders placed successfully!`, type: "success" });
    } else if (successCount > 0) {
      setMessage({ text: `Partial success: ${successCount}/${basket.length} placed. Check basket for errors.`, type: "error" });
    } else {
      setMessage({ text: `All orders failed. Check basket for details.`, type: "error" });
    }

    if (successCount > 0 && onOrderPlaced) onOrderPlaced();
  };

  return (
    <div className="container" style={{ padding: '0px' }}>
      
      {/* ------------------------------- */}
      {/* CARD 1: ORDER BUILDER           */}
      {/* ------------------------------- */}
      <div className="card" style={{ marginBottom: '20px' }}>
        <div className="card-head">
          <h2>Order Builder</h2>
          <div className="mode-toggle">
            <button 
              className={viewMode === "SEARCH" ? "active" : ""} 
              onClick={() => { 
                setViewMode("SEARCH"); 
                setSymbol(""); 
                setShowSuggestions(false);
                setLotSize(1);
              }}
            >
              Search Stocks
            </button>
            <button 
              className={viewMode === "OPTION_CHAIN" ? "active" : ""} 
              onClick={() => { 
                setViewMode("OPTION_CHAIN"); 
                setProduct("NRML"); 
                setSymbol(""); 
                if(optionIndex === "NIFTY") setLotSize(65);
                else if(optionIndex === "BANKNIFTY") setLotSize(30);
                else if(optionIndex === "SENSEX") setLotSize(20);
              }}
            >
              Option Chain
            </button>
          </div>
        </div>

        <div className="form-grid">
          {viewMode === "SEARCH" ? (
            <div className="form-row symbol-field">
              <label>Search Symbol</label>
              <input value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="e.g. RELIANCE-EQ" autoComplete="off"/>
              {showSuggestions && suggestions.length > 0 && (
                <div className="suggest-box">
                  {suggestions.map((s, idx) => (
                    <div key={idx} className="suggest-item" onClick={() => { setSymbol(s.trdSymbol); setShowSuggestions(false); }}>
                      <span>{s.trdSymbol}</span><small>{s.name}</small>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="form-row symbol-field" style={{ gap: '12px' }}>
              <div style={{ display: 'flex', gap: '8px' }}>
                <div className="form-row" style={{ flex: 1 }}>
                  <label>Index</label>
                  <select value={optionIndex} onChange={(e) => { 
                    const selected = e.target.value;
                    setOptionIndex(selected); setSymbol(""); setLtp(null);
                    if (selected === "BANKNIFTY") { setSpotPrice(60000); setLotSize(30); }
                    else if (selected === "SENSEX") { setSpotPrice(75000); setLotSize(20); }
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
              
              {chainData.length > 0 ? (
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
                        <tr><th className="call-header">CALLS (CE)</th><th className="strike-header">STRIKE</th><th className="put-header">PUTS (PE)</th></tr>
                      </thead>
                      <tbody>
                        {getStructuredChain(chainData, activeExpiry).map((row) => {
                          const isAtm = Math.abs(row.strike - spotPrice) < 50;
                          return (
                            <tr key={row.strike} className={isAtm ? "atm-row" : ""}>
                              <td className={`trade-cell ce-cell ${symbol === row.CE?.trdSymbol ? "selected" : ""}`} onClick={() => row.CE && setSymbol(row.CE.trdSymbol)}>
                                {row.CE ? <span className="action-txt">Select CE</span> : "-"}
                              </td>
                              <td className="strike-cell">{row.strike}</td>
                              <td className={`trade-cell pe-cell ${symbol === row.PE?.trdSymbol ? "selected" : ""}`} onClick={() => row.PE && setSymbol(row.PE.trdSymbol)}>
                                {row.PE ? <span className="action-txt">Select PE</span> : "-"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {symbol && (
                    <div className="selected-contract-bar">
                      Selected: <strong>{symbol.replace(/^[A-Z]+\d+/, "")}</strong>
                    </div>
                  )}
                </div>
              ) : (
                <div className="form-row"><small style={{color: '#9ca3af'}}>Loading strikes...</small></div>
              )}
            </div>
          )}

          <div className="form-row" style={{ gap: '2px' }}>
            <div style={{ display: 'flex', gap: '8px' }}>
              <div className="form-row" style={{ flex: 1 }}>
                <label>Number of Lots</label>
                <input type="number" value={lots} onChange={(e) => setLots(e.target.value)} min="1" />
              </div>
              <div className="form-row" style={{ flex: 1 }}>
                <label>Lot Size</label>
                <input type="number" value={lotSize} onChange={(e) => setLotSize(e.target.value)} min="1" />
              </div>
            </div>
            <div style={{ fontSize: '11px', color: '#9ca3af', textAlign: 'right', marginTop: '4px', paddingRight: '4px' }}>
              Total Quantity: <strong style={{color: '#10b981'}}>{Number(lots) * Number(lotSize)}</strong>
            </div>
          </div>

          <div className="form-row">
            <label>Price Type</label>
            <select value={priceType} onChange={(e) => setPriceType(e.target.value)}>
              <option value="MKT">Market (At LTP)</option>
              <option value="LMT">Limit Order</option>
            </select>
          </div>

          <div className="form-row">
            <label>Price {ltp && ltp !== "..." && ltp !== "N/A" && <span style={{color: '#10b981', fontWeight: 600}}> (LTP: ₹{ltp})</span>}</label>
            <input type="number" step="0.05" value={price} onChange={(e) => setPrice(e.target.value)} disabled={priceType === "MKT"} placeholder={ltp === "..." ? "Fetching..." : "Enter Limit Price"}/>
          </div>

          <div className="form-row">
            <label>Side</label>
            <select value={side} onChange={(e) => setSide(e.target.value)}>
              <option value="BUY">Buy</option>
              <option value="SELL">Sell</option>
            </select>
          </div>
        </div>

        <div className="btn-row" style={{ display: 'flex', gap: '12px' }}>
          <button className="add-basket-btn" onClick={addToBasket} disabled={!symbol}>
            + Add to Basket
          </button>
        </div>

        {message.text && (
          <div className={`message ${message.type}`} style={{marginTop: '16px'}}>
            {message.type === "success" ? "✅ " : message.type === "info" ? "⏳ " : "⚠️ "} {message.text}
          </div>
        )}
      </div>

      {/* ------------------------------- */}
      {/* CARD 2: BASKET VIEW             */}
      {/* ------------------------------- */}
      {basket.length > 0 && (
        <div className="card basket-card">
          <div className="card-head">
            <h2>Basket ({basket.length})</h2>
            <button className="clear-btn" onClick={() => setBasket([])} disabled={isExecutingBasket}>Clear All</button>
          </div>
          
          <div className="basket-table-container">
            <table className="trade-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Action</th>
                  <th>Qty</th>
                  <th>Price</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {basket.map((item) => (
                  <tr key={item.id} className={`basket-row ${item.status.toLowerCase()}`}>
                    <td><strong>{item.trading_symbol.replace(/^[A-Z]+\d+/, "")}</strong></td>
                    <td>
                      <span className={`seg-tag ${item.side === 'BUY' ? 'bg-buy' : 'bg-sell'}`}>
                        {item.side}
                      </span>
                    </td>
                    <td>{item.quantity} <small>({item.lots}x)</small></td>
                    <td>{item.priceType === 'MKT' ? 'MKT' : `₹${item.price}`}</td>
                    <td>
                      {item.status === 'PENDING' && <span style={{color: '#9ca3af'}}>Pending</span>}
                      {item.status === 'SUCCESS' && <span style={{color: '#10b981'}} title={item.msg}>Success ✓</span>}
                      {item.status === 'ERROR' && <span style={{color: '#ef4444'}} title={item.msg}>Failed ✗</span>}
                    </td>
                    <td>
                      <button 
                        onClick={() => removeFromBasket(item.id)} 
                        className="remove-btn"
                        disabled={isExecutingBasket || item.status === 'SUCCESS'}
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="btn-row">
            <button 
              className="execute-btn" 
              onClick={executeBasket} 
              disabled={isExecutingBasket || basket.every(i => i.status === 'SUCCESS')}
            >
              {isExecutingBasket ? "Executing..." : `EXECUTE BASKET (${basket.filter(i => i.status !== 'SUCCESS').length})`}
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
