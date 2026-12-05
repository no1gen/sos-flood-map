"use client";

import type { Map as MapLibreMap } from "maplibre-gl";
import { motion, useMotionValueEvent, useReducedMotion, useScroll } from "motion/react";
import Link from "next/link";
import { useCallback, useRef } from "react";
import { addAnalysisLayers, setGroupVisible } from "@/lib/flood-map";
import MapCanvas from "./MapCanvas";

interface Headline {
  flooded_km2?: number;
  people?: number;
  roads_km?: number;
  cropland_ha?: number;
  precision?: number;
  recall?: number;
  iou?: number;
}

/** Camera position for each chapter. Scrolling moves the camera from one to the next. */
const CAMERA = [
  { center: [68.5, 40.5], zoom: 8.7, pitch: 38, bearing: -14 },
  { center: [68.47, 40.37], zoom: 10.8, pitch: 58, bearing: 24 },
  { center: [68.54, 40.59], zoom: 10.3, pitch: 62, bearing: -28 },
  { center: [68.57, 40.57], zoom: 11.2, pitch: 52, bearing: 34 },
  { center: [68.55, 40.58], zoom: 9.7, pitch: 8, bearing: 0 },
] as const;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => t * t * (3 - 2 * t);
const fmt = (n: number | undefined) => (typeof n === "number" ? n.toLocaleString("en-US") : "n/a");
const pct = (n: number | undefined) => (typeof n === "number" ? `${Math.round(n * 100)}%` : "n/a");

function Chapter({ children, first = false }: { children: React.ReactNode; first?: boolean }) {
  const reduce = useReducedMotion();
  return (
    <section className={`flex min-h-[100dvh] items-end px-3 pb-4 md:items-center md:px-10 md:pb-0 ${first ? "md:pt-20" : ""}`}>
      <motion.div
        className="panel w-full max-w-[30rem] p-5 md:p-8"
        initial={reduce || first ? false : { opacity: 0, y: 28 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
      >
        {children}
      </motion.div>
    </section>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div>
      <div className="font-mono text-2xl font-semibold tracking-tight md:text-4xl">{value}</div>
      <div className="mt-1 text-sm text-ink-soft">{label}</div>
    </div>
  );
}

/**
 * Landing-page scroll story. One pinned WebGL map; each chapter of text moves the camera and
 * turns on the layer it talks about, so the reader sees the analysis happen in order.
 */
export default function FloodStory({ data }: { data: Headline }) {
  const wrap = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const { scrollYProgress } = useScroll({ target: wrap, offset: ["start start", "end end"] });

  const apply = useCallback((progress: number) => {
    const m = map.current;
    if (!m) return;
    const t = Math.min(Math.max(progress, 0), 1) * (CAMERA.length - 1);
    const i = Math.min(Math.floor(t), CAMERA.length - 2);
    const k = ease(t - i);
    const a = CAMERA[i];
    const b = CAMERA[i + 1];
    m.jumpTo({
      center: [lerp(a.center[0], b.center[0], k), lerp(a.center[1], b.center[1], k)],
      zoom: lerp(a.zoom, b.zoom, k),
      pitch: lerp(a.pitch, b.pitch, k),
      bearing: lerp(a.bearing, b.bearing, k),
    });
    // Water appears while travelling from the dam to the flood lake, then exposure layers.
    const water = Math.min(Math.max(t - 1, 0), 1);
    if (m.getLayer("flood-3d")) {
      m.setPaintProperty("flood-3d", "fill-extrusion-opacity", 0.72 * water);
      m.setPaintProperty("flood-3d", "fill-extrusion-height", 10 + 110 * water);
      m.setPaintProperty("flood-line", "line-opacity", 0.8 * water);
      m.setPaintProperty("zone-fill", "fill-opacity", 0.45 * water);
    }
    setGroupVisible(m, "roads", t > 2.3);
    setGroupVisible(m, "buildings", t > 2.3);
  }, []);

  useMotionValueEvent(scrollYProgress, "change", apply);

  return (
    <div ref={wrap} className="relative">
      <div className="sticky top-0 h-[100dvh] w-full overflow-hidden">
        <MapCanvas
          className="h-full w-full"
          panel="left"
          interactive={false}
          view={CAMERA[0] as unknown as { center: [number, number]; zoom: number; pitch: number; bearing: number }}
          onReady={(m) => {
            map.current = m;
            addAnalysisLayers(m);
            apply(scrollYProgress.get());
          }}
        />
        {/* Soft mist on the text side keeps the copy readable over imagery. */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-mist/70 via-mist/10 to-transparent md:bg-gradient-to-r md:from-mist/75 md:via-mist/20" />
      </div>

      <div className="relative -mt-[100dvh]">
        <Chapter first>
          <p className="text-xs font-semibold tracking-[0.14em] text-water uppercase">
            Uzspace Hackathon 2026 · Analysis of Flood Impact
          </p>
          <h1 className="mt-3 text-[2rem] leading-[1.05] font-semibold tracking-tight md:text-5xl">
            See a flood from orbit. Confirm it from the street.
          </h1>
          <p className="mt-4 text-base leading-relaxed text-ink-soft">
            Radar maps the water, open data counts who is inside it, and residents confirm it with photos.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="/analysis" className="btn btn-primary">
              Explore the map
            </Link>
            <Link href="/report" className="btn btn-ghost">
              Report flooding
            </Link>
          </div>
        </Chapter>

        <Chapter>
          <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">1 May 2020. The dam wall fails.</h2>
          <p className="mt-3 leading-relaxed text-ink-soft">
            Sardoba reservoir in Syrdarya region breaks open. Water runs north across farmland toward the Kazakhstan
            border. Cloud hides most of the area from optical satellites until 21 May.
          </p>
        </Chapter>

        <Chapter>
          <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">Hazard: radar finds the water.</h2>
          <p className="mt-3 leading-relaxed text-ink-soft">
            Sentinel-1 sees through cloud. Calm water reflects the radar beam away and turns dark. We compare 23 April
            with 5 May and keep what changed.
          </p>
          <div className="mt-6">
            <Stat value={`${fmt(data.flooded_km2)} km²`} label="of new open water, four days after the breach" />
          </div>
        </Chapter>

        <Chapter>
          <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">Exposure: what was inside it.</h2>
          <p className="mt-3 leading-relaxed text-ink-soft">
            Population, roads and cropland are overlaid on the flood. Depth from a 30 m elevation model sets the damage
            share for each one.
          </p>
          <div className="mt-6 grid grid-cols-3 gap-4">
            <Stat value={fmt(data.people)} label="people" />
            <Stat value={fmt(data.roads_km)} label="km of roads" />
            <Stat value={fmt(data.cropland_ha)} label="ha of crops" />
          </div>
        </Chapter>

        <Chapter>
          <h2 className="text-2xl font-semibold tracking-tight md:text-3xl">Checked against a second satellite.</h2>
          <p className="mt-3 leading-relaxed text-ink-soft">
            An independent optical flood map from Sentinel-2 covers the same day through gaps in the cloud. The two
            maps are compared pixel by pixel.
          </p>
          <div className="mt-6 grid grid-cols-3 gap-4">
            <Stat value={pct(data.precision)} label="precision" />
            <Stat value={pct(data.recall)} label="recall" />
            <Stat value={pct(data.iou)} label="overlap (IoU)" />
          </div>
        </Chapter>
      </div>
    </div>
  );
}
