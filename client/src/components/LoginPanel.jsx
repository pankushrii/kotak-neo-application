import React, { useEffect, useState } from "react";
import { ApiClient } from "../apiClient";

export function LoginPanel({ onLoggedIn, onLoggedOut }) {
  const [mobile, setMobile] = useState("");
  const [mpin, setMpin] = useState("");
  const [totp, setTotp] = useState("");
  
  const [loading, setLoading] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [error, setError] = useState("");

  const refresh = async () => {
    try {
      const s = await ApiClient.getSession();
      setHasSession(!!s.hasSession);
    } catch (err) {
      setHasSession(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const login = async (e) => {
    if (e) e.preventDefault();
    setLoading(true);
    setError("");
    try {
      await ApiClient.login({ mobile, mpin, totp });
      await refresh();
      if (onLoggedIn) onLoggedIn();
    } catch (e) {
      setError(e?.response?.data?.error || e.message || "Login failed");
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    setLoading(true);
    setError("");
    try {
      await ApiClient.logout();
      await refresh();
      if (onLoggedOut) onLoggedOut();
    } catch (e) {
      setError(e?.response?.data?.error || e.message || "Logout failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-wrapper">
      <div className="card login-card">
        <div className="card-head" style={{ borderBottom: '1px solid #1e293b', paddingBottom: '16px', marginBottom: '24px' }}>
          <h2>Kotak Neo Secure Login</h2>
          <p style={{ color: '#94a3b8', fontSize: '0.9rem', marginTop: '4px', fontWeight: '400' }}>
            Authenticate to access your trading dashboard
          </p>
        </div>

        {!hasSession ? (
          <form onSubmit={login} className="form-grid" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div className="form-row">
              <label>Mobile Number (or PAN)</label>
              <input
                type="text"
                required
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
                placeholder="+91"
                autoComplete="off"
                className="large-input"
              />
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
              <button type="submit" className="buy large-btn" disabled={loading || !mobile || !mpin || !totp}>
                {loading ? "Authenticating..." : "LOGIN TO TERMINAL"}
              </button>
            </div>
          </form>
        ) : (
          <div style={{ marginTop: '20px', textAlign: 'center' }}>
            <p className="session-ok" style={{ color: '#10b981', fontWeight: '600', marginBottom: '24px', fontSize: '1.1rem' }}>
              ✅ Active Session Detected
            </p>
            <div className="btn-row">
              <button className="sell large-btn" onClick={logout} disabled={loading}>
                {loading ? "Logging out..." : "Terminate Session"}
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="message error" style={{ marginTop: '20px', textAlign: 'center' }}>
            ⚠️ {error}
          </div>
        )}
      </div>
    </div>
  );
}
