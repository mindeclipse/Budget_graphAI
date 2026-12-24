import { answerTelegramCallbackQuery } from "@/lib/telegram";
import { SupabaseClient } from "@supabase/supabase-js";
import {
  handleCategoryKeyboardCallback,
  handleSetCategoryCallback,
  handleBackCategoryCallback,
  handleCancelTransactionCallback,
  handleSplitTransactionCallback,
} from "./category";
import { handleActionCallbacks } from "./actions";
import { handlePendingActionCallback } from "./pending-actions";

export * from "./category";
export * from "./actions";
export * from "./pending-actions";

/**
 * Обробник callback_query від користувача в Telegram
 */
export async function handleTelegramCallbackQuery(
  callbackQuery: {
    id?: string;
    data?: string;
    message?: { chat?: { id?: number | string }; message_id?: number };
  },
  supabaseAdmin: SupabaseClient | { from: (table: string) => unknown }
): Promise<boolean> {
  const client = supabaseAdmin as SupabaseClient;
  const queryId = callbackQuery.id;
  const data = String(callbackQuery.data || "").trim();
  const chatId = callbackQuery.message?.chat?.id;
  const messageId = callbackQuery.message?.message_id;

  if (!queryId || !chatId || !messageId) return false;

  const numericChatId = Number(chatId);

  try {
    // 1. Відкриття клавіатури вибору категорії: tg_cat:<txId>
    if (data.startsWith("tg_cat:")) {
      return await handleCategoryKeyboardCallback(
        queryId,
        numericChatId,
        messageId,
        data,
        client
      );
    }

    // 2. Зміна категорії: tg_setcat:<txId>:<categorySlug|legacyIndex>
    if (data.startsWith("tg_setcat:")) {
      return await handleSetCategoryCallback(
        queryId,
        numericChatId,
        messageId,
        data,
        client
      );
    }

    // 3. Повернення назад із вибору категорії: tg_back:<txId>
    if (data.startsWith("tg_back:")) {
      return await handleBackCategoryCallback(
        queryId,
        numericChatId,
        messageId,
        data,
        client
      );
    }

    // 4. Скасування (м'яке видалення): tg_cancel:<txId>
    if (data.startsWith("tg_cancel:")) {
      return await handleCancelTransactionCallback(
        queryId,
        numericChatId,
        messageId,
        data,
        client
      );
    }

    // 5. Розбиття чеку на позиції: tg_split:<txId>
    if (data.startsWith("tg_split:")) {
      return await handleSplitTransactionCallback(
        queryId,
        numericChatId,
        messageId,
        data,
        client
      );
    }

    // 5.5. Двофазні підтвердження: tg_pa:<actionId>:<choice>[:<arg>]
    if (data.startsWith("tg_pa:")) {
      return await handlePendingActionCallback(
        queryId,
        numericChatId,
        messageId,
        data,
        client
      );
    }

    // 6. Інші дії: оновлення темпу, графік, підсумок циклу, подушка
    const handled = await handleActionCallbacks(
      queryId,
      numericChatId,
      messageId,
      data,
      client
    );
    if (!handled) {
      await answerTelegramCallbackQuery(queryId);
    }
    return handled;
  } catch (err) {
    console.error("[Telegram Callback] Handler error:", err);
    await answerTelegramCallbackQuery(
      queryId,
      "Сталася помилка обробки запиту",
      true
    );
    return false;
  }
}
