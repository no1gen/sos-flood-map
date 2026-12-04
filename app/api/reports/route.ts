import type { ImageMediaType } from "@/lib/analyze";
import { createReportFromPhoto, notifyChat } from "@/lib/reports";
import { verifyInitData } from "@/lib/telegram-auth";
import { URGENCY, verdictText } from "@/lib/types";

export const maxDuration = 60;

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const ALLOWED: ImageMediaType[] = ["image/jpeg", "image/png", "image/webp"];

const bad = (message: string, status = 400) => Response.json({ error: message }, { status });

/** Report from the web form or the Telegram Mini App: photo + point on the map in one request. */
export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return bad("Ожидается форма с фото.");
  }

  const photo = form.get("photo");
  // Number("") and Number(null) are 0, so a missing field must not pass as a real coordinate.
  const coord = (name: string) => {
    const raw = form.get(name);
    return typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  };
  const lat = coord("lat");
  const lng = coord("lng");
  const comment = String(form.get("comment") ?? "").slice(0, 500);
  const initData = String(form.get("initData") ?? "");

  if (!(photo instanceof File) || photo.size === 0) return bad("Добавьте фото.");
  if (!ALLOWED.includes(photo.type as ImageMediaType)) return bad("Фото должно быть JPEG, PNG или WebP.");
  if (photo.size > MAX_PHOTO_BYTES) return bad("Фото больше 4 МБ.", 413);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return bad("Укажите точку на карте.");
  }

  // Inside Telegram the page proves who the user is, so the report gets an owner and status updates.
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = initData && token ? verifyInitData(initData, token) : null;

  try {
    const { report, analysis } = await createReportFromPhoto({
      image: Buffer.from(await photo.arrayBuffer()),
      mediaType: photo.type as ImageMediaType,
      lat,
      lng,
      comment,
      source: chatId ? "telegram" : "web",
      chatId,
    });

    if (chatId) await notifyChat(chatId, `✅ Заявка принята и уже на карте.\n\n${verdictText(analysis)}`);

    return Response.json({
      id: report.id,
      urgency: analysis.urgency,
      water_level: analysis.water_level,
      description: analysis.description,
      advice: URGENCY[analysis.urgency].advice,
      fallback: analysis.fallback,
    });
  } catch (error) {
    console.error("POST /api/reports:", error);
    return bad("Не удалось сохранить заявку. Попробуйте ещё раз.", 500);
  }
}
