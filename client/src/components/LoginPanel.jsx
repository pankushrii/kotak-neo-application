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
      setAccounts(data || []);
      if (data && data.length > 0) setSelectedAccountId(data[0].id);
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

  const selectedAccount = accounts.find(a => a.id === selectedAccountId);

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: '75vh',
      padding: '16px'
    }}>
      <div className="card" style={{
        width: '100%',
        maxWidth: '480px',
        padding: '28px',
        background: '#0d1322',
        border: '1px solid rgba(255, 255, 255, 0.08)',
        borderRadius: '12px',
        boxShadow: '0 20px 40px rgba(0,0,0,0.6)'
      }}>
        {/* Header */}
        <div style={{
          borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
          paddingBottom: '16px',
          marginBottom: '20px'
        }}>
          <h2 style={{ fontSize: '1.3rem', color: '#ffffff', margin: 0 }}>Kotak Neo Secure Login</h2>
          <p style={{ color: '#94a3b8', fontSize: '0.85rem', marginTop: '4px' }}>
            Select an account profile to continue
          </p>
        </div>

        <form onSubmit={login} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          
          {/* ACCOUNT SELECTOR CARDS */}
          <div style={{ display: 'flex', gap: '12px' }}>
            {accounts.map(acc => {
              const isActive = selectedAccountId === acc.id;
              return (
                <div 
                  key={acc.id} 
                  onClick={() => setSelectedAccountId(acc.id)}
                  style={{
                    flex: 1,
                    position: 'relative',
                    background: isActive ? 'rgba(59, 130, 246, 0.15)' : '#141c2e',
                    border: isActive ? '2px solid #3b82f6' : '1px solid rgba(255, 255, 255, 0.08)',
                    borderRadius: '8px',
                    padding: '12px',
                    cursor: 'pointer',
                    textAlign: 'center',
                    transition: 'all 0.2s ease'
                  }}
                >
                  <div style={{ fontSize: '1.1rem', fontWeight: 'bold', color: '#f8fafc' }}>{acc.ucc}</div>
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: '2px' }}>{acc.maskedMobile}</div>
                  {isActive && (
                    <div style={{
                      position: 'absolute', top: '8px', right: '8px',
                      width: '6px', height: '6px', backgroundColor: '#3b82f6',
                      borderRadius: '50%', boxShadow: '0 0 6px #3b82f6'
                    }} />
                  )}
                </div>
              );
            })}
          </div>

          {/* MPIN Input */}
          <div className="form-row">
            <label style={{ color: '#94a3b8', fontSize: '0.8rem', fontWeight: '600' }}>MPIN</label>
            <input
              type="password"
              required
              value={mpin}
              onChange={(e) => setMpin(e.target.value)}
              placeholder="••••••"
              maxLength="6"
              style={{
                padding: '12px',
                fontSize: '1.1rem',
                background: '#141c2e',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                color: '#fff',
                borderRadius: '8px',
                letterSpacing: '2px'
              }}
            />
          </div>

          {/* TOTP Input */}
          <div className="form-row">
            <label style={{ color: '#94a3b8', fontSize: '0.8rem', fontWeight: '600' }}>TOTP (Authenticator App)</label>
            <input
              type="text"
              required
              value={totp}
              onChange={(e) => setTotp(e.target.value)}
              placeholder="123456"
              maxLength="6"
              style={{
                padding: '12px',
                fontSize: '1.1rem',
                background: '#141c2e',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                color: '#fff',
                borderRadius: '8px',
                letterSpacing: '4px',
                fontWeight: 'bold'
              }}
            />
          </div>

          {/* LOGIN BUTTON */}
          <button 
            type="submit" 
            disabled={loading || !selectedAccountId || !mpin || !totp}
            style={{
              marginTop: '8px',
              padding: '14px',
              fontSize: '1rem',
              fontWeight: 'bold',
              color: '#ffffff',
              background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
              border: 'none',
              borderRadius: '8px',
              cursor: loading ? 'not-allowed' : 'pointer',
              boxShadow: '0 4px 14px rgba(16, 185, 129, 0.3)',
              opacity: (loading || !selectedAccountId || !mpin || !totp) ? 0.6 : 1
            }}
          >
            {loading ? "Authenticating..." : `LOGIN TO ${selectedAccount?.ucc || 'TERMINAL'}`}
          </button>
        </form>

        {error && (
          <div style={{
            marginTop: '16px',
            padding: '10px 12px',
            background: 'rgba(239, 68, 68, 0.15)',
            color: '#ef4444',
            borderRadius: '6px',
            fontSize: '0.85rem',
            textAlign: 'center'
          }}>
            ⚠️ {error}
          </div>
        )}
      </div>
    </div>
  );
}
