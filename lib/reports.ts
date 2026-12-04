import { Api } from "grammy";
import { analyzePhoto, type ImageMediaType } from "./analyze";
import { isInFloodZone } from "./flood-zone";
import { PHOTO_BUCKET, supabaseAdmin } from "./supabase-server";
import { STATUS, URGENCY, type Analysis, type Report, type Source, type Status } from "./types";

/** Sends a Telegram message outside of an incoming update (notifications, Mini App replies). */
export async function notifyChat(chatId: number, text: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return;
  try {
    await new Api(token).sendMessage(chatId, text);
  } catch (error) {
    // The resident may have blocked the bot; the report itself must not fail because of that.
    console.error("notifyChat:", error instanceof Error ? error.message : error);
  }
}

export async function uploadPhoto(
  image: Buffer,
  folder: string,
  mediaType: ImageMediaType = "image/jpeg",
): Promise<string> {
  const db = supabaseAdmin();
  const ext = mediaType === "image/png" ? "png" : mediaType === "image/webp" ? "webp" : "jpg";
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await db.storage.from(PHOTO_BUCKET).upload(path, image, { contentType: mediaType });
  if (error) throw error;
  return db.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
}

export async function insertReport(input: {
  lat: number;
  lng: number;
  photo_url: string | null;
  analysis: Analysis;
  comment?: string | null;
  source: Source;
  chatId?: number | null;
}): Promise<Report> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("reports")
    .insert({
      lat: input.lat,
      lng: input.lng,
      photo_url: input.photo_url,
      water_level: input.analysis.water_level,
      urgency: input.analysis.urgency,
      description: input.analysis.description,
      comment: input.comment?.trim() || null,
      source: input.source,
      // Cross-check against the satellite flood extent.
      in_flood_zone: isInFloodZone(input.lat, input.lng),
    })
    .select()
    .single<Report>();
  if (error) throw error;

  if (input.chatId) {
    const { error: ownerError } = await db
      .from("report_owners")
      .insert({ report_id: data.id, chat_id: input.chatId });
    if (ownerError) console.error("report_owners insert:", ownerError.message);
  }
  return data;
}

/** Full path for a report that arrives in one piece (web form, Mini App). */
export async function createReportFromPhoto(input: {
  image: Buffer;
  mediaType: ImageMediaType;
  lat: number;
  lng: number;
  comment?: string | null;
  source: Source;
  chatId?: number | null;
}): Promise<{ report: Report; analysis: Analysis & { fallback: boolean } }> {
  const [photoUrl, analysis] = await Promise.all([
    uploadPhoto(input.image, input.chatId ? String(input.chatId) : "web", input.mediaType),
    analyzePhoto(input.image, input.mediaType),
  ]);
  const report = await insertReport({ ...input, photo_url: photoUrl, analysis });
  return { report, analysis };
}

const STATUS_MESSAGE: Record<Status, string> = {
  new: "🔄 Your report was reopened. Rescuers will return to it.",
  in_progress: "🚒 Your report was taken by a dispatcher. Help is on the way.",
  done: "✅ Your report is resolved. If you still need help, send a new photo.",
};

/** Changes the status and tells the resident who sent the report, if it came from Telegram. */
export async function setReportStatus(id: string, status: Status): Promise<Report | null> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("reports")
    .update({ status })
    .eq("id", id)
    .select()
    .maybeSingle<Report>();
  if (error) throw error;
  if (!data) return null;

  const { data: owner } = await db
    .from("report_owners")
    .select("chat_id")
    .eq("report_id", id)
    .maybeSingle<{ chat_id: number }>();
  if (owner) {
    const u = URGENCY[data.urgency];
    await notifyChat(
      owner.chat_id,
      `${STATUS_MESSAGE[status]}\n\n${u.emoji} ${data.description ?? ""}\nStatus: ${STATUS[status].label}`,
    );
  }
  return data;
}
