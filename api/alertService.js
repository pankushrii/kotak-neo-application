// api/alertService.js
const fs = require("fs");
const path = require("path");
const { directClient } = require("./httpClient");

const ALERTS_DISK_PATH = path.join("/tmp", "kotak_alerts_store.json");

let store = {
  alerts: [],
  ntfyTopic: "",
};

// Load persisted alerts on startup
try {
  if (fs.existsSync(ALERTS_DISK_PATH)) {
    const raw = JSON.parse(fs.readFileSync(ALERTS_DISK_PATH, "utf8"));
    if (raw && Array.isArray(raw.alerts)) {
      store = { alerts: raw.alerts, ntfyTopic: raw.ntfyTopic || "" };
    }
  }
} catch (e) {
  console.warn("⚠️ Could not load alerts disk store:", e.message);
}

function persist() {
  try {
    fs.writeFileSync(ALERTS_DISK_PATH, JSON.stringify(store));
  } catch {
    // ignore on read-only serverless fs
  }
}

async function sendNtfyPush({ topic, title, message, priority = "high" }) {
  const cleanTopic = String(topic || store.ntfyTopic || "").trim();
  if (!cleanTopic) return { sent: false, reason: "No ntfy topic configured" };

  try {
    await directClient.post(`https://ntfy.sh/${encodeURIComponent(cleanTopic)}`, message, {
      headers: {
        Title: title || "Kotak Neo Alert",
        Priority: priority,
        Tags: "chart_with_upwards_trend,bell",
      },
      timeout: 5000,
    });
    return { sent: true };
  } catch (err) {
    console.warn("⚠️ [ntfy push failed]:", err.message);
    return { sent: false, reason: err.message };
  }
}

function getAlertsState() {
  return store;
}

function syncAlertsState({ alerts, ntfyTopic }) {
  if (Array.isArray(alerts)) {
    store.alerts = alerts;
  }
  if (typeof ntfyTopic === "string") {
    store.ntfyTopic = ntfyTopic.trim();
  }
  persist();
  return store;
}

function evaluateAlertsAgainstTicker(ticker) {
  if (!ticker || store.alerts.length === 0) return [];
  const triggered = [];
  const now = Date.now();

  store.alerts = store.alerts.map((alert) => {
    if (!alert.active) return alert;
    const quote = ticker[alert.symbol];
    if (!quote || !quote.ltp) return alert;

    const ltp = Number(quote.ltp);
    const target = Number(alert.targetPrice);
    let hit = false;

    if (alert.condition === "ABOVE" && ltp >= target) hit = true;
    if (alert.condition === "BELOW" && ltp <= target) hit = true;

    if (!hit) return alert;

    // Cooldown check for repeating alerts (60s)
    if (alert.repeat && alert.lastTriggeredAt && now - alert.lastTriggeredAt < 60000) {
      return alert;
    }

    const event = {
      ...alert,
      triggeredPrice: ltp,
      triggeredAt: new Date(now).toISOString(),
    };
    triggered.push(event);

    if (store.ntfyTopic) {
      const dir = alert.condition === "ABOVE" ? "crossed above" : "dropped below";
      sendNtfyPush({
        topic: store.ntfyTopic,
        title: `${alert.symbol} Alert Triggered`,
        message: `${alert.symbol} ${dir} ${target} (LTP: ₹${ltp.toLocaleString("en-IN")})${alert.note ? ` — ${alert.note}` : ""}`,
      }).catch(() => {});
    }

    return {
      ...alert,
      active: alert.repeat ? true : false,
      lastTriggeredAt: now,
      triggeredPrice: ltp,
      triggeredAt: event.triggeredAt,
    };
  });

  if (triggered.length > 0) persist();
  return triggered;
}

module.exports = {
  getAlertsState,
  syncAlertsState,
  evaluateAlertsAgainstTicker,
  sendNtfyPush,
};
