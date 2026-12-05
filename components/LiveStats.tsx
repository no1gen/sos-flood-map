"use client";

import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { URGENCY, type Status, type Urgency } from "@/lib/types";

/** Live numbers for the landing page. */
export default function LiveStats() {
  const [rows, setRows] = useState<{ urgency: Urgency; status: Status }[] | null>(null);

  useEffect(() => {
    const db = supabaseBrowser();
    let cancelled = false;
    const load = async () => {
      const { data } = await db.from("reports").select("urgency,status").limit(1000);
      if (!cancelled && data) setRows(data as { urgency: Urgency; status: Status }[]);
    };
    load();
    const channel = db
      .channel("landing-stats")
      .on("postgres_changes", { event: "*", schema: "public", table: "reports" }, load)
      .subscribe();
    return () => {
      cancelled = true;
      db.removeChannel(channel);
    };
  }, []);

  const active = rows?.filter((r) => r.status !== "done") ?? [];
  const stats = [
    { label: "Critical reports now", value: active.filter((r) => r.urgency === "red").length, color: URGENCY.red.color },
    { label: "Active reports", value: active.length, color: "#13211f" },
    { label: "In progress", value: active.filter((r) => r.status === "in_progress").length, color: URGENCY.yellow.color },
    { label: "Resolved", value: rows?.filter((r) => r.status === "done").length ?? 0, color: URGENCY.green.color },
  ];

  return (
    <dl className="grid grid-cols-2 gap-x-8 gap-y-8">
      {stats.map((s) => (
        <div key={s.label} className="border-t border-line pt-4">
          <dd className="font-mono text-4xl font-semibold tracking-tight tabular-nums" style={{ color: s.color }}>
            {rows ? s.value : "…"}
          </dd>
          <dt className="mt-1 text-sm text-ink-soft">{s.label}</dt>
        </div>
      ))}
    </dl>
  );
}
