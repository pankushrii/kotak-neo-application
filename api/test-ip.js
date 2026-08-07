// api/test-ip.js
const axios = require("axios");

export default async function handler(req, res) {
  try {
    console.log("──────────────────────────────────────────────────");
    console.log("🚀 [Test IP] Triggering proxy validation request...");
    
    // This outbound request automatically triggers the proxy agent rules defined in kotakClient
    const response = await axios.get("https://ipify.org");
    
    console.log("📥 [Test IP] Response payload from ipify:", response.data);
    console.log("✅ [Test IP] Detected Public IP Address:", response.data.ip);
    console.log("──────────────────────────────────────────────────");

    return res.status(200).json({
      success: true,
      message: "Check your Vercel Serverless Function logs to confirm the output.",
      detected_ip: response.data.ip,
      expected_static_ip: "140.245.254.194"
    });
  } catch (error) {
    console.error("❌ [Test IP] Proxy Connection Failed:", error.message);
    return res.status(500).json({ 
      success: false, 
      error: error.message 
    });
  }
}
