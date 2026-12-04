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
    { label: "Критичных сейчас", value: active.filter((r) => r.urgency === "red").length, color: URGENCY.red.color },
    { label: "Активных заявок", value: active.length, color: "#0f172a" },
    { label: "В работе", value: active.filter((r) => r.status === "in_progress").length, color: URGENCY.yellow.color },
    { label: "Закрыто", value: rows?.filter((r) => r.status === "done").length ?? 0, color: URGENCY.green.color },
  ];

  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {stats.map((s) => (
        <div key={s.label} className="rounded-xl border border-slate-200 bg-white p-4">
          <dd className="text-3xl font-semibold tabular-nums" style={{ color: s.color }}>
            {rows ? s.value : "—"}
          </dd>
          <dt className="mt-1 text-sm text-slate-600">{s.label}</dt>
        </div>
      ))}
    </dl>
  );
}
