import React, { useEffect, useRef, useState } from "react";
import { ApiClient } from "../apiClient";

export function PlaceOrderForm({ onOrderPlaced }) {
  const [symbol, setSymbol] = useState("");
  const [lots, setLots] = useState(1);
  const [lotSize, setLotSize] = useState(65); 
  const [side, setSide] = useState("BUY");
  const [product, setProduct] = useState("NRML");
  const [priceType, setPriceType] = useState("MKT");
  const [price, setPrice] = useState("");
  const [ltp, setLtp] = useState(null);

  const [viewMode, setViewMode] = useState("OPTION_CHAIN");
  const [message, setMessage] = useState({ text: "", type: "" }); 
  const [optionIndex, setOptionIndex] = useState("NIFTY");
  const [spotPrice, setSpotPrice] = useState(25000); 
  const [chainData, setChainData] = useState([]);
  const [activeExpiry, setActiveExpiry] = useState(null); 
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const debounceRef = useRef(null);
  
  const [basket, setBasket] = useState([]);
  const [isExecutingBasket, setIsExecutingBasket] = useState(false);

  // Keyboard Shortcuts for Pro-Traders
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Focus Search input on "/"
      if (e.key === "/" && document.activeElement.tagName !== "INPUT") {
        e.preventDefault();
        document.querySelector(".search-input-focus")?.focus();
      }
      // Execute Basket on Cmd+Enter / Ctrl+Enter
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && basket.length > 0) {
        e.preventDefault();
        executeBasket();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [basket]);

  // Symbol Search Logic
  useEffect(() => {
    if (viewMode !== "SEARCH") return;
    const q = symbol.trim();
    if (!q || q.length < 2) {
      setSuggestions([]); setShowSuggestions(false); return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const data = await ApiClient.searchSymbols(q);
        setSuggestions(data || []); setShowSuggestions(true);
      } catch (err) { setSuggestions([]); }
    }, 250);
    return () => debounceRef.current && clearTimeout(debounceRef.current);
  }, [symbol, viewMode]);

  // Option Chain Fetching
  useEffect(() => {
    if (viewMode !== "OPTION_CHAIN") return;
    const fetchChain = async () => {
      try {
        const data = await ApiClient.getOptionChain(optionIndex, spotPrice);
        setChainData(data || []);
      } catch (err) { setMessage({ text: "Failed to load option chain.", type: "error" }); }
    };
    fetchChain();
  }, [optionIndex, viewMode, spotPrice]);

  useEffect(() => {
    if (chainData.length > 0) {
      const uniqueDates = [...new Set(chainData.map(o => new Date(o.dateObj).getTime()))].sort((a, b) => a - b);
      setActiveExpiry(uniqueDates[0]);
    } else { setActiveExpiry(null); }
  }, [chainData]);

  // Live LTP Fetching
  useEffect(() => {
    if (!symbol) { setLtp(null); setPrice(""); return; }
    const fetchPrice = async () => {
      try {
        const selectedOpt = viewMode === "OPTION_CHAIN" ? chainData.find(o => o.trdSymbol === symbol) : suggestions.find(o => o.trdSymbol === symbol);
        if (!selectedOpt || !selectedOpt.pSymbol) return;
        setLtp("...");
        const res = await ApiClient.getPrice(selectedOpt.pSymbol, selectedOpt.exchSeg || "nse_fo");
        const latestPrice = res?.success?.[0]?.ltp || res?.data?.[0]?.ltp || res?.[0]?.ltp;
        if (latestPrice) { setLtp(latestPrice); setPrice(latestPrice); } else { setLtp("N/A"); }
      } catch (err) { setLtp("Error"); }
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

  const addToBasket = () => {
    if (!symbol) return;
    const selected = viewMode === "OPTION_CHAIN" ? chainData.find(o => o.trdSymbol === symbol) : suggestions.find(o => o.trdSymbol === symbol);
    const newOrder = {
      id: Date.now().toString(), trading_symbol: symbol.trim(), pSymbol: selected?.pSymbol,
      quantity: Number(lots) * Number(lotSize), lots: Number(lots), side, product, priceType,
      price: priceType === "MKT" ? 0 : Number(price), ltp, status: "PENDING"
    };
    setBasket([...basket, newOrder]);
    setMessage({ text: `${symbol.replace(/^[A-Z]+\d+/, "")} added to basket!`, type: "success" });
  };

  const removeFromBasket = (id) => setBasket(basket.filter(item => item.id !== id));

  const executeBasket = async () => {
    if (basket.length === 0) return;
    setIsExecutingBasket(true);
    setMessage({ text: `Executing ${basket.length} orders...`, type: "info" });
    const executionPromises = basket.map(async (order) => {
      try {
        const res = await ApiClient.placeOrder(order);
        return { id: order.id, success: true, res };
      } catch (err) { return { id: order.id, success: false, error: err?.response?.data?.error || err.message }; }
    });
    const results = await Promise.allSettled(executionPromises);
    let successCount = 0;
    const updatedBasket = basket.map((order, index) => {
      const result = results[index].value;
      if (result.success) { successCount++; return { ...order, status: "SUCCESS", msg: `Confirmed` }; } 
      else { return { ...order, status: "ERROR", msg: result.error }; }
    });
    setBasket(updatedBasket);
    setIsExecutingBasket(false);
    if (successCount === basket.length) { setMessage({ text: `Orders placed successfully!`, type: "success" }); } 
    else { setMessage({ text: `Check basket for errors.`, type: "error" }); }
    if (successCount > 0 && onOrderPlaced) onOrderPlaced();
  };

  return (
    <div className="container desktop-split" style={{ padding: '0px' }}>
      
      {/* LEFT COLUMN: ORDER BUILDER */}
      <div className="card" style={{ marginBottom: '20px' }}>
        <div className="card-head">
          <h2>Order Builder <span style={{fontSize: '0.75rem', color: '#94a3b8', fontWeight: 'normal', marginLeft: '8px'}}>Press '/' to search</span></h2>
          <div className="mode-toggle">
            <button className={viewMode === "SEARCH" ? "active" : ""} onClick={() => { setViewMode("SEARCH"); setSymbol(""); setShowSuggestions(false); setLotSize(1); }}>Search Stocks</button>
            <button className={viewMode === "OPTION_CHAIN" ? "active" : ""} onClick={() => { setViewMode("OPTION_CHAIN"); setProduct("NRML"); setSymbol(""); }}>Option Chain</button>
          </div>
        </div>

        <div className="form-grid">
          {viewMode === "SEARCH" ? (
            <div className="form-row symbol-field">
              <label>Search Symbol</label>
              <input className="search-input-focus" value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="e.g. RELIANCE-EQ" autoComplete="off"/>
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
            <div className="form-row symbol-field">
              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                <div className="form-row" style={{ flex: 1, minWidth: '120px' }}>
                  <label>Index</label>
                  <select value={optionIndex} onChange={(e) => { 
                    const sel = e.target.value; setOptionIndex(sel); setSymbol(""); setLtp(null);
                    if (sel === "BANKNIFTY") { setSpotPrice(60000); setLotSize(30); }
                    else if (sel === "SENSEX") { setSpotPrice(75000); setLotSize(20); }
                    else { setSpotPrice(25000); setLotSize(65); }
                  }}>
                    <option value="NIFTY">NIFTY</option><option value="BANKNIFTY">BANKNIFTY</option><option value="SENSEX">SENSEX</option>
                  </select>
                </div>
                <div className="form-row" style={{ flex: 1, minWidth: '120px' }}>
                  <label>Spot Price</label>
                  <input type="number" value={spotPrice} onChange={(e) => setSpotPrice(Number(e.target.value))} />
                </div>
              </div>
              
              {chainData.length > 0 ? (
                <div className="option-chain-ui" style={{ marginTop: '16px' }}>
                  <div className="expiry-tabs">
                    {[...new Set(chainData.map(o => new Date(o.dateObj).getTime()))].map((timestamp) => {
                      const dateStr = new Date(timestamp).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
                      return <button key={timestamp} className={`tab-btn ${activeExpiry === timestamp ? "active" : ""}`} onClick={() => setActiveExpiry(timestamp)}>{dateStr}</button>;
                    })}
                  </div>
                  <div className="chain-table-container">
                    <table className="chain-table">
                      <thead><tr><th>CALLS (CE)</th><th>STRIKE</th><th>PUTS (PE)</th></tr></thead>
                      <tbody>
                        {getStructuredChain(chainData, activeExpiry).map((row) => (
                          <tr key={row.strike} className={Math.abs(row.strike - spotPrice) < 50 ? "atm-row" : ""}>
                            <td className={`trade-cell ce-cell ${symbol === row.CE?.trdSymbol ? "selected" : ""}`} onClick={() => row.CE && setSymbol(row.CE.trdSymbol)} style={{ padding: '14px 8px' }}>
                              {row.CE ? <span className="action-txt">{row.CE.trdSymbol.replace(/^[A-Z]+\d+/, "")}</span> : "-"}
                            </td>
                            <td className="strike-cell">{row.strike}</td>
                            <td className={`trade-cell pe-cell ${symbol === row.PE?.trdSymbol ? "selected" : ""}`} onClick={() => row.PE && setSymbol(row.PE.trdSymbol)} style={{ padding: '14px 8px' }}>
                              {row.PE ? <span className="action-txt">{row.PE.trdSymbol.replace(/^[A-Z]+\d+/, "")}</span> : "-"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="form-row"><small style={{color: '#9ca3af', padding: '10px 0'}}>Loading strikes...</small></div>
              )}
            </div>
          )}

          <div className="form-row">
             <div style={{ display: 'flex', gap: '12px' }}>
              <div className="form-row" style={{ flex: 1 }}>
                <label>Number of Lots</label>
                <input type="number" value={lots} onChange={(e) => setLots(e.target.value)} min="1" />
              </div>
              <div className="form-row" style={{ flex: 1 }}>
                <label>Lot Size</label>
                <input type="number" value={lotSize} onChange={(e) => setLotSize(e.target.value)} min="1" />
              </div>
            </div>
          </div>

          <div className="form-row">
            <label>Price Type</label>
            <select value={priceType} onChange={(e) => setPriceType(e.target.value)}><option value="MKT">Market (At LTP)</option><option value="LMT">Limit Order</option></select>
          </div>

          <div className="form-row">
            <label>Price {ltp && <span style={{color: ltp==='Error'?'#ef4444':'#10b981'}}> (LTP: {ltp})</span>}</label>
            <input type="number" step="0.05" value={price} onChange={(e) => setPrice(e.target.value)} disabled={priceType === "MKT"} placeholder="Limit Price"/>
          </div>

          <div className="form-row">
            <label>Action</label>
            <select value={side} onChange={(e) => setSide(e.target.value)}><option value="BUY">Buy</option><option value="SELL">Sell</option></select>
          </div>
        </div>

        <div className="btn-row">
          <button className="add-basket-btn" onClick={addToBasket} disabled={!symbol} style={{ width: '100%', padding: '16px', background: 'transparent', border: '1px solid #3b82f6', color: '#3b82f6', borderRadius: '8px', cursor: 'pointer', fontWeight: 'bold' }}>
            + Add to Basket
          </button>
        </div>
      </div>

      {/* RIGHT COLUMN: BASKET */}
      <div className="card basket-card">
        <div className="card-head" style={{ borderBottom: 'none', paddingBottom: 0, marginBottom: '10px' }}>
          <h2>Basket ({basket.length})</h2>
          {basket.length > 0 && <button className="clear-btn" onClick={() => setBasket([])} disabled={isExecutingBasket} style={{ background: 'transparent', color: '#ef4444', border: '1px solid #ef4444', padding: '6px 12px', borderRadius: '6px', cursor: 'pointer' }}>Clear All</button>}
        </div>
        
        {basket.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '40px 20px', color: '#64748b' }}>Basket is empty. Select an option chain contract and click Add to Basket.</div>
        ) : (
          <>
            <div className="basket-table-container">
              <table style={{ width: '100%', textAlign: 'left', borderCollapse: 'collapse', fontSize: '0.9rem' }}>
                <thead><tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)' }}><th style={{padding: '12px'}}>Symbol</th><th>Side</th><th>Qty</th><th>Price</th><th></th></tr></thead>
                <tbody>
                  {basket.map((item) => (
                    <tr key={item.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                      <td style={{padding: '12px'}}><strong>{item.trading_symbol.replace(/^[A-Z]+\d+/, "")}</strong>
                        {item.status !== 'PENDING' && <div style={{fontSize: '0.75rem', color: item.status==='SUCCESS'?'#10b981':'#ef4444'}}>{item.msg}</div>}
                      </td>
                      <td><span style={{ color: item.side==='BUY'?'#10b981':'#ef4444', fontWeight: 'bold' }}>{item.side}</span></td>
                      <td>{item.quantity}</td>
                      <td>{item.priceType === 'MKT' ? 'MKT' : `₹${item.price}`}</td>
                      <td><button onClick={() => removeFromBasket(item.id)} disabled={isExecutingBasket} style={{ background:'transparent', border:'none', color:'#94a3b8', fontSize:'16px', padding:'10px' }}>✕</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="btn-row" style={{ marginTop: '20px' }}>
              <button className="execute-btn" onClick={executeBasket} disabled={isExecutingBasket} style={{ width: '100%', padding: '16px', borderRadius: '8px', cursor: 'pointer', display: 'flex', justifyContent: 'space-between' }}>
                <span>{isExecutingBasket ? "Executing..." : "EXECUTE BASKET"}</span>
                <span style={{fontSize: '0.8rem', fontWeight: 'normal'}}>(Cmd+Enter)</span>
              </button>
            </div>
          </>
        )}
      </div>

    </div>
  );
}
