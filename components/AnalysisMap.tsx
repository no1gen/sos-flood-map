"use client";

import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { PUBLIC_COLUMNS, URGENCY, type Report } from "@/lib/types";

interface Impact {
  event: string;
  hazard: { flooded_km2: number; inundation_zone_km2?: number; mean_depth_m: number; p90_depth_m: number; area_km2_by_depth: Record<string, number>; method: string };
  exposure: { people: number; buildings: number; buildings_in_study_area: number; roads_km: number; major_roads_km: number; cropland_ha: number };
  vulnerability: { people_by_depth: Record<string, number>; buildings_by_depth: Record<string, number>; curves: string };
  impact: { building_equivalents_destroyed: number; mean_building_damage_share: number; road_km_equivalent_destroyed: number; cropland_ha_equivalent_lost: number };
  sources: Record<string, string>;
}
interface Stats {
  before: { date: string };
  after: { date: string };
  bbox_wgs84: [number, number, number, number];
  resolution_m: number;
  water_threshold_db: number;
}
interface Validation {
  reference: string;
  precision: number;
  recall: number;
  iou: number;
  f1: number;
  note?: string;
}

const SEVERITY_COLOR: Record<string, string> = { low: "#fbbf24", moderate: "#f97316", high: "#b91c1c" };
const LAYERS = [
  { id: "flood", label: "Flood extent (Sentinel-1)", color: "#2563eb" },
  { id: "buildings", label: "Affected buildings (by depth)", color: "#f97316" },
  { id: "roads", label: "Affected major roads", color: "#7c3aed" },
  { id: "reports", label: "Ground reports from residents", color: "#16a34a" },
] as const;
type LayerId = (typeof LAYERS)[number]["id"];

