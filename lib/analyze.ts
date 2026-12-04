import { z } from "zod";
import type { Analysis } from "./types";

// Claude is called through OpenRouter (OpenAI-compatible chat completions API).
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const MODEL = process.env.OPENROUTER_MODEL || "anthropic/claude-opus-5.5";
const TIMEOUT_MS = 40_000;

const WATER_LEVELS = ["no water", "ankle-deep", "knee-deep", "waist-deep", "above waist"] as const;
const URGENCIES = ["red", "yellow", "green"] as const;

const AnalysisSchema = z.object({
  water_level: z.enum(WATER_LEVELS),
  urgency: z.enum(URGENCIES),
  description: z.string().min(1),
});

const JSON_SCHEMA = {
  type: "object",
  properties: {
    water_level: { type: "string", enum: WATER_LEVELS },
    urgency: { type: "string", enum: URGENCIES },
    description: { type: "string" },
  },
  required: ["water_level", "urgency", "description"],
  additionalProperties: false,
};

const SYSTEM = `You help emergency dispatchers during a flood in Uzbekistan.
Residents send photos from the scene. Assess the photo so a dispatcher can decide where to go first.

urgency:
- red - threat to life: water waist-deep or higher, people or vehicles in the water, strong current, flooded living rooms.
- yellow - water ankle- to knee-deep, roads hard to pass, water reaching houses, the situation may get worse.
- green - puddles, wet asphalt, no threat, or no flooding visible at all.

water_level - depth relative to a person, at the deepest place visible.
description - one or two sentences in English: what is visible and what rescuers need to know. Do not guess about things that are not in the photo.

Answer with JSON only: water_level, urgency, description.`;

export const FALLBACK_ANALYSIS: Analysis = {
  water_level: "unknown",
  urgency: "yellow",
  description: "Automatic photo analysis is unavailable. A dispatcher must check this report manually.",
};

export type ImageMediaType = "image/jpeg" | "image/png" | "image/webp";

/**
 * Looks at a photo and returns strict JSON {water_level, urgency, description}.
 * Never throws: if the model is unavailable, refuses or returns something that does not
 * match the schema, the yellow fallback is returned so the report still reaches the map.
 */
export async function analyzePhoto(
  image: Buffer,
  mediaType: ImageMediaType = "image/jpeg",
): Promise<Analysis & { fallback: boolean }> {
  try {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) throw new Error("OPENROUTER_API_KEY is not set");

    const res = await fetch(OPENROUTER_URL, {
      method: "POST",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "SOS flood map",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 4000,
        reasoning: { effort: "low" },
        response_format: {
          type: "json_schema",
          json_schema: { name: "flood_report", strict: true, schema: JSON_SCHEMA },
        },
        messages: [
          { role: "system", content: SYSTEM },
          {
            role: "user",
            content: [
              {
                type: "image_url",
                image_url: { url: `data:${mediaType};base64,${image.toString("base64")}` },
              },
              { type: "text", text: "Assess this photo." },
            ],
          },
        ],
      }),
    });

    const body = await res.json();
    // OpenRouter can report upstream errors inside a 200 response.
    if (!res.ok || body.error) {
      throw new Error(`OpenRouter ${res.status}: ${body.error?.message ?? "request failed"}`);
    }

    const content: unknown = body.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("empty model response");
    const json = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
    return { ...AnalysisSchema.parse(JSON.parse(json)), fallback: false };
  } catch (error) {
    console.error("analyzePhoto:", error instanceof Error ? error.message : error);
    return { ...FALLBACK_ANALYSIS, fallback: true };
  }
}
