import { SupportedGeminiModel } from "@/types/ai";

/**
 * Актуальні моделі Gemini (Free Tier квоти проекту).
 * Модуль містить лише чисті константи моделей і безпечний для клієнтського бандлу.
 *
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
