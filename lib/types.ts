export type Urgency = "red" | "yellow" | "green";
export type Status = "new" | "in_progress" | "done";
export type Source = "telegram" | "web" | "seed";

export interface Report {
  id: string;
  created_at: string;
  lat: number;
  lng: number;
  photo_url: string | null;
  water_level: string | null;
  urgency: Urgency;
  description: string | null;
  status: Status;
  source: Source;
  /** True when the location is inside the flood extent mapped from Sentinel-1. */
  in_flood_zone: boolean | null;
  /** Resident's own words. Only signed-in dispatchers can read it. */
  comment?: string | null;
}

/** Columns the public (anonymous) role is allowed to read. */
export const PUBLIC_COLUMNS =
  "id,created_at,lat,lng,photo_url,water_level,urgency,description,status,source,in_flood_zone";
export const DISPATCHER_COLUMNS = `${PUBLIC_COLUMNS},comment`;

export interface Analysis {
  water_level: string;
  urgency: Urgency;
  description: string;
}

export const URGENCY: Record<
  Urgency,
  { order: number; color: string; emoji: string; label: string; advice: string }
> = {
  red: {
    order: 0,
    color: "#dc2626",
    emoji: "🔴",
    label: "Critical",
    advice:
      "Move to an upper floor or the roof, stay out of the water, switch off electricity. Call 101 or 112.",
  },
  yellow: {
    order: 1,
    color: "#f59e0b",
    emoji: "🟡",
    label: "Warning",
    advice:
      "Move documents and valuables higher, do not drive through flooded streets, be ready to evacuate.",
  },
  green: {
    order: 2,
    color: "#16a34a",
    emoji: "🟢",
    label: "Low",
    advice: "No immediate danger. Watch the water level and report again if it starts rising.",
  },
};

export const STATUS: Record<Status, { label: string; next: Status; action: string }> = {
  new: { label: "New", next: "in_progress", action: "Take" },
  in_progress: { label: "In progress", next: "done", action: "Resolve" },
  done: { label: "Resolved", next: "new", action: "Reopen" },
};

export const SOURCE_LABEL: Record<Source, string> = {
  telegram: "Telegram",
  web: "Website",
  seed: "Demo",
};

/** One line for the resident and the dispatcher: does the satellite map agree with the report? */
export function satelliteText(inFloodZone: boolean | null | undefined): string {
  return inFloodZone
    ? "🛰 Satellite check: this point is inside the flood extent mapped by Sentinel-1."
    : "🛰 Satellite check: this point is outside the mapped flood extent (new or local flooding).";
}

export function verdictText(a: Pick<Analysis, "urgency" | "water_level" | "description">): string {
  const u = URGENCY[a.urgency];
  return [
    `${u.emoji} Urgency: ${u.label.toLowerCase()}`,
    `Water level: ${a.water_level}`,
    a.description,
    "",
    `Advice: ${u.advice}`,
  ].join("\n");
}
