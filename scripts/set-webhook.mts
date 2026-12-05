// Points the Telegram bot at the deployed app and sets its commands and menu button.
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
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
  }),
);

// Command list and the menu button that opens the report form as a Mini App.
console.log(
  await call("setMyCommands", {
    commands: [
      { command: "start", description: "Menu and how it works" },
      { command: "summary", description: "Flood summary from satellite" },
      { command: "my", description: "My reports and their status" },
      { command: "help", description: "Help" },
    ],
  }),
);
console.log(
  await call("setChatMenuButton", {
    menu_button: { type: "web_app", text: "Report", web_app: { url: `${base}/report` } },
  }),
);

// Profile texts: shown before the first message and on the bot's profile page.
console.log(await call("setMyName", { name: "SOS Flood Map" }));
console.log(
  await call("setMyShortDescription", {
    short_description: "Report flooding with a photo and a location. Every report is checked against a Sentinel-1 flood map.",
  }),
);
console.log(
  await call("setMyDescription", {
    description:
      "Flooding near you? Send a photo and your location. An AI model rates the urgency, the report is checked against a satellite flood map and appears on the dispatchers' live map in seconds. You get a message when help is on the way.\n\nYou can also send any location to see what the Sentinel-1 radar map shows there.",
  }),
);

// Profile photo (public/bot/avatar.png). Older Bot API versions do not have this method; then set it in @BotFather.
{
  const { readFile } = await import("node:fs/promises");
  const form = new FormData();
  form.set("photo", JSON.stringify({ type: "static", photo: "attach://avatar" }));
  form.set("avatar", new Blob([await readFile("public/bot/avatar.png")], { type: "image/png" }), "avatar.png");
  const res = await fetch(`https://api.telegram.org/bot${token}/setMyProfilePhoto`, { method: "POST", body: form });
  console.log("setMyProfilePhoto", await res.json());
}

const info = await call("getWebhookInfo");
console.log({ url: info.result?.url, pending: info.result?.pending_update_count, last_error: info.result?.last_error_message });
