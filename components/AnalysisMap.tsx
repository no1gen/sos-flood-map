"use client";

import type { Map as MapLibreMap } from "maplibre-gl";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { addAnalysisLayers, setGroupVisible } from "@/lib/flood-map";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { PUBLIC_COLUMNS, URGENCY, type Report } from "@/lib/types";
import MapCanvas from "./MapCanvas";

interface Impact {
  event: string;
  hazard: { flooded_km2: number; inundation_zone_km2?: number; mean_depth_m: number; p90_depth_m: number };
  exposure: { people: number; buildings: number; roads_km: number; major_roads_km: number; cropland_ha: number };
  vulnerability: { people_by_depth: Record<string, number>; buildings_by_depth: Record<string, number>; curves: string };
  impact: { mean_building_damage_share: number; road_km_equivalent_destroyed: number; cropland_ha_equivalent_lost: number };
  sources: Record<string, string>;
}
interface Stats {
  before: { date: string };
  after: { date: string };
  resolution_m: number;
}
interface Validation {
  reference: string;
  precision: number;
  recall: number;
  iou: number;
  f1: number;
  note?: string;
}

const LAYERS = [
  { id: "flood", label: "Flood extent", hint: "Sentinel-1 radar", color: "#1b4fd6" },
  { id: "buildings", label: "Buildings", hint: "colour is depth", color: "#f97316" },
  { id: "roads", label: "Major roads", hint: "inside the flood", color: "#ffd166" },
  { id: "reports", label: "Ground reports", hint: "from residents", color: "#16a34a" },
] as const;
type LayerId = (typeof LAYERS)[number]["id"];
const PARTS = ["Hazard", "Exposure", "Vulnerability", "Impact", "Validation"] as const;
type Part = (typeof PARTS)[number];

type View = { center: [number, number]; zoom: number; pitch: number; bearing: number };
// Each part of the analysis has a camera angle that shows it best.
const VIEWS: Record<Part, View> = {
  Hazard: { center: [68.54, 40.59], zoom: 10.2, pitch: 60, bearing: -25 },
  Exposure: { center: [68.57, 40.57], zoom: 11, pitch: 50, bearing: 30 },
  Vulnerability: { center: [68.56, 40.6], zoom: 11.4, pitch: 45, bearing: -40 },
  Impact: { center: [68.52, 40.55], zoom: 9.8, pitch: 35, bearing: 10 },
  Validation: { center: [68.55, 40.58], zoom: 9.6, pitch: 0, bearing: 0 },
};

