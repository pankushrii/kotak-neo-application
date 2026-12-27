// api/alertService.js
const fs = require("fs");
const path = require("path");
const { directClient } = require("./httpClient");

const ALERTS_DISK_PATH = path.join("/tmp", "kotak_alerts_store.json");

let store = {
  alerts: [],
  ntfyTopic: "",
};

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

async function sendNtfyPush({ topic, title, message, priority = "urgent" }) {
  const cleanTopic = String(topic || store.ntfyTopic || "").trim();
  if (!cleanTopic) return { sent: false, reason: "No ntfy topic configured" };

  try {
    await directClient.post(`https://ntfy.sh/${encodeURIComponent(cleanTopic)}`, message, {
      headers: {
        Title: title || "Kotak Neo Alert",
        Priority: priority,
        Tags: "rotating_light,chart_with_upwards_trend",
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

function checkCondition(alert, ltp) {
  if (alert.condition === "ABOVE") {
    return ltp >= Number(alert.targetPrice);
  }
  if (alert.condition === "BELOW") {
    return ltp <= Number(alert.targetPrice);
  }
  if (alert.condition === "RANGE") {
    const base = Number(alert.basePrice);
    const pts = Number(alert.rangePoints);
    if (!base || !pts) return false;
    return ltp >= base + pts || ltp <= base - pts;
  }
  return false;
}

function formatAlertMessage(alert, ltp) {
  if (alert.condition === "RANGE") {
    const base = Number(alert.basePrice);
    const diff = ltp - base;
    const dir = diff >= 0 ? `+${diff.toFixed(1)}` : diff.toFixed(1);
    return `${alert.symbol} moved ±${alert.rangePoints} pts (${dir} from ${base.toLocaleString("en-IN")} → LTP ₹${ltp.toLocaleString("en-IN")})${alert.note ? ` — ${alert.note}` : ""}`;
  }
  const dir = alert.condition === "ABOVE" ? "crossed above" : "dropped below";
  return `${alert.symbol} ${dir} ${Number(alert.targetPrice).toLocaleString("en-IN")} (LTP: ₹${ltp.toLocaleString("en-IN")})${alert.note ? ` — ${alert.note}` : ""}`;
}

function evaluateAlertsAgainstTicker(ticker) {
  if (!ticker || store.alerts.length === 0) return [];
  const triggered = [];
  const now = Date.now();

  store.alerts = store.alerts.map((alert) => {
    const quote = ticker[alert.symbol];
    const ltp = quote?.ltp ? Number(quote.ltp) : 0;

    // If already triggered & unacknowledged -> keep ringing every 15s on ntfy until acknowledged
    if (alert.ringing && !alert.acknowledged) {
      if (store.ntfyTopic && (!alert.lastNtfyAt || now - alert.lastNtfyAt >= 15000)) {
        const msg = formatAlertMessage(alert, ltp || alert.triggeredPrice);
        sendNtfyPush({
          topic: store.ntfyTopic,
          title: `🚨 ACK REQUIRED: ${alert.symbol} Alert`,
          message: msg,
        }).catch(() => {});
        return { ...alert, lastNtfyAt: now };
      }
      return alert;
    }

    if (!alert.active || !ltp) return alert;
    if (!checkCondition(alert, ltp)) return alert;

    // Cooldown for repeating alerts after ack
    if (alert.repeat && alert.lastTriggeredAt && now - alert.lastTriggeredAt < 60000) {
      return alert;
    }

    const msg = formatAlertMessage(alert, ltp);
    const event = {
      ...alert,
      triggeredPrice: ltp,
      triggeredAt: new Date(now).toISOString(),
    };
    triggered.push(event);

    if (store.ntfyTopic) {
      sendNtfyPush({
        topic: store.ntfyTopic,
        title: `🚨 ${alert.symbol} Alert Triggered`,
        message: msg,
      }).catch(() => {});
    }

    return {
      ...alert,
      active: false,
      ringing: true,
      acknowledged: false,
      lastTriggeredAt: now,
      lastNtfyAt: now,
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
