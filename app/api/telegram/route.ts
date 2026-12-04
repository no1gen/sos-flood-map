import { after } from "next/server";
import type { Update } from "grammy/types";
import { getBot } from "@/lib/bot";

// Photo analysis takes several seconds; give the background work room to finish.
export const maxDuration = 60;

export async function POST(request: Request) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (secret && request.headers.get("x-telegram-bot-api-secret-token") !== secret) {
    return new Response("forbidden", { status: 403 });
  }

  const update = (await request.json()) as Update;

  // Answer Telegram right away and process the update afterwards,
  // otherwise Telegram re-sends the update while the photo is still being analysed.
  after(async () => {
    try {
      const bot = getBot();
      await bot.init();
      await bot.handleUpdate(update);
    } catch (error) {
      console.error("telegram webhook:", error);
    }
  });

  return Response.json({ ok: true });
}
