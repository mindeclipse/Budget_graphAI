import {
  getGeminiClient,
  GEMINI_MODELS,
  getThinkingConfigForModel,
  getOptionalTemperatureConfig,
} from "@/lib/gemini";
import { sanitizePromptText } from "@/lib/ai-context/sanitize";
import {
  markModelFailure,
  markModelSuccess,
  orderModelsByHealth,
} from "@/lib/gemini-health";
import { Type } from "@google/genai";
import {
  SupportedGeminiModel,
  BehavioralCoachAdvice,
  BehavioralMetrics,
} from "@/types/ai";
import { formatAmount } from "@/lib/behavioral-metrics";
import {
  WealthSnapshotSummary,
  formatWealthContextForPrompt,
} from "@/lib/wealth-snapshot";
import {
  AiMemoryRecord,
  AiDigestHistoryRecord,
  formatAiMemoriesForPrompt,
  formatDigestHistoryForPrompt,
} from "@/lib/ai-memory";
import { Transaction } from "@/types/finance";
import { WeeklyCategoryBreakdown, CycleTopCategory } from "./types";

export interface GenerateBehavioralAdviceParams {
  currentWeekTx: Transaction[];
  thisWeekSpent: number;
  wowText: string;
  sortedCategories: WeeklyCategoryBreakdown[];
  largestTx?: Transaction;
  totalInvestedThisWeek: number;
  totalSavedThisWeek: number;
  behavioralMetrics: BehavioralMetrics;
  cycleInfo?: {
    daysRemaining: number;
    remainingBudget: number;
    safeWeekdaySpend: number;
    safeWeekendSpend: number;
  } | null;
  wealthSnapshot?: WealthSnapshotSummary | null;
  aiMemories?: AiMemoryRecord[];
  digestHistory?: AiDigestHistoryRecord[];
}

