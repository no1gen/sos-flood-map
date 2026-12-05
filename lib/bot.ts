import { Bot, InlineKeyboard, InputFile, Keyboard, type Context } from "grammy";
import { analyzePhoto } from "./analyze";
import { appUrl } from "./config";
import { distanceToFloodKm, isInFloodZone } from "./flood-zone";
import { sanitizePhoto } from "./image";
import { floodMapWithPin, isInStudyArea } from "./map-image";
import { allow } from "./rate-limit";
import { insertReport, uploadPhoto } from "./reports";
import { supabaseAdmin } from "./supabase-server";
import { STATUS, URGENCY, verdictText, type Report, type Urgency } from "./types";
import impact from "@/public/data/impact.json";

/** A photo and a location are treated as one report if they arrive within this window. */
const PENDING_TTL_MS = 60 * 60 * 1000;
/** Text sent shortly after a report is attached to it as a comment. */
const COMMENT_WINDOW_MS = 30 * 60 * 1000;

// Anti-spam limits per chat.
const PHOTO_LIMIT = { count: 6, seconds: 10 * 60 }; // each photo is a paid AI call
const REPORT_LIMIT = { count: 8, seconds: 60 * 60 };
const MESSAGE_LIMIT = { count: 40, seconds: 5 * 60 };
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

const WELCOME =
  "SOS Flood Map\n\n" +
  "I connect people in a flood with rescue dispatchers, and I check every report against a satellite flood map.\n\n" +
  "What I can do:\n" +
  "1. Take a report: send a photo of the flooding and your location, in any order.\n" +
  "2. Check a place: send any location and I answer from the Sentinel-1 flood map.\n" +
  "3. Keep you posted: I message you when a dispatcher takes your report.";

const HOW_TO_LOCATE =
  "On a phone: tap the paperclip, then Location. On a computer: send coordinates as text (40.5670, 68.6275), " +
  "paste a Google or Yandex Maps link, or use Report on map.";

/** Main menu under every bot message. Callback buttons work on every Telegram client. */
function menu(): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text("Send a report", "menu:report")
    .text("Check a location", "menu:check")
    .row()
    .text("My reports", "menu:my")
    .text("Flood summary", "menu:summary");
  const base = appUrl();
  if (base) kb.row().webApp("Report on map", `${base}/report`).webApp("Open live map", `${base}/map`);
  return kb;
}

/** One-tap location button. Works on phones only, so it is offered next to the text instructions. */
const locationKeyboard = new Keyboard().requestLocation("Send my location").resized().oneTime();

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

  // Complete only when both halves are present.
  const { data: ready } = await db
    .from("pending_reports")
    .select("chat_id")
    .eq("chat_id", chatId)
    .not("photo_url", "is", null)
    .not("lat", "is", null)
    .maybeSingle();
  if (!ready) return null;
  if (!(await allow(`chat:${chatId}:report`, REPORT_LIMIT.count, REPORT_LIMIT.seconds))) {
    throw new RateLimited("You have sent many reports in the last hour. Please wait before sending another.");
  }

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

class RateLimited extends Error {}

/** What the satellite analysis says about a point. */
function satelliteVerdict(lat: number, lng: number): string {
  if (!isInStudyArea(lat, lng)) {
    return "Satellite check: this point is outside the area we have mapped (Sardoba flood, Syrdarya region).";
  }
  if (isInFloodZone(lat, lng)) {
    return "Satellite check: INSIDE the flood. Sentinel-1 radar shows open water at this point on 5 May 2020.";
  }
  const km = distanceToFloodKm(lat, lng);
  return `Satellite check: outside the mapped flood. Nearest water seen by Sentinel-1 is about ${km < 1 ? "less than 1" : km.toFixed(km < 10 ? 1 : 0)} km away.`;
}

/** Replies with the flood map picture and a pin when the point is in the mapped area, else with text. */
async function replyWithMap(ctx: Context, lat: number, lng: number, text: string, color?: string) {
  try {
    const image = await floodMapWithPin(lat, lng, color);
    if (image) {
      await ctx.replyWithPhoto(new InputFile(image, "flood-map.jpg"), { caption: text.slice(0, 1024), reply_markup: menu() });
      return;
    }
  } catch (error) {
    console.error("map image:", error instanceof Error ? error.message : error);
  }
  await ctx.reply(text, { reply_markup: menu() });
}

