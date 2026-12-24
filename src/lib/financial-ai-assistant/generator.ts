import { SupabaseClient } from "@supabase/supabase-js";
import { getGeminiClient, GEMINI_FALLBACK_CHAIN } from "@/lib/gemini";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  AI_TOOL_DECLARATIONS,
  AI_TOOL_LABELS,
  executeAiTool,
  runGeminiToolLoop,
} from "@/lib/ai-tools";
import {
  TELEGRAM_WRITE_PROPOSAL_DECLARATIONS,
  TELEGRAM_PROPOSAL_TOOL_LABELS,
  TELEGRAM_PROPOSAL_TOOL_NAMES,
  executeTelegramProposalTool,
} from "@/lib/ai-tools/telegram-write-proposals";
import { SupportedGeminiModel } from "@/types/ai";
import {
  TelegramInlineKeyboardButton,
  TelegramReplyMarkup,
} from "@/lib/telegram";
import { FinancialAssistantContext } from "./types";
import { buildFinancialAssistantSystemInstruction } from "./prompt";
import { getAppUrl } from "@/lib/app-url";
import { formatTelegramAiHtml } from "./html-formatter";

const PROPOSAL_TOOL_SET = new Set<string>(
  Object.values(TELEGRAM_PROPOSAL_TOOL_NAMES)
);

/**
 * Генерує інтелектуальну фінансову відповідь через каскад моделей Gemini
 * із підтримкою read-only Function Calling та безпечних двофазних write-пропозицій для Telegram.
 */
export async function generateFinancialAssistantResponse(
  userQuery: string,
  context: FinancialAssistantContext,
  supabaseAdmin?: Pick<SupabaseClient, "from">
): Promise<{ replyHtml: string; replyMarkup: TelegramReplyMarkup }> {
  const systemInstruction = buildFinancialAssistantSystemInstruction(context);
  const safeQuery = userQuery.trim().slice(0, 1500);
  const prompt = `Запитання користувача: "${safeQuery}"`;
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

  const chatId = process.env.TELEGRAM_CHAT_ID || "authorized";
  let createdPendingActionId: number | undefined;

  const telegramDeclarations = [
    ...AI_TOOL_DECLARATIONS,
    ...TELEGRAM_WRITE_PROPOSAL_DECLARATIONS,
  ];
  const telegramLabels = {
    ...AI_TOOL_LABELS,
    ...TELEGRAM_PROPOSAL_TOOL_LABELS,
  };

  const loopResult = await runGeminiToolLoop({
    ai,
    supabase,
    candidateModels,
    systemInstruction,
    initialContents: [{ role: "user", parts: [{ text: prompt }] }],
    temperature: 0.3,
    maxOutputTokens: 2400,
    maxToolRounds: 3,
    toolDeclarations: telegramDeclarations,
    toolLabels: telegramLabels,
    executeTool: async (name, args, sb) => {
      if (PROPOSAL_TOOL_SET.has(name)) {
        const res = await executeTelegramProposalTool(name, args, sb, chatId);
        if (res.pendingActionId) {
          createdPendingActionId = res.pendingActionId;
        }
        return res.result;
      }
      return executeAiTool(name, args, sb);
    },
    perCallTimeoutMs: 18_000,
    totalDeadlineMs: 35_000,
    logPrefix: "[Financial Assistant]",
  });

  const rawAiText = loopResult?.text || "";

  const appUrl = getAppUrl();
  const inlineKeyboard: TelegramInlineKeyboardButton[][] = [];

  if (createdPendingActionId) {
    inlineKeyboard.push([
      {
        text: "✅ Підтвердити зміни",
        callback_data: `tg_pa:${createdPendingActionId}:confirm`,
      },
      {
        text: "❌ Скасувати",
        callback_data: `tg_pa:${createdPendingActionId}:cancel`,
      },
    ]);
  }

  inlineKeyboard.push(
    [
      { text: "🎯 Мій темп", callback_data: "tg_refresh_pace" },
      { text: "📈 Графік", callback_data: "tg_send_chart" },
    ],
    [{ text: "📊 Відкрити BudgetGraph", url: appUrl }]
  );

  const replyMarkup: TelegramReplyMarkup = {
    inline_keyboard: inlineKeyboard,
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
