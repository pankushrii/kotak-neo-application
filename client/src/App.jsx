import React, { useEffect, useState } from "react";
import { LoginPanel } from "./components/LoginPanel";
import { PlaceOrderForm } from "./components/PlaceOrderForm";
import { PositionsTable } from "./components/PositionsTable";
import { OrdersTable } from "./components/OrdersTable";
import { MultiLegAlgoPanel } from "./components/MultiLegAlgoPanel";
import { ApiClient, getErrorMessage } from "./apiClient";
import "./styles.css";

function App() {
  const [hasSession, setHasSession] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [positions, setPositions] = useState([]);
  const [orders, setOrders] = useState([]);
  const [activeTab, setActiveTab] = useState("trade");
  const [banner, setBanner] = useState({ text: "", type: "success" });

  const showBanner = (text, type = "success", duration = 3500) => {
    setBanner({ text, type });
    setTimeout(() => setBanner({ text: "", type: "success" }), duration);
  };

  const refreshSession = async () => {
    try {
      const s = await ApiClient.getSession();
      setHasSession(!!s.hasSession);
    } catch (err) {
      setHasSession(false);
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
    if (hasSession) refreshData().catch(() => {});
  }, [hasSession]);

  const openPositionsCount = positions.filter(p => {
    const buyQty = parseInt(p.cfBuyQty || 0) + parseInt(p.flBuyQty || 0);
    const sellQty = parseInt(p.cfSellQty || 0) + parseInt(p.flSellQty || 0);
    return (buyQty - sellQty) !== 0;
  }).length;

  return (
    <div className="app-container">
      
      {/* COMPACT MOBILE APP HEADER */}
      <header className="app-header">
        <div className="logo">
          <div className="logo-badge">
            <span className="material-symbols-outlined" style={{ fontSize: '18px', color: '#fbbf24' }}>bolt</span>
          </div>
          <h1>
            Trading Terminal
            <span className="version-tag">v2.4 PRO</span>
          </h1>
        </div>

        <div className="header-actions">
          {hasSession && (
            <button 
              className="header-refresh-btn" 
              onClick={refreshData} 
              disabled={loadingData}
              title="Refresh Telemetry"
            >
              <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>sync</span>
              <span>{loadingData ? "Sync..." : "Sync"}</span>
            </button>
          )}

          {hasSession ? (
            <>
              <div className="status-badge online">
                <span className="pulse-dot" />
                <span>LIVE</span>
              </div>
              <button className="logout-btn" onClick={handleLogout} title="Logout">
                <span className="material-symbols-outlined" style={{ fontSize: '15px' }}>logout</span>
              </button>
            </>
          ) : (
            <div className="status-badge offline">
              <span className="pulse-dot" />
              <span>OFFLINE</span>
            </div>
          )}
        </div>
      </header>

      {/* MAIN VIEWPORT */}
      <main className="main-content container">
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
            <span>Positions {openPositionsCount > 0 ? `(${openPositionsCount})` : ''}</span>
          </button>

          <button
            className={`nav-item ${activeTab === "orders" ? "active" : ""}`}
            onClick={() => setActiveTab("orders")}
          >
            <span className="material-symbols-outlined">receipt_long</span>
            <span>Orders {orders.length > 0 ? `(${orders.length})` : ''}</span>
          </button>
        </nav>
      )}

    </div>
  );
}

export default App;
