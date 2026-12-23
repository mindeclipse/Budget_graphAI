import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import {
  GEMINI_MODELS,
  GEMINI_MODEL_OPTIONS,
  MODEL_FALLBACK_MAP,
  GEMINI_FALLBACK_CHAIN,
  GEMINI_FAST_CHAIN,
} from "@/constants/gemini-models";

export {
  GEMINI_MODELS,
  GEMINI_MODEL_OPTIONS,
  MODEL_FALLBACK_MAP,
  GEMINI_FALLBACK_CHAIN,
  GEMINI_FAST_CHAIN,
};

let geminiClientInstance: GoogleGenAI | null = null;

/**
 * Отримує або ініціалізує синглтон клієнта GoogleGenAI із таймаутом 25 с
 * (запобігає зависанню serverless-функцій та гарантує спрацювання fallback-каскаду).
 */
export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY не налаштовано в змінних оточення");
  }

  if (!geminiClientInstance) {
    geminiClientInstance = new GoogleGenAI({
      apiKey,
      httpOptions: { timeout: 25_000 },
    });
  }

  return geminiClientInstance;
}

/**
 * Базова нейтральна інвестиційна політика за замовчуванням (використовується лише якщо таблиця ai_memories порожня).
 * Персональні правила та контекст користувача зберігаються виключно у БД (public.ai_memories), а не в коді репозиторію.
 */
export const USER_INVESTMENT_POLICY_RULE =
  "ІНВЕСТИЦІЙНА ПОЛІТИКА КОРИСТУВАЧА: Оцінюй фінансові рішення з урахуванням ліквідності резервного фонду (Runway), української податкової специфіки (ПДФО та військовий збір на інвестиційний прибуток проти неоподатковуваних ОВДП), валютної диверсифікації та фактичної структури активів користувача з <financial_data>. Не вигадуй активів чи зобов'язань, яких немає в наданому контексті або персональній пам'яті.";

/**
 * Повертає валідний thinkingConfig (thinkingLevel замість застарілого thinkingBudget)
 * відповідно до можливостей обраної моделі Gemini 3.x / 4.x.
 */
export function getThinkingConfigForModel(model: string): {
  thinkingLevel: ThinkingLevel;
} {
  if (model.includes("lite")) {
    return { thinkingLevel: ThinkingLevel.MINIMAL };
  }
  return { thinkingLevel: ThinkingLevel.LOW };
}

/**
 * Gemini 4 / Flash-Lite або thinking-моделі не потребують або не підтримують
 * занижений temperature — передаємо параметр лише там, де це коректно.
 */
export function getOptionalTemperatureConfig(
  model: string,
  temperature?: number
): { temperature: number } | Record<string, never> {
  if (
    temperature === undefined ||
    model.includes("gemini-4") ||
    model.includes("lite")
  ) {
    return {};
  }
  return { temperature };
}
