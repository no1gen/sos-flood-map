"use client";

import type { GeoJSONSource, Map as MapLibreMap, Popup } from "maplibre-gl";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addAnalysisLayers, setGroupVisible } from "@/lib/flood-map";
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
import MapCanvas from "./MapCanvas";

type GeoJSONSourceData = Parameters<GeoJSONSource["setData"]>[0] & object;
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

/** Resolved reports sink to the bottom; the rest go red, amber, green, newest first. */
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
  meta.textContent = `${STATUS[report.status].label}, ${formatTime(report.created_at)}`;
  head.append(badge, meta);
  root.append(head);

  const add = (className: string, text: string) => {
    const el = document.createElement(className === "report-popup-level" ? "div" : "p");
    if (className) el.className = className;
    el.textContent = text;
    root.append(el);
  };
  if (report.water_level) add("report-popup-level", `Water: ${report.water_level}`);
  if (report.description) add("", report.description);
  add("", report.in_flood_zone ? "Satellite: inside the mapped flood." : "Satellite: outside the mapped flood.");
  if (report.comment) add("report-popup-comment", `Resident: ${report.comment}`);
  return root;
}

function toGeoJSON(reports: Report[]): GeoJSONSourceData {
  return {
    type: "FeatureCollection",
    features: reports.map((r) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [r.lng, r.lat] },
      properties: { id: r.id, color: URGENCY[r.urgency].color, done: r.status === "done", red: r.urgency === "red" },
    })),
  };
}

