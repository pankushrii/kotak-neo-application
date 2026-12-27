import React, { useEffect, useState, useRef } from "react";
import { LoginPanel } from "./components/LoginPanel";
import { PlaceOrderForm } from "./components/PlaceOrderForm";
import { PositionsTable } from "./components/PositionsTable";
import { OrdersTable } from "./components/OrdersTable";
import { MultiLegAlgoPanel } from "./components/MultiLegAlgoPanel";
import { AlertsPanel } from "./components/AlertsPanel";
import { usePwaInstall, InstallAppModal } from "./components/InstallPrompt";
import { ApiClient, getErrorMessage } from "./apiClient";
import { playAlertChime, showBrowserNotification } from "./utils/notify";
import "./styles.css";

const ALERTS_STORAGE_KEY = "neo_price_alerts";
const NTFY_STORAGE_KEY = "neo_ntfy_topic";

function loadStoredAlerts() {
  try {
    return JSON.parse(localStorage.getItem(ALERTS_STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

function App() {
  const [hasSession, setHasSession] = useState(false);
  const [accountUcc, setAccountUcc] = useState("");
  const [loadingData, setLoadingData] = useState(false);
  const [positions, setPositions] = useState([]);
  const [orders, setOrders] = useState([]);
  const [activeTab, setActiveTab] = useState("trade");
  const [selectedIndex, setSelectedIndex] = useState("NIFTY");
  const [ticker, setTicker] = useState({ NIFTY: null, BANKNIFTY: null, SENSEX: null });
  const [alerts, setAlerts] = useState(loadStoredAlerts);
  const [ntfyTopic, setNtfyTopic] = useState(() => localStorage.getItem(NTFY_STORAGE_KEY) || "");
  const alertsRef = useRef(alerts);
  const [banner, setBanner] = useState({ text: "", type: "success" });
  const [showInstallModal, setShowInstallModal] = useState(false);
  const { canInstall, isInstalled, isIos, promptInstall } = usePwaInstall();

  useEffect(() => {
    alertsRef.current = alerts;
    localStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(alerts));
  }, [alerts]);

  useEffect(() => {
    localStorage.setItem(NTFY_STORAGE_KEY, ntfyTopic);
  }, [ntfyTopic]);

  const formatAlertBody = (a, ltp) => {
    if (a.condition === "RANGE") {
      const diff = ltp - Number(a.basePrice);
      const sign = diff >= 0 ? `+${diff.toFixed(1)}` : diff.toFixed(1);
      return `${a.symbol} moved ±${a.rangePoints} pts (${sign} → ₹${ltp.toLocaleString("en-IN")})${a.note ? ` — ${a.note}` : ""}`;
    }
    const dirText = a.condition === "ABOVE" ? "above" : "below";
    return `${a.symbol} moved ${dirText} ${Number(a.targetPrice).toLocaleString("en-IN")} (LTP: ₹${ltp.toLocaleString("en-IN")})${a.note ? ` — ${a.note}` : ""}`;
  };

  const evaluateClientAlerts = (liveTicker) => {
    const currentAlerts = alertsRef.current;
    if (!currentAlerts || currentAlerts.length === 0) return;
    const now = Date.now();
    let changed = false;

    const updated = currentAlerts.map((a) => {
      if (!a.active || a.ringing) return a;
      const quote = liveTicker?.[a.symbol];
      if (!quote || !quote.ltp) return a;

      const ltp = Number(quote.ltp);
      let hit = false;
      if (a.condition === "ABOVE") hit = ltp >= Number(a.targetPrice);
      else if (a.condition === "BELOW") hit = ltp <= Number(a.targetPrice);
      else if (a.condition === "RANGE") {
        const base = Number(a.basePrice);
        const pts = Number(a.rangePoints);
        hit = base > 0 && pts > 0 && (ltp >= base + pts || ltp <= base - pts);
      }

      if (!hit) return a;
      if (a.repeat && a.lastTriggeredAt && now - a.lastTriggeredAt < 60000) return a;

      changed = true;
      const body = formatAlertBody(a, ltp);
      playAlertChime();
      showBrowserNotification(`🚨 ${a.symbol} Alert Triggered`, body);

      return {
        ...a,
        active: false,
        ringing: true,
        acknowledged: false,
        lastTriggeredAt: now,
        triggeredPrice: ltp,
        triggeredAt: new Date(now).toISOString(),
      };
    });

    if (changed) {
      setAlerts(updated);
      ApiClient.syncAlerts(updated, ntfyTopic).catch(() => {});
    }
  };

  const acknowledgeAlert = (id) => {
    const updated = alerts.map((a) => {
      if (a.id !== id) return a;
      const freshSpot = ticker?.[a.symbol]?.ltp;
      return {
        ...a,
        ringing: false,
        acknowledged: true,
        active: a.repeat ? true : false,
        ...(a.repeat && a.condition === "RANGE" && freshSpot ? { basePrice: Number(freshSpot) } : {}),
      };
    });
    setAlerts(updated);
    ApiClient.syncAlerts(updated, ntfyTopic).catch(() => {});
  };

  const acknowledgeAllAlerts = () => {
    const updated = alerts.map((a) => {
      if (!a.ringing) return a;
      const freshSpot = ticker?.[a.symbol]?.ltp;
      return {
        ...a,
        ringing: false,
        acknowledged: true,
        active: a.repeat ? true : false,
        ...(a.repeat && a.condition === "RANGE" && freshSpot ? { basePrice: Number(freshSpot) } : {}),
      };
    });
    setAlerts(updated);
    ApiClient.syncAlerts(updated, ntfyTopic).catch(() => {});
  };

  // Continuous chime + periodic OS notification while ANY alert is ringing & unacknowledged
  const ringingAlerts = alerts.filter((a) => a.ringing && !a.acknowledged);
  useEffect(() => {
    if (ringingAlerts.length === 0) return;
    let tick = 0;
    const loop = setInterval(() => {
      tick++;
      playAlertChime();
      if (tick % 4 === 0) {
        const first = ringingAlerts[0];
        const ltp = ticker?.[first.symbol]?.ltp || first.triggeredPrice || 0;
        showBrowserNotification(`🚨 ACK REQUIRED: ${first.symbol}`, formatAlertBody(first, ltp));
      }
    }, 3500);
    return () => clearInterval(loop);
  }, [ringingAlerts.length]);

  const refreshTicker = async () => {
    try {
      const data = await ApiClient.getTicker();
      if (data) {
        setTicker(data);
        evaluateClientAlerts(data);
      }
    } catch {
      // silent background tick error
    }
  };

  const showBanner = (text, type = "success", duration = 3500) => {
    setBanner({ text, type });
    setTimeout(() => setBanner({ text: "", type: "success" }), duration);
  };

  const refreshSession = async () => {
    try {
      const s = await ApiClient.getSession();
      setHasSession(!!s.hasSession);
      setAccountUcc(s.userName || s.ucc || (s.accountId === "2" ? "X0FFV" : "YIVKF"));
    } catch (err) {
      setHasSession(false);
      setAccountUcc("");
    }
  };

  const refreshData = async () => {
    setLoadingData(true);
    try {
      const [pos, ord] = await Promise.all([
        ApiClient.getPositions(),
        ApiClient.getOrders()
      ]);

      setPositions(pos?.data || pos || []);
      setOrders(ord?.data || ord || []);
    } catch (e) {
      showBanner(getErrorMessage(e, "Failed to refresh telemetry."), "error", 5000);
      console.error(e);
    } finally {
      setLoadingData(false);
    }
  };

  const handleLogout = async () => {
    try {
      await ApiClient.logout(); 
    } catch (err) {
      console.error("Logout failed on backend", err);
    } finally {
      setHasSession(false);
      window.location.reload(); 
    }
  };

  useEffect(() => {
    refreshSession().catch(() => {});
  }, []);

  useEffect(() => {
    if (!hasSession) return;
    refreshData().catch(() => {});
    refreshTicker();
    const timer = setInterval(refreshTicker, 2500);
    return () => clearInterval(timer);
  }, [hasSession]);

  const openPositionsCount = positions.filter(p => {
    const buyQty = parseInt(p.cfBuyQty || 0) + parseInt(p.flBuyQty || 0);
    const sellQty = parseInt(p.cfSellQty || 0) + parseInt(p.flSellQty || 0);
    return (buyQty - sellQty) !== 0;
  }).length;

  return (
    <div className="app-container">
      
      {/* MINIMAL 1-LINE HEADER: ONLY LOGGED-IN ACCOUNT + TINY ICON ACTIONS */}
      <header className="app-header">
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          {hasSession ? (
            <>
              <span className="pulse-dot" style={{ color: "#10b981" }} />
              <span className="mono" style={{ fontSize: "0.82rem", fontWeight: 800, color: "#f8fafc", letterSpacing: "0.06em" }}>
                {accountUcc || "LIVE"}
              </span>
              <span style={{
                fontSize: "0.62rem",
                fontWeight: 700,
                color: "#34d399",
                background: "rgba(16, 185, 129, 0.12)",
                border: "1px solid rgba(16, 185, 129, 0.3)",
                padding: "1px 6px",
                borderRadius: "4px",
                fontFamily: "JetBrains Mono, monospace"
              }}>
                LIVE
              </span>
            </>
          ) : (
            <>
              <span className="pulse-dot" style={{ color: "#ef4444" }} />
              <span className="mono" style={{ fontSize: "0.78rem", fontWeight: 700, color: "#94a3b8" }}>
                OFFLINE
              </span>
            </>
          )}
        </div>

        <div className="header-actions" style={{ gap: "6px" }}>
          {!isInstalled && (
            <button
              className="header-refresh-btn"
              onClick={() => (canInstall ? promptInstall() : setShowInstallModal(true))}
              style={{
                padding: "4px 8px",
                minHeight: "28px",
                background: "rgba(59, 130, 246, 0.14)",
                borderColor: "rgba(59, 130, 246, 0.35)",
                color: "#60a5fa",
              }}
              title="Install App to Home Screen"
            >
              <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>download</span>
            </button>
          )}

          {hasSession && (
            <>
              <button 
                className="header-refresh-btn" 
                onClick={refreshData} 
                disabled={loadingData}
                style={{ padding: "4px 8px", minHeight: "28px" }}
                title="Refresh Telemetry"
              >
                <span className={`material-symbols-outlined ${loadingData ? "animate-spin" : ""}`} style={{ fontSize: "15px" }}>sync</span>
              </button>
              <button
                className="logout-btn"
                onClick={handleLogout}
                style={{ padding: "4px 8px", minHeight: "28px" }}
                title="Logout"
              >
                <span className="material-symbols-outlined" style={{ fontSize: "15px" }}>logout</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* LIVE 3-INDEX TOP TICKER STRIP (NIFTY · BANKNIFTY · SENSEX) */}
      {hasSession && (
        <div style={{
          display: "grid",
          gridTemplateColumns: "repeat(3, 1fr)",
          gap: "4px",
          padding: "4px 8px",
          background: "#070c17",
          borderBottom: "1px solid rgba(255,255,255,0.06)",
          maxWidth: "800px",
          margin: "0 auto",
          width: "100%"
        }}>
          {["NIFTY", "BANKNIFTY", "SENSEX"].map((sym) => {
            const item = ticker[sym];
            const isActive = selectedIndex === sym && activeTab === "trade";
            const isNeg = (item?.change || 0) < 0;
            const pctStr = item ? `${item.perChange >= 0 ? "+" : ""}${item.perChange.toFixed(2)}%` : "—";
            return (
              <button
                key={sym}
                onClick={() => {
                  setSelectedIndex(sym);
                  if (activeTab !== "trade") setActiveTab("trade");
                }}
                style={{
                  background: isActive ? "rgba(59, 130, 246, 0.14)" : "rgba(255,255,255,0.02)",
                  border: isActive ? "1px solid rgba(59, 130, 246, 0.45)" : "1px solid rgba(255,255,255,0.05)",
                  borderRadius: "7px",
                  padding: "4px 6px",
                  textAlign: "left",
                  display: "flex",
                  flexDirection: "column",
                  gap: "1px"
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%" }}>
                  <span style={{ fontSize: "0.62rem", fontWeight: 800, color: isActive ? "#60a5fa" : "#94a3b8", fontFamily: "JetBrains Mono, monospace" }}>
                    {sym === "BANKNIFTY" ? "BANKNFT" : sym}
                  </span>
                  <span style={{ fontSize: "0.6rem", fontWeight: 700, color: isNeg ? "#f87171" : "#34d399", fontFamily: "JetBrains Mono, monospace" }}>
                    {pctStr}
                  </span>
                </div>
                <div style={{ fontSize: "0.78rem", fontWeight: 800, color: "#f8fafc", fontFamily: "JetBrains Mono, monospace" }}>
                  {item?.ltp ? item.ltp.toLocaleString("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : "—"}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* MAIN VIEWPORT */}
      <main className="main-content container">
        {/* CONTINUOUS GLOBAL RINGING ALERT BANNER (STAYS UNTIL ACKNOWLEDGED) */}
        {ringingAlerts.length > 0 && (
          <div
            style={{
              background: "linear-gradient(135deg, rgba(239, 68, 68, 0.25) 0%, #1c0b13 100%)",
              border: "1px solid #ef4444",
              borderRadius: "12px",
              padding: "10px 12px",
              marginBottom: "10px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "10px",
              boxShadow: "0 0 20px rgba(239, 68, 68, 0.35)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
              <span className="pulse-dot" style={{ color: "#ef4444", width: "8px", height: "8px", flexShrink: 0 }} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: "0.78rem", fontWeight: 900, color: "#fca5a5" }}>
                  🚨 {ringingAlerts[0].symbol} ALERT ({ringingAlerts.length})
                </div>
                <div style={{ fontSize: "0.72rem", color: "#fff", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {formatAlertBody(ringingAlerts[0], ringingAlerts[0].triggeredPrice || 0)}
                </div>
              </div>
            </div>
            <button
              onClick={() => (ringingAlerts.length > 1 ? acknowledgeAllAlerts() : acknowledgeAlert(ringingAlerts[0].id))}
              style={{
                background: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
                color: "#fff",
                border: "none",
                borderRadius: "8px",
                padding: "7px 12px",
                fontWeight: 900,
                fontSize: "0.74rem",
                whiteSpace: "nowrap",
                flexShrink: 0,
              }}
            >
              ✓ ACK
            </button>
          </div>
        )}

        {banner.text && (
          <div className={`message ${banner.type === "error" ? "error" : "success"}`} style={{ marginBottom: '12px' }}>
            <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>
              {banner.type === "error" ? "error" : "check_circle"}
            </span>
            <span>{banner.text}</span>
          </div>
        )}

        {!hasSession && (
          <LoginPanel
            onLoggedIn={async () => {
              await refreshSession();
            }}
            onLoggedOut={async () => {
              await refreshSession();
            }}
          />
        )}

        {hasSession && (
          <>
            {activeTab === "trade" && (
              <PlaceOrderForm
                selectedIndex={selectedIndex}
                onSelectIndex={setSelectedIndex}
                ticker={ticker}
                onOrderPlaced={() => {
                  showBanner("Order executed! Updating live telemetry...", "success", 2500);
                  refreshData();
                }}
              />
            )}

            {activeTab === "algo" && (
              <MultiLegAlgoPanel
                onOrderExecuted={() => {
                  showBanner("Strategy deployed! Checking open positions...", "success", 3000);
                  refreshData();
                }}
              />
            )}

            {activeTab === "positions" && (
              <PositionsTable positions={positions} loading={loadingData} />
            )}

            {activeTab === "orders" && (
              <OrdersTable orders={orders} loading={loadingData} onRefresh={refreshData} />
            )}

            {activeTab === "alerts" && (
              <AlertsPanel
                alerts={alerts}
                setAlerts={setAlerts}
                ntfyTopic={ntfyTopic}
                setNtfyTopic={setNtfyTopic}
                ticker={ticker}
                onAcknowledge={acknowledgeAlert}
                onAcknowledgeAll={acknowledgeAllAlerts}
                onShowToast={showBanner}
              />
            )}
          </>
        )}
      </main>

      {/* ERGONOMIC MOBILE BOTTOM NAVIGATION (THUMB ACCESSIBLE) */}
      {hasSession && (
        <nav className="mobile-bottom-nav">
          <button
            className={`nav-item ${activeTab === "trade" ? "active" : ""}`}
            onClick={() => setActiveTab("trade")}
          >
            <span className="material-symbols-outlined">candlestick_chart</span>
            <span>Trade</span>
          </button>

          <button
            className={`nav-item ${activeTab === "algo" ? "active" : ""}`}
            onClick={() => setActiveTab("algo")}
          >
            <span className="material-symbols-outlined">smart_toy</span>
            <span>Algo</span>
          </button>

          <button
            className={`nav-item ${activeTab === "positions" ? "active" : ""}`}
            onClick={() => setActiveTab("positions")}
          >
            <span className="material-symbols-outlined">account_balance_wallet</span>
            <span>Pos {openPositionsCount > 0 ? `(${openPositionsCount})` : ''}</span>
          </button>

          <button
            className={`nav-item ${activeTab === "orders" ? "active" : ""}`}
            onClick={() => setActiveTab("orders")}
          >
            <span className="material-symbols-outlined">receipt_long</span>
            <span>Orders {orders.length > 0 ? `(${orders.length})` : ''}</span>
          </button>

          <button
            className={`nav-item ${activeTab === "alerts" ? "active" : ""}`}
            onClick={() => setActiveTab("alerts")}
            style={ringingAlerts.length > 0 ? { color: "#f87171" } : undefined}
          >
            <span className="material-symbols-outlined">
              {ringingAlerts.length > 0 ? "notifications_active" : "notifications"}
            </span>
            <span>
              Alerts {ringingAlerts.length > 0 ? `(${ringingAlerts.length}!)` : alerts.filter(a => a.active).length > 0 ? `(${alerts.filter(a => a.active).length})` : ''}
            </span>
          </button>
        </nav>
      )}

      <InstallAppModal
        isOpen={showInstallModal}
        onClose={() => setShowInstallModal(false)}
        isIos={isIos}
        canInstall={canInstall}
        onInstall={promptInstall}
      />

    </div>
  );
}

export default App;
