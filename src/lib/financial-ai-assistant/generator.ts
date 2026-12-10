import {
  getGeminiClient,
  GEMINI_FALLBACK_CHAIN,
  getThinkingConfigForModel,
} from "@/lib/gemini";
import { SupportedGeminiModel } from "@/types/ai";
import { TelegramReplyMarkup } from "@/lib/telegram";
import { FinancialAssistantContext } from "./types";
import { buildFinancialAssistantSystemInstruction } from "./prompt";
import { getAppUrl } from "@/lib/app-url";
import { formatTelegramAiHtml } from "./html-formatter";

/**
 * Генерує інтелектуальну фінансову відповідь через каскад моделей Gemini
 */
export async function generateFinancialAssistantResponse(
  userQuery: string,
  context: FinancialAssistantContext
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

  let rawAiText = "";
  for (const model of candidateModels) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction,
          temperature: 0.3,
          maxOutputTokens: 1024,
          ...(typeof getThinkingConfigForModel === "function"
            ? { thinkingConfig: getThinkingConfigForModel(model) }
            : {}),
        },
      });
      if (response.text) {
        rawAiText = response.text;
        break;
      }
    } catch (err: any) {
      console.warn(
        `[Financial Assistant] Model ${model} failed for query "${userQuery}":`,
        err?.message || err
      );
    }
  }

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
