import { SupportedGeminiModel } from "@/types/ai";

export type GeminiErrorKind = "quota" | "transient" | "invalid" | "unknown";

const QUOTA_COOLDOWN_MS = 5 * 60 * 1000; // 5 хвилин для 429 RESOURCE_EXHAUSTED
const TRANSIENT_COOLDOWN_MS = 60 * 1000; // 60 секунд для 503 / таймауту

interface ModelCooldownState {
  untilMs: number;
  kind: GeminiErrorKind;
  reason: string;
}

const modelCooldowns = new Map<SupportedGeminiModel, ModelCooldownState>();

/**
 * Класифікує помилку Gemini API для прийняття рішення щодо cooldown.
 */
export function classifyGeminiError(err: unknown): GeminiErrorKind {
  const msg = (
    err instanceof Error ? `${err.name} ${err.message}` : String(err || "")
  ).toLowerCase();

  if (
    msg.includes("429") ||
    msg.includes("resource_exhausted") ||
    msg.includes("quota") ||
    msg.includes("rate limit") ||
    msg.includes("too many requests")
  ) {
    return "quota";
  }

  if (
    msg.includes("400") ||
    msg.includes("invalid_argument") ||
    msg.includes("invalid argument")
  ) {
    return "invalid";
  }

  if (
    msg.includes("503") ||
    msg.includes("500") ||
    msg.includes("502") ||
    msg.includes("504") ||
    msg.includes("unavailable") ||
    msg.includes("overloaded") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("aborted") ||
    msg.includes("aborterror") ||
    msg.includes("fetch failed") ||
    msg.includes("econnreset")
  ) {
    return "transient";
  }

  return "unknown";
}

/**
 * Позначає тимчасову недоступність моделі після помилки (429 / 503 / timeout).
 */
export function markModelFailure(
  model: SupportedGeminiModel,
  err: unknown,
  nowMs: number = Date.now()
): GeminiErrorKind {
  const kind = classifyGeminiError(err);
  const reason = err instanceof Error ? err.message : String(err || "unknown");

  if (kind === "quota") {
    modelCooldowns.set(model, {
      untilMs: nowMs + QUOTA_COOLDOWN_MS,
      kind,
      reason: reason.slice(0, 160),
    });
  } else if (kind === "transient") {
    modelCooldowns.set(model, {
      untilMs: nowMs + TRANSIENT_COOLDOWN_MS,
      kind,
      reason: reason.slice(0, 160),
    });
  }

  return kind;
}

/**
 * Знімає cooldown із моделі після успішної відповіді.
 */
export function markModelSuccess(model: SupportedGeminiModel): void {
  modelCooldowns.delete(model);
}

/**
 * Перевіряє, чи перебуває модель у cooldown.
 */
export function isModelInCooldown(
  model: SupportedGeminiModel,
  nowMs: number = Date.now()
): boolean {
  const state = modelCooldowns.get(model);
  if (!state) return false;
  if (state.untilMs <= nowMs) {
    modelCooldowns.delete(model);
    return false;
  }
  return true;
}

/**
 * Впорядковує каскад моделей: здорові моделі йдуть першими у заданому пріоритеті,
 * а моделі в cooldown переносяться в кінець (щоб у разі повної деградації все одно залишити шанс).
 */
export function orderModelsByHealth(
  candidateModels: SupportedGeminiModel[],
  nowMs: number = Date.now()
): SupportedGeminiModel[] {
  const healthy: SupportedGeminiModel[] = [];
  const cooling: SupportedGeminiModel[] = [];

  for (const model of candidateModels) {
    if (isModelInCooldown(model, nowMs)) {
      cooling.push(model);
    } else {
      healthy.push(model);
    }
  }

  return [...healthy, ...cooling];
}

/**
 * Скидає стан реєстру здоров'я моделей (використовується в тестах).
 */
export function clearModelHealthRegistry(): void {
  modelCooldowns.clear();
}
