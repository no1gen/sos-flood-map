"use client";

import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import Link from "next/link";
import Script from "next/script";
import { useEffect, useMemo, useRef, useState, type SyntheticEvent } from "react";
import { URGENCY, satelliteText, type Urgency } from "@/lib/types";

// Centre of the study area: Sardoba flood, Syrdarya region.
const CENTER: [number, number] = [40.58, 68.56];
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
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const leaflet = useRef<typeof Leaflet | null>(null);
  const marker = useRef<Leaflet.CircleMarker | null>(null);

  useEffect(() => {
    let cancelled = false;
    import("leaflet").then((L) => {
      if (cancelled || !mapEl.current) return;
      leaflet.current = L;
      const m = L.map(mapEl.current).setView(CENTER, 10);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(m);
      m.on("click", (e) => setPoint({ lat: e.latlng.lat, lng: e.latlng.lng }));
      map.current = m;
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      marker.current = null;
    };
  }, [result]);

  useEffect(() => {
    const L = leaflet.current;
    const m = map.current;
    if (!L || !m || !point) return;
    if (marker.current) marker.current.setLatLng(point);
    else {
      marker.current = L.circleMarker(point, {
        radius: 10,
        color: "#ffffff",
        weight: 2,
        fillColor: "#dc2626",
        fillOpacity: 1,
      }).addTo(m);
    }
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
        map.current?.setView(p, 16);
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

  const telegramScript = (
    <Script
      src="https://telegram.org/js/telegram-web-app.js"
      onLoad={() => {
        const app = (window as TelegramWindow).Telegram?.WebApp;
        app?.ready?.();
        app?.expand?.();
      }}
    />
  );

  if (result) {
    const u = URGENCY[result.urgency];
    return (
      <main className="mx-auto max-w-xl px-4 py-10">
        {telegramScript}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-sm font-medium text-emerald-700">Report received and already on the map</p>
          <div className="mt-3 flex items-center gap-2">
            <span className="rounded-full px-3 py-1 text-sm font-semibold text-white" style={{ background: u.color }}>
              {u.label}
            </span>
            <span className="text-sm text-slate-600">Water: {result.water_level}</span>
          </div>
          <p className="mt-3 text-slate-800">{result.description}</p>
          <p className="mt-3 text-sm text-slate-600">{satelliteText(result.in_flood_zone)}</p>
          <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
            <b>What to do:</b> {result.advice}
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Link href="/map" className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">
              Open map
            </Link>
            <button
              type="button"
              onClick={() => {
                setResult(null);
                setFile(null);
                setPoint(null);
                setComment("");
              }}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              Another report
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-xl px-4 py-6">
      {telegramScript}
      <Link href="/" className="text-xs text-slate-500 hover:text-slate-900">
        ← SOS Flood Map
      </Link>
      <h1 className="mt-2 text-2xl font-semibold text-slate-900">Report flooding</h1>
      <p className="mt-1 text-sm text-slate-600">
        A photo and a point on the map. Rescuers see your report right away. If life is in danger, call 101 or 112.
      </p>

      <form onSubmit={submit} className="mt-5 space-y-5">
        <section>
          <h2 className="text-sm font-semibold text-slate-900">1. Photo</h2>
          <label className="mt-2 flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 text-sm text-slate-600 hover:border-slate-400">
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt="Selected photo" className="max-h-64 w-full object-cover" />
            ) : (
              <span className="px-4 py-10">Tap to take or choose a photo</span>
            )}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
        </section>

        <section>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">2. Where</h2>
            <button
              type="button"
              onClick={locate}
              disabled={locating}
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
            >
              {locating ? "Locating…" : "📍 My location"}
            </button>
          </div>
          <div ref={mapEl} className="mt-2 h-64 overflow-hidden rounded-xl border border-slate-200" />
          <p className="mt-1 text-xs text-slate-500">
            {point
              ? `Point: ${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`
              : "Tap the map to mark the place."}
          </p>
        </section>

        <section>
          <h2 className="text-sm font-semibold text-slate-900">3. Details (optional)</h2>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder="How many people, anyone injured, a contact phone"
            className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900"
          />
          <p className="mt-1 text-xs text-slate-500">Only dispatchers see this text.</p>
        </section>

        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-xl bg-red-600 px-4 py-3 text-base font-semibold text-white hover:bg-red-700 disabled:opacity-60"
        >
          {busy ? "Sending and analysing the photo…" : "Send report"}
        </button>
      </form>
    </main>
  );
}