export async function generateBehavioralCoachAdvice(
  params: GenerateBehavioralAdviceParams
): Promise<BehavioralCoachAdvice> {
  const candidateModels: SupportedGeminiModel[] = [
    GEMINI_MODELS.REASONING, // gemini-3.8-flash (глибокі міркування для тижневого звіту)
    GEMINI_MODELS.NEXT_GEN, // gemini-4-hydrogen (резерв наступного покоління)
    GEMINI_MODELS.BALANCED, // gemini-3.6-flash (високоякісний резерв)
    GEMINI_MODELS.FAST, // gemini-3.5-flash-lite (страховка 500 RPD)
  ];

  const behavioralResponseSchema = {
    type: Type.OBJECT,
    properties: {
      behavioralInsight: {
        type: Type.STRING,
        description:
          "Ключове спостереження за витратами тижня: динаміка категорій, вікенд-сплески чи дрібні чеки (1-2 лаконічні ділові речення українською).",
      },
      capitalFeedback: {
        type: Type.STRING,
        description:
          "Оцінка формування капіталу, інвестицій або сили волі щодо імпульсивних покупок (1-2 лаконічні речення українською).",
      },
    },
    required: ["behavioralInsight", "capitalFeedback"],
  };

  try {
    const ai = getGeminiClient();
    const amortizedTxs = params.currentWeekTx.filter((t) => {
      const a = t.metadata?.amortization;
      return a && typeof a === "object" && Number(a.months) > 1;
    });

    const emergencyTxs = params.currentWeekTx.filter((t) => {
      return (
        Boolean(t.metadata?.is_emergency) ||
        (Array.isArray(t.tags) && t.tags.includes("форсмажор"))
      );
    });

    const personalMemoryBlock = formatAiMemoriesForPrompt(
      params.aiMemories || []
    );
    const historyBlock = formatDigestHistoryForPrompt(
      params.digestHistory || []
    );

    const systemInstruction = `Ти — персональний фінансовий AI-аналітик (Behavioral Finance & Wealth Coach).
Твоє завдання — лаконічно проаналізувати фінансову поведінку користувача за останній тиждень, виявити ключові патерни витрат і дати чітку оцінку формування капіталу без банальних мікро-челенджів.
Враховуй, що інвестиції та перекази у фінансову подушку — це позитивне формування капіталу, а НЕ споживчі витрати.
Враховуй збережені гроші у «Листі охолодження» (Wishlist) як перемогу сили волі.
Враховуй, що покупки з поміткою амортизації на кілька місяців (наприклад, курс вітамінів/лікування на 3+ місяці, річна страховка) — це планова розумна інвестиція, а НЕ марнотратство чи імпульсивне перевантаження бюджету.
Враховуй витрати з поміткою форс-мажору (термінові ліки, ремонт тощо) як вимушену життєву потребу, а НЕ як споживче марнотратство чи слабкість волі.
${personalMemoryBlock}${historyBlock ? `\n\n${historyBlock}` : ""}

ОБОВ'ЯЗКОВО поверни суворий JSON-об'єкт із двома полями:
- behavioralInsight: Виявлений корисний інсайт або патерн витрат тижня (1-2 речення українською).
- capitalFeedback: Оцінка формування капіталу, інвестицій або сили волі щодо імпульсивних покупок (1-2 речення українською).`;

    const prompt = `
Проаналізуй фінансову поведінку користувача за останні 7 днів:
• Споживчі витрати за 7 днів: ${formatAmount(params.thisWeekSpent)} ₴ (Динаміка: ${params.wowText})
• Топ категорії витрат: ${params.sortedCategories.map((c) => `${sanitizePromptText(c.name, 50)}: ${formatAmount(c.amount)} ₴ (${c.percent}%)`).join(", ")}
${params.largestTx ? `• Найбільша окрема витрата: ${sanitizePromptText(params.largestTx.merchant_raw, 70)} (${formatAmount(Number(params.largestTx.amount))} ₴)` : ""}
${
  amortizedTxs.length > 0
    ? `• Стратегічні покупки з амортизацією на кілька місяців (планова інвестиція, НЕ марнотратство):
${amortizedTxs
  .map((t) => {
    const m = t.metadata?.amortization;
    const months = m?.months || 1;
    const monthly =
      m?.monthly_amount || Math.round(Number(t.amount || 0) / months);
    return `  - ${sanitizePromptText(t.merchant_raw, 70)}: сплачено ${formatAmount(Number(t.amount))} ₴, розраховано на ${months} міс (по ~${formatAmount(monthly)} ₴/міс)`;
  })
  .join("\n")}`
    : ""
}
${
  emergencyTxs.length > 0
    ? `• Форс-мажорні та екстрені витрати (вимушена потреба, НЕ марнотратство):
${emergencyTxs
  .map(
    (t) =>
      `  - ${sanitizePromptText(t.merchant_raw, 70)}: ${formatAmount(Number(t.amount))} ₴`
  )
  .join("\n")}`
    : ""
}
• Часовий профіль витрат (Київ):
  - Ранок (06:00–12:00): ${formatAmount(params.behavioralMetrics.timeProfile.morning.amount)} ₴ (${params.behavioralMetrics.timeProfile.morning.percent}%, ${params.behavioralMetrics.timeProfile.morning.count} транз.)
  - День (12:00–18:00): ${formatAmount(params.behavioralMetrics.timeProfile.day.amount)} ₴ (${params.behavioralMetrics.timeProfile.day.percent}%, ${params.behavioralMetrics.timeProfile.day.count} транз.)
  - Вечір/Ніч (18:00–06:00): ${formatAmount(params.behavioralMetrics.timeProfile.evening.amount)} ₴ (${params.behavioralMetrics.timeProfile.evening.percent}%, ${params.behavioralMetrics.timeProfile.evening.count} транз.)
• Вікенд-сплеск vs Будні:
  - Робочі дні (Пн–Пт): ${formatAmount(params.behavioralMetrics.dayProfile.weekday.amount)} ₴ (${params.behavioralMetrics.dayProfile.weekday.percent}%)
  - Вихідні (Сб–Нд): ${formatAmount(params.behavioralMetrics.dayProfile.weekend.amount)} ₴ (${params.behavioralMetrics.dayProfile.weekend.percent}%)
• «Латте-фактор» (покупки до 200 ₴): ${params.behavioralMetrics.microTransactions.count} покупок на суму ${formatAmount(params.behavioralMetrics.microTransactions.amount)} ₴ (${params.behavioralMetrics.microTransactions.percent}% від усіх витрат)
• Лист охолодження (Wishlist):
  - Успішно скасовано покупок (заощаджено): ${params.behavioralMetrics.wishlist.savedCount} шт. на суму +${formatAmount(params.behavioralMetrics.wishlist.savedAmount)} ₴
  - Зараз на паузі охолодження: ${params.behavioralMetrics.wishlist.coolingCount} шт. на суму ${formatAmount(params.behavioralMetrics.wishlist.coolingAmount)} ₴
• Капітал за 7 днів:
  - Інвестовано: ${formatAmount(params.totalInvestedThisWeek)} ₴
  - Заощаджено у подушку: +${formatAmount(params.totalSavedThisWeek)} ₴
${
  params.cycleInfo
    ? `• Стан активного циклу: залишилось ${params.cycleInfo.daysRemaining} дн., вільний операційний залишок ${formatAmount(params.cycleInfo.remainingBudget)} ₴, зважений щоденний темп: ${formatAmount(params.cycleInfo.safeWeekdaySpend)} ₴/день у будні, ${formatAmount(params.cycleInfo.safeWeekendSpend)} ₴/день у вихідні (зважування EMA α).`
    : ""
}
${
  params.wealthSnapshot
    ? `\n• Фонові дані капіталу користувача (для розуміння контексту):\n${formatWealthContextForPrompt(params.wealthSnapshot)}`
    : ""
}

Сформуй JSON за наданою схемою.
`;

    const deadlineAt = Date.now() + 24_000;
    for (const modelToUse of orderModelsByHealth(candidateModels)) {
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 1_500) break;
      const callTimeoutMs = Math.max(1_000, Math.min(12_000, remainingMs));
      const abortSignal =
        typeof AbortSignal !== "undefined" &&
        typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(callTimeoutMs)
          : undefined;

      try {
        const result = await ai.models.generateContent({
          model: modelToUse,
          contents: prompt,
          config: {
            systemInstruction,
            ...getOptionalTemperatureConfig(modelToUse, 0.3),
            maxOutputTokens: 2048,
            responseMimeType: "application/json",
            responseSchema: behavioralResponseSchema,
            ...(abortSignal ? { abortSignal } : {}),
            httpOptions: { timeout: callTimeoutMs },
            thinkingConfig: getThinkingConfigForModel(modelToUse),
          },
        });

        if (result.text) {
          const parsed = JSON.parse(result.text.trim());
          if (
            typeof parsed.behavioralInsight === "string" &&
            typeof parsed.capitalFeedback === "string"
          ) {
            markModelSuccess(modelToUse);
            return {
              behavioralInsight: parsed.behavioralInsight.trim(),
              capitalFeedback: parsed.capitalFeedback.trim(),
              usedModel: modelToUse,
            };
          }
        }
      } catch (modelErr) {
        markModelFailure(modelToUse, modelErr);
        console.warn(
          `[WeeklyDigest] Gemini model ${modelToUse} failed in fallback chain:`,
          modelErr
        );
      }
    }
  } catch (err) {
    console.warn("[WeeklyDigest] Gemini initialization failed:", err);
  }

  // Детермінований алгоритм fallback, якщо моделі недоступні
  const topCatName = params.sortedCategories[0]?.name || "головні витрати";
  const isEveningHeavy =
    params.behavioralMetrics.timeProfile.evening.percent >= 40;
  const isMicroHeavy = params.behavioralMetrics.microTransactions.count >= 4;

  const insight = isEveningHeavy
    ? `${params.behavioralMetrics.timeProfile.evening.percent}% витрат припало на вечірній час (${formatAmount(params.behavioralMetrics.timeProfile.evening.amount)} ₴). Зверніть увагу на вечірні замовлення для зниження темпу.`
    : isMicroHeavy
      ? `Зафіксовано ${params.behavioralMetrics.microTransactions.count} дрібних оплат до 200 ₴ на суму ${formatAmount(params.behavioralMetrics.microTransactions.amount)} ₴ — це «латте-фактор», який непомітно зменшує бюджет.`
      : `Споживчі витрати склали ${formatAmount(params.thisWeekSpent)} ₴. Основна стаття — «${topCatName}» (${params.sortedCategories[0]?.percent || 0}%).`;

  const capital =
    params.behavioralMetrics.wishlist.savedAmount > 0
      ? `Сила волі: вберегли +${formatAmount(params.behavioralMetrics.wishlist.savedAmount)} ₴ завдяки листу охолодження бажань.`
      : params.totalInvestedThisWeek > 0 || params.totalSavedThisWeek > 0
        ? `Успішно сформовано ${formatAmount(params.totalInvestedThisWeek + params.totalSavedThisWeek)} ₴ капіталу та накопичень за 7 днів.`
        : `Рекомендуємо запланувати регулярний переказ у подушку безпеки або активи.`;

  return {
    behavioralInsight: insight,
    capitalFeedback: capital,
  };
}

