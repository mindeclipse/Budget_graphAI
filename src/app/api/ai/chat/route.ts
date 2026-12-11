import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { verifySessionToken } from "@/lib/session";
import {
  getGeminiClient,
  GEMINI_FALLBACK_CHAIN,
  GEMINI_MODELS,
} from "@/lib/gemini";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  loadUnifiedFinancialContext,
  formatUnifiedContextForPrompt,
  sanitizePromptText,
} from "@/lib/ai-context";
import { runGeminiToolLoop } from "@/lib/ai-tools";
import {
  AIChatRequest,
  AIChatResponse,
  SupportedGeminiModel,
} from "@/types/ai";
import { checkAiRateLimit } from "@/lib/rate-limiter";
import { getClientIp } from "@/lib/security";

export const maxDuration = 60;

const ALLOWED_MODELS_SET = new Set<string>(GEMINI_FALLBACK_CHAIN);
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const aiChatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(4000),
      })
    )
    .min(1)
    .max(50),
  financialContext: z.record(z.string(), z.any()).optional().default({}),
  preferredModel: z.string().optional(),
});

function buildDemoModeContextBlock(
  ctx: AIChatRequest["financialContext"]
): string {
  const topCats = (ctx.topCategories || [])
    .slice(0, 6)
    .map(
      (c) =>
        `• ${sanitizePromptText(c.name, 50)}: ${Number(c.amount || 0).toLocaleString("uk-UA")} ₴ (${c.percentage}%)`
    )
    .join("\n");

  return [
    `РЕЖИМ ДЕМОНСТРАЦІЇ (синтетичні демо-дані; реальна БД ізольована):`,
    `<financial_data>`,
    `- Період: ${sanitizePromptText(ctx.cycleName || "Демо-цикл", 60)}`,
    `- Ліміт бюджету: ${Number(ctx.budgetLimit || 0).toLocaleString("uk-UA")} ₴`,
    `- Витрачено: ${Number(ctx.totalSpent || 0).toLocaleString("uk-UA")} ₴`,
    `- Залишок: ${Number(ctx.remaining || 0).toLocaleString("uk-UA")} ₴`,
    `- Днів до кінця циклу: ${ctx.daysRemaining ?? 0}`,
    `- Безпечний денний ліміт: ${Number(ctx.safeDailySpend || 0).toLocaleString("uk-UA")} ₴/день`,
    topCats ? `- Топ категорій:\n${topCats}` : "",
    `</financial_data>`,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function POST(req: NextRequest) {
  try {
    // 1. Zero-Trust перевірка сесії користувача
    const cookieStore = await cookies();
    const session = cookieStore.get("finance_session")?.value;
    const { valid } = await verifySessionToken(session);

    if (!valid) {
      return NextResponse.json(
        { error: "Доступ заборонено: відсутня активна сесія" },
        { status: 401 }
      );
    }

    // 2. Захист квоти Gemini API від надмірних повідомлень (Rate Limiting: макс. 25 / хв)
    const ip = getClientIp(req.headers);
    const rateLimit = checkAiRateLimit(`ai_chat_${ip}`, 25, 60 * 1000);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Забагато повідомлень. Будь ласка, зачекайте ${rateLimit.retryAfterSeconds} с.`,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(rateLimit.retryAfterSeconds),
          },
        }
      );
    }

    const rawPayload = await req.json();
    const parsedPayload = aiChatRequestSchema.safeParse(rawPayload);
    if (!parsedPayload.success) {
      return NextResponse.json(
        { error: "Некоректний формат запиту чату" },
        { status: 400 }
      );
    }

    const { messages, preferredModel } = parsedPayload.data;
    const financialContext = (parsedPayload.data.financialContext ||
      {}) as AIChatRequest["financialContext"];

    const isDemoMode = Boolean(financialContext.isDemoMode);
    const safeCycleId =
      typeof financialContext.cycleId === "string" &&
      UUID_RE.test(financialContext.cycleId)
        ? financialContext.cycleId
        : undefined;

    const safePreferredModel: SupportedGeminiModel | undefined =
      preferredModel && ALLOWED_MODELS_SET.has(preferredModel)
        ? (preferredModel as SupportedGeminiModel)
        : undefined;

    const ai = getGeminiClient();
    const supabaseAdmin = getSupabaseAdmin();

    // 3. Формування Єдиного Фінансового Контексту (Zero-Trust із Supabase або ізольований Demo Mode)
    let masterContextBlock: string;
    let analysisSummaryLine = "";
    if (financialContext.analysisSummary) {
      analysisSummaryLine = `\n- Базовий висновок попереднього AI-звіту: "${sanitizePromptText(financialContext.analysisSummary, 240)}"`;
    }

    if (isDemoMode) {
      masterContextBlock = buildDemoModeContextBlock(financialContext);
    } else {
      const unifiedContext = await loadUnifiedFinancialContext(supabaseAdmin, {
        cycleId: safeCycleId,
      });
      masterContextBlock = formatUnifiedContextForPrompt(
        unifiedContext,
        "chat"
      );
    }

    const systemInstruction = `
Ти — персональний фінансовий аналітик, інвестиційний радник та стратег із капіталу для українського користувача у застосунку BudgetGraph.
Ти маєш повний доступ до всіх блоків застосунку: бюджетного циклу, категорій та їхніх лімітів, інвестиційного портфеля, середньозваженої дохідності, прогнозу річного/місячного пасивного прибутку, цілей заощаджень та скарбничок, підписок, Wishlist, Cost-per-Use, фінансового календаря та історії операцій.

${masterContextBlock}${analysisSummaryLine}

ПРАВИЛА КОНСУЛЬТАЦІЇ:
1. МОВА ВІДПОВІДІ: СУВОРО ТА ВИКЛЮЧНО УКРАЇНСЬКА МОВА. Навіть якщо назви мерчантів, підписок чи активів написані латиницею (Spotify, IBKR, VEA, Inzhur REIT), відповідь має бути на 100% українською.
2. ФОРМАТУВАННЯ ТА ЛАКОНІЧНІСТЬ: Відповідай чітко, структуровано, по суті поставленого запитання. Без «води», банальних вступів та моралізаторства. Використовуй Markdown (**жирний**, списки •) так, щоб текст ідеально читався з екрана смартфона.
3. ТОЧНІСТЬ РОЗРАХУНКІВ: Завжди оперуй реальними цифрами з <financial_data>. Коли питають про дохідність капіталу чи портфель — обов'язково наводь обидва показники: середньозважену дохідність усього робочого капіталу (портфель + вільні скарбнички) ТА дохідність суто інвестиційного портфеля, прогноз річного/місячного пасивного доходу, а також розбирай конкретні активи та їхні частки.
4. ПОКУПКИ, ЛІМІТИ ТА ЦІЛІ:
   - При оцінці бюджету порівнюй фактичний залишок із кількістю днів, безпечним денним темпом (будні/вихідні) та перевищеннями категорійних лімітів. Не вигадуй «тривог», якщо темп здоровий.
   - При оцінці покупок з Wishlist чи нових покупок рахуй точний вплив на залишок і денний ліміт.
   - Покупки з амортизацією на кілька місяців — це планові інвестиції, а не разове марнотратство; операції з форс-мажором або тегом #форсмажор — вимушена потреба.
5. НІКОЛИ не вигадуй фактів, активів чи транзакцій, яких немає в <financial_data> або результатах інструментів. Якщо потрібні глибокі деталі (P&L по активах, графік купонів, Personal CPI, конкретні товари Wishlist/Cost-per-Use, історія за минулі місяці чи симуляція капіталу) — скористайся відповідним read-only інструментом.
`;

    // 4. Форматування та санітизація історії повідомлень для Gemini API
    const sanitizedMessages = messages
      .filter(
        (m) => m && typeof m.content === "string" && m.content.trim().length > 0
      )
      .map((m) => ({
        role: m.role === "assistant" ? ("model" as const) : ("user" as const),
        parts: [{ text: m.content.trim() }],
      }));

    if (sanitizedMessages.length === 0) {
      return NextResponse.json(
        { error: "Потрібно надати хоча б одне валідне повідомлення" },
        { status: 400 }
      );
    }

    // 5. Безвідмовний мультимодельний Fallback-каскад із Cooldown, Deadline Budget та Function Calling
    const targetModel: SupportedGeminiModel =
      safePreferredModel || GEMINI_MODELS.BALANCED;
    const candidateModels: SupportedGeminiModel[] = [
      targetModel,
      ...GEMINI_FALLBACK_CHAIN.filter((m) => m !== targetModel),
    ];

    const loopResult = await runGeminiToolLoop({
      ai,
      supabase: supabaseAdmin,
      candidateModels,
      systemInstruction,
      initialContents: sanitizedMessages,
      temperature: 0.3,
      maxOutputTokens: 4096,
      maxToolRounds: 2,
      enableTools: !isDemoMode,
      perCallTimeoutMs: 12_000,
      totalDeadlineMs: 30_000,
      logPrefix: "[AIChat]",
    });

    if (!loopResult?.text) {
      throw new Error(
        "Усі доступні моделі Gemini тимчасово недоступні. Будь ласка, спробуйте ще раз."
      );
    }

    const responsePayload: AIChatResponse = {
      reply: loopResult.text,
      usedModel: loopResult.usedModel,
      modelFallbackOccurred: loopResult.modelFallbackOccurred,
      usedTools:
        loopResult.usedTools.length > 0 ? loopResult.usedTools : undefined,
      durationMs: loopResult.durationMs,
    };

    return NextResponse.json(responsePayload);
  } catch (error: unknown) {
    console.error("AI Chat API Error:", error);
    const errMsg =
      error instanceof Error
        ? error.message
        : "Помилка генерації відповіді в чаті";
    return NextResponse.json(
      {
        error:
          process.env.NODE_ENV === "production"
            ? "Помилка генерації відповіді в чаті"
            : errMsg,
      },
      { status: 500 }
    );
  }
}
