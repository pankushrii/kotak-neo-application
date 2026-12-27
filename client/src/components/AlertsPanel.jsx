import React, { useState, useEffect } from "react";
import { ApiClient } from "../apiClient";
import { playAlertChime, showBrowserNotification } from "../utils/notify";

export function AlertsPanel({
  alerts,
  setAlerts,
  ntfyTopic,
  setNtfyTopic,
  ticker = {},
  onAcknowledge,
  onAcknowledgeAll,
  onShowToast,
}) {
  const [symbol, setSymbol] = useState("NIFTY");
  const [condition, setCondition] = useState("RANGE"); // ABOVE | BELOW | RANGE
  const [targetPrice, setTargetPrice] = useState("");
  const [rangePoints, setRangePoints] = useState("100");
  const [note, setNote] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [perm, setPerm] = useState(
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported"
  );
  const [testingPush, setTestingPush] = useState(false);
  const [showPushSettings, setShowPushSettings] = useState(false);

  const liveSpot = ticker?.[symbol]?.ltp || 0;

  useEffect(() => {
    if (liveSpot > 0 && !targetPrice) {
      setTargetPrice(String(Math.round(liveSpot)));
    }
  }, [symbol, liveSpot]);

  const handleSymbolChange = (sym) => {
    setSymbol(sym);
    const spot = ticker?.[sym]?.ltp || 0;
    setTargetPrice(spot > 0 ? String(Math.round(spot)) : "");
    setRangePoints(sym === "SENSEX" ? "200" : "100");
  };

  const adjustPrice = (delta) => {
    const base = parseFloat(targetPrice) || liveSpot || 0;
    setTargetPrice(String(Math.max(1, Math.round((base + delta) * 100) / 100)));
  };

  const requestNotificationPermission = async () => {
    if (!("Notification" in window)) return;
    const res = await Notification.requestPermission();
    setPerm(res);
    if (res === "granted") {
      playAlertChime();
      await showBrowserNotification("Neo Trader Alerts Enabled", "You will receive live NIFTY & SENSEX alerts here.");
      if (onShowToast) onShowToast("Notifications enabled!", "success");
    }
  };

  const createAlert = (e) => {
    e.preventDefault();

    if (condition === "RANGE") {
      const pts = parseFloat(rangePoints);
      if (!pts || isNaN(pts) || pts <= 0) return;
      if (!liveSpot || liveSpot <= 0) {
        if (onShowToast) onShowToast("Waiting for live spot price...", "error");
        return;
      }

      const newAlert = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        symbol,
        condition: "RANGE",
        basePrice: Number(liveSpot),
        rangePoints: pts,
        note: note.trim(),
        repeat,
        active: true,
        ringing: false,
        acknowledged: false,
        createdAt: new Date().toISOString(),
        triggeredAt: null,
        triggeredPrice: null,
      };

      const next = [newAlert, ...alerts];
      setAlerts(next);
      setNote("");
      ApiClient.syncAlerts(next, ntfyTopic).catch(() => {});
      if (onShowToast) {
        onShowToast(
          `Range alert set: ${symbol} ±${pts} pts from ${liveSpot.toLocaleString("en-IN")}`,
          "success"
        );
      }
      return;
    }

    const numTarget = parseFloat(targetPrice);
    if (!numTarget || isNaN(numTarget)) return;

    const newAlert = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      symbol,
      condition,
      targetPrice: numTarget,
      note: note.trim(),
      repeat,
      active: true,
      ringing: false,
      acknowledged: false,
      createdAt: new Date().toISOString(),
      triggeredAt: null,
      triggeredPrice: null,
    };

    const next = [newAlert, ...alerts];
    setAlerts(next);
    setNote("");
    ApiClient.syncAlerts(next, ntfyTopic).catch(() => {});
    if (onShowToast) {
      onShowToast(`Alert set: ${symbol} ${condition === "ABOVE" ? "≥" : "≤"} ${numTarget}`, "success");
    }
  };

  const rearmAlert = (id) => {
    const next = alerts.map((a) => {
      if (a.id !== id) return a;
      const freshSpot = ticker?.[a.symbol]?.ltp;
      return {
        ...a,
        active: true,
        ringing: false,
        acknowledged: false,
        ...(a.condition === "RANGE" && freshSpot ? { basePrice: Number(freshSpot) } : {}),
      };
    });
    setAlerts(next);
    ApiClient.syncAlerts(next, ntfyTopic).catch(() => {});
  };

  const deleteAlert = (id) => {
    const next = alerts.filter((a) => a.id !== id);
    setAlerts(next);
    ApiClient.syncAlerts(next, ntfyTopic).catch(() => {});
  };

  const clearHistory = () => {
    const next = alerts.filter((a) => a.active || a.ringing);
    setAlerts(next);
    ApiClient.syncAlerts(next, ntfyTopic).catch(() => {});
  };

  const handleTestNotification = async () => {
    setTestingPush(true);
    playAlertChime();
    await showBrowserNotification(
      "Neo Trader Test Alert",
      `NIFTY: ${ticker?.NIFTY?.ltp || "—"} | SENSEX: ${ticker?.SENSEX?.ltp || "—"}`
    );
    if (ntfyTopic.trim()) {
      await ApiClient.syncAlerts(alerts, ntfyTopic.trim()).catch(() => {});
      const res = await ApiClient.testPushAlert(ntfyTopic.trim()).catch(() => ({ sent: false }));
      if (onShowToast) {
        onShowToast(
          res?.sent ? "Test push sent to ntfy & browser!" : "Browser chime played (ntfy failed)",
          res?.sent ? "success" : "error"
        );
      }
    } else if (onShowToast) {
      onShowToast("Test alert played!", "success");
    }
    setTestingPush(false);
  };

  const stepOffsets = symbol === "SENSEX" ? [-200, -100, 100, 200] : [-100, -50, 50, 100];
  const rangePresets = symbol === "SENSEX" ? [100, 200, 300, 500] : [50, 100, 150, 200];

  const ringingAlerts = alerts.filter((a) => a.ringing && !a.acknowledged);
  const activeAlerts = alerts.filter((a) => a.active);
  const historyAlerts = alerts.filter((a) => !a.active && !(a.ringing && !a.acknowledged));

  const parsedRange = parseFloat(rangePoints) || 0;

  return (
    <div style={{ paddingBottom: "24px" }}>
      {/* RINGING / UNACKNOWLEDGED ALERTS */}
      {ringingAlerts.length > 0 && (
        <div
          style={{
            background: "linear-gradient(135deg, rgba(239, 68, 68, 0.24) 0%, #1a0b12 100%)",
            border: "1px solid #ef4444",
            borderRadius: "14px",
            padding: "14px",
            marginBottom: "12px",
            boxShadow: "0 0 24px rgba(239, 68, 68, 0.3)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span className="pulse-dot" style={{ color: "#ef4444", width: "9px", height: "9px" }} />
              <span style={{ fontSize: "0.82rem", fontWeight: 900, color: "#fca5a5", letterSpacing: "0.04em" }}>
                ALERT RINGING ({ringingAlerts.length})
              </span>
            </div>
            {ringingAlerts.length > 1 && (
              <button
                onClick={onAcknowledgeAll}
                style={{
                  background: "#ef4444",
                  color: "#fff",
                  border: "none",
                  borderRadius: "7px",
                  padding: "5px 10px",
                  fontSize: "0.72rem",
                  fontWeight: 800,
                }}
              >
                Acknowledge All
              </button>
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {ringingAlerts.map((a) => (
              <div
                key={a.id}
                style={{
                  background: "rgba(0,0,0,0.35)",
                  border: "1px solid rgba(239, 68, 68, 0.35)",
                  borderRadius: "10px",
                  padding: "10px 12px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "10px",
                }}
              >
                <div>
                  <div style={{ fontSize: "0.9rem", fontWeight: 800, color: "#fff", fontFamily: "JetBrains Mono, monospace" }}>
                    {a.symbol}{" "}
                    {a.condition === "RANGE"
                      ? `±${a.rangePoints} pts`
                      : `${a.condition === "ABOVE" ? "≥" : "≤"} ${a.targetPrice}`}
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "#fca5a5", marginTop: "2px", fontFamily: "JetBrains Mono, monospace" }}>
                    Hit @ ₹{Number(a.triggeredPrice || 0).toLocaleString("en-IN")}
                    {a.note ? ` · ${a.note}` : ""}
                  </div>
                </div>
                <button
                  onClick={() => onAcknowledge && onAcknowledge(a.id)}
                  style={{
                    background: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
                    color: "#fff",
                    border: "none",
                    borderRadius: "8px",
                    padding: "9px 14px",
                    fontWeight: 900,
                    fontSize: "0.78rem",
                    whiteSpace: "nowrap",
                  }}
                >
                  ✓ ACK
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* BROWSER NOTIFICATION PERMISSION BANNER */}
      {perm !== "granted" && perm !== "unsupported" && (
        <div
          style={{
            background: "linear-gradient(135deg, rgba(59, 130, 246, 0.16) 0%, #0d1424 100%)",
            border: "1px solid rgba(59, 130, 246, 0.35)",
            borderRadius: "12px",
            padding: "12px 14px",
            marginBottom: "10px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
          }}
        >
          <div style={{ fontSize: "0.78rem", color: "#cbd5e1" }}>
            <strong style={{ color: "#fff", display: "block" }}>Enable Push Notifications</strong>
            Get instant popup alerts when NIFTY or SENSEX hits your target.
          </div>
          <button
            onClick={requestNotificationPermission}
            style={{
              background: "#3b82f6",
              color: "#fff",
              border: "none",
              borderRadius: "8px",
              padding: "8px 12px",
              fontSize: "0.75rem",
              fontWeight: 800,
              whiteSpace: "nowrap",
            }}
          >
            Enable
          </button>
        </div>
      )}

      {/* CREATE ALERT CARD */}
      <form onSubmit={createAlert} className="card" style={{ padding: "14px", marginBottom: "12px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <span className="material-symbols-outlined" style={{ color: "#60a5fa", fontSize: "19px" }}>add_alert</span>
            <h2 style={{ fontSize: "0.95rem", fontWeight: 800, color: "#fff" }}>New Price Alert</h2>
          </div>
          <button
            type="button"
            onClick={() => setShowPushSettings((s) => !s)}
            style={{
              background: "rgba(255,255,255,0.05)",
              border: "1px solid rgba(255,255,255,0.1)",
              color: ntfyTopic ? "#34d399" : "#94a3b8",
              borderRadius: "7px",
              padding: "4px 8px",
              fontSize: "0.7rem",
              fontWeight: 700,
              display: "flex",
              alignItems: "center",
              gap: "4px",
            }}
          >
            <span className="material-symbols-outlined" style={{ fontSize: "14px" }}>phonelink_ring</span>
            <span>{ntfyTopic ? "Phone Push On" : "Phone Push"}</span>
          </button>
        </div>

        {/* Optional ntfy.sh Background Phone Push Drawer */}
        {showPushSettings && (
          <div
            style={{
              background: "#0a101d",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: "10px",
              padding: "10px",
              marginBottom: "12px",
            }}
          >
            <label style={{ display: "block", marginBottom: "6px" }}>
              Background Phone Push (ntfy.sh topic)
            </label>
            <div style={{ display: "flex", gap: "6px" }}>
              <input
                type="text"
                value={ntfyTopic}
                onChange={(e) => {
                  const val = e.target.value;
                  setNtfyTopic(val);
                  ApiClient.syncAlerts(alerts, val).catch(() => {});
                }}
                placeholder="e.g. rachna-kotak-alerts"
                style={{ padding: "8px 10px", fontSize: "14px" }}
              />
              <button
                type="button"
                onClick={handleTestNotification}
                disabled={testingPush}
                style={{
                  background: "rgba(16, 185, 129, 0.16)",
                  border: "1px solid rgba(16, 185, 129, 0.35)",
                  color: "#34d399",
                  borderRadius: "8px",
                  padding: "0 12px",
                  fontWeight: 800,
                  fontSize: "0.75rem",
                  whiteSpace: "nowrap",
                }}
              >
                {testingPush ? "..." : "Test"}
              </button>
            </div>
            <div style={{ fontSize: "0.68rem", color: "#64748b", marginTop: "6px" }}>
              Install the free <strong>ntfy</strong> app on iOS/Android and subscribe to this topic for continuous lock-screen push alerts.
            </div>
          </div>
        )}

        {/* Index Selector */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "6px", marginBottom: "10px" }}>
          {["NIFTY", "BANKNIFTY", "SENSEX"].map((sym) => {
            const active = symbol === sym;
            const ltp = ticker?.[sym]?.ltp;
            return (
              <button
                key={sym}
                type="button"
                onClick={() => handleSymbolChange(sym)}
                style={{
                  padding: "8px 6px",
                  borderRadius: "8px",
                  border: active ? "1px solid #3b82f6" : "1px solid rgba(255,255,255,0.08)",
                  background: active ? "rgba(59, 130, 246, 0.16)" : "#111a2e",
                  color: active ? "#fff" : "#94a3b8",
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: "0.72rem", fontWeight: 800, fontFamily: "JetBrains Mono, monospace" }}>
                  {sym === "BANKNIFTY" ? "BANKNFT" : sym}
                </div>
                <div style={{ fontSize: "0.7rem", color: active ? "#60a5fa" : "#64748b", fontFamily: "JetBrains Mono, monospace", marginTop: "2px" }}>
                  {ltp ? ltp.toLocaleString("en-IN", { maximumFractionDigits: 1 }) : "—"}
                </div>
              </button>
            );
          })}
        </div>

        {/* 3-Way Condition Selector: ± Range | ≥ Above | ≤ Below */}
        <div style={{ marginBottom: "10px" }}>
          <label style={{ display: "block", marginBottom: "5px" }}>Trigger Type</label>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "6px" }}>
            {[
              { id: "RANGE", label: "± X Points", color: "#3b82f6" },
              { id: "ABOVE", label: "≥ Above", color: "#10b981" },
              { id: "BELOW", label: "≤ Below", color: "#ef4444" },
            ].map((c) => {
              const active = condition === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCondition(c.id)}
                  style={{
                    padding: "9px 4px",
                    borderRadius: "8px",
                    border: active ? `1px solid ${c.color}` : "1px solid rgba(255,255,255,0.08)",
                    background: active ? `${c.color}22` : "#111a2e",
                    color: active ? c.color : "#94a3b8",
                    fontSize: "0.74rem",
                    fontWeight: 800,
                  }}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Condition-Specific Input */}
        {condition === "RANGE" ? (
          <div style={{ marginBottom: "10px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
              <label>Move Either Side (± Points)</label>
              {liveSpot > 0 && parsedRange > 0 && (
                <span style={{ fontSize: "0.68rem", color: "#60a5fa", fontFamily: "JetBrains Mono, monospace" }}>
                  ≤ {(liveSpot - parsedRange).toFixed(0)} or ≥ {(liveSpot + parsedRange).toFixed(0)}
                </span>
              )}
            </div>
            <input
              type="number"
              inputMode="numeric"
              step="1"
              min="1"
              required
              value={rangePoints}
              onChange={(e) => setRangePoints(e.target.value)}
              placeholder="e.g. 100"
              style={{
                padding: "9px 10px",
                fontFamily: "JetBrains Mono, monospace",
                fontWeight: 800,
                marginBottom: "8px",
              }}
            />
            <div style={{ display: "flex", gap: "6px" }}>
              {rangePresets.map((pts) => (
                <button
                  key={pts}
                  type="button"
                  onClick={() => setRangePoints(String(pts))}
                  style={{
                    flex: 1,
                    padding: "6px 0",
                    borderRadius: "6px",
                    border: Number(rangePoints) === pts ? "1px solid #3b82f6" : "1px solid rgba(255,255,255,0.08)",
                    background: Number(rangePoints) === pts ? "rgba(59,130,246,0.18)" : "rgba(255,255,255,0.04)",
                    color: Number(rangePoints) === pts ? "#60a5fa" : "#cbd5e1",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    fontFamily: "JetBrains Mono, monospace",
                  }}
                >
                  ±{pts}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div style={{ marginBottom: "10px" }}>
            <label style={{ display: "block", marginBottom: "4px" }}>Target Price</label>
            <input
              type="number"
              inputMode="decimal"
              step="0.05"
              required
              value={targetPrice}
              onChange={(e) => setTargetPrice(e.target.value)}
              placeholder={liveSpot ? String(Math.round(liveSpot)) : "Target"}
              style={{
                padding: "9px 10px",
                fontFamily: "JetBrains Mono, monospace",
                fontWeight: 800,
                marginBottom: "8px",
              }}
            />
            <div style={{ display: "flex", gap: "6px" }}>
              {stepOffsets.map((delta) => (
                <button
                  key={delta}
                  type="button"
                  onClick={() => adjustPrice(delta)}
                  style={{
                    flex: 1,
                    padding: "5px 0",
                    borderRadius: "6px",
                    border: "1px solid rgba(255,255,255,0.08)",
                    background: "rgba(255,255,255,0.04)",
                    color: delta > 0 ? "#34d399" : "#f87171",
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    fontFamily: "JetBrains Mono, monospace",
                  }}
                >
                  {delta > 0 ? `+${delta}` : delta}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Note + Repeat + Submit */}
        <div style={{ display: "flex", gap: "8px", alignItems: "center", marginBottom: "10px" }}>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional note (e.g. Breakout CE)"
            style={{ flex: 1, padding: "8px 10px" }}
          />
          <button
            type="button"
            onClick={() => setRepeat((r) => !r)}
            style={{
              padding: "9px 10px",
              borderRadius: "8px",
              border: repeat ? "1px solid #3b82f6" : "1px solid rgba(255,255,255,0.08)",
              background: repeat ? "rgba(59, 130, 246, 0.16)" : "#111a2e",
              color: repeat ? "#60a5fa" : "#94a3b8",
              fontSize: "0.72rem",
              fontWeight: 700,
              whiteSpace: "nowrap",
            }}
          >
            {repeat ? "↻ Auto Re-arm" : "1x Once"}
          </button>
        </div>

        <button
          type="submit"
          style={{
            width: "100%",
            padding: "12px",
            background: "linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)",
            color: "#fff",
            border: "none",
            borderRadius: "10px",
            fontWeight: 800,
            fontSize: "0.88rem",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "6px",
          }}
        >
          <span className="material-symbols-outlined" style={{ fontSize: "18px" }}>notifications_active</span>
          <span>
            {condition === "RANGE"
              ? `SET ${symbol} ±${rangePoints || 0} PTS ALERT`
              : `SET ${symbol} ALERT`}
          </span>
        </button>
      </form>

      {/* ACTIVE ALERTS LIST */}
      <div style={{ marginBottom: "14px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0 4px 6px" }}>
          <span style={{ fontSize: "0.72rem", fontWeight: 800, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Active Alerts ({activeAlerts.length})
          </span>
          <button
            type="button"
            onClick={handleTestNotification}
            style={{ background: "none", border: "none", color: "#60a5fa", fontSize: "0.72rem", fontWeight: 700 }}
          >
            Test Sound/Push
          </button>
        </div>

        {activeAlerts.length === 0 ? (
          <div className="card" style={{ padding: "22px", textAlign: "center", color: "#64748b", fontSize: "0.8rem" }}>
            No active alerts. Set a NIFTY or SENSEX target above.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {activeAlerts.map((a) => {
              const cur = ticker?.[a.symbol]?.ltp || 0;
              const isRange = a.condition === "RANGE";
              const moveFromBase = isRange && cur ? cur - a.basePrice : 0;
              const diff = !isRange && cur ? a.targetPrice - cur : 0;

              return (
                <div
                  key={a.id}
                  style={{
                    background: "#0d1424",
                    border: "1px solid rgba(255,255,255,0.08)",
                    borderRadius: "10px",
                    padding: "10px 12px",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "8px",
                  }}
                >
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                      <strong style={{ fontSize: "0.88rem", color: "#fff", fontFamily: "JetBrains Mono, monospace" }}>
                        {a.symbol}
                      </strong>
                      {isRange ? (
                        <span
                          style={{
                            fontSize: "0.66rem",
                            fontWeight: 800,
                            padding: "1px 6px",
                            borderRadius: "4px",
                            background: "rgba(59,130,246,0.16)",
                            color: "#60a5fa",
                          }}
                        >
                          ± {a.rangePoints} PTS (Base {Number(a.basePrice).toLocaleString("en-IN")})
                        </span>
                      ) : (
                        <span
                          style={{
                            fontSize: "0.66rem",
                            fontWeight: 800,
                            padding: "1px 6px",
                            borderRadius: "4px",
                            background: a.condition === "ABOVE" ? "rgba(16,185,129,0.14)" : "rgba(239,68,68,0.14)",
                            color: a.condition === "ABOVE" ? "#34d399" : "#f87171",
                          }}
                        >
                          {a.condition === "ABOVE" ? "≥ ABOVE" : "≤ BELOW"} {a.targetPrice.toLocaleString("en-IN")}
                        </span>
                      )}
                      {a.repeat && (
                        <span style={{ fontSize: "0.62rem", color: "#60a5fa", fontWeight: 700 }}>↻</span>
                      )}
                    </div>
                    <div style={{ fontSize: "0.7rem", color: "#64748b", marginTop: "3px", fontFamily: "JetBrains Mono, monospace" }}>
                      {cur > 0
                        ? isRange
                          ? `LTP ${cur.toLocaleString("en-IN")} (${moveFromBase >= 0 ? "+" : ""}${moveFromBase.toFixed(1)} / ±${a.rangePoints})`
                          : `LTP ${cur.toLocaleString("en-IN")} (${diff >= 0 ? "+" : ""}${diff.toFixed(1)} pts)`
                        : "Waiting for quote..."}
                      {a.note ? ` · ${a.note}` : ""}
                    </div>
                  </div>

                  <button
                    onClick={() => deleteAlert(a.id)}
                    style={{ background: "none", border: "none", color: "#64748b", fontSize: "16px", padding: "4px" }}
                    title="Delete Alert"
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ACKNOWLEDGED HISTORY */}
      {historyAlerts.length > 0 && (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0 4px 6px" }}>
            <span style={{ fontSize: "0.72rem", fontWeight: 800, color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em" }}>
              Triggered History ({historyAlerts.length})
            </span>
            <button
              onClick={clearHistory}
              style={{ background: "none", border: "none", color: "#f87171", fontSize: "0.72rem", fontWeight: 700 }}
            >
              Clear History
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            {historyAlerts.map((a) => (
              <div
                key={a.id}
                style={{
                  background: "rgba(16, 185, 129, 0.06)",
                  border: "1px solid rgba(16, 185, 129, 0.2)",
                  borderRadius: "10px",
                  padding: "9px 12px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <div>
                  <div style={{ fontSize: "0.82rem", fontWeight: 800, color: "#34d399", fontFamily: "JetBrains Mono, monospace" }}>
                    ✓ {a.symbol}{" "}
                    {a.condition === "RANGE"
                      ? `±${a.rangePoints} pts`
                      : `${a.condition === "ABOVE" ? "≥" : "≤"} ${a.targetPrice}`}
                  </div>
                  <div style={{ fontSize: "0.68rem", color: "#94a3b8", marginTop: "2px" }}>
                    Hit @ ₹{a.triggeredPrice || a.targetPrice}
                    {a.triggeredAt ? ` · ${new Date(a.triggeredAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}` : ""}
                  </div>
                </div>
                <div style={{ display: "flex", gap: "6px" }}>
                  <button
                    onClick={() => rearmAlert(a.id)}
                    style={{
                      background: "rgba(59, 130, 246, 0.15)",
                      border: "1px solid rgba(59, 130, 246, 0.3)",
                      color: "#60a5fa",
                      borderRadius: "6px",
                      padding: "4px 8px",
                      fontSize: "0.68rem",
                      fontWeight: 700,
                    }}
                  >
                    Re-arm
                  </button>
                  <button
                    onClick={() => deleteAlert(a.id)}
                    style={{ background: "none", border: "none", color: "#64748b", fontSize: "15px" }}
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
