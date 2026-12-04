import { setReportStatus } from "@/lib/reports";
import { supabaseAdmin } from "@/lib/supabase-server";
import { STATUS, type Status } from "@/lib/types";

/** Dispatcher changes a report status. Requires the Supabase access token of a signed-in user. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return Response.json({ error: "Войдите как диспетчер." }, { status: 401 });
  const { data: auth, error: authError } = await supabaseAdmin().auth.getUser(token);
  if (authError || !auth.user) return Response.json({ error: "Сессия истекла, войдите заново." }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { status?: string } | null;
  const status = body?.status as Status | undefined;
  if (!status || !(status in STATUS)) return Response.json({ error: "Неизвестный статус." }, { status: 400 });

  try {
    const report = await setReportStatus(id, status);
    if (!report) return Response.json({ error: "Заявка не найдена." }, { status: 404 });
    return Response.json({ id: report.id, status: report.status });
  } catch (error) {
    console.error("POST status:", error);
    return Response.json({ error: "Не удалось сохранить статус." }, { status: 500 });
  }
}
