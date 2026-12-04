import { timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase-server";

/**
 * Creates a dispatcher account. Any signed-in user can manage reports, so sign-up is closed
 * behind an invite code (DISPATCHER_INVITE_CODE) that the team shares with real dispatchers.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { email?: string; password?: string; code?: string }
    | null;
  const email = body?.email?.trim().toLowerCase() ?? "";
  const password = body?.password ?? "";
  const code = body?.code?.trim() ?? "";

  const expected = process.env.DISPATCHER_INVITE_CODE;
  if (!expected) return Response.json({ error: "Регистрация диспетчеров выключена." }, { status: 503 });
  const a = Buffer.from(code);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return Response.json({ error: "Неверный код приглашения." }, { status: 403 });
  }
  if (!/^\S+@\S+\.\S+$/.test(email)) return Response.json({ error: "Проверьте email." }, { status: 400 });
  if (password.length < 8) return Response.json({ error: "Пароль — минимум 8 символов." }, { status: 400 });

  const { error } = await supabaseAdmin().auth.admin.createUser({ email, password, email_confirm: true });
  if (error) {
    const taken = /already|registered|exists/i.test(error.message);
    return Response.json(
      { error: taken ? "Такой email уже зарегистрирован. Войдите." : "Не удалось создать аккаунт." },
      { status: taken ? 409 : 500 },
    );
  }
  return Response.json({ ok: true });
}
