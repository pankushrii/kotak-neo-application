import React, { useEffect, useState } from "react";
import { ApiClient } from "../apiClient";

export function LoginPanel({ onLoggedIn }) {
  const [accounts, setAccounts] = useState([]);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  
  const [mpin, setMpin] = useState("");
  const [totp, setTotp] = useState("");
  
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Fetch configured accounts on load
  useEffect(() => {
    ApiClient.getAccounts().then(data => {
      setAccounts(data);
      if (data.length > 0) setSelectedAccountId(data[0].id); // Auto-select first account
    }).catch(() => setError("Failed to load account configurations."));
  }, []);

  const login = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      await ApiClient.login({ accountId: selectedAccountId, mpin, totp });
      if (onLoggedIn) onLoggedIn();
    } catch (e) {
      setError(e?.response?.data?.error || e.message || "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-wrapper">
      <div className="card login-card">
        <div className="card-head" style={{ borderBottom: '1px solid #1e293b', paddingBottom: '16px', marginBottom: '24px' }}>
          <h2>Kotak Neo Secure Login</h2>
          <p style={{ color: '#94a3b8', fontSize: '0.9rem', marginTop: '4px' }}>
            Select an account profile to continue
          </p>
        </div>

        <form onSubmit={login} className="form-grid" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          
          {/* --- THE ACCOUNT SELECTOR UI --- */}
          <div className="account-selector">
            {accounts.map(acc => (
              <div 
                key={acc.id} 
                className={`account-card ${selectedAccountId === acc.id ? 'active' : ''}`}
                onClick={() => setSelectedAccountId(acc.id)}
              >
                <div className="account-ucc">{acc.ucc}</div>
                <div className="account-mobile">{acc.maskedMobile}</div>
                {selectedAccountId === acc.id && <div className="active-dot"></div>}
              </div>
            ))}
          </div>

          <div className="form-row">
            <label>MPIN</label>
            <input
              type="password"
              required
              value={mpin}
              onChange={(e) => setMpin(e.target.value)}
              placeholder="••••••"
              maxLength="6"
              className="large-input"
            />
          </div>

          <div className="form-row">
            <label>TOTP (Authenticator App)</label>
            <input
              type="text"
              required
              value={totp}
              onChange={(e) => setTotp(e.target.value)}
              placeholder="123456"
              maxLength="6"
              className="large-input totp-input"
            />
          </div>

          <div className="btn-row" style={{ marginTop: '12px' }}>
            <button type="submit" className="buy large-btn" disabled={loading || !selectedAccountId || !mpin || !totp}>
              {loading ? "Authenticating..." : `LOGIN TO ${accounts.find(a => a.id === selectedAccountId)?.ucc || 'TERMINAL'}`}
            </button>
          </div>
        </form>

        {error && (
          <div className="message error" style={{ marginTop: '20px', textAlign: 'center' }}>
            ⚠️ {error}
          </div>
        )}
      </div>
    </div>
  );
}