function acceptedText(p: Pending): string {
  return [
    "Report received and already on the dispatchers' map.",
    "",
    verdictText({
      urgency: p.urgency ?? "yellow",
      water_level: p.water_level ?? "unknown",
      description: p.description ?? "",
    }),
    "",
    satelliteVerdict(p.lat!, p.lng!),
    "",
    "You can add details as text (how many people, anyone injured, a phone number). I will message you when a dispatcher takes the report.",
  ].join("\n");
}

async function onPhoto(ctx: Context, token: string) {
  const chatId = ctx.chat!.id;
  if (!(await allow(`chat:${chatId}:photo`, PHOTO_LIMIT.count, PHOTO_LIMIT.seconds))) {
    await ctx.reply("You have sent several photos in a short time. Please wait a few minutes and try again.");
    return;
  }
  const sizes = ctx.message!.photo!;
  const largest = sizes[sizes.length - 1];
  if ((largest.file_size ?? 0) > MAX_PHOTO_BYTES) {
    await ctx.reply("This photo is too large. Please send it as a normal compressed photo.");
    return;
  }
  const caption = ctx.message!.caption?.trim();

  await ctx.replyWithChatAction("typing");
  const file = await ctx.api.getFile(largest.file_id);
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
  if (!res.ok) throw new Error(`Telegram file download failed: ${res.status}`);
  // Re-encode: proves it is an image and removes metadata such as the phone's GPS position.
  const image = await sanitizePhoto(Buffer.from(await res.arrayBuffer()));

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
    await replyWithMap(ctx, done.lat!, done.lng!, acceptedText(done), URGENCY[done.urgency ?? "yellow"].color);
  } else {
    await ctx.reply(`${verdictText(analysis)}\n\nNow send your location so rescuers know where to go.\n${HOW_TO_LOCATE}`, {
      reply_markup: locationKeyboard,
    });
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

/** A location is both a satellite check and, together with a photo, half of a report. */
async function onLocation(ctx: Context, coords?: { lat: number; lng: number }) {
  const lat = coords?.lat ?? ctx.message!.location!.latitude;
  const lng = coords?.lng ?? ctx.message!.location!.longitude;
  const done = await saveAndTryComplete(ctx.chat!.id, { lat, lng });

  if (done) {
    await replyWithMap(ctx, lat, lng, acceptedText(done), URGENCY[done.urgency ?? "yellow"].color);
    return;
  }
  await replyWithMap(
    ctx,
    lat,
    lng,
    `${satelliteVerdict(lat, lng)}\n\nIs there flooding here now? Send a photo and I will file a report for this point.`,
    "#13211f",
  );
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

  if (pending && (pending.photo_url || pending.lat !== null)) {
    const merged = [pending.comment, comment].filter(Boolean).join("\n").slice(0, 500);
    await saveAndTryComplete(chatId, { comment: merged });
    const missing = pending.photo_url ? "your location" : "a photo";
    await ctx.reply(`Noted. Still needed: ${missing}.`, { reply_markup: menu() });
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
    await ctx.reply("Added to your report. The dispatcher will see it.", { reply_markup: menu() });
    return;
  }

  // Plain chatter with nothing to attach it to: show what the bot can do instead of storing it.
  await ctx.reply("To report flooding, send a photo and your location. Or pick an option:", { reply_markup: menu() });
}

async function sendMyReports(ctx: Context) {
  const { data, error } = await supabaseAdmin()
    .from("report_owners")
    .select("created_at, reports(created_at, urgency, water_level, description, status, in_flood_zone)")
    .eq("chat_id", ctx.chat!.id)
    .order("created_at", { ascending: false })
    .limit(5)
    .overrideTypes<
      { reports: Pick<Report, "created_at" | "urgency" | "description" | "status" | "in_flood_zone"> | null }[],
      { merge: false }
    >();
  if (error) throw error;

  const reports = (data ?? []).map((row) => row.reports).filter((r) => r !== null);
  if (reports.length === 0) {
    await ctx.reply("You have no reports yet. Send a photo of the flooding and your location.", { reply_markup: menu() });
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
    return `${i + 1}. ${URGENCY[r.urgency].emoji} ${time}, ${STATUS[r.status].label}${
      r.in_flood_zone ? ", confirmed by satellite" : ""
    }\n${r.description ?? ""}`;
  });
  await ctx.reply(`Your latest reports:\n\n${lines.join("\n\n")}`, { reply_markup: menu() });
}

