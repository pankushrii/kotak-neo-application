import React, { useEffect, useState } from "react";
import { ApiClient } from "../apiClient";

export function PlaceOrderForm({ onOrderPlaced }) {
  const [symbol, setSymbol] = useState("");
  const [lots, setLots] = useState(1);
  const [lotSize, setLotSize] = useState(65); 
  const [side, setSide] = useState("BUY");
  const [product] = useState("NRML");
  const [priceType, setPriceType] = useState("MKT");
  const [price, setPrice] = useState("");
  const [ltp, setLtp] = useState(null);

  const [viewMode, setViewMode] = useState("OPTION_CHAIN");
  const [message, setMessage] = useState({ text: "", type: "" }); 
  const [optionIndex, setOptionIndex] = useState("NIFTY");
  const [spotPrice, setSpotPrice] = useState(25000); 
  const [chainData, setChainData] = useState([]);
  const [activeExpiry, setActiveExpiry] = useState(null); 
  
  const [basket, setBasket] = useState([]);
  const [isExecutingBasket, setIsExecutingBasket] = useState(false);

  // Fetch Option Chain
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

  // Live LTP Fetching for selected symbol
  useEffect(() => {
    if (!symbol) { setLtp(null); setPrice(""); return; }
    const fetchPrice = async () => {
      try {
        const selectedOpt = chainData.find(o => o.trdSymbol === symbol);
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
  }, [symbol, chainData]);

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
    const selected = chainData.find(o => o.trdSymbol === symbol);
    const newOrder = {
      id: Date.now().toString(), 
      trading_symbol: symbol.trim(), 
      pSymbol: selected?.pSymbol,
      quantity: Number(lots) * Number(lotSize), 
      lots: Number(lots), 
      side, 
      product, 
      priceType,
      price: priceType === "MKT" ? 0 : Number(price), 
      ltp, 
      status: "PENDING"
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
      } catch (err) { 
        return { id: order.id, success: false, error: err?.response?.data?.error || err.message }; 
      }
    });

    const results = await Promise.allSettled(executionPromises);
    let successCount = 0;
    const updatedBasket = basket.map((order, index) => {
      const result = results[index].value;
      if (result.success) { 
        successCount++; 
        return { ...order, status: "SUCCESS", msg: `Confirmed` }; 
      } else { 
        return { ...order, status: "ERROR", msg: result.error }; 
      }
    });

    setBasket(updatedBasket);
    setIsExecutingBasket(false);
    if (successCount === basket.length) { 
      setMessage({ text: `Orders placed successfully!`, type: "success" }); 
    } else { 
      setMessage({ text: `Check basket for errors.`, type: "error" }); 
    }
    if (successCount > 0 && onOrderPlaced) onOrderPlaced();
  };

  return (
    <div className="desktop-split">
      
      {/* LEFT COLUMN: ORDER BUILDER */}
      <div className="card">
        <div className="card-head">
          <h2>Order Builder</h2>
          <div className="mode-toggle">
            <button className={viewMode === "SEARCH" ? "active" : ""} onClick={() => setViewMode("SEARCH")}>Search</button>
            <button className={viewMode === "OPTION_CHAIN" ? "active" : ""} onClick={() => setViewMode("OPTION_CHAIN")}>Option Chain</button>
          </div>
        </div>

        <div className="form-grid">
          {/* Index & Spot Price Row */}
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

          {/* Option Chain Table Container */}
          {viewMode === "OPTION_CHAIN" && (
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
                    {getStructuredChain(chainData, activeExpiry).map((row) => (
                      <tr key={row.strike} className={Math.abs(row.strike - spotPrice) < 50 ? "atm-row" : ""}>
                        <td className={`trade-cell ${symbol === row.CE?.trdSymbol ? "selected" : ""}`} onClick={() => row.CE && setSymbol(row.CE.trdSymbol)}>
                          {row.CE ? "CE" : "-"}
                        </td>
                        <td className="strike-cell">{row.strike}</td>
                        <td className={`trade-cell ${symbol === row.PE?.trdSymbol ? "selected" : ""}`} onClick={() => row.PE && setSymbol(row.PE.trdSymbol)}>
                          {row.PE ? "PE" : "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Quantity & Side Settings */}
          <div style={{ display: 'flex', gap: '12px' }}>
            <div className="form-row" style={{ flex: 1 }}>
              <label>Lots (Size: {lotSize})</label>
              <input type="number" value={lots} onChange={(e) => setLots(e.target.value)} min="1" />
            </div>
            <div className="form-row" style={{ flex: 1 }}>
              <label>Action Side</label>
              <select value={side} onChange={(e) => setSide(e.target.value)}>
                <option value="BUY">BUY</option>
                <option value="SELL">SELL</option>
              </select>
            </div>
          </div>

          {/* NEW: Price Type & Limit Price Row */}
          <div style={{ display: 'flex', gap: '12px' }}>
            <div className="form-row" style={{ flex: 1 }}>
              <label>Price Type</label>
              <select value={priceType} onChange={(e) => setPriceType(e.target.value)}>
                <option value="MKT">Market (At LTP)</option>
                <option value="LMT">Limit Order</option>
              </select>
            </div>

            <div className="form-row" style={{ flex: 1 }}>
              <label>Price {ltp && <span style={{ color: '#10b981', fontWeight: 'bold' }}>(LTP: ₹{ltp})</span>}</label>
              <input 
                type="number" 
                step="0.05" 
                value={price} 
                onChange={(e) => setPrice(e.target.value)} 
                disabled={priceType === "MKT"} 
                placeholder={priceType === "MKT" ? "Market Price" : "Enter Limit Price"}
                style={{ opacity: priceType === "MKT" ? 0.6 : 1 }}
              />
            </div>
          </div>

          <button 
            onClick={addToBasket} 
            disabled={!symbol}
            style={{
              padding: '14px',
              background: symbol ? '#3b82f6' : '#1e293b',
              color: '#fff',
              border: 'none',
              borderRadius: '8px',
              fontWeight: 'bold',
              cursor: symbol ? 'pointer' : 'not-allowed',
              marginTop: '10px'
            }}
          >
            + Add {symbol ? symbol.replace(/^[A-Z]+\d+/, "") : "Contract"} to Basket ({Number(lots) * Number(lotSize)} Qty)
          </button>
        </div>
      </div>

      {/* RIGHT COLUMN: BASKET */}
      <div className="card">
        <div className="card-head">
          <h2>Basket ({basket.length})</h2>
          {basket.length > 0 && (
            <button onClick={() => setBasket([])} style={{ background: 'transparent', color: '#ef4444', border: 'none', cursor: 'pointer' }}>Clear All</button>
          )}
        </div>

        {basket.length === 0 ? (
          <div style={{ padding: '40px 0', textAlign: 'center', color: '#94a3b8' }}>
            Your basket is empty. Select an option contract from the chain to begin.
          </div>
        ) : (
          <div>
            {basket.map(item => (
              <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '12px', borderBottom: '1px solid rgba(255,255,255,0.05)', alignItems: 'center' }}>
                <div>
                  <strong>{item.trading_symbol.replace(/^[A-Z]+\d+/, "")}</strong>
                  <div style={{ fontSize: '0.8rem', color: '#94a3b8' }}>
                    Qty: {item.quantity} ({item.lots}x) | {item.priceType === 'MKT' ? 'MKT' : `₹${item.price}`}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                  <span style={{ color: item.side === 'BUY' ? '#10b981' : '#ef4444', fontWeight: 'bold' }}>{item.side}</span>
                  <button onClick={() => removeFromBasket(item.id)} style={{ background: 'transparent', border: 'none', color: '#64748b', cursor: 'pointer' }}>✕</button>
                </div>
              </div>
            ))}

            <button 
              onClick={executeBasket} 
              disabled={isExecutingBasket}
              style={{
                width: '100%',
                padding: '16px',
                background: '#10b981',
                color: '#fff',
                border: 'none',
                borderRadius: '8px',
                fontWeight: 'bold',
                cursor: 'pointer',
                marginTop: '16px'
              }}
            >
              {isExecutingBasket ? "Executing..." : "EXECUTE BASKET"}
            </button>
          </div>
        )}
      </div>

    </div>
  );
}