/**
 * Live map + list of ground reports on the satellite flood map.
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

  const map = useRef<MapLibreMap | null>(null);
  const lib = useRef<typeof import("maplibre-gl") | null>(null);
  const popup = useRef<Popup | null>(null);
  const pendingFocus = useRef<string | null>(null);
  const itemEls = useRef(new Map<string, HTMLLIElement>());
  // The map click handler is registered once, so it reads the latest reports through a ref.
  const reportsRef = useRef<Report[]>([]);
  useEffect(() => {
    reportsRef.current = reports;
  }, [reports]);

  const focusReport = useCallback((id: string) => {
    const m = map.current;
    const report = reportsRef.current.find((r) => r.id === id);
    if (!m || !lib.current || !report) return;
    m.flyTo({ center: [report.lng, report.lat], zoom: Math.max(m.getZoom(), 12.5), pitch: 50, duration: 1400 });
    popup.current?.remove();
    popup.current = new lib.current.Popup({ offset: 14, maxWidth: "260px" })
      .setLngLat([report.lng, report.lat])
      .setDOMContent(popupNode(report))
      .addTo(m);
  }, []);

  const onMapReady = useCallback(
    (m: MapLibreMap, l: typeof import("maplibre-gl")) => {
      map.current = m;
      lib.current = l;
      addAnalysisLayers(m);
      // The flood extent stays as context; the detailed exposure layers belong to /analysis.
      setGroupVisible(m, "buildings", false);
      setGroupVisible(m, "roads", false);
      m.setPaintProperty("flood-3d", "fill-extrusion-opacity", 0.5);
      m.setPaintProperty("flood-3d", "fill-extrusion-height", 20);

      m.addSource("reports", { type: "geojson", data: toGeoJSON([]) });
      m.addLayer({
        id: "reports",
        type: "circle",
        source: "reports",
        paint: {
          "circle-radius": ["case", ["get", "red"], 11, 8],
          "circle-color": ["get", "color"],
          "circle-opacity": ["case", ["get", "done"], 0.4, 1],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2.5,
          "circle-stroke-opacity": ["case", ["get", "done"], 0.5, 1],
        },
      });
      m.on("click", "reports", (e) => {
        const id = e.features?.[0]?.properties?.id as string | undefined;
        if (!id) return;
        setSelectedId(id);
        focusReport(id);
      });
      m.on("mouseenter", "reports", () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", "reports", () => (m.getCanvas().style.cursor = ""));
      setMapReady(true);
    },
    [focusReport],
  );

  // Data: first load, then live changes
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

  // Markers follow the visible data
  useEffect(() => {
    const m = map.current;
    if (!mapReady || !m) return;
    (m.getSource("reports") as GeoJSONSource | undefined)?.setData(toGeoJSON(visible));
    if (pendingFocus.current && visible.some((r) => r.id === pendingFocus.current)) {
      const id = pendingFocus.current;
      pendingFocus.current = null;
      // Wait one frame so reportsRef holds the new row.
      requestAnimationFrame(() => focusReport(id));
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
    let done = 0;
    let confirmed = 0;
    for (const r of reports) {
      if (r.in_flood_zone) confirmed++;
      if (r.status === "done") done++;
      else c[r.urgency]++;
    }
    return { ...c, done, confirmed };
  }, [reports]);

  return (
    <div className="relative h-[100dvh] overflow-hidden bg-mist">
      <MapCanvas className="absolute inset-0" panel="right" view={{ center: [68.56, 40.6], zoom: 9.6, pitch: 40 }} onReady={onMapReady} />

      <aside className="panel absolute inset-x-3 bottom-3 flex max-h-[44dvh] flex-col overflow-hidden md:inset-x-auto md:top-3 md:right-3 md:bottom-3 md:max-h-none md:w-[400px]">
        <header className="border-b border-line/70 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <Link href="/" className="font-semibold tracking-tight hover:underline">
              {dispatcher ? "Dispatcher dashboard" : "Live ground reports"}
            </Link>
            <span
              className={`flex items-center gap-1.5 text-xs ${live ? "text-emerald-800" : "text-ink-soft"}`}
              title={live ? "New reports appear automatically" : "No Realtime connection"}
            >
              <span className={`size-2 rounded-full ${live ? "bg-emerald-600" : "bg-line"}`} />
              {live ? "live" : "connecting"}
            </span>
          </div>

          <dl className="mt-3 grid grid-cols-4 gap-2">
            {(Object.keys(URGENCY) as Urgency[]).map((u) => (
              <div key={u}>
                <dd className="font-mono text-2xl font-semibold tabular-nums" style={{ color: URGENCY[u].color }}>
                  {counts[u]}
                </dd>
                <dt className="text-[11px] text-ink-soft">{URGENCY[u].label}</dt>
              </div>
            ))}
            <div>
              <dd className="font-mono text-2xl font-semibold tabular-nums text-water">{counts.confirmed}</dd>
              <dt className="text-[11px] text-ink-soft">In flood map</dt>
            </div>
          </dl>

          <div className="mt-3 flex items-center justify-between gap-2">
            {dispatcher ? (
              <div className="flex rounded-full bg-mist p-0.5 text-xs font-medium">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`rounded-full px-3 py-1 ${
                      filter === f.id ? "bg-paper text-ink shadow-sm" : "text-ink-soft hover:text-ink"
                    }`}
                  >
                    {f.label}
                    {f.id === "done" ? ` ${counts.done}` : f.id === "active" ? ` ${reports.length - counts.done}` : ""}
                  </button>
                ))}
              </div>
            ) : (
              <Link href="/report" className="btn btn-primary btn-sm">
                Report flooding
              </Link>
            )}
            {dispatcher ? (
              <button type="button" onClick={onSignOut} title={email} className="text-xs text-ink-soft hover:text-ink">
                Sign out
              </button>
            ) : (
              <Link href="/analysis" className="text-xs font-medium text-ink-soft hover:text-ink">
                Flood analysis
              </Link>
            )}
          </div>
          {error && <p className="mt-2 rounded-lg bg-red-100 px-2 py-1.5 text-xs text-red-800">{error}</p>}
        </header>

        <ul className="min-h-0 flex-1 overflow-y-auto">
          {!loaded &&
            [0, 1, 2].map((i) => (
              <li key={i} className="flex gap-3 px-4 py-3">
                <div className="size-16 shrink-0 animate-pulse rounded-lg bg-line/60" />
                <div className="flex-1 space-y-2 py-1">
                  <div className="h-3 w-1/2 animate-pulse rounded bg-line/60" />
                  <div className="h-3 w-full animate-pulse rounded bg-line/60" />
                </div>
              </li>
            ))}
          {loaded && visible.length === 0 && (
            <li className="px-4 py-10 text-center text-sm text-ink-soft">
              {reports.length === 0
                ? "No reports yet. Send a photo and a location to the Telegram bot."
                : "No reports in this filter."}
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
                className={`flex cursor-pointer gap-3 px-4 py-3 transition-colors hover:bg-paper/70 ${
                  selectedId === report.id ? "bg-paper" : ""
                } ${freshIds.has(report.id) ? "report-fresh" : ""} ${done ? "opacity-55" : ""}`}
                style={{ boxShadow: `inset 3px 0 0 ${u.color}` }}
              >
                {report.photo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={report.photo_url}
                    alt=""
                    loading="lazy"
                    className="size-16 shrink-0 rounded-lg bg-line object-cover"
                  />
                ) : (
                  <div className="size-16 shrink-0 rounded-lg bg-line" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold" style={{ color: u.color }}>
                      {u.label}
                      {report.water_level ? `, ${report.water_level}` : ""}
                    </span>
                    <span className="shrink-0 font-mono text-ink-soft">{formatTime(report.created_at)}</span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-sm">{report.description}</p>
                  {dispatcher && report.comment && (
                    <p className="mt-1 rounded-lg bg-[#f1e6bd] px-2 py-1 text-xs whitespace-pre-line text-[#4d3d08]">
                      Resident: {report.comment}
                    </p>
                  )}
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="text-xs text-ink-soft">
                      {STATUS[report.status].label}, {SOURCE_LABEL[report.source] ?? report.source}
                      {report.in_flood_zone ? ", in flood map" : ""}
                    </span>
                    {dispatcher && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          changeStatus(report);
                        }}
                        className="btn btn-ghost btn-sm"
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
