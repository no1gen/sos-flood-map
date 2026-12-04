import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { Analysis } from "./types";

const MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";

const AnalysisSchema = z.object({
  water_level: z.enum(["нет воды", "по щиколотку", "по колено", "по пояс", "выше пояса"]),
  urgency: z.enum(["red", "yellow", "green"]),
  description: z.string(),
});

const SYSTEM = `Ты помогаешь диспетчерам службы спасения во время наводнения в Ташкенте.
Жители присылают фото с места. По фото оцени обстановку, чтобы диспетчер решил, куда ехать первым.

urgency:
- red — угроза жизни: вода по пояс и выше, люди или машины в воде, сильное течение, затоплены жилые комнаты.
- yellow — вода от щиколотки до колена, проезд затруднён, вода подходит к домам, ситуация может ухудшиться.
- green — лужи, мокрый асфальт, угрозы нет, либо на фото вообще нет затопления.

water_level — глубина воды относительно человека, по самому глубокому месту, которое видно.
description — одно-два предложения по-русски: что видно на фото и что важно знать спасателям. Без догадок о том, чего на фото нет.`;

export const FALLBACK_ANALYSIS: Analysis = {
  water_level: "неизвестно",
  urgency: "yellow",
  description: "Автоанализ фото недоступен. Нужна ручная проверка диспетчером.",
};

export type ImageMediaType = "image/jpeg" | "image/png" | "image/webp";

/**
 * Looks at a photo and returns strict JSON {water_level, urgency, description}.
 * Never throws: if the model is unavailable, refuses or returns something unparseable,
 * the yellow fallback is returned so the report still reaches the map.
 */
export async function analyzePhoto(
  image: Buffer,
  mediaType: ImageMediaType = "image/jpeg",
): Promise<Analysis & { fallback: boolean }> {
  try {
    const client = new Anthropic({ timeout: 40_000, maxRetries: 1 });
    const response = await client.messages.parse({
      model: MODEL,
      max_tokens: 4000,
      system: SYSTEM,
      output_config: { effort: "low", format: zodOutputFormat(AnalysisSchema) },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: mediaType, data: image.toString("base64") },
            },
            { type: "text", text: "Оцени это фото." },
          ],
        },
      ],
    });

    if (response.stop_reason === "refusal" || !response.parsed_output) {
      console.error("analyzePhoto: no usable output, stop_reason =", response.stop_reason);
      return { ...FALLBACK_ANALYSIS, fallback: true };
    }
    return { ...response.parsed_output, fallback: false };
  } catch (error) {
    if (error instanceof Anthropic.APIError) {
      console.error(`analyzePhoto: API error ${error.status}: ${error.message}`);
    } else {
      console.error("analyzePhoto:", error);
    }
    return { ...FALLBACK_ANALYSIS, fallback: true };
  }
}
