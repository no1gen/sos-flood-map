"use client";

import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import Link from "next/link";
import Script from "next/script";
import { useCallback, useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { addAnalysisLayers, setGroupVisible } from "@/lib/flood-map";
import { URGENCY, satelliteText, type Urgency } from "@/lib/types";
import MapCanvas from "./MapCanvas";
import SiteNav from "./SiteNav";

const MAX_SIDE = 1280;

interface Result {
  urgency: Urgency;
  water_level: string;
  description: string;
  advice: string;
  in_flood_zone: boolean | null;
}

type TelegramWindow = Window & {
  Telegram?: { WebApp?: { initData?: string; ready?: () => void; expand?: () => void } };
};

/** Shrinks the photo in the browser so uploads stay small and fast on a bad connection. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not process the photo."))), "image/jpeg", 0.85),
  );
}

export default function ReportForm() {
  const [file, setFile] = useState<File | null>(null);
  const [point, setPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [comment, setComment] = useState("");
  // Honeypot: hidden from people, filled in by simple bots.
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const map = useRef<MapLibreMap | null>(null);
  const lib = useRef<typeof import("maplibre-gl") | null>(null);
  const marker = useRef<Marker | null>(null);

  const onReady = useCallback((m: MapLibreMap, l: typeof import("maplibre-gl")) => {
    map.current = m;
    lib.current = l;
    marker.current = null;
    addAnalysisLayers(m);
    setGroupVisible(m, "buildings", false);
    setGroupVisible(m, "roads", false);
    m.setPaintProperty("flood-3d", "fill-extrusion-opacity", 0.45);
    m.setPaintProperty("flood-3d", "fill-extrusion-height", 10);
    m.getCanvas().style.cursor = "crosshair";
    m.on("click", (e) => setPoint({ lat: e.lngLat.lat, lng: e.lngLat.lng }));
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !lib.current || !point) return;
    if (marker.current) marker.current.setLngLat([point.lng, point.lat]);
    else marker.current = new lib.current.Marker({ color: "#dc2626" }).setLngLat([point.lng, point.lat]).addTo(m);
  }, [point]);

  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);

  const locate = () => {
    if (!navigator.geolocation) return setError("The browser does not provide location. Mark the place on the map.");
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setPoint(p);
        map.current?.flyTo({ center: [p.lng, p.lat], zoom: 14, pitch: 30 });
        setLocating(false);
      },
      () => {
        setError("Could not get your location. Mark the place on the map.");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!file) return setError("Add a photo.");
    if (!point) return setError("Mark the place on the map.");
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("photo", await shrink(file), "photo.jpg");
      form.set("lat", String(point.lat));
      form.set("lng", String(point.lng));
      form.set("comment", comment);
      form.set("website", website);
      form.set("initData", (window as TelegramWindow).Telegram?.WebApp?.initData ?? "");
      const res = await fetch("/api/reports", { method: "POST", body: form });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error ?? "Could not send the report.");
      setResult(body as Result);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setResult(null);
    setFile(null);
    setPoint(null);
    setComment("");
  };

  return (
    <div className="min-h-[100dvh] bg-mist pb-12">
      <Script
        src="https://telegram.org/js/telegram-web-app.js"
        onLoad={() => {
          const app = (window as TelegramWindow).Telegram?.WebApp;
          app?.ready?.();
          app?.expand?.();
        }}
      />
      <SiteNav />

      {result ? (
        <main className="mx-auto max-w-xl px-4 pt-14">
          <div className="panel p-7">
            <p className="text-sm font-semibold text-emerald-800">Report received and already on the map</p>
            <div className="mt-4 flex items-center gap-3">
              <span
                className="rounded-full px-3 py-1 text-sm font-semibold text-white"
                style={{ background: URGENCY[result.urgency].color }}
              >
                {URGENCY[result.urgency].label}
              </span>
              <span className="text-sm text-ink-soft">Water: {result.water_level}</span>
            </div>
            <p className="mt-4 text-lg leading-snug">{result.description}</p>
            <p className="mt-3 text-sm text-ink-soft">{satelliteText(result.in_flood_zone)}</p>
            <p className="mt-5 rounded-[10px] bg-paper p-4 text-sm leading-relaxed">
              <b>What to do:</b> {result.advice}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/map" className="btn btn-primary">
                See it on the map
              </Link>
              <button type="button" onClick={reset} className="btn btn-ghost">
                Send another
              </button>
            </div>
          </div>
        </main>
      ) : (
        <main className="mx-auto grid max-w-[1400px] gap-5 px-3 pt-4 md:pt-8 md:px-6 lg:grid-cols-[1fr_1.15fr]">
          <form onSubmit={submit} className="order-2 space-y-6 lg:order-1">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">Report flooding</h1>
              <p className="mt-2 max-w-[52ch] text-ink-soft">
                A photo and a point on the map. Rescuers see it within seconds. If life is in danger, call 101 or 112.
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-sm font-semibold">Photo</span>
              <label className="flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-[14px] border-2 border-dashed border-line bg-fog text-sm text-ink-soft transition-colors hover:border-ink-soft">
                {preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={preview} alt="Selected photo" className="max-h-64 w-full object-cover" />
                ) : (
                  <span className="px-4 py-12">Tap to take or choose a photo</span>
                )}
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor="details" className="text-sm font-semibold">
                Details <span className="font-normal text-ink-soft">(optional)</span>
              </label>
              <textarea
                id="details"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                maxLength={500}
                rows={3}
                placeholder="How many people, anyone injured, a contact phone"
                className="input"
              />
              <p className="text-xs text-ink-soft">Only dispatchers see this text.</p>
            </div>

            {/* Hidden from people; bots fill it in and are rejected. */}
            <div aria-hidden className="absolute -left-[9999px]">
              <label>
                Website
                <input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
              </label>
            </div>

            {error && <p className="rounded-[10px] bg-red-100 px-3 py-2 text-sm text-red-800">{error}</p>}

            <button type="submit" disabled={busy} className="btn btn-primary w-full py-3.5 text-base disabled:opacity-60">
              {busy ? "Sending and analysing the photo" : "Send report"}
            </button>
          </form>

          <div className="order-1 lg:order-2">
            <div className="relative h-[42dvh] overflow-hidden rounded-[14px] border border-line lg:sticky lg:top-6 lg:h-[calc(100dvh-7.5rem)]">
              <MapCanvas className="absolute inset-0" view={{ zoom: 9.4, pitch: 20, bearing: 0 }} labels={false} onReady={onReady} />
              <div className="panel absolute top-2.5 right-2.5 left-14 flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="text-xs sm:text-sm">
                  {point ? (
                    <span className="font-mono">
                      {point.lat.toFixed(5)}, {point.lng.toFixed(5)}
                    </span>
                  ) : (
                    "Tap the map to mark the place"
                  )}
                </span>
                <button type="button" onClick={locate} disabled={locating} className="btn btn-ink btn-sm shrink-0 disabled:opacity-60">
                  {locating ? "Locating" : "Use my location"}
                </button>
              </div>
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
