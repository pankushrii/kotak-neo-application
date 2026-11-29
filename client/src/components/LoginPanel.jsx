import React, { useEffect, useState } from "react";
import { ApiClient } from "../apiClient";

export function LoginPanel({ onLoggedIn }) {
  const [accounts, setAccounts] = useState([]);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  
  const [mpin, setMpin] = useState("");
  const [totp, setTotp] = useState("");
  
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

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
        maxWidth: '460px',
        padding: '28px',
        background: '#0d1424',
        border: '1px solid rgba(255, 255, 255, 0.08)',
        borderRadius: '16px',
        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.7), 0 0 30px rgba(59, 130, 246, 0.08)',
        position: 'relative'
      }}>
        {/* Ambient Top Glow */}
        <div style={{
          position: 'absolute',
          top: '-40px',
          right: '-40px',
          width: '140px',
          height: '140px',
          background: 'radial-gradient(circle, rgba(59, 130, 246, 0.15) 0%, transparent 70%)',
          pointerEvents: 'none'
        }} />

        {/* Security Subheader */}
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '16px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#60a5fa', fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
            <span className="material-symbols-outlined" style={{ fontSize: '18px', color: '#60a5fa' }}>lock</span>
            <span>AUTH GATEWAY</span>
          </div>
          <span style={{
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: '0.68rem',
            padding: '2px 8px',
            borderRadius: '4px',
            background: 'rgba(16, 185, 129, 0.1)',
            border: '1px solid rgba(16, 185, 129, 0.25)',
            color: '#34d399',
            fontWeight: 600
          }}>
            TLS 1.3 SECURED
          </span>
        </div>

        {/* Main Title */}
        <div style={{ marginBottom: '22px' }}>
          <h2 style={{ fontSize: '1.35rem', fontWeight: 800, color: '#ffffff', letterSpacing: '-0.02em', margin: 0 }}>
            Kotak Neo Secure Login
          </h2>
          <p style={{ color: '#94a3b8', fontSize: '0.82rem', marginTop: '4px' }}>
            Select an account profile to continue execution workspace
          </p>
        </div>

        <form onSubmit={login} style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
          
          {/* Account Profile Selector */}
          <div>
            <label style={{ display: 'block', marginBottom: '8px', fontSize: '0.72rem', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Active Account Profile
            </label>
            <div style={{ display: 'flex', gap: '10px' }}>
              {accounts.map(acc => {
                const isActive = selectedAccountId === acc.id;
                return (
                  <div 
                    key={acc.id} 
                    onClick={() => setSelectedAccountId(acc.id)}
                    style={{
                      flex: 1,
                      position: 'relative',
                      background: isActive ? 'linear-gradient(135deg, rgba(59, 130, 246, 0.16) 0%, rgba(37, 99, 235, 0.08) 100%)' : '#121a2c',
                      border: isActive ? '2px solid #3b82f6' : '1px solid rgba(255, 255, 255, 0.08)',
                      borderRadius: '10px',
                      padding: '12px 14px',
                      cursor: 'pointer',
                      transition: 'all 0.2s ease',
                      boxShadow: isActive ? '0 0 16px rgba(59, 130, 246, 0.2)' : 'none'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                      <span style={{ fontSize: '1.05rem', fontWeight: 800, color: '#f8fafc', fontFamily: 'JetBrains Mono, monospace' }}>
                        {acc.ucc}
                      </span>
                      {isActive ? (
                        <span style={{
                          width: '18px', height: '18px',
                          borderRadius: '50%', background: '#3b82f6',
                          color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
                          fontSize: '12px', fontWeight: 'bold'
                        }}>✓</span>
                      ) : (
                        <span style={{ width: '18px', height: '18px', borderRadius: '50%', border: '1px solid rgba(255,255,255,0.15)' }} />
                      )}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: '#94a3b8', fontFamily: 'JetBrains Mono, monospace' }}>
                      {acc.maskedMobile}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px', marginTop: '6px' }}>
                      <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10b981' }} />
                      <span style={{ fontSize: '0.68rem', color: '#64748b' }}>Primary · Eq & F&O</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* MPIN Input */}
          <div className="form-row">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label>MPIN (6 DIGITS)</label>
              <span style={{ fontSize: '0.7rem', color: '#64748b' }}>Account PIN</span>
            </div>
            <input
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="current-password"
              required
              value={mpin}
              onChange={(e) => setMpin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="••••••"
              maxLength="6"
              style={{
                padding: '12px 14px',
                fontSize: '1.1rem',
                letterSpacing: '6px',
                fontFamily: 'JetBrains Mono, monospace',
                borderRadius: '8px'
              }}
            />
          </div>

          {/* TOTP Input */}
          <div className="form-row">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label>TOTP (AUTHENTICATOR APP)</label>
              <span style={{ fontSize: '0.7rem', color: '#64748b' }}>Time-based OTP</span>
            </div>
            <input
              type="tel"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              required
              value={totp}
              onChange={(e) => setTotp(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="123456"
              maxLength="6"
              style={{
                padding: '12px 14px',
                fontSize: '1.1rem',
                letterSpacing: '6px',
                fontWeight: 700,
                fontFamily: 'JetBrains Mono, monospace',
                borderRadius: '8px'
              }}
            />
          </div>

          {/* Login Button */}
          <button 
            type="submit" 
            disabled={loading || !selectedAccountId || !mpin || !totp}
            style={{
              marginTop: '6px',
              padding: '14px',
              fontSize: '0.95rem',
              fontWeight: 800,
              color: '#ffffff',
              background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
              border: 'none',
              borderRadius: '10px',
              cursor: (loading || !selectedAccountId || !mpin || !totp) ? 'not-allowed' : 'pointer',
              boxShadow: (loading || !selectedAccountId || !mpin || !totp) ? 'none' : '0 6px 20px -3px rgba(16, 185, 129, 0.4)',
              opacity: (loading || !selectedAccountId || !mpin || !totp) ? 0.5 : 1,
              transition: 'all 0.2s ease',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              letterSpacing: '0.04em'
            }}
          >
            {loading ? (
              <>
                <span className="pulse-dot" style={{ width: '8px', height: '8px' }} />
                <span>AUTHENTICATING TELEMETRY...</span>
              </>
            ) : (
              <>
                <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>key</span>
                <span>LOGIN TO {selectedAccount?.ucc || 'TERMINAL'}</span>
              </>
            )}
          </button>
        </form>

        {error && (
          <div style={{
            marginTop: '16px',
            padding: '10px 14px',
            background: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            color: '#f87171',
            borderRadius: '8px',
            fontSize: '0.82rem',
            textAlign: 'center',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '6px'
          }}>
            <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>error</span>
            <span>{error}</span>
          </div>
        )}
      </div>
    </div>
  );
}
