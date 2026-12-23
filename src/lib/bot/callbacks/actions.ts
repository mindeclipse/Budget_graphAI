import { SupabaseClient } from "@supabase/supabase-js";
import {
  sendTelegramPhoto,
  editTelegramMessageText,
  editTelegramMessageReplyMarkup,
  answerTelegramCallbackQuery,
} from "@/lib/telegram";
import { recordDigestFeedback, DigestFeedbackValue } from "@/lib/ai-memory";
import { getAppUrl } from "@/lib/app-url";
import {
  handleTelegramPaceCommand,
  handleTelegramCycleSummaryCommand,
  handleTelegramEmergencyFundCommand,
  handleTelegramChartCommand,
} from "@/lib/bot/commands";

export async function handleActionCallbacks(
  queryId: string,
  chatId: number,
  messageId: number,
  data: string,
  supabaseAdmin: Pick<SupabaseClient, "from">
): Promise<boolean> {
  const appUrl = getAppUrl();

  // 6. Оновлення темпу: tg_refresh_pace
  if (data === "tg_refresh_pace") {
    const paceText = await handleTelegramPaceCommand(supabaseAdmin);

    await editTelegramMessageText(chatId, messageId, paceText, {
      inline_keyboard: [
        [
          { text: "🔄 Оновити темп", callback_data: "tg_refresh_pace" },
          { text: "📊 Залишок циклу", callback_data: "tg_cycle_summary" },
        ],
        [
          { text: "📈 Графік", callback_data: "tg_send_chart" },
          { text: "📊 Відкрити BudgetGraph", url: appUrl },
        ],
      ],
    });
    await answerTelegramCallbackQuery(queryId, "Темп оновлено!");
    return true;
  }

  // 7. Оновлення залишку циклу: tg_cycle_summary
  if (data === "tg_cycle_summary") {
    const cycleText = await handleTelegramCycleSummaryCommand(supabaseAdmin);

    await editTelegramMessageText(chatId, messageId, cycleText, {
      inline_keyboard: [
        [
          { text: "🔄 Оновити", callback_data: "tg_cycle_summary" },
          { text: "🎯 Мій темп", callback_data: "tg_refresh_pace" },
        ],
        [
          { text: "📈 Графік", callback_data: "tg_send_chart" },
          { text: "📊 Відкрити BudgetGraph", url: appUrl },
        ],
      ],
    });
    await answerTelegramCallbackQuery(queryId, "Залишок циклу оновлено!");
    return true;
  }

  // 8. Оновлення подушки: tg_cushion_summary
  if (data === "tg_cushion_summary") {
    const cushionText = await handleTelegramEmergencyFundCommand(supabaseAdmin);

    await editTelegramMessageText(chatId, messageId, cushionText, {
      inline_keyboard: [
        [
          { text: "🔄 Оновити", callback_data: "tg_cushion_summary" },
          { text: "📊 Залишок циклу", callback_data: "tg_cycle_summary" },
        ],
        [
          { text: "📈 Графік", callback_data: "tg_send_chart" },
          { text: "📊 Відкрити BudgetGraph", url: appUrl },
        ],
      ],
    });
    await answerTelegramCallbackQuery(queryId, "Подушку оновлено!");
    return true;
  }

  // 9. Відправка графіку дашборду: tg_send_chart
  if (data === "tg_send_chart") {
    await answerTelegramCallbackQuery(queryId, "Генерую графік...");
    const { photoBuffer, caption, replyMarkup } =
      await handleTelegramChartCommand(supabaseAdmin);
    await sendTelegramPhoto(photoBuffer, caption, replyMarkup);
    return true;
  }

  // 10. Оцінка AI-дайджесту (Feedback Loop): tg_fb:<historyId>:helpful|not_helpful
  if (data === "tg_fb_done") {
    await answerTelegramCallbackQuery(queryId, "Оцінку вже збережено");
    return true;
  }

  if (data.startsWith("tg_fb:")) {
    const [, idStr, rawFeedback] = data.split(":");
    const historyId = Number(idStr);
    const feedback: DigestFeedbackValue | null =
      rawFeedback === "helpful" || rawFeedback === "not_helpful"
        ? rawFeedback
        : null;

    if (Number.isInteger(historyId) && historyId > 0 && feedback) {
      await recordDigestFeedback(supabaseAdmin, historyId, feedback);
      const badge =
        feedback === "helpful"
          ? "✅ Оцінено: 👍 Влучно"
          : "✅ Оцінено: 👎 Повз";
      await editTelegramMessageReplyMarkup(chatId, messageId, {
        inline_keyboard: [
          [{ text: badge, callback_data: "tg_fb_done" }],
          [{ text: "📊 Відкрити BudgetGraph", url: appUrl }],
        ],
      });
      await answerTelegramCallbackQuery(
        queryId,
        feedback === "helpful"
          ? "Дякую! Врахую цей формат у наступних звітах."
          : "Зрозумів! Скоригую фокус у наступних звітах."
      );
      return true;
    }
  }

  return false;
}
