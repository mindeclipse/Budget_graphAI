import { SupabaseClient } from "@supabase/supabase-js";
import { getGeminiClient, GEMINI_FALLBACK_CHAIN } from "@/lib/gemini";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { runGeminiToolLoop } from "@/lib/ai-tools";
import { SupportedGeminiModel } from "@/types/ai";
import { TelegramReplyMarkup } from "@/lib/telegram";
import { FinancialAssistantContext } from "./types";
import { buildFinancialAssistantSystemInstruction } from "./prompt";
import { getAppUrl } from "@/lib/app-url";
import { formatTelegramAiHtml } from "./html-formatter";

/**
 * Генерує інтелектуальну фінансову відповідь через каскад моделей Gemini
 * із підтримкою read-only Function Calling (історія БД, тренди циклів, прогнози капіталу).
 */
export async function generateFinancialAssistantResponse(
  userQuery: string,
  context: FinancialAssistantContext,
  supabaseAdmin?: Pick<SupabaseClient, "from">
): Promise<{ replyHtml: string; replyMarkup: TelegramReplyMarkup }> {
  const systemInstruction = buildFinancialAssistantSystemInstruction(context);
  const prompt = `Запитання користувача: "${userQuery}"`;
  const ai = getGeminiClient();

  const candidateModels: SupportedGeminiModel[] = GEMINI_FALLBACK_CHAIN ?? [
    "gemini-3.6-flash",
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
  ];

  let supabase: Pick<SupabaseClient, "from">;
  if (supabaseAdmin) {
    supabase = supabaseAdmin;
  } else {
    try {
      supabase = getSupabaseAdmin();
    } catch {
      supabase = { from: () => undefined as never };
    }
  }

  const loopResult = await runGeminiToolLoop({
    ai,
    supabase,
    candidateModels,
    systemInstruction,
    initialContents: [{ role: "user", parts: [{ text: prompt }] }],
    temperature: 0.3,
    maxOutputTokens: 1600,
    maxToolRounds: 2,
    perCallTimeoutMs: 18_000,
    totalDeadlineMs: 35_000,
    logPrefix: "[Financial Assistant]",
  });

  const rawAiText = loopResult?.text || "";

  const appUrl = getAppUrl();
  const replyMarkup: TelegramReplyMarkup = {
    inline_keyboard: [
      [
        { text: "🎯 Мій темп", callback_data: "tg_refresh_pace" },
        { text: "📈 Графік", callback_data: "tg_send_chart" },
      ],
      [{ text: "📊 Відкрити BudgetGraph", url: appUrl }],
    ],
  };

  if (!rawAiText) {
    return {
      replyHtml: [
        `⚠️ <b>Не вдалося отримати відповідь аналітика</b>`,
        ``,
        `Сервіс тимчасово перевантажений. Спробуйте повторити запит за мить або скористайтеся швидкими кнопками меню.`,
      ].join("\n"),
      replyMarkup,
    };
  }

  const cleanHtml = formatTelegramAiHtml(rawAiText);
  return { replyHtml: cleanHtml, replyMarkup };
}
