import { Bot, InlineKeyboard, Keyboard, type Context } from "grammy";
import { analyzePhoto } from "./analyze";
import { appUrl } from "./config";
import { insertReport, uploadPhoto } from "./reports";
import { supabaseAdmin } from "./supabase-server";
import { isInFloodZone } from "./flood-zone";
import { STATUS, URGENCY, satelliteText, verdictText, type Report, type Urgency } from "./types";

/** A photo and a location are treated as one report if they arrive within this window. */
const PENDING_TTL_MS = 60 * 60 * 1000;
/** Text sent shortly after a report is attached to it as a comment. */
const COMMENT_WINDOW_MS = 30 * 60 * 1000;

const LOCATION_HINT =
  "On a phone use the button below. On a computer send coordinates as text (40.5031, 68.0412), a Google / Yandex Maps link, or tap \"Report on map\".";
const HELP =
  `Send a photo of the flooding and your location, in any order.\n\n${LOCATION_HINT}\n\n` +
  "You can add details as text: how many people, anyone injured, a phone number.\n" +
  "/my - my reports and their status";

/** Reply keyboard: share location, plus Mini App buttons when the app has a public https address. */
function mainKeyboard(): Keyboard {
  const kb = new Keyboard().requestLocation("📍 Send location");
  const base = appUrl();
  if (base) kb.row().webApp("📝 Report on map", `${base}/report`).webApp("🗺 Map", `${base}/map`);
  return kb.resized();
}

interface Pending {
  chat_id: number;
  photo_url: string | null;
  water_level: string | null;
  urgency: Urgency | null;
  description: string | null;
  comment: string | null;
  lat: number | null;
  lng: number | null;
}

/**
 * Saves one part of a report (photo, location or comment) and, if photo and location are both
 * there, turns them into a row in `reports`. The delete...returning is atomic, so a photo and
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

  await insertReport({
    lat: claimed.lat!,
    lng: claimed.lng!,
    photo_url: claimed.photo_url,
    analysis: {
      water_level: claimed.water_level ?? "unknown",
      urgency: claimed.urgency ?? "yellow",
      description: claimed.description ?? "",
    },
    comment: claimed.comment,
    source: "telegram",
    chatId,
  });
  return claimed;
}

const ACCEPTED_TAIL =
  "\n\nYou can add details as text: how many people, anyone injured, a phone number. " +
  "I will message you when a dispatcher takes the report.";

function acceptedText(p: Pending): string {
  return (
    "✅ Report received and already on the map.\n\n" +
    verdictText({
      urgency: p.urgency ?? "yellow",
      water_level: p.water_level ?? "unknown",
      description: p.description ?? "",
    }) +
    `\n\n${satelliteText(isInFloodZone(p.lat!, p.lng!))}` +
    ACCEPTED_TAIL
  );
}

async function onPhoto(ctx: Context, token: string) {
  const chatId = ctx.chat!.id;
  const sizes = ctx.message!.photo!;
  const largest = sizes[sizes.length - 1];
  const caption = ctx.message!.caption?.trim();

  await ctx.replyWithChatAction("typing");
  const file = await ctx.api.getFile(largest.file_id);
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
  if (!res.ok) throw new Error(`Telegram file download failed: ${res.status}`);
  const image = Buffer.from(await res.arrayBuffer());

  const [photoUrl, analysis] = await Promise.all([
    uploadPhoto(image, String(chatId)),
    analyzePhoto(image, "image/jpeg"),
  ]);

  const done = await saveAndTryComplete(chatId, {
    photo_url: photoUrl,
    water_level: analysis.water_level,
    urgency: analysis.urgency,
    description: analysis.description,
    ...(caption ? { comment: caption.slice(0, 500) } : {}),
  });

  if (done) {
    await ctx.reply(acceptedText(done), { reply_markup: mainKeyboard() });
  } else {
    await ctx.reply(
      `${verdictText(analysis)}\n\n📍 Now send your location so rescuers know where to go.\n${LOCATION_HINT}`,
      { reply_markup: mainKeyboard() },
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

  await ctx.reply(done ? acceptedText(done) : "📍 Location received. Now send a photo of the flooding.", {
    reply_markup: mainKeyboard(),
  });
}

/** Free text: details for the report being assembled, or for the one just sent. */
async function onComment(ctx: Context, text: string) {
  const chatId = ctx.chat!.id;
  const db = supabaseAdmin();
  const comment = text.trim().slice(0, 500);

  const freshAfter = new Date(Date.now() - PENDING_TTL_MS).toISOString();
  const { data: pending } = await db
    .from("pending_reports")
    .select("chat_id, comment, photo_url, lat")
    .eq("chat_id", chatId)
    .gte("updated_at", freshAfter)
    .maybeSingle<Pick<Pending, "chat_id" | "comment" | "photo_url" | "lat">>();

  if (pending) {
    const merged = [pending.comment, comment].filter(Boolean).join("\n").slice(0, 500);
    await saveAndTryComplete(chatId, { comment: merged });
    const missing = pending.photo_url ? "your location" : pending.lat !== null ? "a photo" : "a photo and your location";
    await ctx.reply(`📝 Noted. Still needed: ${missing}.`, { reply_markup: mainKeyboard() });
    return;
  }

  const { data: last } = await db
    .from("report_owners")
    .select("report_id, reports(comment)")
    .eq("chat_id", chatId)
    .gte("created_at", new Date(Date.now() - COMMENT_WINDOW_MS).toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ report_id: string; reports: { comment: string | null } | null }>();

  if (last) {
    const merged = [last.reports?.comment, comment].filter(Boolean).join("\n").slice(0, 500);
    const { error } = await db.from("reports").update({ comment: merged }).eq("id", last.report_id);
    if (error) throw error;
    await ctx.reply("📝 Added to your report. The dispatcher will see it.", { reply_markup: mainKeyboard() });
    return;
  }

  await saveAndTryComplete(chatId, { comment });
  await ctx.reply("📝 Noted. Now send a photo and your location - without them the report cannot reach the map.", {
    reply_markup: mainKeyboard(),
  });
}

