import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { verifySessionToken } from "@/lib/session";
import { Type, Schema } from "@google/genai";
import {
  getGeminiClient,
  GEMINI_MODELS,
  GEMINI_FALLBACK_CHAIN,
  getThinkingConfigForModel,
  getOptionalTemperatureConfig,
} from "@/lib/gemini";
import {
  markModelFailure,
  markModelSuccess,
  orderModelsByHealth,
} from "@/lib/gemini-health";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  loadUnifiedFinancialContext,
  formatUnifiedContextForPrompt,
  sanitizePromptText,
} from "@/lib/ai-context";
import {
  AIAnalysisRequest,
  AIAnalysisResponse,
  SupportedGeminiModel,
} from "@/types/ai";
import { checkAiRateLimit } from "@/lib/rate-limiter";
import { getClientIp } from "@/lib/security";

export const maxDuration = 60;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const analysisSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    status: {
      type: Type.STRING,
      enum: ["on_track", "warning", "critical"],
      description:
        "on_track: у межах норми, warning: темп підвищений, critical: ризик вичерпання бюджету",
    },
    summary: {
      type: Type.STRING,
      description: "Місткий висновок в 1-2 речення щодо фінансової ситуації",
    },
    paceAnalysis: {
      type: Type.OBJECT,
      properties: {
        burnRateEvaluation: {
          type: Type.STRING,
          description:
            "Оцінка швидкості спалювання бюджету відносно днів, що залишилися",
        },
        projectedEndBalance: {
          type: Type.NUMBER,
          description: "Прогнозований залишок або дефіцит наприкінці циклу",
        },
        adjustedDailyBudget: {
          type: Type.NUMBER,
          description: "Рекомендований скоригований ліміт витрат на один день",
        },
      },
      required: [
        "burnRateEvaluation",
        "projectedEndBalance",
        "adjustedDailyBudget",
      ],
    },
    keyFindings: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "2-3 конкретні факти щодо категорій, лімітів, динаміки витрат або стану капіталу/дохідності",
    },
    actionableSteps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "2-3 практичні кроки для стабілізації бюджету чи капіталу",
    },
  },
  required: [
    "status",
    "summary",
    "paceAnalysis",
    "keyFindings",
    "actionableSteps",
  ],
};

function buildDemoAnalyzePrompt(payload: AIAnalysisRequest): string {
  return [
    `<financial_data>`,
    `Дані демо-циклу (реальна БД ізольована):`,
    `- Назва періоду: ${sanitizePromptText(payload.cycleName || "Поточний цикл", 60)}`,
    `- Загальний ліміт: ${payload.budgetLimit} ₴`,
    `- Фіксовані обов'язкові платежі: ${payload.recurringTotal} ₴`,
    `- Чистий змінний бюджет: ${payload.variableBudget} ₴`,
    `- Фактично витрачено: ${payload.totalSpent} ₴ (${payload.spentPercent.toFixed(1)}%)`,
    `- Фактичний залишок: ${payload.remaining} ₴`,
    `- Залишилося днів: ${payload.daysRemaining}`,
    `- Поточний безпечний ліміт на день: ${payload.safeDailySpend.toFixed(0)} ₴/день`,
    `Топ категорій:`,
    ...payload.topCategories.map(
      (c) =>
        `- ${sanitizePromptText(c.name, 50)}: ${c.amount} ₴ (${c.percentage}%)`
    ),
    `</financial_data>`,
  ].join("\n");
}

