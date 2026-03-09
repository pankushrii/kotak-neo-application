import React, { useEffect, useMemo, useState } from "react";
import { LoginPanel } from "./components/LoginPanel";
import { PlaceOrderForm } from "./components/PlaceOrderForm";
import { PositionsTable } from "./components/PositionsTable";
import { OrdersTable } from "./components/OrdersTable";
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

  // Global Logout Handler
  const handleLogout = async () => {
    try {
      await ApiClient.logout();
      setHasSession(false);
    } catch (err) {
      console.error("Logout failed", err);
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
      
      {/* --- MODERN STICKY HEADER --- */}
      <header className="app-header">
        <div className="logo">
          <span className="logo-icon">⚡</span>
          <h1>Neo Terminal</h1>
        </div>

        <div className="header-actions">
          {hasSession &&
