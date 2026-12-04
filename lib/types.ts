export type Urgency = "red" | "yellow" | "green";
export type Status = "new" | "in_progress" | "done";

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
}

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
    label: "Критично",
    advice:
      "Поднимитесь на верхний этаж или крышу, не входите в воду, отключите электричество. Звоните 101 или 112.",
  },
  yellow: {
    order: 1,
    color: "#f59e0b",
    emoji: "🟡",
    label: "Внимание",
    advice:
      "Перенесите документы и ценные вещи выше, не ездите по затопленным улицам, будьте готовы к эвакуации.",
  },
  green: {
    order: 2,
    color: "#16a34a",
    emoji: "🟢",
    label: "Спокойно",
    advice: "Угрозы нет. Следите за уровнем воды и сообщите, если он начнёт расти.",
  },
};

export const STATUS: Record<Status, { label: string; next: Status; action: string }> = {
  new: { label: "Новая", next: "in_progress", action: "Взять в работу" },
  in_progress: { label: "В работе", next: "done", action: "Завершить" },
  done: { label: "Готово", next: "new", action: "Открыть заново" },
};
