export const BOT_USERNAME = process.env.NEXT_PUBLIC_BOT_USERNAME || "floodanalysbot";
export const BOT_URL = `https://t.me/${BOT_USERNAME}`;

/** Public https address of the app. Needed for Telegram Mini App buttons. Server only. */
export function appUrl(): string | null {
  const explicit = process.env.APP_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  // Set by Vercel automatically.
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return vercel ? `https://${vercel}` : null;
}
