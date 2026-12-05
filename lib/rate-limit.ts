import { supabaseAdmin } from "./supabase-server";

/**
 * Anti-spam counter backed by the `rate_events` table (serverless functions share no memory).
 * Returns true and records the action if `key` has made fewer than `limit` actions in the
 * last `windowSeconds`; returns false otherwise.
 * If the database is unreachable the action is allowed: an outage must not block real reports.
 */
export async function allow(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  try {
    const db = supabaseAdmin();
    const since = new Date(Date.now() - windowSeconds * 1000).toISOString();
    const { count, error } = await db
      .from("rate_events")
      .select("id", { count: "exact", head: true })
      .eq("key", key)
      .gte("created_at", since);
    if (error) throw error;
    if ((count ?? 0) >= limit) return false;
    await db.from("rate_events").insert({ key });
    // Occasional cleanup so the table stays small.
    if (Math.random() < 0.02) {
      await db.from("rate_events").delete().lt("created_at", new Date(Date.now() - 86_400_000).toISOString());
    }
    return true;
  } catch (error) {
    console.error("rate limit check failed:", error instanceof Error ? error.message : error);
    return true;
  }
}

/** Best available client address behind Vercel's proxy. */
export function clientIp(request: Request): string {
  return (
    request.headers.get("x-real-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}
