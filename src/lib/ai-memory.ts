import { SupabaseClient } from "@supabase/supabase-js";
import { USER_INVESTMENT_POLICY_RULE } from "@/lib/gemini";

export type AiMemoryCategory = "investment" | "lifestyle" | "goal" | "rule";
export type AiMemorySource = "web" | "telegram" | "seed";
export type DigestFeedbackValue = "helpful" | "not_helpful";

export interface AiMemoryRecord {
  id: number;
  category: AiMemoryCategory;
  content: string;
  source: AiMemorySource;
  is_active: boolean;
  created_at: string;
  updated_at?: string;
}

export interface AiDigestHistoryRecord {
  id: number;
  digest_type: "weekly" | "cycle";
  period_key: string;
  summary_text: string;
  ai_payload?: Record<string, unknown>;
  feedback: DigestFeedbackValue | null;
  feedback_at?: string | null;
  created_at: string;
}

export const AI_MEMORY_CATEGORY_LABELS: Record<AiMemoryCategory, string> = {
  investment: "Інвестиції",
  lifestyle: "Спосіб життя",
  goal: "Ціль",
  rule: "Правило",
};

/**
 * Завантажує активні факти/правила з public.ai_memories (fail-safe).
 */
export async function loadActiveAiMemories(
  supabase: Pick<SupabaseClient, "from">,
  limit = 20
): Promise<AiMemoryRecord[]> {
  try {
    const query = supabase
      .from("ai_memories")
      ?.select(
        "id, category, content, source, is_active, created_at, updated_at"
      )
      ?.eq("is_active", true)
      ?.order("created_at", { ascending: true })
      ?.limit(limit);

    if (!query) return [];
    const { data, error } = await query;
    if (error || !Array.isArray(data)) return [];
    return data as AiMemoryRecord[];
  } catch {
    return [];
  }
}

/**
 * Форматує персональну пам'ять користувача для системних інструкцій Gemini.
 * Якщо таблиця порожня або міграцію ще не виконано — повертає безпечний fallback.
 */
export function formatAiMemoriesForPrompt(memories: AiMemoryRecord[]): string {
  if (!memories || memories.length === 0) {
    return USER_INVESTMENT_POLICY_RULE;
  }

  const lines = memories.map((m) => {
    const label = AI_MEMORY_CATEGORY_LABELS[m.category] || "Правило";
    return `- [${label}] ${m.content.trim()}`;
  });

  return `ПЕРСОНАЛЬНА ПАМ'ЯТЬ ТА ПРАВИЛА КОРИСТУВАЧА (обов'язково враховуй у кожній відповіді та пораді):\n${lines.join("\n")}`;
}

/**
 * Завантажує останні N записів історії дайджестів (з оцінками 👍/👎) для адаптації Gemini.
 */
export async function loadRecentDigestHistory(
  supabase: Pick<SupabaseClient, "from">,
  digestType: "weekly" | "cycle",
  limit = 4
): Promise<AiDigestHistoryRecord[]> {
  try {
    const query = supabase
      .from("ai_digest_history")
      ?.select(
        "id, digest_type, period_key, summary_text, feedback, created_at"
      )
      ?.eq("digest_type", digestType)
      ?.order("created_at", { ascending: false })
      ?.limit(limit);

    if (!query) return [];
    const { data, error } = await query;
    if (error || !Array.isArray(data)) return [];
    return data as AiDigestHistoryRecord[];
  } catch {
    return [];
  }
}

/**
 * Форматує минулі дайджести + оцінки користувача для промпту Gemini (Feedback Loop).
 */
export function formatDigestHistoryForPrompt(
  history: AiDigestHistoryRecord[]
): string {
  if (!history || history.length === 0) return "";

  const rows = history.map((h) => {
    const fbLabel =
      h.feedback === "helpful"
        ? "👍 Користувачу сподобалось (влучно)"
        : h.feedback === "not_helpful"
          ? "👎 Користувачу НЕ зайшло (уникай такого стилю/тези)"
          : "без оцінки";
    const snippet = h.summary_text.replace(/\s+/g, " ").trim().slice(0, 260);
    return `- [${h.period_key}] (${fbLabel}): ${snippet}`;
  });

  return [
    `ІСТОРІЯ ПОПЕРЕДНІХ ЗВІТІВ ТА ЗВОРОТНИЙ ЗВ'ЯЗОК КОРИСТУВАЧА:`,
    ...rows,
    `Інструкція адаптації: НЕ повторюй дослівно старі тези; підсилюй глибину й стиль звітів із 👍 та уникай підходу/формулювань, які отримали 👎.`,
  ].join("\n");
}

/**
 * Зберігає новий запис дайджесту в public.ai_digest_history та повертає його id (для кнопок 👍/👎).
 */
export async function saveDigestHistory(
  supabase: Pick<SupabaseClient, "from">,
  params: {
    digestType: "weekly" | "cycle";
    periodKey: string;
    summaryText: string;
    aiPayload?: Record<string, unknown>;
  }
): Promise<number | null> {
  try {
    const query = supabase
      .from("ai_digest_history")
      ?.insert({
        digest_type: params.digestType,
        period_key: params.periodKey,
        summary_text: params.summaryText.slice(0, 4000),
        ai_payload: params.aiPayload || {},
      })
      ?.select("id")
      ?.single();

    if (!query) return null;
    const { data, error } = await query;
    if (error || !data) return null;
    return Number((data as { id: number }).id) || null;
  } catch {
    return null;
  }
}

/**
 * Записує оцінку користувача (👍 helpful / 👎 not_helpful) для конкретного дайджесту.
 */
export async function recordDigestFeedback(
  supabase: Pick<SupabaseClient, "from">,
  historyId: number,
  feedback: DigestFeedbackValue
): Promise<boolean> {
  try {
    const query = supabase
      .from("ai_digest_history")
      ?.update({
        feedback,
        feedback_at: new Date().toISOString(),
      })
      ?.eq("id", historyId);

    if (!query) return false;
    const { error } = await query;
    return !error;
  } catch {
    return false;
  }
}
