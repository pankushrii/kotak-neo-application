import React, { useEffect, useState } from "react";

export function usePwaInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIos, setIsIos] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;
    setIsInstalled(standalone);

    const ua = window.navigator.userAgent || "";
    setIsIos(/iPad|iPhone|iPod/.test(ua) && !window.MSStream);

    const handleBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleInstalled);
    };
  }, []);

  const promptInstall = async () => {
    if (!deferredPrompt) return false;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    setDeferredPrompt(null);
    return outcome === "accepted";
  };

  return { canInstall: !!deferredPrompt, isInstalled, isIos, promptInstall };
}

export function InstallAppModal({ isOpen, onClose, isIos, canInstall, onInstall }) {
  if (!isOpen) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.75)",
        backdropFilter: "blur(4px)",
        zIndex: 2100,
        display: "flex",
        flexDirection: "column",
        justifyContent: "flex-end",
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: "#0d1424",
          borderTop: "1px solid rgba(255,255,255,0.12)",
          borderTopLeftRadius: "20px",
          borderTopRightRadius: "20px",
          padding: "20px",
          paddingBottom: "max(26px, env(safe-area-inset-bottom))",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            width: "40px",
            height: "4px",
            background: "rgba(255,255,255,0.2)",
            borderRadius: "2px",
            margin: "0 auto 14px",
          }}
        />

        <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "14px" }}>
          <img
            src="/pwa-192x192.png"
            alt="Neo Trader"
            style={{ width: "44px", height: "44px", borderRadius: "10px", border: "1px solid rgba(59,130,246,0.4)" }}
          />
          <div style={{ flex: 1 }}>
            <h3 style={{ fontSize: "1.05rem", fontWeight: 800, color: "#fff", margin: 0 }}>
              Install Neo Trader App
            </h3>
            <p style={{ fontSize: "0.78rem", color: "#94a3b8", marginTop: "2px" }}>
              Open full-screen from your phone home screen
            </p>
          </div>
          <button
            onClick={onClose}
            style={{ background: "none", border: "none", color: "#94a3b8", fontSize: "20px" }}
          >
            ✕
          </button>
        </div>

        {canInstall ? (
          <button
            onClick={async () => {
              await onInstall();
              onClose();
            }}
            style={{
              width: "100%",
              padding: "14px",
              background: "linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)",
              color: "#fff",
              border: "none",
              borderRadius: "12px",
              fontWeight: 800,
              fontSize: "0.95rem",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
            }}
          >
            <span className="material-symbols-outlined" style={{ fontSize: "20px" }}>download</span>
            <span>INSTALL NEO TRADER</span>
          </button>
        ) : isIos ? (
          <div
            style={{
              background: "#111a2e",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: "12px",
              padding: "14px",
              fontSize: "0.84rem",
              color: "#cbd5e1",
              lineHeight: 1.6,
            }}
          >
            <div>1. Tap the <strong>Share</strong> icon (<span className="material-symbols-outlined" style={{ fontSize: "16px", color: "#60a5fa" }}>ios_share</span>) in Safari&apos;s bottom bar.</div>
            <div>2. Scroll down and tap <strong>&ldquo;Add to Home Screen&rdquo;</strong>.</div>
            <div>3. Tap <strong>Add</strong> in the top-right corner.</div>
          </div>
        ) : (
          <div
            style={{
              background: "#111a2e",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: "12px",
              padding: "14px",
              fontSize: "0.84rem",
              color: "#cbd5e1",
              lineHeight: 1.6,
            }}
          >
            <div>1. Open browser menu (<strong>⋮</strong> in Chrome).</div>
            <div>2. Tap <strong>&ldquo;Install app&rdquo;</strong> or <strong>&ldquo;Add to Home screen&rdquo;</strong>.</div>
            <div style={{ fontSize: "0.74rem", color: "#64748b", marginTop: "6px" }}>
              Tip: On local HTTP IPs, Chrome uses &ldquo;Add to Home screen&rdquo;; on HTTPS (Vercel) it shows native 1-tap &ldquo;Install app&rdquo;.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
