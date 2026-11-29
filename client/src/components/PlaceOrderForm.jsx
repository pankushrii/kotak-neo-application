import React, { useEffect, useState, useRef } from "react";
import { ApiClient, getErrorMessage } from "../apiClient";

export function PlaceOrderForm({ selectedIndex = "NIFTY", onSelectIndex, ticker = {}, onOrderPlaced }) {
  const [optionIndex, setOptionIndex] = useState(selectedIndex);
  const [lotSize, setLotSize] = useState(65);
  const [rows, setRows] = useState([]);
  const [expiries, setExpiries] = useState([]);
  const [activeExpiry, setActiveExpiry] = useState("");
  const [isLoadingChain, setIsLoadingChain] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [message, setMessage] = useState({ text: "", type: "" });

  const [basket, setBasket] = useState([]);
  const [isExecutingBasket, setIsExecutingBasket] = useState(false);
  const [showBasketSheet, setShowBasketSheet] = useState(false);

  const atmRowRef = useRef(null);
  const chainContainerRef = useRef(null);
  const hasScrolledForKeyRef = useRef("");

  // Sync with top ticker selection
  useEffect(() => {
    if (selectedIndex && selectedIndex !== optionIndex) {
      setOptionIndex(selectedIndex);
    }
  }, [selectedIndex]);

  const handleIndexSwitch = (idx) => {
    setOptionIndex(idx);
    if (onSelectIndex) onSelectIndex(idx);
  };

  const spotPrice = ticker?.[optionIndex]?.ltp || 0;

  // Reset expiry & show loader when switching underlying
  useEffect(() => {
    setRows([]);
    setExpiries([]);
    setActiveExpiry("");
    setIsLoadingChain(true);
    setMessage({ text: "", type: "" });
    hasScrolledForKeyRef.current = "";
  }, [optionIndex]);

  const fetchNativeChain = async (sym, exp = "", silent = false) => {
    if (!silent) setIsLoadingChain(true);
    setIsSyncing(true);
    try {
      const data = await ApiClient.getNativeOptionChain(sym, exp, 40);
      setRows(data.rows || []);
      if (Array.isArray(data.expiries) && data.expiries.length > 0) {
        setExpiries(data.expiries);
      }
      if (!exp && data.activeExpiry) {
        setActiveExpiry(data.activeExpiry);
      }
      if (data.mktLot) {
        setLotSize(data.mktLot);
      }
      setMessage((prev) => (prev.type === "error" ? { text: "", type: "" } : prev));
    } catch (err) {
      if (!silent) {
        setMessage({ text: getErrorMessage(err, "Failed to load option chain."), type: "error" });
      }
    } finally {
      setIsLoadingChain(false);
      setIsSyncing(false);
    }
  };

  // Single-call Option Chain load + fast 2.5s real-time quote refresh
  useEffect(() => {
    let cancelled = false;

    const load = async (silent = false) => {
      if (cancelled) return;
      await fetchNativeChain(optionIndex, activeExpiry, silent);
    };

    load(false);
    const timer = setInterval(() => load(true), 2500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [optionIndex, activeExpiry]);

  // Auto-scroll ONLY the option chain container to ATM once per symbol/expiry load
  useEffect(() => {
    const scrollKey = `${optionIndex}:${activeExpiry}`;
    const container = chainContainerRef.current;
    const row = atmRowRef.current;
    if (container && row && rows.length > 0 && hasScrolledForKeyRef.current !== scrollKey) {
      hasScrolledForKeyRef.current = scrollKey;
      const targetTop = row.offsetTop - container.clientHeight / 2 + row.clientHeight / 2;
      container.scrollTo({ top: Math.max(0, targetTop), behavior: "smooth" });
    }
  }, [rows, optionIndex, activeExpiry]);

  const handleChainClick = (contract, defaultSide = "BUY") => {
    if (!contract) return;

    const existing = basket.find((item) => item.trading_symbol === contract.trdSymbol);
    if (existing) {
      if (existing.side === defaultSide) {
        setBasket((prev) => prev.filter((item) => item.trading_symbol !== contract.trdSymbol));
      } else {
        setBasket((prev) =>
          prev.map((item) =>
            item.trading_symbol === contract.trdSymbol ? { ...item, side: defaultSide } : item
          )
        );
      }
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
      lotSize,
      priceType: "MKT",
      price: contract.ltp || "",
      ltp: contract.ltp || null,
      status: "PENDING",
    };

    setBasket((prev) => [...prev, newLeg]);
  };

  const updateBasketItem = (id, field, value) => {
    setBasket((prev) =>
      prev.map((item) => {
        if (item.id === id) {
          const updated = { ...item, [field]: value };
          if (field === "priceType" && value === "LMT" && !updated.price && updated.ltp) {
            updated.price = updated.ltp;
          }
          return updated;
        }
        return item;
      })
    );
  };

  const removeFromBasket = (id) => setBasket((prev) => prev.filter((item) => item.id !== id));

  const executeBasket = async () => {
    if (basket.length === 0) return;
    setIsExecutingBasket(true);
    setMessage({ text: `Submitting ${basket.length} leg order(s) to broker...`, type: "info" });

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
          price: item.priceType === "MKT" ? 0 : Number(item.price),
        };
        const res = await ApiClient.placeOrder(payload);
        return { id: item.id, status: "SUCCESS", msg: res.message || "Executed" };
      } catch (err) {
        const errMsg = getErrorMessage(err, "Order failed");
        return { id: item.id, status: "FAILED", msg: errMsg };
      }
    });

    const results = await Promise.all(executionPromises);
    setBasket((prev) =>
      prev.map((item) => {
        const match = results.find((r) => r.id === item.id);
        return match ? { ...item, status: match.status, msg: match.msg } : item;
      })
    );

    setIsExecutingBasket(false);
    const failedLegs = results.filter((r) => r.status === "FAILED");
    if (failedLegs.length === 0) {
      setMessage({ text: "All orders executed successfully!", type: "success" });
      setTimeout(() => {
        setBasket([]);
        setShowBasketSheet(false);
        if (onOrderPlaced) onOrderPlaced();
      }, 1200);
    } else {
      setMessage({ text: failedLegs[0].msg || "Some legs failed execution.", type: "error" });
    }
  };

  // Compute ATM strike fallback if Kotak didn't flag moneyness === "atm"
  const atmStrike = (() => {
    const flagged = rows.find((r) => r.isAtm);
    if (flagged) return flagged.strike;
    if (!spotPrice || rows.length === 0) return null;
    return rows.reduce((prev, curr) =>
      Math.abs(curr.strike - spotPrice) < Math.abs(prev.strike - spotPrice) ? curr : prev
    ).strike;
  })();

  const actionBtnStyle = (active, type) => ({
    width: "26px",
    height: "26px",
    borderRadius: "5px",
    border: active
      ? "none"
      : `1px solid ${type === "BUY" ? "rgba(59, 130, 246, 0.45)" : "rgba(249, 115, 22, 0.45)"}`,
    background: active
      ? type === "BUY"
        ? "#3b82f6"
        : "#f97316"
      : type === "BUY"
      ? "rgba(59, 130, 246, 0.14)"
      : "rgba(249, 115, 22, 0.14)",
    color: active ? "#fff" : type === "BUY" ? "#60a5fa" : "#fb923c",
    fontWeight: 800,
    fontSize: "0.72rem",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    boxShadow: active ? `0 0 8px ${type === "BUY" ? "rgba(59,130,246,0.5)" : "rgba(249,115,22,0.5)"}` : "none",
  });

  return (
    <div style={{ paddingBottom: basket.length > 0 ? "76px" : "6px" }}>
      {/* COMPACT EXPIRY & LOT BAR */}
      <div
        className="option-chain-ui"
        style={{ borderRadius: "10px" }}
      >
        <div
          className="expiry-tabs"
          style={{
            padding: "5px 8px",
            gap: "6px",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", gap: "6px", overflowX: "auto", scrollbarWidth: "none" }}>
            {expiries.map((expIso) => {
              const dt = new Date(expIso + "T00:00:00");
              const dateStr = isNaN(dt)
                ? expIso
                : dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }).toUpperCase();
              const isActive = activeExpiry === expIso;
              return (
                <button
                  key={expIso}
                  className={`tab-btn ${isActive ? "active" : ""}`}
                  style={{
                    padding: "4px 10px",
                    minHeight: "28px",
                    fontSize: "0.7rem",
                    fontFamily: "JetBrains Mono, monospace",
                  }}
                  onClick={() => {
                    hasScrolledForKeyRef.current = "";
                    setActiveExpiry(expIso);
                  }}
                >
                  {dateStr}
                </button>
              );
            })}
          </div>

          <button
            onClick={() => fetchNativeChain(optionIndex, activeExpiry, false)}
            disabled={isSyncing}
            style={{
              background: "transparent",
              border: "none",
              color: "#64748b",
              padding: "2px 4px",
              display: "flex",
              alignItems: "center",
              gap: "4px",
              fontSize: "0.66rem",
              fontFamily: "JetBrains Mono, monospace",
              flexShrink: 0,
            }}
            title="Refresh Option Chain"
          >
            <span>LOT {lotSize}</span>
            <span className={`material-symbols-outlined ${isSyncing ? "animate-spin" : ""}`} style={{ fontSize: "14px" }}>
              refresh
            </span>
          </button>
        </div>

        {/* Chain Table with Sticky Header */}
        <div className="chain-table-container" ref={chainContainerRef}>
          {isLoadingChain && rows.length === 0 ? (
            <div style={{ padding: "54px 16px", textAlign: "center", color: "#94a3b8" }}>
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
                {rows.map((sObj, idx) => {
                  const isAtm = sObj.strike === atmStrike;
                  const nextStrike = rows[idx + 1]?.strike;
                  const showSpotDividerHere =
                    spotPrice > 0 &&
                    sObj.strike <= spotPrice &&
                    (nextStrike === undefined || nextStrike > spotPrice);

                  const ceLeg = basket.find((b) => b.trading_symbol === sObj.CE?.trdSymbol);
                  const peLeg = basket.find((b) => b.trading_symbol === sObj.PE?.trdSymbol);

                  return (
                    <React.Fragment key={sObj.strike}>
                      <tr
                        ref={isAtm ? atmRowRef : null}
                        style={{
                          background: isAtm ? "rgba(59, 130, 246, 0.12)" : "transparent",
                          borderBottom: "1px solid rgba(255,255,255,0.04)",
                        }}
                      >
                        {/* CE Cell */}
                        <td
                          className="trade-cell"
                          style={{
                            padding: "7px 6px",
                            background: ceLeg
                              ? ceLeg.side === "BUY"
                                ? "rgba(59, 130, 246, 0.16)"
                                : "rgba(249, 115, 22, 0.16)"
                              : sObj.CE?.moneyness === "itm"
                              ? "rgba(16, 185, 129, 0.05)"
                              : "transparent",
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
                              <div style={{ textAlign: "right" }}>
                                <div style={{ fontWeight: 800, fontSize: "0.82rem", color: ceLeg ? "#fff" : "#34d399", fontFamily: "JetBrains Mono, monospace" }}>
                                  ₹{Number(sObj.CE.ltp || 0).toFixed(2)}
                                </div>
                                {sObj.CE.chgPct !== 0 && (
                                  <div style={{ fontSize: "0.58rem", color: sObj.CE.chgPct >= 0 ? "#34d399" : "#f87171", fontFamily: "JetBrains Mono, monospace" }}>
                                    {sObj.CE.chgPct >= 0 ? "+" : ""}{sObj.CE.chgPct.toFixed(1)}%
                                  </div>
                                )}
                              </div>
                            </div>
                          ) : (
                            "—"
                          )}
                        </td>

                        {/* Strike Cell */}
                        <td
                          className="strike-cell"
                          style={{
                            padding: "7px 4px",
                            color: isAtm ? "#60a5fa" : "#fff",
                            borderTop: isAtm ? "1px solid #3b82f6" : undefined,
                            borderBottom: isAtm ? "1px solid #3b82f6" : undefined,
                          }}
                        >
                          <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                            <span>{sObj.strike}</span>
                            {isAtm && (
                              <span
                                style={{
                                  fontSize: "0.56rem",
                                  background: "#3b82f6",
                                  color: "#fff",
                                  padding: "1px 5px",
                                  borderRadius: "4px",
                                  fontWeight: 900,
                                  marginTop: "2px",
                                }}
                              >
                                ATM
                              </span>
                            )}
                          </div>
                        </td>

                        {/* PE Cell */}
                        <td
                          className="trade-cell"
                          style={{
                            padding: "7px 6px",
                            background: peLeg
                              ? peLeg.side === "BUY"
                                ? "rgba(59, 130, 246, 0.16)"
                                : "rgba(249, 115, 22, 0.16)"
                              : sObj.PE?.moneyness === "itm"
                              ? "rgba(239, 68, 68, 0.05)"
                              : "transparent",
                          }}
                        >
                          {sObj.PE ? (
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "4px" }}>
                              <div style={{ textAlign: "left" }}>
                                <div style={{ fontWeight: 800, fontSize: "0.82rem", color: peLeg ? "#fff" : "#f87171", fontFamily: "JetBrains Mono, monospace" }}>
                                  ₹{Number(sObj.PE.ltp || 0).toFixed(2)}
                                </div>
                                {sObj.PE.chgPct !== 0 && (
                                  <div style={{ fontSize: "0.58rem", color: sObj.PE.chgPct >= 0 ? "#34d399" : "#f87171", fontFamily: "JetBrains Mono, monospace" }}>
                                    {sObj.PE.chgPct >= 0 ? "+" : ""}{sObj.PE.chgPct.toFixed(1)}%
                                  </div>
                                )}
                              </div>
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
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>

                      {showSpotDividerHere && (
                        <tr>
                          <td colSpan={3} style={{ padding: "2px 0", background: "#070d18", position: "relative" }}>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", position: "relative" }}>
                              <div style={{ position: "absolute", left: 0, right: 0, height: "1px", background: "rgba(59, 130, 246, 0.45)" }} />
                              <div
                                style={{
                                  position: "relative",
                                  padding: "2px 12px",
                                  borderRadius: "999px",
                                  background: "#122b52",
                                  border: "1px solid rgba(96, 165, 250, 0.75)",
                                  color: "#bfdbfe",
                                  fontSize: "0.64rem",
                                  fontWeight: 800,
                                  fontFamily: "JetBrains Mono, monospace",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "6px",
                                  boxShadow: "0 0 12px rgba(59, 130, 246, 0.35)",
                                }}
                              >
                                <span className="pulse-dot" style={{ width: "6px", height: "6px", color: "#60a5fa" }} />
                                <span>
                                  SPOT {Number(spotPrice).toLocaleString("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}
                                </span>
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
            <span>CONFIG &amp; EXECUTE</span>
            <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>arrow_forward</span>
          </div>
        </div>
      )}

      {/* MOBILE BOTTOM SHEET FOR BASKET ORDER CONFIRMATION */}
      {showBasketSheet && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.75)",
            backdropFilter: "blur(4px)",
            zIndex: 2000,
            display: "flex",
            flexDirection: "column",
            justifyContent: "flex-end",
          }}
          onClick={() => setShowBasketSheet(false)}
        >
          <div
            style={{
              background: "#0d1424",
              borderTop: "1px solid rgba(255,255,255,0.12)",
              borderTopLeftRadius: "20px",
              borderTopRightRadius: "20px",
              padding: "18px",
              paddingBottom: "max(24px, env(safe-area-inset-bottom))",
              maxHeight: "85vh",
              overflowY: "auto",
              boxShadow: "0 -10px 40px rgba(0,0,0,0.8)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ width: "40px", height: "4px", background: "rgba(255,255,255,0.2)", borderRadius: "2px", margin: "0 auto 14px" }} />

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span className="material-symbols-outlined" style={{ color: "#34d399", fontSize: "22px" }}>check_circle</span>
                <h3 style={{ fontSize: "1.1rem", fontWeight: 800, color: "#fff" }}>Configure Basket ({basket.length})</h3>
              </div>
              <button onClick={() => setShowBasketSheet(false)} style={{ background: "none", border: "none", color: "#94a3b8", fontSize: "20px" }}>✕</button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "16px" }}>
              {basket.map((item) => (
                <div
                  key={item.id}
                  style={{
                    background: "#121a2c",
                    padding: "12px",
                    borderRadius: "10px",
                    border: "1px solid rgba(255,255,255,0.08)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      <span
                        style={{
                          background: item.side === "BUY" ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.15)",
                          color: item.side === "BUY" ? "#34d399" : "#f87171",
                          fontSize: "0.7rem",
                          fontWeight: 900,
                          padding: "2px 6px",
                          borderRadius: "4px",
                        }}
                      >
                        {item.side}
                      </span>
                      <strong style={{ fontSize: "0.95rem", color: "#fff", fontFamily: "JetBrains Mono, monospace" }}>
                        {item.trading_symbol}
                      </strong>
                    </div>
                    <button onClick={() => removeFromBasket(item.id)} style={{ background: "transparent", border: "none", color: "#64748b", fontSize: "1.2rem", padding: "0 6px" }}>✕</button>
                  </div>

                  <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                    <select
                      value={item.side}
                      onChange={(e) => updateBasketItem(item.id, "side", e.target.value)}
                      style={{ flex: 1, padding: "8px", fontWeight: 800, color: item.side === "BUY" ? "#34d399" : "#f87171" }}
                    >
                      <option value="BUY">BUY</option>
                      <option value="SELL">SELL</option>
                    </select>

                    <div style={{ flex: 1 }}>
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

                  {item.priceType === "LMT" && (
                    <div>
                      <input
                        type="number"
                        step="0.05"
                        value={item.price}
                        onChange={(e) => updateBasketItem(item.id, "price", e.target.value)}
                        placeholder="Limit Price (₹)"
                        style={{ fontFamily: "JetBrains Mono, monospace" }}
                      />
                    </div>
                  )}

                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.72rem", color: "#64748b" }}>
                    <span>Quantity: <strong style={{ color: "#fff" }}>{(Number(item.lots) || 1) * item.lotSize} shares</strong></span>
                    {item.ltp && <span>LTP: <strong style={{ color: "#34d399" }}>₹{item.ltp}</strong></span>}
                  </div>

                  {item.status && item.status !== "PENDING" && (
                    <div
                      style={{
                        fontSize: "0.75rem",
                        fontWeight: 700,
                        padding: "6px 8px",
                        borderRadius: "6px",
                        background: item.status === "SUCCESS" ? "rgba(16, 185, 129, 0.14)" : "rgba(239, 68, 68, 0.14)",
                        border: `1px solid ${item.status === "SUCCESS" ? "rgba(16, 185, 129, 0.35)" : "rgba(239, 68, 68, 0.35)"}`,
                        color: item.status === "SUCCESS" ? "#34d399" : "#f87171",
                      }}
                    >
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
                minHeight: "52px",
              }}
            >
              <span className="material-symbols-outlined" style={{ fontSize: "20px" }}>bolt</span>
              <span>{isExecutingBasket ? "EXECUTING ORDERS..." : `EXECUTE ALL (${basket.length} LEGS)`}</span>
            </button>
          </div>
        </div>
      )}

      {message.text && !showBasketSheet && (
        <div className={`message ${message.type === "success" ? "success" : message.type === "error" ? "error" : ""}`} style={{ marginTop: "8px" }}>
          <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>info</span>
          <span>{message.text}</span>
        </div>
      )}
    </div>
  );
}
