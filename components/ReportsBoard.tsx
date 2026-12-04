"use client";

import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import {
  DISPATCHER_COLUMNS,
  PUBLIC_COLUMNS,
  SOURCE_LABEL,
  STATUS,
  URGENCY,
  type Report,
  type Status,
  type Urgency,
} from "@/lib/types";

// Centre of the study area: Sardoba flood, Syrdarya region.
const CENTER: [number, number] = [40.58, 68.56];

type StatusFilter = "active" | "all" | "done";
const FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "active", label: "Active" },
  { id: "all", label: "All" },
  { id: "done", label: "Resolved" },
];

function formatTime(iso: string): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? time : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
}

/** Done reports sink to the bottom; the rest go red → yellow → green, newest first. */
function sortReports(reports: Report[]): Report[] {
  return [...reports].sort(
    (a, b) =>
      Number(a.status === "done") - Number(b.status === "done") ||
      URGENCY[a.urgency].order - URGENCY[b.urgency].order ||
      b.created_at.localeCompare(a.created_at),
  );
}

/** Built with DOM nodes and textContent, so text from the database is never parsed as HTML. */
function popupNode(report: Report): HTMLElement {
  const u = URGENCY[report.urgency];
  const root = document.createElement("div");
  root.className = "report-popup";

  if (report.photo_url) {
    const link = document.createElement("a");
    link.href = report.photo_url;
    link.target = "_blank";
    link.rel = "noreferrer";
    const img = document.createElement("img");
    img.src = report.photo_url;
    img.alt = "Photo from the scene";
    link.append(img);
    root.append(link);
  }

  const head = document.createElement("div");
  head.className = "report-popup-head";
  const badge = document.createElement("span");
  badge.className = "report-popup-badge";
  badge.style.background = u.color;
  badge.textContent = u.label;
  const meta = document.createElement("span");
  meta.textContent = `${STATUS[report.status].label} · ${formatTime(report.created_at)}`;
  head.append(badge, meta);
  root.append(head);

  if (report.water_level) {
    const level = document.createElement("div");
    level.className = "report-popup-level";
    level.textContent = `Water: ${report.water_level}`;
    root.append(level);
  }
  if (report.description) {
    const text = document.createElement("p");
    text.textContent = report.description;
    root.append(text);
  }
  if (report.comment) {
    const comment = document.createElement("p");
    comment.className = "report-popup-comment";
    comment.textContent = `Resident: ${report.comment}`;
    root.append(comment);
  }
  return root;
}

function markerStyle(report: Report): Leaflet.CircleMarkerOptions {
  const done = report.status === "done";
  return {
    radius: report.urgency === "red" && !done ? 12 : 9,
    color: "#ffffff",
    weight: 2,
    fillColor: URGENCY[report.urgency].color,
    fillOpacity: done ? 0.35 : 0.95,
    opacity: done ? 0.6 : 1,
  };
}

/**
 * Live map + list of reports.
 * Public mode is read-only. Dispatcher mode (signed-in user) adds comments, filters and status buttons.
 */
