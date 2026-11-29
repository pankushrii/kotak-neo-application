import React, { useEffect, useState, useRef } from "react";
import { ApiClient, getErrorMessage } from "../apiClient";

export function PlaceOrderForm({ onOrderPlaced }) {
  const [optionIndex, setOptionIndex] = useState("NIFTY");
  const [spotPrice, setSpotPrice] = useState("");
  const [isFetchingSpot, setIsFetchingSpot] = useState(false);
  const [isLoadingChain, setIsLoadingChain] = useState(false);
  const [lotSize, setLotSize] = useState(65);
  const [chainData, setChainData] = useState([]);
  const [activeExpiry, setActiveExpiry] = useState(null); 
  const [message, setMessage] = useState({ text: "", type: "" }); 

  const [basket, setBasket] = useState([]);
  const [isExecutingBasket, setIsExecutingBasket] = useState(false);
  const [showBasketSheet, setShowBasketSheet] = useState(false);
  const [ltpMap, setLtpMap] = useState({});
  const [isFetchingLtp, setIsFetchingLtp] = useState(false);

  const atmRowRef = useRef(null);
  const chainContainerRef = useRef(null);
  const lastFetchedChainRef = useRef({ index: null, spot: 0 });

  // Fetch Real-time Spot
  const fetchRealTimeSpot = async (indexSym) => {
    setIsFetchingSpot(true);
    try {
      const res = await ApiClient.getSpotPrice(indexSym);
      const liveSpot = res?.spotPrice || res?.data?.spotPrice || res;
      if (liveSpot && !isNaN(parseFloat(liveSpot)) && parseFloat(liveSpot) > 0) {
        setSpotPrice(parseFloat(liveSpot));
      }
    } catch (err) {
      setMessage({ text: getErrorMessage(err, "Failed to fetch spot price."), type: "error" });
    } finally {
      setIsFetchingSpot(false);
    }
  };

  useEffect(() => { 
    setChainData([]);
    setSpotPrice("");
    setMessage({ text: "", type: "" });
    lastFetchedChainRef.current = { index: null, spot: 0 };
    fetchRealTimeSpot(optionIndex); 
    setLotSize(optionIndex === "NIFTY" ? 65 : 20);
  }, [optionIndex]);

  // Fetch Option Chain (avoid redundant re-fetches if spot moved < 300 pts on same index)
  useEffect(() => {
    if (!spotPrice) return;
    const prev = lastFetchedChainRef.current;
    if (prev.index === optionIndex && Math.abs(spotPrice - prev.spot) < 300) {
      return;
    }

    const fetchChain = async () => {
      setIsLoadingChain(true);
      try {
        const data = await ApiClient.getOptionChain(optionIndex, spotPrice);
        lastFetchedChainRef.current = { index: optionIndex, spot: spotPrice };
        setChainData(data || []);
        setMessage({ text: "", type: "" });
      } catch (err) { 
        setMessage({ text: getErrorMessage(err, "Failed to load option chain telemetry."), type: "error" }); 
      } finally {
        setIsLoadingChain(false);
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

  // Fetch Live Quotes for current active expiry (prioritizing strikes nearest ATM)
  const fetchOptionQuotes = async (contracts) => {
    if (!contracts || contracts.length === 0) return;
    setIsFetchingLtp(true);
    try {
      const sorted = [...contracts]
        .filter(c => c.pSymbol)
        .sort((a, b) => Math.abs((a.strike || 0) - (spotPrice || 0)) - Math.abs((b.strike || 0) - (spotPrice || 0)));

      // Fetch nearest 40 contracts around ATM first so visible rows populate immediately
      const nearest = sorted.slice(0, 40).map(c => ({ pSymbol: c.pSymbol, exchSeg: c.exchSeg || "nse_fo" }));
      const rest = sorted.slice(40).map(c => ({ pSymbol: c.pSymbol, exchSeg: c.exchSeg || "nse_fo" }));

      if (nearest.length > 0) {
        const res = await ApiClient.getBatchPrices(nearest);
        if (res?.prices && Object.keys(res.prices).length > 0) {
          setLtpMap(prev => ({ ...prev, ...res.prices }));
        }
      }

      if (rest.length > 0) {
        const resRest = await ApiClient.getBatchPrices(rest);
        if (resRest?.prices && Object.keys(resRest.prices).length > 0) {
          setLtpMap(prev => ({ ...prev, ...resRest.prices }));
        }
      }
    } catch (e) {
      console.warn("LTP batch quote fetch failed:", e.message);
    } finally {
      setIsFetchingLtp(false);
    }
  };

  useEffect(() => {
    if (!activeExpiry || chainData.length === 0) return;
    const currentExpiryContracts = chainData.filter(
      item => new Date(item.dateObj).getTime() === activeExpiry
    );
    fetchOptionQuotes(currentExpiryContracts);

    // Auto-refresh prices every 6 seconds
    const interval = setInterval(() => {
      fetchOptionQuotes(currentExpiryContracts);
    }, 6000);

    return () => clearInterval(interval);
  }, [activeExpiry, chainData]);

  // Auto-scroll ONLY the option chain container to ATM Strike (never the outer window)
  useEffect(() => {
    const container = chainContainerRef.current;
    const row = atmRowRef.current;
    if (container && row) {
      const targetTop = row.offsetTop - container.clientHeight / 2 + row.clientHeight / 2;
      container.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
    }
  }, [chainData, activeExpiry, spotPrice]);

  const handleChainClick = async (contract, defaultSide = "BUY") => {
    if (!contract) return;

    const existing = basket.find(item => item.trading_symbol === contract.trdSymbol);
    if (existing) {
      if (existing.side === defaultSide) {
        setBasket(prev => prev.filter(item => item.trading_symbol !== contract.trdSymbol));
      } else {
        setBasket(prev => prev.map(item =>
          item.trading_symbol === contract.trdSymbol ? { ...item, side: defaultSide } : item
        ));
      }
      return;
    }

    const legId = Date.now().toString() + Math.random().toString(36).substring(2, 5);

    const contractLtp = ltpMap[contract.pSymbol] !== undefined ? ltpMap[contract.pSymbol] : (contract.ltp || null);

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
      price: contractLtp || "", 
      ltp: contractLtp,
      status: "PENDING"
    };

    setBasket(prev => [...prev, newLeg]);

    if (contract.pSymbol && !contractLtp) {
      try {
        const res = await ApiClient.getPrice(contract.pSymbol, contract.exchSeg || "nse_fo");
        const fetchedLtp = res?.success?.[0]?.ltp || res?.data?.[0]?.ltp || res?.[0]?.ltp;
        if (fetchedLtp) {
          setBasket(prev => prev.map(item => item.id === legId ? { ...item, ltp: fetchedLtp, price: item.price || fetchedLtp } : item));
        }
      } catch (err) { console.error("LTP fetch error:", err); }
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
    setMessage({ text: `Submitting ${basket.length} leg orders to broker...`, type: "info" });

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
          price: item.priceType === "MKT" ? 0 : Number(item.price)
        };
        const res = await ApiClient.placeOrder(payload);
        return { id: item.id, status: "SUCCESS", msg: res.message || "Executed" };
      } catch (err) {
        const errMsg = getErrorMessage(err, "Order failed");
        return { id: item.id, status: "FAILED", msg: errMsg };
      }
    });

    const results = await Promise.all(executionPromises);
    setBasket(prev => prev.map(item => {
      const match = results.find(r => r.id === item.id);
      return match ? { ...item, status: match.status, msg: match.msg } : item;
    }));

    setIsExecutingBasket(false);
    const failedLegs = results.filter(r => r.status === "FAILED");
    if (failedLegs.length === 0) {
      setMessage({ text: "All orders executed successfully!", type: "success" });
      setTimeout(() => {
        setBasket([]);
        setShowBasketSheet(false);
        if (onOrderPlaced) onOrderPlaced();
      }, 1500);
    } else {
      setMessage({ text: failedLegs[0].msg || "Some legs failed execution.", type: "error" });
    }
  };

  // Group and structure Chain
  const filteredChain = chainData.filter(item => new Date(item.dateObj).getTime() === activeExpiry);
  const strikesMap = {};
  filteredChain.forEach(item => {
    if (!strikesMap[item.strike]) strikesMap[item.strike] = { strike: item.strike };
    if (item.type === "CE") strikesMap[item.strike].CE = item;
    if (item.type === "PE") strikesMap[item.strike].PE = item;
  });
  const sortedStrikes = Object.values(strikesMap).sort((a, b) => a.strike - b.strike);

  const getAtmStrike = () => {
    if (!spotPrice || sortedStrikes.length === 0) return null;
    return sortedStrikes.reduce((prev, curr) => 
      Math.abs(curr.strike - spotPrice) < Math.abs(prev.strike - spotPrice) ? curr : prev
    ).strike;
  };
  const atmStrike = getAtmStrike();

  const uniqueExpiries = [...new Set(chainData.map(o => new Date(o.dateObj).getTime()))].sort((a, b) => a - b);

  return (
    <div style={{ paddingBottom: basket.length > 0 ? "76px" : "6px" }}>
      
      {/* STITCH COMPACT INSTRUMENT & SPOT STATUS BAR */}
      <div style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        padding: "6px 8px",
        background: "#091120",
        border: "1px solid rgba(255,255,255,0.06)",
        borderTopLeftRadius: "10px",
        borderTopRightRadius: "10px",
      }}>
        {/* Segmented Index Pills */}
        <div style={{
          display: "flex",
          background: "#050912",
          padding: "2px",
          borderRadius: "7px",
          border: "1px solid #17253d",
          gap: "2px"
        }}>
          {["NIFTY", "BANKNIFTY", "SENSEX"].map(idx => {
            const active = optionIndex === idx;
            return (
              <button
                key={idx}
                onClick={() => setOptionIndex(idx)}
                style={{
                  background: active ? "#1e2e4a" : "transparent",
                  color: active ? "#60a5fa" : "#94a3b8",
                  border: "none",
                  borderRadius: "5px",
                  padding: "4px 9px",
                  fontSize: "0.7rem",
                  fontWeight: active ? 800 : 600,
                  fontFamily: "JetBrains Mono, monospace"
                }}
              >
                {idx}
              </button>
            );
          })}
        </div>

        {/* Live Spot + Quick Sync */}
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: "4px" }}>
            <span style={{ fontSize: "0.6rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>SPOT</span>
            <span style={{ fontSize: "0.88rem", fontWeight: 800, color: "#f8fafc", fontFamily: "JetBrains Mono, monospace" }}>
              {isFetchingSpot ? "..." : spotPrice ? Number(spotPrice).toLocaleString("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 2 }) : "—"}
            </span>
          </div>
          <button
            onClick={() => {
              fetchRealTimeSpot(optionIndex);
              if (activeExpiry && chainData.length > 0) {
                const currentExpiryContracts = chainData.filter(
                  item => new Date(item.dateObj).getTime() === activeExpiry
                );
                fetchOptionQuotes(currentExpiryContracts);
              }
            }}
            disabled={isFetchingSpot || isFetchingLtp}
            style={{
              background: "transparent",
              border: "none",
              color: "#64748b",
              padding: "2px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center"
            }}
            title="Sync Spot & Option Prices"
          >
            <span className={`material-symbols-outlined ${isFetchingSpot || isFetchingLtp ? "animate-spin" : ""}`} style={{ fontSize: "15px" }}>refresh</span>
          </button>
        </div>
      </div>

      {/* STITCH FULL-BLEED OPTION CHAIN */}
      <div className="option-chain-ui" style={{ borderTopLeftRadius: 0, borderTopRightRadius: 0, borderTop: "none" }}>
        
        {/* Compact Expiry Row */}
        <div className="expiry-tabs" style={{ padding: "5px 8px", gap: "6px" }}>
          {uniqueExpiries.map(timestamp => {
            const dateStr = new Date(timestamp).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }).toUpperCase();
            const isActive = activeExpiry === timestamp;
            return (
              <button
                key={timestamp}
                className={`tab-btn ${isActive ? "active" : ""}`}
                style={{ padding: "4px 10px", minHeight: "28px", fontSize: "0.7rem", fontFamily: "JetBrains Mono, monospace" }}
                onClick={() => setActiveExpiry(timestamp)}
              >
                {dateStr}
              </button>
            );
          })}
        </div>

        {/* Chain Table with Sticky Header */}
        <div className="chain-table-container" ref={chainContainerRef}>
          {isLoadingChain && sortedStrikes.length === 0 ? (
            <div style={{ padding: "48px 16px", textAlign: "center", color: "#94a3b8" }}>
              <span className="pulse-dot" style={{ width: "10px", height: "10px", margin: "0 auto 10px" }} />
              <div style={{ fontSize: "0.85rem", fontWeight: 600 }}>Loading {optionIndex} Option Chain...</div>
            </div>
          ) : (
          <table className="chain-table">
            <thead>
              <tr>
                <th style={{ color: "#34d399", width: "36%" }}>CALLS (CE)</th>
                <th style={{ color: "#f8fafc", width: "28%" }}>STRIKE</th>
                <th style={{ color: "#f87171", width: "36%" }}>PUTS (PE)</th>
              </tr>
            </thead>
            <tbody>
              {sortedStrikes.map((sObj, idx) => {
                const isAtm = sObj.strike === atmStrike;
                const nextStrike = sortedStrikes[idx + 1]?.strike;
                const showSpotDividerHere =
                  spotPrice &&
                  sObj.strike <= spotPrice &&
                  (nextStrike === undefined || nextStrike > spotPrice);

                const ceLeg = basket.find(b => b.trading_symbol === sObj.CE?.trdSymbol);
                const peLeg = basket.find(b => b.trading_symbol === sObj.PE?.trdSymbol);

                const cePrice = sObj.CE ? (ltpMap[sObj.CE.pSymbol] !== undefined ? ltpMap[sObj.CE.pSymbol] : sObj.CE.ltp) : null;
                const pePrice = sObj.PE ? (ltpMap[sObj.PE.pSymbol] !== undefined ? ltpMap[sObj.PE.pSymbol] : sObj.PE.ltp) : null;

                const actionBtnStyle = (active, type) => ({
                  width: "26px",
                  height: "26px",
                  borderRadius: "5px",
                  border: active
                    ? "none"
                    : `1px solid ${type === "BUY" ? "rgba(59, 130, 246, 0.45)" : "rgba(249, 115, 22, 0.45)"}`,
                  background: active
                    ? (type === "BUY" ? "#3b82f6" : "#f97316")
                    : (type === "BUY" ? "rgba(59, 130, 246, 0.14)" : "rgba(249, 115, 22, 0.14)"),
                  color: active ? "#fff" : (type === "BUY" ? "#60a5fa" : "#fb923c"),
                  fontWeight: 800,
                  fontSize: "0.72rem",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                  boxShadow: active ? `0 0 8px ${type === "BUY" ? "rgba(59,130,246,0.5)" : "rgba(249,115,22,0.5)"}` : "none"
                });

                return (
                  <React.Fragment key={sObj.strike}>
                  <tr 
                    ref={isAtm ? atmRowRef : null}
                    style={{
                      background: isAtm ? "rgba(59, 130, 246, 0.12)" : "transparent",
                      borderBottom: "1px solid rgba(255,255,255,0.04)"
                    }}
                  >
                    {/* CE Cell with Direct B / S Buttons */}
                    <td 
                      className="trade-cell"
                      style={{
                        padding: "8px 6px",
                        background: ceLeg
                          ? (ceLeg.side === "BUY" ? "rgba(59, 130, 246, 0.16)" : "rgba(249, 115, 22, 0.16)")
                          : (sObj.strike < (spotPrice || 0) ? "rgba(16, 185, 129, 0.05)" : "transparent")
                      }}
                    >
                      {sObj.CE ? (
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "4px" }}>
                          <div style={{ display: "flex", gap: "4px" }}>
                            <button
                              type="button"
                              onClick={() => handleChainClick(sObj.CE, "BUY")}
                              style={actionBtnStyle(ceLeg?.side === "BUY", "BUY")}
                              title={`Buy ${sObj.strike} CE`}
                            >
                              B
                            </button>
                            <button
                              type="button"
                              onClick={() => handleChainClick(sObj.CE, "SELL")}
                              style={actionBtnStyle(ceLeg?.side === "SELL", "SELL")}
                              title={`Sell ${sObj.strike} CE`}
                            >
                              S
                            </button>
                          </div>
                          <span style={{ fontWeight: 800, fontSize: "0.82rem", color: ceLeg ? "#fff" : "#34d399", fontFamily: "JetBrains Mono, monospace" }}>
                            {cePrice !== null && cePrice !== undefined ? `₹${Number(cePrice).toFixed(2)}` : (isFetchingLtp ? "..." : "—")}
                          </span>
                        </div>
                      ) : "—"}
                    </td>

                    {/* Central Strike Pillar */}
                    <td className="strike-cell" style={{
                      padding: "8px 4px",
                      color: isAtm ? "#60a5fa" : "#fff",
                      borderTop: isAtm ? "1px solid #3b82f6" : undefined,
                      borderBottom: isAtm ? "1px solid #3b82f6" : undefined
                    }}>
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                        <span>{sObj.strike}</span>
                        {isAtm && (
                          <span style={{ fontSize: "0.58rem", background: "#3b82f6", color: "#fff", padding: "1px 5px", borderRadius: "4px", fontWeight: 900, marginTop: "2px", whiteSpace: "nowrap" }}>
                            ATM {spotPrice ? `· ${Number(spotPrice).toFixed(0)}` : ""}
                          </span>
                        )}
                      </div>
                    </td>

                    {/* PE Cell with Direct B / S Buttons */}
                    <td 
                      className="trade-cell"
                      style={{
                        padding: "8px 6px",
                        background: peLeg
                          ? (peLeg.side === "BUY" ? "rgba(59, 130, 246, 0.16)" : "rgba(249, 115, 22, 0.16)")
                          : (sObj.strike > (spotPrice || 0) ? "rgba(239, 68, 68, 0.05)" : "transparent")
                      }}
                    >
                      {sObj.PE ? (
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "4px" }}>
                          <span style={{ fontWeight: 800, fontSize: "0.82rem", color: peLeg ? "#fff" : "#f87171", fontFamily: "JetBrains Mono, monospace" }}>
                            {pePrice !== null && pePrice !== undefined ? `₹${Number(pePrice).toFixed(2)}` : (isFetchingLtp ? "..." : "—")}
                          </span>
                          <div style={{ display: "flex", gap: "4px" }}>
                            <button
                              type="button"
                              onClick={() => handleChainClick(sObj.PE, "BUY")}
                              style={actionBtnStyle(peLeg?.side === "BUY", "BUY")}
                              title={`Buy ${sObj.strike} PE`}
                            >
                              B
                            </button>
                            <button
                              type="button"
                              onClick={() => handleChainClick(sObj.PE, "SELL")}
                              style={actionBtnStyle(peLeg?.side === "SELL", "SELL")}
                              title={`Sell ${sObj.strike} PE`}
                            >
                              S
                            </button>
                          </div>
                        </div>
                      ) : "—"}
                    </td>
                  </tr>
                  {showSpotDividerHere && (
                    <tr>
                      <td colSpan={3} style={{ padding: "2px 0", background: "#070d18", position: "relative" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", position: "relative" }}>
                          <div style={{ position: "absolute", left: 0, right: 0, height: "1px", background: "rgba(59, 130, 246, 0.45)" }} />
                          <div style={{
                            position: "relative",
                            padding: "2px 12px",
                            borderRadius: "999px",
                            background: "#122b52",
                            border: "1px solid rgba(96, 165, 250, 0.75)",
                            color: "#bfdbfe",
                            fontSize: "0.66rem",
                            fontWeight: 800,
                            fontFamily: "JetBrains Mono, monospace",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "6px",
                            boxShadow: "0 0 12px rgba(59, 130, 246, 0.35)"
                          }}>
                            <span className="pulse-dot" style={{ width: "6px", height: "6px", color: "#60a5fa" }} />
                            <span>SPOT {Number(spotPrice).toLocaleString("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}</span>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
          )}
        </div>
      </div>

      {/* STICKY FAST-ORDER FLOATING PILL */}
      {basket.length > 0 && !showBasketSheet && (
        <div className="mobile-basket-bar" onClick={() => setShowBasketSheet(true)}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span className="material-symbols-outlined" style={{ fontSize: "20px" }}>shopping_bag</span>
            <span>{basket.length} {basket.length === 1 ? "LEG SELECTED" : "LEGS SELECTED"}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
            <span>CONFIG & EXECUTE</span>
            <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>arrow_forward</span>
          </div>
        </div>
      )}

      {/* MOBILE BOTTOM SHEET FOR BASKET ORDER CONFIRMATION */}
      {showBasketSheet && (
        <div style={{
          position: "fixed",
          inset: 0,
          background: "rgba(0,0,0,0.75)",
          backdropFilter: "blur(4px)",
          zIndex: 2000,
          display: "flex",
          flexDirection: "column",
          justifyContent: "flex-end"
        }} onClick={() => setShowBasketSheet(false)}>
          
          <div style={{
            background: "#0d1424",
            borderTop: "1px solid rgba(255,255,255,0.12)",
            borderTopLeftRadius: "20px",
            borderTopRightRadius: "20px",
            padding: "18px",
            paddingBottom: "max(24px, env(safe-area-inset-bottom))",
            maxHeight: "85vh",
            overflowY: "auto",
            boxShadow: "0 -10px 40px rgba(0,0,0,0.8)"
          }} onClick={e => e.stopPropagation()}>
            
            {/* Grabber Bar */}
            <div style={{ width: "40px", height: "4px", background: "rgba(255,255,255,0.2)", borderRadius: "2px", margin: "0 auto 14px" }} />

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span className="material-symbols-outlined" style={{ color: "#34d399", fontSize: "22px" }}>check_circle</span>
                <h3 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#fff" }}>Configure Basket ({basket.length})</h3>
              </div>
              <button 
                onClick={() => setShowBasketSheet(false)}
                style={{ background: "none", border: "none", color: "#94a3b8", fontSize: "20px" }}
              >✕</button>
            </div>

            {/* Basket Legs List */}
            <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "16px" }}>
              {basket.map(item => (
                <div 
                  key={item.id} 
                  style={{ 
                    background: "#121a2c", 
                    padding: "12px", 
                    borderRadius: "10px", 
                    border: "1px solid rgba(255,255,255,0.08)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px"
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      <span style={{ 
                        background: item.side === "BUY" ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.15)",
                        color: item.side === "BUY" ? "#34d399" : "#f87171",
                        fontSize: "0.7rem", fontWeight: 900, padding: "2px 6px", borderRadius: "4px"
                      }}>
                        {item.side}
                      </span>
                      <strong style={{ fontSize: "0.95rem", color: "#fff", fontFamily: "JetBrains Mono, monospace" }}>
                        {item.trading_symbol}
                      </strong>
                    </div>
                    <button 
                      onClick={() => removeFromBasket(item.id)} 
                      style={{ background: "transparent", border: "none", color: "#64748b", fontSize: "1.2rem", padding: "0 6px" }}
                    >✕</button>
                  </div>

                  {/* Controls: Side, Lots, Price Type */}
                  <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                    <select 
                      value={item.side} 
                      onChange={(e) => updateBasketItem(item.id, "side", e.target.value)}
                      style={{ flex: 1, padding: "8px", fontWeight: 800, color: item.side === "BUY" ? "#34d399" : "#f87171" }}
                    >
                      <option value="BUY">BUY</option>
                      <option value="SELL">SELL</option>
                    </select>

                    <div style={{ flex: 1, position: "relative" }}>
                      <input 
                        type="text" 
                        inputMode="numeric"
                        value={item.lots} 
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === "" || /^\d+$/.test(val)) updateBasketItem(item.id, "lots", val);
                        }}
                        style={{ textAlign: "center", fontWeight: 800, fontFamily: "JetBrains Mono, monospace" }}
                        placeholder="Lots"
                      />
                    </div>

                    <select 
                      value={item.priceType} 
                      onChange={(e) => updateBasketItem(item.id, "priceType", e.target.value)}
                      style={{ flex: 1, padding: "8px" }}
                    >
                      <option value="MKT">MKT</option>
                      <option value="LMT">LMT</option>
                    </select>
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", color: "#64748b" }}>
                    <span>Quantity: <strong style={{ color: "#fff" }}>{(Number(item.lots) || 1) * item.lotSize} shares</strong></span>
                    {item.ltp && <span>LTP: <strong style={{ color: "#34d399" }}>₹{item.ltp}</strong></span>}
                  </div>
                  {item.status && item.status !== "PENDING" && (
                    <div style={{
                      fontSize: "0.75rem",
                      fontWeight: 700,
                      padding: "6px 8px",
                      borderRadius: "6px",
                      background: item.status === "SUCCESS" ? "rgba(16, 185, 129, 0.14)" : "rgba(239, 68, 68, 0.14)",
                      border: `1px solid ${item.status === "SUCCESS" ? "rgba(16, 185, 129, 0.35)" : "rgba(239, 68, 68, 0.35)"}`,
                      color: item.status === "SUCCESS" ? "#34d399" : "#f87171"
                    }}>
                      {item.status === "SUCCESS" ? "✓ " : "⚠ "}{item.msg}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {message.text && (
              <div className={`message ${message.type === "success" ? "success" : message.type === "error" ? "error" : ""}`} style={{ marginBottom: "12px" }}>
                <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
                  {message.type === "error" ? "error" : message.type === "success" ? "check_circle" : "info"}
                </span>
                <span>{message.text}</span>
              </div>
            )}

            {/* Execute All Button */}
            <button 
              onClick={executeBasket} 
              disabled={isExecutingBasket}
              style={{
                width: "100%",
                padding: "16px",
                background: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
                color: "#fff",
                border: "none",
                borderRadius: "12px",
                fontWeight: 900,
                fontSize: "1rem",
                cursor: "pointer",
                boxShadow: "0 6px 20px -3px rgba(16, 185, 129, 0.4)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
                minHeight: "52px"
              }}
            >
              <span className="material-symbols-outlined" style={{ fontSize: "20px" }}>bolt</span>
              <span>{isExecutingBasket ? "EXECUTING ORDERS..." : `EXECUTE ALL (${basket.length} LEGS)`}</span>
            </button>
          </div>
        </div>
      )}

      {message.text && (
        <div className={`message ${message.type === "success" ? "success" : message.type === "error" ? "error" : ""}`} style={{ marginTop: "12px" }}>
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>info</span>
          <span>{message.text}</span>
        </div>
      )}

    </div>
  );
}