export interface GenerateCycleConclusionParams {
  cycleName: string;
  cycleDurationDays: number;
  budgetLimit: number;
  totalSpent: number;
  isSaved: boolean;
  savedAmount: number;
  savedPercent: string;
  topCategories: CycleTopCategory[];
  topPurchases: Transaction[];
  totalCycleInvested: number;
  totalCycleSaved: number;
  wealthSnapshot?: WealthSnapshotSummary | null;
  aiMemories?: AiMemoryRecord[];
  digestHistory?: AiDigestHistoryRecord[];
}

export async function generateCycleSummaryConclusion(
  params: GenerateCycleConclusionParams
): Promise<string> {
  const wealthBlock = params.wealthSnapshot
    ? `\n\nПОТОЧНИЙ СТАН КАПІТАЛУ ТА ПОРТФЕЛЯ:\n${formatWealthContextForPrompt(params.wealthSnapshot)}`
    : "";
  const personalMemoryBlock = formatAiMemoriesForPrompt(
    params.aiMemories || []
  );
  const historyBlock = formatDigestHistoryForPrompt(params.digestHistory || []);

  const prompt = `
Ти — особистий фінансовий радник і стратег із управління капіталом. Проаналізуй підсумки завершеного зарплатного циклу:
- Назва циклу: ${sanitizePromptText(params.cycleName || "Зарплатний цикл", 60)}
- Тривалість: ${params.cycleDurationDays} днів
- Плановий ліміт: ${formatAmount(params.budgetLimit)} ₴
- Фактичні споживчі витрати: ${formatAmount(params.totalSpent)} ₴
- Результат: ${
    params.isSaved
      ? `Збережено +${formatAmount(params.savedAmount)} ₴ (${params.savedPercent}%)`
      : `Перевитрата -${formatAmount(Math.abs(params.savedAmount))} ₴ (${params.savedPercent}%)`
  }
- Топ статті витрат: ${params.topCategories.map((c) => `${sanitizePromptText(c.name, 50)}: ${formatAmount(c.amount)} ₴ (${c.percent}%)`).join(", ")}
${
  params.topPurchases.length > 0
    ? `- Найбільші окремі витрати: ${params.topPurchases.map((p) => `${sanitizePromptText(p.merchant_raw, 70)} (${formatAmount(Number(p.amount))} ₴)`).join(", ")}`
    : ""
}
${params.totalCycleInvested > 0 ? `- Інвестовано в активи за цикл: ${formatAmount(params.totalCycleInvested)} ₴` : ""}
${params.totalCycleSaved > 0 ? `- Відкладено у подушку безпеки: ${formatAmount(params.totalCycleSaved)} ₴` : ""}${wealthBlock}

ВАЖЛИВО:
- Інвестиції та заощадження є формуванням капіталу і не зменшують плановий ліміт повсякденного споживчого бюджету.
- ${personalMemoryBlock}${historyBlock ? `\n\n${historyBlock}` : ""}

Сформулюй структурований стратегічний висновок українською мовою (без Markdown-зірочок):
1. Оцінка успішності циклу та динаміки капіталу (1-2 речення).
2. Головне спостереження щодо категорій витрат або структури портфеля (1 речення).
3. Конкретна рекомендація щодо ліміту на наступний цикл та куди краще спрямувати вільний залишок/купони (ОВДП, Inzhur чи подушка) (1-2 речення).
Відповідай ділово, без привітань, чітко й лаконічно.
`;

  const candidateModels: SupportedGeminiModel[] = [
    GEMINI_MODELS.REASONING,
    GEMINI_MODELS.BALANCED,
    GEMINI_MODELS.FAST,
  ];

  try {
    const ai = getGeminiClient();
    const deadlineAt = Date.now() + 24_000;
    for (const modelToUse of orderModelsByHealth(candidateModels)) {
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 1_500) break;
      const callTimeoutMs = Math.max(1_000, Math.min(12_000, remainingMs));
      const abortSignal =
        typeof AbortSignal !== "undefined" &&
        typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(callTimeoutMs)
          : undefined;

      try {
        const result = await ai.models.generateContent({
          model: modelToUse,
          contents: prompt,
          config: {
            ...getOptionalTemperatureConfig(modelToUse, 0.3),
            maxOutputTokens: 2048,
            ...(abortSignal ? { abortSignal } : {}),
            httpOptions: { timeout: callTimeoutMs },
            thinkingConfig: getThinkingConfigForModel(modelToUse),
          },
        });
        const text = result.text?.trim();
        if (text) {
          markModelSuccess(modelToUse);
          return text;
        }
      } catch (modelErr) {
        markModelFailure(modelToUse, modelErr);
        console.warn(
          `[CycleSummary] Gemini model ${modelToUse} failed:`,
          modelErr
        );
      }
    }
  } catch (err) {
    console.warn("[CycleSummary] Gemini generation fallback:", err);
  }

  if (params.isSaved) {
    return `Чудовий результат! Вам вдалося втриматися в рамках бюджету та зберегти ${formatAmount(params.savedAmount)} ₴. Рекомендуємо спрямувати вільний залишок у пріоритетні накопичення (ОВДП, Inzhur або подушку безпеки).`;
  } else {
    return `Зафіксовано перевитрату на ${formatAmount(Math.abs(params.savedAmount))} ₴. Зверніть увагу на витрати в категорії «${params.topCategories[0]?.name || "головні витрати"}» для оптимізації наступного циклу.`;
  }
}
