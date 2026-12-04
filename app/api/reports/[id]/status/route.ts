import { setReportStatus } from "@/lib/reports";
import { supabaseAdmin } from "@/lib/supabase-server";
import { STATUS, type Status } from "@/lib/types";

/** Dispatcher changes a report status. Requires the Supabase access token of a signed-in user. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return Response.json({ error: "Sign in as a dispatcher." }, { status: 401 });
  const { data: auth, error: authError } = await supabaseAdmin().auth.getUser(token);
  if (authError || !auth.user) return Response.json({ error: "Session expired, sign in again." }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { status?: string } | null;
  const status = body?.status as Status | undefined;
  if (!status || !(status in STATUS)) return Response.json({ error: "Unknown status." }, { status: 400 });

  try {
    const report = await setReportStatus(id, status);
    if (!report) return Response.json({ error: "Report not found." }, { status: 404 });
    return Response.json({ id: report.id, status: report.status });
  } catch (error) {
    console.error("POST status:", error);
    return Response.json({ error: "Could not save the status." }, { status: 500 });
  }
}