export async function POST(req: NextRequest) {
  try {
    // 1. Захист сесії (Zero Trust)
    const cookieStore = await cookies();
    const session = cookieStore.get("finance_session")?.value;
    const { valid } = await verifySessionToken(session);

    if (!valid) {
      return NextResponse.json(
        { error: "Доступ заборонено: відсутня активна сесія" },
        { status: 401 }
      );
    }

    // 2. Захист квоти Gemini API від надмірних викликів (Rate Limiting: макс. 10 / хв)
    const ip = getClientIp(req.headers);
    const rateLimit = checkAiRateLimit(`ai_analyze_${ip}`, 10, 60 * 1000);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Забагато запитів фінансового аналізу. Зачекайте ${rateLimit.retryAfterSeconds} с.`,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(rateLimit.retryAfterSeconds),
          },
        }
      );
    }

    const payload: AIAnalysisRequest = await req.json();
    if (
      !payload ||
      typeof payload !== "object" ||
      !Array.isArray(payload.topCategories)
    ) {
      return NextResponse.json(
        { error: "Некоректний формат даних для аналізу" },
        { status: 400 }
      );
    }

    const ai = getGeminiClient();
    const isDemoMode = Boolean(payload.isDemoMode);
    const safeCycleId =
      typeof payload.cycleId === "string" && UUID_RE.test(payload.cycleId)
        ? payload.cycleId
        : undefined;

    const allowedModels = new Set<string>(Object.values(GEMINI_MODELS));
    const targetModel: SupportedGeminiModel =
      payload.preferredModel && allowedModels.has(payload.preferredModel)
        ? payload.preferredModel
        : GEMINI_MODELS.BALANCED;

    const candidateModels = orderModelsByHealth([
      targetModel,
      ...GEMINI_FALLBACK_CHAIN.filter((m) => m !== targetModel),
    ]);

    const userPrompt = isDemoMode
      ? buildDemoAnalyzePrompt(payload)
      : formatUnifiedContextForPrompt(
          await loadUnifiedFinancialContext(getSupabaseAdmin(), {
            cycleId: safeCycleId,
          }),
          "analyze"
        );

    const systemInstruction = `
Ти — персональний фінансовий аналітик та стратег із капіталу. Аналізуй поточний цикл і загальний стан капіталу раціонально, спираючись виключно на цифри з <financial_data>.
Використовуй валюту ₴ (гривня). Відповідай ділово, лаконічно, українською мовою.
Враховуй:
- Покупки з амортизацією на кілька місяців (вітаміни, курси, річна страховка) — це планові інвестиції, а НЕ імпульсивне марнотратство.
- Операції з форс-мажором або тегом #форсмажор — вимушена життєва потреба.
- Стан інвестиційного портфеля, середньозважену дохідність, подушку безпеки (Runway) та перевищення лімітів категорій (category_budgets).
`;

    let parsedResult: AIAnalysisResponse | null = null;
    const deadlineAt = Date.now() + 26_000;

    for (const modelName of candidateModels) {
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 1_500) break;

      const callTimeoutMs = Math.max(1_000, Math.min(12_000, remainingMs));
      const abortSignal =
        typeof AbortSignal !== "undefined" &&
        typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(callTimeoutMs)
          : undefined;

      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: userPrompt,
          config: {
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: analysisSchema,
            ...getOptionalTemperatureConfig(modelName, 0.2),
            maxOutputTokens: 4096,
            ...(abortSignal ? { abortSignal } : {}),
            httpOptions: { timeout: callTimeoutMs },
            thinkingConfig: getThinkingConfigForModel(modelName),
          },
        });

        const rawText = response.text?.trim();
        if (rawText) {
          const parsed = JSON.parse(rawText);
          markModelSuccess(modelName);
          parsedResult = {
            ...parsed,
            usedModel: modelName,
          };
          break;
        }
      } catch (err) {
        const kind = markModelFailure(modelName, err);
        console.warn(
          `[AIAnalyze] Model ${modelName} failed (${kind}):`,
          err instanceof Error ? err.message : err
        );
      }
    }

    if (!parsedResult) {
      throw new Error(
        "Порожня або невалідна відповідь від усіх моделей Gemini"
      );
    }

    return NextResponse.json(parsedResult);
  } catch (error: unknown) {
    console.error("AI Analysis API Error:", error);
    const errMsg =
      error instanceof Error
        ? error.message
        : "Помилка при генерації фінансового аналізу";
    return NextResponse.json(
      {
        error:
          process.env.NODE_ENV === "production"
            ? "Помилка при генерації фінансового аналізу"
            : errMsg,
      },
      { status: 500 }
    );
  }
}
