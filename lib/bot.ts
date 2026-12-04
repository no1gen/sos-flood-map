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

const LOCATION_HINT =
  "С телефона — кнопка ниже. С компьютера — координаты текстом (41.3111, 69.2797) или ссылка из Google / Яндекс Карт.";
const HELP = `Отправьте фото затопления и геолокацию — в любом порядке.\n\n${LOCATION_HINT}`;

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
      `${verdict(analysis)}\n\n📍 Теперь отправьте геолокацию, чтобы спасатели знали, куда ехать.\n${LOCATION_HINT}`,
      { reply_markup: locationKeyboard },
    );
  }
}

/**
 * Telegram Desktop (macOS, Windows, Linux) cannot share a location, so coordinates are also
 * accepted as text: "41.31, 69.28" or a Google / Yandex / OpenStreetMap link.
 */
export function parseCoordinates(text: string): { lat: number; lng: number } | null {
  const num = "(-?\\d{1,3}(?:\\.\\d+)?)";
  const patterns: { re: RegExp; lngFirst?: boolean }[] = [
    { re: new RegExp(`[?&]ll=${num}(?:,|%2C)${num}`, "i"), lngFirst: true }, // Yandex: ll=lng,lat
    { re: new RegExp(`@${num},${num}`) }, // Google: /@lat,lng,17z
    { re: new RegExp(`[?&](?:q|query|mlat)=${num}(?:,|%2C|&mlon=)${num}`, "i") },
    { re: new RegExp(`#map=\\d+/${num}/${num}`) }, // OpenStreetMap
    { re: new RegExp(`^\\s*${num}\\s*[,;\\s]\\s*${num}\\s*$`) }, // plain "lat, lng"
  ];
  for (const { re, lngFirst } of patterns) {
    const m = text.match(re);
    if (!m) continue;
    const [a, b] = [Number(m[1]), Number(m[2])];
    const [lat, lng] = lngFirst ? [b, a] : [a, b];
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
  }
  return null;
}

async function onLocation(ctx: Context, coords?: { lat: number; lng: number }) {
  const lat = coords?.lat ?? ctx.message!.location!.latitude;
  const lng = coords?.lng ?? ctx.message!.location!.longitude;
  const done = await saveAndTryComplete(ctx.chat!.id, { lat, lng });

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
      `🆘 SOS-карта наводнений. Заявка сразу появится на карте у спасателей.\n\n${HELP}`,
      { reply_markup: locationKeyboard },
    ),
  );
  b.on("message:photo", (ctx) => onPhoto(ctx, token));
  b.on("message:location", (ctx) => onLocation(ctx));
  b.on("message:text", (ctx) => {
    const coords = parseCoordinates(ctx.message.text);
    return coords ? onLocation(ctx, coords) : ctx.reply(HELP, { reply_markup: locationKeyboard });
  });
  b.on("message", (ctx) => ctx.reply(HELP, { reply_markup: locationKeyboard }));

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