async function onMyReports(ctx: Context) {
  const { data, error } = await supabaseAdmin()
    .from("report_owners")
    .select("created_at, reports(created_at, urgency, water_level, description, status)")
    .eq("chat_id", ctx.chat!.id)
    .order("created_at", { ascending: false })
    .limit(5)
    .returns<{ reports: Pick<Report, "created_at" | "urgency" | "water_level" | "description" | "status"> | null }[]>();
  if (error) throw error;

  const reports = (data ?? []).map((row) => row.reports).filter((r) => r !== null);
  if (reports.length === 0) {
    await ctx.reply("You have no reports yet. Send a photo of the flooding and your location.", {
      reply_markup: mainKeyboard(),
    });
    return;
  }

  const lines = reports.map((r, i) => {
    const time = new Date(r.created_at).toLocaleString("en-GB", {
      timeZone: "Asia/Tashkent",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
    return `${i + 1}. ${URGENCY[r.urgency].emoji} ${time} — ${STATUS[r.status].label}\n${r.description ?? ""}`;
  });
  const base = appUrl();
  await ctx.reply(`Your latest reports:\n\n${lines.join("\n\n")}`, {
    reply_markup: base ? new InlineKeyboard().webApp("🗺 Open map", `${base}/map`) : undefined,
  });
}

let bot: Bot | null = null;

export function getBot(): Bot {
  if (bot) return bot;
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN must be set");

  const b = new Bot(token);

  b.command("start", (ctx) =>
    ctx.reply(`🆘 SOS Flood Map. Your report appears on the rescuers\' map right away.\n\n${HELP}`, {
      reply_markup: mainKeyboard(),
    }),
  );
  b.command("help", (ctx) => ctx.reply(HELP, { reply_markup: mainKeyboard() }));
  b.command("my", onMyReports);
  b.on("message:photo", (ctx) => onPhoto(ctx, token));
  b.on("message:location", (ctx) => onLocation(ctx));
  b.on("message:text", (ctx) => {
    const coords = parseCoordinates(ctx.message.text);
    return coords ? onLocation(ctx, coords) : onComment(ctx, ctx.message.text);
  });
  b.on("message", (ctx) => ctx.reply(HELP, { reply_markup: mainKeyboard() }));

  b.catch(async (err) => {
    console.error("bot error:", err.error);
    try {
      await err.ctx.reply("Could not process the message. Please try again.");
    } catch {
      // Nothing else to do if Telegram itself is unreachable.
    }
  });

  bot = b;
  return b;
}
