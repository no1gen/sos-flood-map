import { timingSafeEqual } from "node:crypto";
import { allow, clientIp } from "@/lib/rate-limit";
import { supabaseAdmin } from "@/lib/supabase-server";

/**
 * Creates a dispatcher account. Any signed-in user can manage reports, so sign-up is closed
 * behind an invite code (DISPATCHER_INVITE_CODE) that the team shares with real dispatchers.
 */
export async function POST(request: Request) {
  // Stops guessing of the invite code.
  if (!(await allow(`ip:${clientIp(request)}:signup`, 8, 60 * 60))) {
    return Response.json({ error: "Too many attempts. Try again in an hour." }, { status: 429 });
  }
  const body = (await request.json().catch(() => null)) as
    | { email?: string; password?: string; code?: string }
    | null;
  const email = body?.email?.trim().toLowerCase() ?? "";
  const password = body?.password ?? "";
  const code = body?.code?.trim() ?? "";

  const expected = process.env.DISPATCHER_INVITE_CODE;
  if (!expected) return Response.json({ error: "Dispatcher sign-up is disabled." }, { status: 503 });
  const a = Buffer.from(code);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return Response.json({ error: "Wrong invite code." }, { status: 403 });
  }
  if (!/^\S+@\S+\.\S+$/.test(email)) return Response.json({ error: "Check the email address." }, { status: 400 });
  if (password.length < 8) return Response.json({ error: "Password must be at least 8 characters." }, { status: 400 });

  const { error } = await supabaseAdmin().auth.admin.createUser({ email, password, email_confirm: true });
  if (error) {
    const taken = /already|registered|exists/i.test(error.message);
    return Response.json(
      { error: taken ? "This email is already registered. Sign in." : "Could not create the account." },
      { status: taken ? 409 : 500 },
    );
  }
  return Response.json({ ok: true });
}
