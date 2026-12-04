import floodExtent from "@/public/data/flood_extent.json";

type Ring = number[][];
interface FloodFeature {
  geometry: { type: "Polygon"; coordinates: Ring[] } | { type: "MultiPolygon"; coordinates: Ring[][] };
}

/** Ray casting: count how many polygon edges a horizontal ray from the point crosses. */
function inRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Inside the outer ring and not inside any hole. */
function inPolygon(lng: number, lat: number, rings: Ring[]): boolean {
  return rings.length > 0 && inRing(lng, lat, rings[0]) && !rings.slice(1).some((hole) => inRing(lng, lat, hole));
}

/**
 * Is the point inside the flood extent mapped from Sentinel-1 (analysis/01_flood_extent.py)?
 * This is how a resident's report from the ground is cross-checked against the satellite result.
 */
export function isInFloodZone(lat: number, lng: number): boolean {
  const features = (floodExtent as unknown as { features: FloodFeature[] }).features;
  return features.some(({ geometry }) =>
    geometry.type === "Polygon"
      ? inPolygon(lng, lat, geometry.coordinates)
      : geometry.coordinates.some((polygon) => inPolygon(lng, lat, polygon)),
  );
}
