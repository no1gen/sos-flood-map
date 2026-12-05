import type { Map as MapLibreMap, StyleSpecification } from "maplibre-gl";

/** [lng, lat] of the study area centre: Sardoba flood, Syrdarya region. */
export const STUDY_CENTER: [number, number] = [68.56, 40.58];

/** Places labelled on the satellite map (it has no labels of its own). */
export const PLACES: { name: string; at: [number, number] }[] = [
  { name: "Sardoba reservoir", at: [68.465, 40.345] },
  { name: "Gulistan", at: [68.784, 40.49] },
  { name: "Flood lake, 5 May 2020", at: [68.545, 40.605] },
  { name: "Syr Darya", at: [68.86, 40.8] },
];

/**
 * Base style: Sentinel-2 cloudless mosaic draped over a 3D terrain model.
 * Both sources are open and need no key.
 */
/**
 * Screen space covered by the floating panel: on the right (or left) on desktop, at the bottom
 * on phones. Passed to the map as padding so the camera centres on the part that is visible.
 */
export function panelPadding(side: "left" | "right") {
  const none = { top: 0, bottom: 0, left: 0, right: 0 };
  if (typeof window === "undefined") return none;
  if (window.innerWidth < 768) return { ...none, bottom: Math.round(window.innerHeight * 0.42) };
  return { ...none, [side]: Math.min(440, Math.round(window.innerWidth * 0.34)) };
}

export function baseStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {
      satellite: {
        type: "raster",
        tiles: ["https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg"],
        tileSize: 256,
        maxzoom: 14,
        attribution:
          'Sentinel-2 cloudless 2020 by <a href="https://s2maps.eu" target="_blank" rel="noreferrer">EOX</a> (contains modified Copernicus Sentinel data) · Flood: Copernicus Sentinel-1',
      },
      dem: {
        type: "raster-dem",
        tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
        tileSize: 256,
        maxzoom: 12,
        encoding: "terrarium",
      },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#c3ccc7" } },
      {
        id: "satellite",
        type: "raster",
        source: "satellite",
        // Slightly muted so data layers and the mid-tone UI sit on top of it comfortably.
        paint: { "raster-saturation": -0.25, "raster-contrast": 0.05, "raster-brightness-max": 0.92 },
      },
    ],
  };
}

const SEVERITY_COLOR = ["match", ["get", "severity"], "high", "#b91c1c", "moderate", "#f97316", "#fbbf24"] as const;

/** Layer ids grouped the way the UI toggles them. */
export const LAYER_GROUPS = {
  flood: ["zone-fill", "flood-3d", "flood-line"],
  buildings: ["buildings"],
  roads: ["roads"],
} as const;

/**
 * Adds the analysis results (public/data/*.json) to a map:
 * flood extent as a slightly raised 3D slab, enclosed gaps, affected roads and buildings.
 */
export function addAnalysisLayers(map: MapLibreMap): void {
  map.addSource("flood", { type: "geojson", data: "/data/flood_extent.json" });
  map.addSource("zone", { type: "geojson", data: "/data/inundation_zone.json" });
  map.addSource("roads", { type: "geojson", data: "/data/roads_affected.json" });
  map.addSource("buildings", { type: "geojson", data: "/data/buildings_affected.json" });

  map.addLayer({
    id: "zone-fill",
    type: "fill",
    source: "zone",
    paint: { "fill-color": "#7fb0ff", "fill-opacity": 0.45 },
  });
  map.addLayer({
    id: "flood-3d",
    type: "fill-extrusion",
    source: "flood",
    paint: {
      "fill-extrusion-color": "#1b4fd6",
      "fill-extrusion-height": 60,
      "fill-extrusion-base": 0,
      "fill-extrusion-opacity": 0.72,
    },
  });
  map.addLayer({
    id: "flood-line",
    type: "line",
    source: "flood",
    paint: { "line-color": "#dbe7ff", "line-width": 0.8, "line-opacity": 0.8 },
  });
  map.addLayer({
    id: "roads",
    type: "line",
    source: "roads",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#ffd166", "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.5, 13, 4] },
  });
  map.addLayer({
    id: "buildings",
    type: "circle",
    source: "buildings",
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 3, 13, 7],
      "circle-color": SEVERITY_COLOR as unknown as string,
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1,
    },
  });
}

export function setGroupVisible(map: MapLibreMap, group: keyof typeof LAYER_GROUPS, visible: boolean): void {
  for (const id of LAYER_GROUPS[group]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
  }
}