const fmt = (n: number) => n.toLocaleString("en-US");
const load = async <T,>(name: string): Promise<T | null> => {
  try {
    const res = await fetch(`/data/${name}`);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
};

/** Satellite flood analysis: hazard, exposure, vulnerability and impact on one map. */
export default function AnalysisMap() {
  const [impact, setImpact] = useState<Impact | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [validation, setValidation] = useState<Validation | null>(null);
  const [reportCount, setReportCount] = useState<{ total: number; confirmed: number } | null>(null);
  const [visible, setVisible] = useState<Record<LayerId, boolean>>({ flood: true, buildings: true, roads: true, reports: true });
  const [missing, setMissing] = useState(false);

  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layers = useRef<Partial<Record<LayerId, Leaflet.Layer>>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      if (cancelled || !mapEl.current) return;
      // Canvas renderer: thousands of building points stay smooth.
      const m = L.map(mapEl.current, { preferCanvas: true }).setView([40.6, 68.55], 10);
      map.current = m;
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Flood: Copernicus Sentinel-1',
      }).addTo(m);

      const [flood, zone, buildings, roads, impactData, statsData, validationData] = await Promise.all([
        load<GeoJSON.FeatureCollection>("flood_extent.json"),
        load<GeoJSON.FeatureCollection>("inundation_zone.json"),
        load<GeoJSON.FeatureCollection>("buildings_affected.json"),
        load<GeoJSON.FeatureCollection>("roads_affected.json"),
        load<Impact>("impact.json"),
        load<Stats>("flood_stats.json"),
        load<Validation>("validation.json"),
      ]);
      if (cancelled) return;
      setImpact(impactData);
      setStats(statsData);
      setValidation(validationData);
      setMissing(!flood || flood.features.length === 0);

      if (statsData) {
        const [w, s, e, n] = statsData.bbox_wgs84;
        L.rectangle([[s, w], [n, e]], { color: "#475569", weight: 1, dashArray: "4 4", fill: false, interactive: false }).addTo(m);
        m.fitBounds([[s, w], [n, e]]);
      }
      if (flood) {
        const group = L.layerGroup();
        // Lighter blue: built-up gaps enclosed by water, which radar cannot see directly.
        if (zone) {
          L.geoJSON(zone, { style: { stroke: false, fillColor: "#60a5fa", fillOpacity: 0.45 }, interactive: false }).addTo(group);
        }
        L.geoJSON(flood, {
          style: { color: "#1d4ed8", weight: 1, fillColor: "#2563eb", fillOpacity: 0.45 },
          interactive: false,
        }).addTo(group);
        layers.current.flood = group.addTo(m);
      }
      if (roads) {
        layers.current.roads = L.geoJSON(roads, {
          style: { color: "#7c3aed", weight: 3, opacity: 0.85 },
          onEachFeature: (f, layer) =>
            layer.bindPopup(`${f.properties?.name ?? f.properties?.highway ?? "Road"}: ${f.properties?.flooded_km} km flooded`),
        }).addTo(m);
      }
      if (buildings) {
        layers.current.buildings = L.geoJSON(buildings, {
          pointToLayer: (f, latlng) =>
            L.circleMarker(latlng, {
              radius: 3,
              stroke: false,
              fillColor: SEVERITY_COLOR[f.properties?.severity] ?? "#f97316",
              fillOpacity: 0.9,
            }),
          onEachFeature: (f, layer) =>
            layer.bindPopup(
              `Building · est. depth ${f.properties?.depth_m} m · damage ${Math.round((f.properties?.damage ?? 0) * 100)}%`,
            ),
        }).addTo(m);
      }

      const { data } = await supabaseBrowser()
        .from("reports")
        .select(PUBLIC_COLUMNS)
        .limit(500)
        .overrideTypes<Report[], { merge: false }>();
      if (cancelled || !data) return;
      setReportCount({ total: data.length, confirmed: data.filter((r) => r.in_flood_zone).length });
      layers.current.reports = L.layerGroup(
        data.map((r) =>
          L.circleMarker([r.lat, r.lng], {
            radius: 8,
            color: r.in_flood_zone ? "#111827" : "#ffffff",
            weight: 2,
            fillColor: URGENCY[r.urgency].color,
            fillOpacity: 1,
          }).bindPopup(
            `<b>${URGENCY[r.urgency].label}</b> · water: ${r.water_level ?? "?"}<br>${
              r.in_flood_zone ? "🛰 inside mapped flood extent" : "outside mapped flood extent"
            }`,
          ),
        ),
      ).addTo(m);
    })();
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      layers.current = {};
    };
  }, []);

  const toggle = (id: LayerId) => {
    const next = !visible[id];
    setVisible({ ...visible, [id]: next });
    const layer = layers.current[id];
    if (!layer || !map.current) return;
    if (next) layer.addTo(map.current);
    else layer.remove();
  };

  const card = "rounded-lg border border-slate-200 p-3";
  const label = "text-xs text-slate-500";
  const value = "text-xl font-semibold tabular-nums text-slate-900";

  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <div ref={mapEl} className="min-h-0 flex-1" />

      <aside className="h-[55dvh] overflow-y-auto border-t border-slate-200 bg-white md:h-auto md:w-[420px] md:border-t-0 md:border-l">
        <div className="space-y-5 p-4">
          <header>
            <Link href="/" className="text-xs text-slate-500 hover:text-slate-900">
              ← SOS Flood Map
            </Link>
            <h1 className="mt-1 text-lg font-semibold text-slate-900">Flood impact analysis</h1>
            <p className="text-sm text-slate-600">{impact?.event ?? "Sardoba dam failure, Uzbekistan, 1 May 2020"}</p>
            {stats && (
              <p className="mt-1 text-xs text-slate-500">
                Sentinel-1 radar, {stats.before.date} (before) vs {stats.after.date} (after), {stats.resolution_m} m grid
              </p>
            )}
            {missing && (
              <p className="mt-2 rounded bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
                No analysis results published yet. Run the scripts in <code>analysis/</code>.
              </p>
            )}
          </header>

          <fieldset className="space-y-1.5">
            <legend className="sr-only">Map layers</legend>
            {LAYERS.map((l) => (
              <label key={l.id} className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={visible[l.id]} onChange={() => toggle(l.id)} />
                <span className="size-3 rounded-sm" style={{ background: l.color }} />
                {l.label}
              </label>
            ))}
            <p className="pt-1 text-xs text-slate-500">
              Building colour = estimated depth:{" "}
              <span style={{ color: SEVERITY_COLOR.low }}>■</span> &lt;0.5 m{" "}
              <span style={{ color: SEVERITY_COLOR.moderate }}>■</span> 0.5–1.5 m{" "}
              <span style={{ color: SEVERITY_COLOR.high }}>■</span> &gt;1.5 m
            </p>
          </fieldset>

          {impact && (
            <>
              <section>
                <h2 className="text-sm font-semibold text-slate-900">1. Hazard — where the water is</h2>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <div className={card}>
                    <div className={value}>{fmt(impact.hazard.flooded_km2)}</div>
                    <div className={label}>km² open water</div>
                  </div>
                  <div className={card}>
                    <div className={value}>{impact.hazard.mean_depth_m}</div>
                    <div className={label}>mean depth, m</div>
                  </div>
                  <div className={card}>
                    <div className={value}>{impact.hazard.p90_depth_m}</div>
                    <div className={label}>90th pct depth, m</div>
                  </div>
                </div>
              </section>

              <p className="-mt-3 text-xs text-slate-500">
                Standing water on the radar pass, 4 days after the breach. Light blue = enclosed built-up gaps counted
                as inundated ({impact.hazard.inundation_zone_km2} km² in total). Depth is a rough estimate from a 30 m
                elevation model.
              </p>

              <section>
                <h2 className="text-sm font-semibold text-slate-900">2. Exposure — what is inside it</h2>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <div className={card}>
                    <div className={value}>{fmt(impact.exposure.people)}</div>
                    <div className={label}>people</div>
                  </div>
                  <div className={card}>
                    <div className={value}>{fmt(impact.exposure.buildings)}</div>
                    <div className={label}>buildings</div>
                  </div>
                  <div className={card}>
                    <div className={value}>{fmt(impact.exposure.roads_km)}</div>
                    <div className={label}>km of roads ({fmt(impact.exposure.major_roads_km)} major)</div>
                  </div>
                  <div className={card}>
                    <div className={value}>{fmt(impact.exposure.cropland_ha)}</div>
                    <div className={label}>ha of cropland</div>
                  </div>
                </div>
              </section>

              <section>
                <h2 className="text-sm font-semibold text-slate-900">3. Vulnerability — how hard it is hit</h2>
                <table className="mt-2 w-full text-sm">
                  <thead className="text-left text-xs text-slate-500">
                    <tr>
                      <th className="py-1 font-normal">Water depth</th>
                      <th className="py-1 text-right font-normal">People</th>
                      <th className="py-1 text-right font-normal">Buildings</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.keys(impact.vulnerability.buildings_by_depth).map((k) => (
                      <tr key={k} className="border-t border-slate-100">
                        <td className="py-1 text-slate-700">{k}</td>
                        <td className="py-1 text-right tabular-nums">{fmt(impact.vulnerability.people_by_depth[k] ?? 0)}</td>
                        <td className="py-1 text-right tabular-nums">{fmt(impact.vulnerability.buildings_by_depth[k])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-1 text-xs text-slate-500">
                  Damage curves: {impact.vulnerability.curves}. Building counts depend on OpenStreetMap coverage, which
                  is incomplete here; the population figure is the more reliable measure.
                </p>
              </section>

              <section>
                <h2 className="text-sm font-semibold text-slate-900">4. Impact — estimated loss</h2>
                <ul className="mt-2 space-y-1 text-sm text-slate-700">
                  <li>
                    <b>{Math.round(impact.impact.mean_building_damage_share * 100)}%</b> average damage per affected building
                    (≈ <b>{fmt(impact.impact.building_equivalents_destroyed)}</b> buildings in lost value)
                  </li>
                  <li>
                    ≈ <b>{fmt(impact.impact.road_km_equivalent_destroyed)}</b> km of road value lost
                  </li>
                  <li>
                    ≈ <b>{fmt(impact.impact.cropland_ha_equivalent_lost)}</b> ha of harvest lost
                  </li>
                </ul>
              </section>
            </>
          )}

          <section>
            <h2 className="text-sm font-semibold text-slate-900">Validation</h2>
            {validation ? (
              <>
                <div className="mt-2 grid grid-cols-4 gap-2 text-center">
                  {(["precision", "recall", "f1", "iou"] as const).map((k) => (
                    <div key={k} className={card}>
                      <div className="text-lg font-semibold tabular-nums">{Math.round(validation[k] * 100)}%</div>
                      <div className={label}>{k === "iou" ? "IoU" : k === "f1" ? "F1" : k}</div>
                    </div>
                  ))}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Against: {validation.reference}. {validation.note}
                </p>
              </>
            ) : (
              <p className="mt-1 text-xs text-slate-500">Reference comparison not published yet.</p>
            )}
            {reportCount && (
              <p className="mt-2 text-sm text-slate-700">
                Ground reports: <b>{reportCount.confirmed}</b> of <b>{reportCount.total}</b> fall inside the mapped flood
                extent (black outline on the map).
              </p>
            )}
          </section>

          {impact && (
            <section>
              <h2 className="text-sm font-semibold text-slate-900">Data sources</h2>
              <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                {Object.entries(impact.sources).map(([k, v]) => (
                  <li key={k}>
                    <span className="text-slate-400">{k.replace("_", " & ")}:</span> {v}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="flex flex-wrap gap-2 pb-2 text-sm">
            <Link href="/report" className="rounded-md bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700">
              Report flooding
            </Link>
            <Link href="/map" className="rounded-md border border-slate-300 px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50">
              Live reports
            </Link>
          </div>
        </div>
      </aside>
    </div>
  );
}
