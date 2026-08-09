import React, { useEffect, useState } from "react";
import { LoginPanel } from "./components/LoginPanel";
import { PlaceOrderForm } from "./components/PlaceOrderForm";
import { PositionsTable } from "./components/PositionsTable";
import { OrdersTable } from "./components/OrdersTable";
import { StrangleAlgoPanel } from "./components/MultiLegAlgoPanel"; // 👈 IMPORT ALGO PANEL
import { ApiClient } from "./apiClient";
import "./styles.css";

function App() {
  const [hasSession, setHasSession] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [positions, setPositions] = useState([]);
  const [orders, setOrders] = useState([]);
  const [activeTab, setActiveTab] = useState("trade");
  const [banner, setBanner] = useState("");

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
      setBanner("Failed to refresh Orders/Positions. Check API connectivity.");
      setTimeout(() => setBanner(""), 4000);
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

  return (
    <div className="app-container">
      
      {/* HEADER */}
      <header className="app-header">
        <div className="logo">
          <span className="logo-icon">⚡</span>
          <h1>Trading Terminal</h1>
        </div>

        <div className="header-actions">
          {hasSession && (
            <button 
              className="header-refresh-btn" 
              onClick={refreshData} 
              disabled={loadingData}
            >
              {loadingData ? "↻ Syncing..." : "↻ Refresh Data"}
            </button>
          )}

          {hasSession ? (
            <>
              <span className="status-badge online">● LIVE</span>
              <button className="logout-btn" onClick={handleLogout}>
                Logout
              </button>
            </>
          ) : (
            <span className="status-badge offline">○ OFFLINE</span>
          )}
        </div>
      </header>

      {/* MAIN CONTENT */}
      <main className="main-content container">
        {banner && <div className="message success" style={{ marginBottom: '16px' }}>{banner}</div>}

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
            <div className="nav-tabs">
              <button
                className={`nav-btn ${activeTab === "trade" ? "active" : ""}`}
                onClick={() => setActiveTab("trade")}
              >
                Trade
              </button>
              <button
                className={`nav-btn ${activeTab === "algo" ? "active" : ""}`}
                onClick={() => setActiveTab("algo")}
              >
                ⚡ Algo
              </button>
              <button
                className={`nav-btn ${activeTab === "positions" ? "active" : ""}`}
                onClick={() => setActiveTab("positions")}
              >
                Positions
              </button>
              <button
                className={`nav-btn ${activeTab === "orders" ? "active" : ""}`}
                onClick={() => setActiveTab("orders")}
              >
                Orders
              </button>
            </div>

            {/* TAB CONTENTS */}
            {activeTab === "trade" && (
              <PlaceOrderForm
                onOrderPlaced={() => {
                  setBanner("Order request sent. Refreshing…");
                  setTimeout(() => setBanner(""), 2500);
                  refreshData();
                }}
              />
            )}

            {activeTab === "algo" && (
              <MultiLegAlgoPanel
                onOrderExecuted={() => {
                  setBanner("Strangle executed via Algo. Refreshing positions...");
                  setTimeout(() => setBanner(""), 3000);
                  refreshData();
                }}
              />
            )}

            {activeTab === "positions" && (
              <PositionsTable positions={positions} loading={loadingData} />
            )}

            {activeTab === "orders" && (
              <OrdersTable orders={orders} loading={loadingData} />
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default App;
