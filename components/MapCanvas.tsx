"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef } from "react";
import { baseStyle, panelPadding, PLACES, STUDY_CENTER } from "@/lib/flood-map";

export interface MapView {
  center?: [number, number];
  zoom?: number;
  pitch?: number;
  bearing?: number;
}

/**
 * WebGL map (MapLibre): satellite imagery on 3D terrain. Every page builds on this one canvas.
 * `onReady` fires once the style has loaded; add sources and layers there.
 */
export default function MapCanvas({
  className,
  view,
  interactive = true,
  labels = true,
  panel,
  onReady,
}: {
  className?: string;
  view?: MapView;
  interactive?: boolean;
  labels?: boolean;
  /** Side of the floating panel; the camera centres on the space it leaves free. */
  panel?: "left" | "right";
  onReady?: (map: MapLibreMap, lib: typeof import("maplibre-gl")) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  // Keep the latest callback without re-creating the map when the parent re-renders.
  const ready = useRef(onReady);
  useEffect(() => {
    ready.current = onReady;
  });

  useEffect(() => {
    let map: MapLibreMap | null = null;
    let cancelled = false;
    import("maplibre-gl").then((lib) => {
      if (cancelled || !el.current) return;
      // The bundler cannot resolve MapLibre's worker, so it is served as a static file
      // (copied from node_modules by the "postinstall" script).
      lib.setWorkerUrl("/vendor/maplibre-gl-worker.mjs");
      map = new lib.Map({
        container: el.current,
        style: baseStyle(),
        center: view?.center ?? STUDY_CENTER,
        zoom: view?.zoom ?? 9.4,
        pitch: view?.pitch ?? 45,
        bearing: view?.bearing ?? -12,
        maxPitch: 75,
        interactive,
        attributionControl: { compact: true },
        // Phones report 3x; terrain at that density is slow and looks the same.
        pixelRatio: Math.min(window.devicePixelRatio, 2),
      });
      if (panel) map.setPadding(panelPadding(panel));
      if (interactive) {
        map.addControl(new lib.NavigationControl({ visualizePitch: true }), "top-left");
      }
      map.on("load", () => {
        if (cancelled || !map) return;
        // The plain is almost flat, so relief is exaggerated to read at this scale.
        map.setTerrain({ source: "dem", exaggeration: 6 });
        // On a phone the open credit line covers the content; it stays one tap away behind the "i".
        if (window.innerWidth < 768) {
          el.current?.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
        }
        if (labels) {
          for (const place of PLACES) {
            const node = document.createElement("div");
            node.className = "place-label";
            node.textContent = place.name;
            new lib.Marker({ element: node, anchor: "bottom" }).setLngLat(place.at).addTo(map);
          }
        }
        ready.current?.(map, lib);
      });
    });
    return () => {
      cancelled = true;
      map?.remove();
    };
    // The map is created once; later view changes are driven through the map instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // MapLibre's stylesheet forces `position: relative` on its container, which cancels
  // `absolute inset-0` and collapses the map to zero height. The wrapper takes the caller's
  // positioning and the map fills it.
  return (
    <div className={`${className ?? ""} ${panel === "right" ? "map-with-sheet" : ""}`}>
      <div ref={el} className="h-full w-full" />
    </div>
  );
}