const fmt = (n: number | undefined) => (typeof n === "number" ? n.toLocaleString("en-US") : "n/a");
const load = async <T,>(name: string): Promise<T | null> => {
  try {
    const res = await fetch(`/data/${name}`);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
};

function Big({ value, unit, label }: { value: string; unit?: string; label: string }) {
  return (
    <div className="border-t border-line/70 pt-3">
      <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums md:text-3xl">
        {value}
        {unit && <span className="ml-1 text-base font-medium text-ink-soft">{unit}</span>}
      </div>
      <div className="mt-0.5 text-sm text-ink-soft">{label}</div>
    </div>
  );
}

/** Satellite flood analysis on a WebGL map: hazard, exposure, vulnerability, impact, validation. */
export default function AnalysisMap() {
  const [impact, setImpact] = useState<Impact | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [validation, setValidation] = useState<Validation | null>(null);
  const [reportCount, setReportCount] = useState<{ total: number; confirmed: number } | null>(null);
  const [visible, setVisible] = useState<Record<LayerId, boolean>>({ flood: true, buildings: true, roads: true, reports: true });
  const [part, setPart] = useState<Part>("Hazard");
  const [loaded, setLoaded] = useState(false);
  const map = useRef<MapLibreMap | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([load<Impact>("impact.json"), load<Stats>("flood_stats.json"), load<Validation>("validation.json")]).then(
      ([i, s, v]) => {
        if (cancelled) return;
        setImpact(i?.hazard ? i : null);
        setStats(s);
        setValidation(v?.reference ? v : null);
        setLoaded(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const onReady = useCallback(async (m: MapLibreMap) => {
    map.current = m;
    if (window.innerWidth < 768) m.jumpTo({ zoom: VIEWS.Hazard.zoom - 1.1 });
    addAnalysisLayers(m);
    const { data } = await supabaseBrowser()
      .from("reports")
      .select(PUBLIC_COLUMNS)
      .limit(500)
      .overrideTypes<Report[], { merge: false }>();
    if (!data || !map.current) return;
    setReportCount({ total: data.length, confirmed: data.filter((r) => r.in_flood_zone).length });
    m.addSource("reports", {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: data.map((r) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [r.lng, r.lat] },
          properties: { color: URGENCY[r.urgency].color, confirmed: !!r.in_flood_zone },
        })),
      },
    });
    m.addLayer({
      id: "reports",
      type: "circle",
      source: "reports",
      paint: {
        "circle-radius": 8,
        "circle-color": ["get", "color"],
        // Dark ring: the report lies inside the satellite flood extent.
        "circle-stroke-color": ["case", ["get", "confirmed"], "#13211f", "#ffffff"],
        "circle-stroke-width": 2.5,
      },
    });
  }, []);

  const toggle = (id: LayerId) => {
    const next = !visible[id];
    setVisible({ ...visible, [id]: next });
    const m = map.current;
    if (!m) return;
    if (id === "reports") {
      if (m.getLayer("reports")) m.setLayoutProperty("reports", "visibility", next ? "visible" : "none");
    } else setGroupVisible(m, id, next);
  };

  const show = (p: Part) => {
    setPart(p);
    const narrow = window.innerWidth < 768;
    // A phone screen shows less ground, so the camera sits a little further back.
    map.current?.flyTo({ ...VIEWS[p], zoom: VIEWS[p].zoom - (narrow ? 1.1 : 0), duration: 1800 });
  };

  return (
    <div className="relative h-[100dvh] overflow-hidden bg-mist">
      <MapCanvas className="absolute inset-0" panel="right" view={VIEWS.Hazard} onReady={onReady} />

      {/* Layer switches */}
      {/* Phones: layer switches as chips along the top */}
      <div className="absolute top-3 right-3 left-14 flex flex-wrap justify-end gap-1.5 md:hidden">
        {LAYERS.map((l) => (
          <button
            key={l.id}
            type="button"
            aria-pressed={visible[l.id]}
            onClick={() => toggle(l.id)}
            className={`panel flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium ${
              visible[l.id] ? "" : "opacity-55"
            }`}
          >
            <span className="size-2.5 rounded-full" style={{ background: l.color }} />
            {l.label}
          </button>
        ))}
      </div>

      <div className="panel absolute bottom-3 left-3 hidden p-3 md:block">
        <fieldset className="space-y-1.5">
          <legend className="sr-only">Map layers</legend>
          {LAYERS.map((l) => (
            <label key={l.id} className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" checked={visible[l.id]} onChange={() => toggle(l.id)} className="accent-water" />
              <span className="size-3 rounded-full" style={{ background: l.color }} />
              <span className="font-medium">{l.label}</span>
              <span className="text-xs text-ink-soft">{l.hint}</span>
            </label>
          ))}
        </fieldset>
      </div>

      <aside className="panel absolute inset-x-3 bottom-3 flex max-h-[44dvh] flex-col overflow-hidden md:inset-x-auto md:top-3 md:right-3 md:bottom-3 md:max-h-none md:w-[420px]">
        <header className="border-b border-line/70 px-4 pt-3 pb-3 md:px-5 md:pt-4">
          <Link href="/" className="text-xs font-medium text-ink-soft hover:text-ink">
            SOS Flood Map
          </Link>
          <h1 className="mt-0.5 text-lg font-semibold tracking-tight md:mt-1 md:text-xl">Sardoba dam failure, 1 May 2020</h1>
          {stats && (
            <p className="mt-1 text-xs text-ink-soft">
              Sentinel-1 radar, {stats.before.date} against {stats.after.date}, {stats.resolution_m} m grid
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-1 text-xs font-medium">
            {PARTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => show(p)}
                className={`rounded-full px-2.5 py-1.5 whitespace-nowrap transition-colors ${
                  part === p ? "bg-ink text-white" : "bg-mist text-ink-soft hover:text-ink"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-5">
          {!loaded && (
            <div className="space-y-3">
              <div className="h-8 w-2/3 animate-pulse rounded bg-line/60" />
              <div className="h-20 animate-pulse rounded bg-line/60" />
            </div>
          )}
          {loaded && !impact && (
            <p className="rounded-lg bg-[#f1e6bd] px-3 py-2 text-sm text-[#4d3d08]">
              No analysis results published yet. Run the scripts in the analysis folder.
            </p>
          )}

          {impact && part === "Hazard" && (
            <>
              <p className="text-sm leading-relaxed text-ink-soft">
                Where the water is. Standing open water on the radar pass, four days after the breach.
              </p>
              <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4">
                <Big value={fmt(impact.hazard.flooded_km2)} unit="km²" label="open water" />
                <Big value={fmt(impact.hazard.inundation_zone_km2)} unit="km²" label="with enclosed gaps" />
                <Big value={String(impact.hazard.mean_depth_m)} unit="m" label="mean depth" />
                <Big value={String(impact.hazard.p90_depth_m)} unit="m" label="90th percentile depth" />
              </div>
              <p className="mt-4 text-xs leading-relaxed text-ink-soft">
                Light blue marks built-up gaps enclosed by water, which radar cannot see directly. Depth is a rough
                estimate from a 30 m elevation model.
              </p>
            </>
          )}

          {impact && part === "Exposure" && (
            <>
              <p className="text-sm leading-relaxed text-ink-soft">What sits inside the flooded area.</p>
              <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4">
                <Big value={fmt(impact.exposure.people)} label="people" />
                <Big value={fmt(impact.exposure.cropland_ha)} unit="ha" label="cropland" />
                <Big value={fmt(impact.exposure.roads_km)} unit="km" label="roads" />
                <Big value={fmt(impact.exposure.major_roads_km)} unit="km" label="major roads" />
              </div>
              <p className="mt-4 text-xs leading-relaxed text-ink-soft">
                {fmt(impact.exposure.buildings)} mapped buildings are inside. OpenStreetMap coverage is incomplete here,
                so population is the more reliable measure.
              </p>
            </>
          )}

          {impact && part === "Vulnerability" && (
            <>
              <p className="text-sm leading-relaxed text-ink-soft">How hard each thing is hit depends on depth.</p>
              <div className="mt-4 space-y-4">
                {Object.keys(impact.vulnerability.people_by_depth).map((k) => (
                  <div key={k} className="flex items-baseline justify-between border-t border-line/70 pt-3">
                    <span className="text-sm">{k}</span>
                    <span className="font-mono text-2xl font-semibold tabular-nums">
                      {fmt(impact.vulnerability.people_by_depth[k])}
                      <span className="ml-1 text-sm font-medium text-ink-soft">people</span>
                    </span>
                  </div>
                ))}
              </div>
              <p className="mt-4 text-xs leading-relaxed text-ink-soft">Damage curves: {impact.vulnerability.curves}.</p>
            </>
          )}

          {impact && part === "Impact" && (
            <>
              <p className="text-sm leading-relaxed text-ink-soft">
                Hazard, exposure and vulnerability combined into an estimated loss.
              </p>
              <div className="mt-4 grid gap-y-4">
                <Big value={fmt(impact.impact.cropland_ha_equivalent_lost)} unit="ha" label="of harvest lost, full-loss equivalent" />
                <Big value={fmt(impact.impact.road_km_equivalent_destroyed)} unit="km" label="of road value lost, full-loss equivalent" />
                <Big
                  value={`${Math.round(impact.impact.mean_building_damage_share * 100)}%`}
                  label="average damage per affected building"
                />
              </div>
            </>
          )}

          {part === "Validation" && (
            <>
              <p className="text-sm leading-relaxed text-ink-soft">
                The radar map against an independent optical map from Sentinel-2, on cloud-free pixels.
              </p>
              {validation ? (
                <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4">
                  <Big value={`${Math.round(validation.precision * 100)}%`} label="precision" />
                  <Big value={`${Math.round(validation.recall * 100)}%`} label="recall" />
                  <Big value={validation.f1.toFixed(2)} label="F1 score" />
                  <Big value={validation.iou.toFixed(2)} label="overlap (IoU)" />
                </div>
              ) : (
                <p className="mt-3 text-sm text-ink-soft">Reference comparison not published yet.</p>
              )}
              {reportCount && (
                <p className="mt-4 text-sm">
                  Ground check: <b>{reportCount.confirmed}</b> of <b>{reportCount.total}</b> resident reports fall inside
                  the mapped flood (dark ring on the map).
                </p>
              )}
              {validation?.note && <p className="mt-3 text-xs leading-relaxed text-ink-soft">{validation.note}.</p>}
            </>
          )}
        </div>

        <footer className="flex gap-2 border-t border-line/70 px-4 py-2.5 md:px-5 md:py-3">
          <Link href="/map" className="btn btn-ink btn-sm">
            Live reports
          </Link>
          <Link href="/report" className="btn btn-ghost btn-sm">
            Report flooding
          </Link>
        </footer>
      </aside>
    </div>
  );
}
