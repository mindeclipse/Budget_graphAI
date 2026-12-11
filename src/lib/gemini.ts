import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { SupportedGeminiModel } from "@/types/ai";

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
 * Актуальні моделі Gemini (Free Tier квоти проекту):
 * - gemini-3.5-flash-lite: 15 RPM / 500 RPD (швидкий JSON, категоризація, головна страховка)
 * - gemini-3.6-flash:       5 RPM /  20 RPD (збалансований чат та OCR)
 * - gemini-3.8-flash:       5 RPM /  20 RPD (глибокий поведінковий аналіз)
 * - gemini-4-hydrogen:      5 RPM /  20 RPD (Gemini 4 наступного покоління, безкоштовний рівень)
 */
export const GEMINI_MODELS = {
  FAST: "gemini-3.5-flash-lite" as const,
  CLASSIFICATION: "gemini-3.6-flash" as const,
  BALANCED: "gemini-3.6-flash" as const,
  REASONING: "gemini-3.8-flash" as const,
  NEXT_GEN: "gemini-4-hydrogen" as const,
};

/**
 * Персональна інвестиційна політика користувача (ін'єктується у всі системні промпти Gemini AI).
 */
export const USER_INVESTMENT_POLICY_RULE =
  "ІНВЕСТИЦІЙНА ПОЛІТИКА КОРИСТУВАЧА: Інвестиції в закордонні Акції / ETF (зокрема через іноземних брокерів на кшталт IBKR) НЕ є в пріоритеті через українську податкову специфіку (самостійне декларування, оподаткування інвестприбутку та курсової різниці 18% ПДФО + 5% ВЗ) і складність/комісії поповнення закордонного брокерського рахунку. У користувача наразі є лише одна невелика позиція в ETF (VEA на IBKR ~$117), щодо якої він розглядає продаж. НЕ рекомендуй нарощувати частку акцій/ETF чи поповнювати закордонного брокера; якщо тема заходить про інвестиції або ребалансування, орієнтуйся на пріоритетні для користувача інструменти: ОВДП, нерухомість (Inzhur REIT), валютну подушку безпеки (кеш/скарбнички) та помірну частку криптовалюти.";

export const GEMINI_MODEL_OPTIONS: Array<{
  id: SupportedGeminiModel;
  shortLabel: string;
  label: string;
}> = [
  {
    id: GEMINI_MODELS.BALANCED,
    shortLabel: "3.6 Flash",
    label: "3.6 Flash (Баланс)",
  },
  {
    id: GEMINI_MODELS.NEXT_GEN,
    shortLabel: "4 Hydrogen",
    label: "4 Hydrogen (Next-Gen)",
  },
  {
    id: GEMINI_MODELS.REASONING,
    shortLabel: "3.8 Flash",
    label: "3.8 Flash (Міркування)",
  },
  {
    id: GEMINI_MODELS.FAST,
    shortLabel: "3.5 Lite",
    label: "3.5 Lite (500/день)",
  },
];

/**
 * Карта резервних моделей при вичерпанні квоти (20 RPD -> інша 20 RPD -> 500 RPD Lite)
 */
export const MODEL_FALLBACK_MAP: Record<
  SupportedGeminiModel,
  SupportedGeminiModel
> = {
  "gemini-3.5-flash-lite": "gemini-3.6-flash",
  "gemini-3.6-flash": "gemini-4-hydrogen",
  "gemini-4-hydrogen": "gemini-3.8-flash",
  "gemini-3.8-flash": "gemini-3.5-flash-lite",
};

/**
 * Пріоритетний каскад моделей для консультацій, чату та дайджестів (сумарно 560 RPD Free Tier):
 * 1. gemini-3.6-flash (20 RPD)
 * 2. gemini-4-hydrogen (20 RPD)
 * 3. gemini-3.8-flash (20 RPD)
 * 4. gemini-3.5-flash-lite (500 RPD — безвідмовна страховка)
 */
export const GEMINI_FALLBACK_CHAIN: SupportedGeminiModel[] = [
  GEMINI_MODELS.BALANCED,
  GEMINI_MODELS.NEXT_GEN,
  GEMINI_MODELS.REASONING,
  GEMINI_MODELS.FAST,
];

/**
 * Каскад для парсингу чеків, природної мови та класифікації (Quality-First):
 * стартує з сильних моделей (60 RPD сумарно), Lite лише як аварійний 4-й резерв.
 */
export const GEMINI_FAST_CHAIN: SupportedGeminiModel[] = [
  GEMINI_MODELS.BALANCED,
  GEMINI_MODELS.NEXT_GEN,
  GEMINI_MODELS.REASONING,
  GEMINI_MODELS.FAST,
];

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
