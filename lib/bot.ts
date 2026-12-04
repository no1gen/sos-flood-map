import { Bot, Keyboard, type Context } from "grammy";
import { analyzePhoto } from "./analyze";
import { PHOTO_BUCKET, supabaseAdmin } from "./supabase-server";
import { URGENCY, type Analysis, type Urgency } from "./types";

/** A photo and a location are treated as one report if they arrive within this window. */
const PENDING_TTL_MS = 60 * 60 * 1000;

const locationKeyboard = new Keyboard()
  .requestLocation("📍 Отправить геолокацию")
  .resized()
  .oneTime();

interface Pending {
  chat_id: number;
  photo_url: string | null;
  water_level: string | null;
  urgency: Urgency | null;
  description: string | null;
  lat: number | null;
  lng: number | null;
}

function verdict(a: Pick<Analysis, "urgency" | "water_level" | "description">): string {
  const u = URGENCY[a.urgency];
  return [
    `${u.emoji} Срочность: ${u.label.toLowerCase()}`,
    `Уровень воды: ${a.water_level}`,
    a.description,
    "",
    `Совет: ${u.advice}`,
  ].join("\n");
}

/**
 * Saves one half of a report (photo or location) and, if the other half is already there,
 * turns the pair into a row in `reports`. The delete...returning is atomic, so a photo and
 * a location that arrive at the same moment produce exactly one report.
 */
async function saveAndTryComplete(
  chatId: number,
  part: Partial<Omit<Pending, "chat_id">>,
): Promise<Pending | null> {
  const db = supabaseAdmin();
  const staleBefore = new Date(Date.now() - PENDING_TTL_MS).toISOString();
  await db.from("pending_reports").delete().eq("chat_id", chatId).lt("updated_at", staleBefore);

  const { error: upsertError } = await db
    .from("pending_reports")
    .upsert({ chat_id: chatId, ...part, updated_at: new Date().toISOString() });
  if (upsertError) throw upsertError;

  const { data: claimed, error: claimError } = await db
    .from("pending_reports")
    .delete()
    .eq("chat_id", chatId)
    .not("photo_url", "is", null)
    .not("lat", "is", null)
    .select()
    .maybeSingle<Pending>();
  if (claimError) throw claimError;
  if (!claimed) return null;

  const { error: insertError } = await db.from("reports").insert({
    lat: claimed.lat,
    lng: claimed.lng,
    photo_url: claimed.photo_url,
    water_level: claimed.water_level,
    urgency: claimed.urgency ?? "yellow",
    description: claimed.description,
  });
  if (insertError) throw insertError;
  return claimed;
}

async function onPhoto(ctx: Context, token: string) {
  const chatId = ctx.chat!.id;
  const sizes = ctx.message!.photo!;
  const largest = sizes[sizes.length - 1];

  await ctx.replyWithChatAction("typing");
  const file = await ctx.api.getFile(largest.file_id);
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
  if (!res.ok) throw new Error(`Telegram file download failed: ${res.status}`);
  const image = Buffer.from(await res.arrayBuffer());

  const db = supabaseAdmin();
  const path = `${chatId}/${Date.now()}.jpg`;
  const [upload, analysis] = await Promise.all([
    db.storage.from(PHOTO_BUCKET).upload(path, image, { contentType: "image/jpeg" }),
    analyzePhoto(image, "image/jpeg"),
  ]);
  if (upload.error) throw upload.error;
  const photoUrl = db.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;

  const done = await saveAndTryComplete(chatId, {
    photo_url: photoUrl,
    water_level: analysis.water_level,
    urgency: analysis.urgency,
    description: analysis.description,
  });

  if (done) {
    await ctx.reply(`✅ Заявка принята и уже на карте.\n\n${verdict(analysis)}`, {
      reply_markup: { remove_keyboard: true },
    });
  } else {
    await ctx.reply(
      `${verdict(analysis)}\n\n📍 Теперь отправьте геолокацию, чтобы спасатели знали, куда ехать.`,
      { reply_markup: locationKeyboard },
    );
  }
}

async function onLocation(ctx: Context) {
  const { latitude, longitude } = ctx.message!.location!;
  const done = await saveAndTryComplete(ctx.chat!.id, { lat: latitude, lng: longitude });

  if (done) {
    await ctx.reply(
      `✅ Заявка принята и уже на карте.\n\n${verdict({
        urgency: done.urgency ?? "yellow",
        water_level: done.water_level ?? "неизвестно",
        description: done.description ?? "",
      })}`,
      { reply_markup: { remove_keyboard: true } },
    );
  } else {
    await ctx.reply("📍 Геолокация получена. Теперь отправьте фото затопления.", {
      reply_markup: { remove_keyboard: true },
    });
  }
}

let bot: Bot | null = null;

export function getBot(): Bot {
  if (bot) return bot;
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN must be set");

  const b = new Bot(token);

  b.command("start", (ctx) =>
    ctx.reply(
      "🆘 SOS-карта наводнений.\n\nОтправьте фото затопления и геолокацию — в любом порядке. " +
        "Заявка сразу появится на карте у спасателей.",
      { reply_markup: locationKeyboard },
    ),
  );
  b.on("message:photo", (ctx) => onPhoto(ctx, token));
  b.on("message:location", onLocation);
  b.on("message", (ctx) =>
    ctx.reply("Отправьте фото затопления и геолокацию — в любом порядке.", {
      reply_markup: locationKeyboard,
    }),
  );

  b.catch(async (err) => {
    console.error("bot error:", err.error);
    try {
      await err.ctx.reply("Не получилось обработать сообщение. Попробуйте ещё раз.");
    } catch {
      // Nothing else to do if Telegram itself is unreachable.
    }
  });

  bot = b;
  return b;
}