async function sendSummary(ctx: Context) {
  const i = impact as {
    hazard?: { flooded_km2: number; mean_depth_m: number };
    exposure?: { people: number; roads_km: number; cropland_ha: number };
  };
  if (!i.hazard || !i.exposure) {
    await ctx.reply("The satellite analysis has not been published yet.", { reply_markup: menu() });
    return;
  }
  const n = (v: number) => v.toLocaleString("en-US");
  const text = [
    "Sardoba dam failure, 1 May 2020. Satellite analysis:",
    "",
    `Open water mapped by Sentinel-1: ${n(i.hazard.flooded_km2)} km2`,
    `People inside the flooded area: ${n(i.exposure.people)}`,
    `Roads inside it: ${n(i.exposure.roads_km)} km`,
    `Cropland inside it: ${n(i.exposure.cropland_ha)} ha`,
    "",
    "The radar pass was 4 days after the breach, so this is standing water on that day, not the peak.",
  ].join("\n");
  const base = appUrl();
  const kb = base ? menu().row().webApp("Open 3D analysis", `${base}/analysis`) : menu();
  await ctx.reply(text, { reply_markup: kb });
}

let bot: Bot | null = null;

export function getBot(): Bot {
  if (bot) return bot;
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN must be set");

  const b = new Bot(token);

  // Guard 1: private chats only. In groups the bot would react to every message.
  b.use(async (ctx, next) => {
    if (ctx.chat && ctx.chat.type !== "private") return;
    await next();
  });
  // Guard 2: flood control. A chat that hammers the bot is told once, then ignored.
  b.use(async (ctx, next) => {
    const chatId = ctx.chat?.id;
    if (!chatId) return next();
    if (await allow(`chat:${chatId}:msg`, MESSAGE_LIMIT.count, MESSAGE_LIMIT.seconds)) return next();
    if (await allow(`chat:${chatId}:warned`, 1, MESSAGE_LIMIT.seconds)) {
      await ctx.reply("Too many messages. Please wait a few minutes.");
    }
  });

  b.command("start", (ctx) => ctx.reply(WELCOME, { reply_markup: menu() }));
  b.command("help", (ctx) => ctx.reply(`${WELCOME}\n\n${HOW_TO_LOCATE}`, { reply_markup: menu() }));
  b.command("my", sendMyReports);
  b.command("summary", sendSummary);

  b.callbackQuery("menu:report", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.reply(`Send a photo of the flooding, then your location (any order).\n\n${HOW_TO_LOCATE}`, {
      reply_markup: locationKeyboard,
    });
  });
  b.callbackQuery("menu:check", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.reply(`Send a location and I will check it against the satellite flood map.\n\n${HOW_TO_LOCATE}`, {
      reply_markup: locationKeyboard,
    });
  });
  b.callbackQuery("menu:my", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendMyReports(ctx);
  });
  b.callbackQuery("menu:summary", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendSummary(ctx);
  });
  b.on("callback_query", (ctx) => ctx.answerCallbackQuery());

  b.on("message:photo", (ctx) => onPhoto(ctx, token));
  b.on("message:location", (ctx) => onLocation(ctx));
  b.on("message:text", (ctx) => {
    const coords = parseCoordinates(ctx.message.text);
    return coords ? onLocation(ctx, coords) : onComment(ctx, ctx.message.text);
  });
  b.on("message:document", (ctx) =>
    ctx.reply("Please send the picture as a photo, not as a file, so I can analyse it.", { reply_markup: menu() }),
  );
  b.on("message", (ctx) =>
    ctx.reply("I understand photos, locations and text. Pick an option:", { reply_markup: menu() }),
  );

  b.catch(async (err) => {
    const limited = err.error instanceof RateLimited;
    if (!limited) console.error("bot error:", err.error);
    try {
      await err.ctx.reply(limited ? (err.error as Error).message : "Could not process the message. Please try again.");
    } catch {
      // Nothing else to do if Telegram itself is unreachable.
    }
  });

  bot = b;
  return b;
}
