// Points the Telegram bot at the deployed app.
// Run: npm run webhook -- https://your-app.vercel.app   (reads .env.local)
export {};

const token = process.env.TELEGRAM_BOT_TOKEN;
const base = (process.argv[2] || process.env.APP_URL || "").replace(/\/$/, "");
if (!token || !base) {
  console.error("Usage: npm run webhook -- https://your-app.vercel.app  (TELEGRAM_BOT_TOKEN must be set)");
  process.exit(1);
}

const call = async (method: string, body?: unknown) => {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
};

console.log(
  await call("setWebhook", {
    url: `${base}/api/telegram`,
    secret_token: process.env.TELEGRAM_WEBHOOK_SECRET || undefined,
    allowed_updates: ["message"],
    drop_pending_updates: true,
  }),
);
const info = await call("getWebhookInfo");
console.log({ url: info.result?.url, pending: info.result?.pending_update_count, last_error: info.result?.last_error_message });
