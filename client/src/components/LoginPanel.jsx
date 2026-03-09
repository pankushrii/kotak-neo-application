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
      // Pass all credentials as an object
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
    <div className="card" style={{ maxWidth: '450px', margin: '40px auto' }}>
      <div className="card-head" style={{ borderBottom: 'none', paddingBottom: '0' }}>
        <h2>Kotak Neo Secure Login</h2>
      </div>

      {!hasSession ? (
        <form onSubmit={login} className="form-grid" style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginTop: '16px' }}>
          <div className="form-row">
            <label>Mobile Number</label>
            <input
              type="text"
              required
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              placeholder="Registered Mobile Number"
              autoComplete="off"
            />
          </div>

          <div className="form-row">
            <label>MPIN</label>
            <input
              type="password"
              required
              value={mpin}
              onChange={(e) => setMpin(e.target.value)}
              placeholder="6-digit MPIN"
              maxLength="6"
            />
          </div>

          <div className="form-row">
            <label>TOTP</label>
            <input
              type="text"
              required
              value={totp}
              onChange={(e) => setTotp(e.target.value)}
              placeholder="123456"
              maxLength="6"
              style={{ letterSpacing: '2px', fontWeight: 'bold' }}
            />
          </div>

          <div className="btn-row" style={{ marginTop: '8px' }}>
            <button type="submit" className="buy" disabled={loading || !mobile || !mpin || !totp}>
              {loading ? "Authenticating..." : "Login"}
            </button>
          </div>
        </form>
      ) : (
        <div style={{ marginTop: '20px' }}>
          <p className="session-ok" style={{ color: '#10b981', fontWeight: '600', marginBottom: '16px' }}>
            ✅ Session is active.
          </p>
          <div className="btn-row">
            <button className="sell" onClick={logout} disabled={loading}>
              {loading ? "Logging out..." : "Logout"}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="message error" style={{ marginTop: '16px' }}>
          ⚠️ {error}
        </div>
      )}
    </div>
  );
}