export default function ReportsBoard({
  dispatcher = false,
  email,
  onSignOut,
}: {
  dispatcher?: boolean;
  email?: string;
  onSignOut?: () => void;
}) {
  const [reports, setReports] = useState<Report[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<StatusFilter>(dispatcher ? "active" : "all");
  const [live, setLive] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const mapEl = useRef<HTMLDivElement>(null);
  const leaflet = useRef<typeof Leaflet | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const markers = useRef(new Map<string, Leaflet.CircleMarker>());
  const pendingFocus = useRef<string | null>(null);
  const itemEls = useRef(new Map<string, HTMLLIElement>());

  // 1. Map
  useEffect(() => {
    let cancelled = false;
    const markerStore = markers.current;
    import("leaflet").then((L) => {
      if (cancelled || !mapEl.current) return;
      leaflet.current = L;
      const m = L.map(mapEl.current).setView(CENTER, 10);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(m);
      map.current = m;
      setMapReady(true);
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      markerStore.clear();
      setMapReady(false);
    };
  }, []);

  // 2. Data: first load, then live changes
  useEffect(() => {
    const db = supabaseBrowser();
    const columns = dispatcher ? DISPATCHER_COLUMNS : PUBLIC_COLUMNS;
    let cancelled = false;

    const load = async () => {
      const { data, error } = await db
        .from("reports")
        .select(columns)
        .order("created_at", { ascending: false })
        .limit(500)
        .overrideTypes<Report[], { merge: false }>();
      if (cancelled) return;
      if (error) setError(`Could not load reports: ${error.message}`);
      else setReports(data);
      setLoaded(true);
    };

    const channel = db
      .channel(`reports-live-${dispatcher ? "dispatcher" : "public"}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "reports" }, (payload) => {
        if (payload.eventType === "DELETE") {
          const id = (payload.old as { id: string }).id;
          setReports((prev) => prev.filter((r) => r.id !== id));
          return;
        }
        const row = payload.new as Report;
        setReports((prev) =>
          prev.some((r) => r.id === row.id)
            ? prev.map((r) => (r.id === row.id ? { ...r, ...row } : r))
            : [row, ...prev],
        );
        if (payload.eventType === "INSERT") {
          pendingFocus.current = row.id;
          setSelectedId(row.id);
          setFreshIds((prev) => new Set(prev).add(row.id));
          setTimeout(() => {
            setFreshIds((prev) => {
              const next = new Set(prev);
              next.delete(row.id);
              return next;
            });
          }, 6000);
        }
      })
      .subscribe((status) => {
        setLive(status === "SUBSCRIBED");
        // Reload on every (re)subscribe so nothing is missed while the socket was down.
        if (status === "SUBSCRIBED") load();
      });

    load();
    return () => {
      cancelled = true;
      db.removeChannel(channel);
    };
  }, [dispatcher]);

  const visible = useMemo(() => {
    const filtered = reports.filter((r) =>
      filter === "all" ? true : filter === "done" ? r.status === "done" : r.status !== "done",
    );
    return sortReports(filtered);
  }, [reports, filter]);

  const focusReport = useCallback((id: string) => {
    const marker = markers.current.get(id);
    const m = map.current;
    if (!marker || !m) return;
    m.flyTo(marker.getLatLng(), Math.max(m.getZoom(), 15), { duration: 0.8 });
    marker.openPopup();
  }, []);

  // 3. Markers follow the visible data
  useEffect(() => {
    const L = leaflet.current;
    const m = map.current;
    if (!mapReady || !L || !m) return;

    const seen = new Set<string>();
    for (const report of visible) {
      seen.add(report.id);
      let marker = markers.current.get(report.id);
      if (!marker) {
        marker = L.circleMarker([report.lat, report.lng], markerStyle(report)).addTo(m);
        marker.bindPopup(popupNode(report), { maxWidth: 260, minWidth: 220 });
        marker.on("click", () => setSelectedId(report.id));
        markers.current.set(report.id, marker);
      } else {
        marker.setStyle(markerStyle(report));
        marker.setRadius(markerStyle(report).radius!);
        marker.setPopupContent(popupNode(report));
      }
      if (report.urgency === "red" && report.status !== "done") marker.bringToFront();
    }
    for (const [id, marker] of markers.current) {
      if (!seen.has(id)) {
        marker.remove();
        markers.current.delete(id);
      }
    }

    if (pendingFocus.current && markers.current.has(pendingFocus.current)) {
      focusReport(pendingFocus.current);
      pendingFocus.current = null;
    }
  }, [visible, mapReady, focusReport]);

  useEffect(() => {
    if (selectedId) itemEls.current.get(selectedId)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedId]);

  const changeStatus = async (report: Report) => {
    const next: Status = STATUS[report.status].next;
    setError(null);
    setReports((prev) => prev.map((r) => (r.id === report.id ? { ...r, status: next } : r)));
    try {
      const { data } = await supabaseBrowser().auth.getSession();
      const res = await fetch(`/api/reports/${report.id}/status`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${data.session?.access_token ?? ""}`,
        },
        body: JSON.stringify({ status: next }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
    } catch (e) {
      setReports((prev) => prev.map((r) => (r.id === report.id ? { ...r, status: report.status } : r)));
      setError(`Status was not saved: ${(e as Error).message}`);
    }
  };

  const counts = useMemo(() => {
    const c: Record<Urgency, number> = { red: 0, yellow: 0, green: 0 };
    let inProgress = 0;
    let done = 0;
    for (const r of reports) {
      if (r.status === "done") done++;
      else {
        c[r.urgency]++;
        if (r.status === "in_progress") inProgress++;
      }
    }
    return { ...c, inProgress, done };
  }, [reports]);

  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <div ref={mapEl} className="min-h-0 flex-1" />

      <aside className="flex h-[50dvh] flex-col border-t border-slate-200 bg-white md:h-auto md:w-[400px] md:border-t-0 md:border-l">
        <header className="border-b border-slate-200 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <Link href="/" className="text-base font-semibold text-slate-900 hover:underline">
              {dispatcher ? "Dispatcher dashboard" : "SOS Flood Map"}
            </Link>
            <span
              className={`flex items-center gap-1.5 text-xs ${live ? "text-emerald-700" : "text-slate-400"}`}
              title={live ? "New reports appear automatically" : "No Realtime connection"}
            >
              <span className={`size-2 rounded-full ${live ? "animate-pulse bg-emerald-500" : "bg-slate-300"}`} />
              {live ? "live" : "connecting…"}
            </span>
          </div>

          <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-slate-600">
            {(Object.keys(URGENCY) as Urgency[]).map((u) => (
              <span key={u} className="flex items-center gap-1.5 rounded-full bg-slate-100 px-2 py-1">
                <span className="size-2.5 rounded-full" style={{ background: URGENCY[u].color }} />
                {URGENCY[u].label}: <b className="text-slate-900">{counts[u]}</b>
              </span>
            ))}
            {dispatcher && (
              <>
                <span className="rounded-full bg-slate-100 px-2 py-1">
                  In progress: <b className="text-slate-900">{counts.inProgress}</b>
                </span>
                <span className="rounded-full bg-slate-100 px-2 py-1">
                  Resolved: <b className="text-slate-900">{counts.done}</b>
                </span>
              </>
            )}
          </div>

          <div className="mt-3 flex items-center justify-between gap-2">
            {dispatcher ? (
              <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`rounded-md px-2.5 py-1 ${
                      filter === f.id ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            ) : (
              <Link
                href="/report"
                className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
              >
                Report flooding
              </Link>
            )}
            {dispatcher ? (
              <button
                type="button"
                onClick={onSignOut}
                title={email}
                className="truncate text-xs text-slate-500 hover:text-slate-900"
              >
                Sign out
              </button>
            ) : (
              <Link href="/dashboard" className="text-xs text-slate-500 hover:text-slate-900">
                Dispatchers →
              </Link>
            )}
          </div>
          {error && <p className="mt-2 rounded bg-red-50 px-2 py-1.5 text-xs text-red-700">{error}</p>}
        </header>

        <ul className="min-h-0 flex-1 overflow-y-auto">
          {loaded && visible.length === 0 && (
            <li className="px-4 py-8 text-center text-sm text-slate-500">
              {reports.length === 0 ? "No reports yet." : "No reports in this filter."}
            </li>
          )}
          {visible.map((report) => {
            const u = URGENCY[report.urgency];
            const done = report.status === "done";
            return (
              <li
                key={report.id}
                ref={(el) => {
                  if (el) itemEls.current.set(report.id, el);
                  else itemEls.current.delete(report.id);
                }}
                onClick={() => {
                  setSelectedId(report.id);
                  focusReport(report.id);
                }}
                className={`flex cursor-pointer gap-3 border-b border-slate-100 px-4 py-3 transition-colors hover:bg-slate-50 ${
                  selectedId === report.id ? "bg-slate-100" : ""
                } ${freshIds.has(report.id) ? "report-fresh" : ""} ${done ? "opacity-55" : ""}`}
                style={{ boxShadow: `inset 4px 0 0 ${u.color}` }}
              >
                {report.photo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={report.photo_url}
                    alt=""
                    loading="lazy"
                    className="size-16 shrink-0 rounded-md bg-slate-200 object-cover"
                  />
                ) : (
                  <div className="size-16 shrink-0 rounded-md bg-slate-200" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold" style={{ color: u.color }}>
                      {u.label}
                      {report.water_level ? ` · ${report.water_level}` : ""}
                    </span>
                    <span className="shrink-0 text-slate-400">{formatTime(report.created_at)}</span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-sm text-slate-700">{report.description}</p>
                  {dispatcher && report.comment && (
                    <p className="mt-1 rounded bg-amber-50 px-2 py-1 text-xs whitespace-pre-line text-amber-900">
                      Resident: {report.comment}
                    </p>
                  )}
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-500">
                      {STATUS[report.status].label} · {SOURCE_LABEL[report.source] ?? report.source}
                      {report.in_flood_zone ? " · 🛰 in mapped flood" : ""}
                    </span>
                    {dispatcher && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          changeStatus(report);
                        }}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:border-slate-400 hover:bg-slate-50 active:bg-slate-100"
                      >
                        {STATUS[report.status].action}
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </aside>
    </div>
  );
}
