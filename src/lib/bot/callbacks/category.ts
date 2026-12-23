import { SupabaseClient } from "@supabase/supabase-js";
import {
  CATEGORY_BY_SLUG,
  LEGACY_CATEGORIES_V1,
  CategoryType,
} from "@/constants/categories";
import { escapeHtml } from "@/lib/security";
import {
  editTelegramMessageText,
  answerTelegramCallbackQuery,
} from "@/lib/telegram";
import { computeSafeDailyBudget } from "@/lib/classify-formatter";
import { ParsedTelegramReceiptItem } from "@/lib/bot/types";
import {
  getCategoryEmoji,
  buildCategoryKeyboard,
  formatTransactionConfirmation,
} from "@/lib/bot/formatters";
import { syncRoundupGoalForParentLifecycle } from "@/lib/roundup-utils";
import { Transaction } from "@/types/finance";

export type BotCallbackSupabase = Pick<SupabaseClient, "from"> & {
  rpc?: SupabaseClient["rpc"];
};

export async function handleCategoryKeyboardCallback(
  queryId: string,
  chatId: number,
  messageId: number,
  data: string,
  supabaseAdmin: BotCallbackSupabase
): Promise<boolean> {
  const txId = parseInt(data.split(":")[1], 10);
  if (!txId) return false;

  const { data: tx } = await supabaseAdmin
    .from("transactions")
    .select("id, merchant_raw, amount, category_name")
    .eq("id", txId)
    .is("deleted_at", null)
    .maybeSingle();

  if (!tx) {
    await answerTelegramCallbackQuery(
      queryId,
      "Транзакцію не знайдено або вже видалено",
      true
    );
    return false;
  }

  const keyboard = buildCategoryKeyboard(txId, tx.category_name);
  const amountStr = `${Number(tx.amount).toFixed(2)} ₴`;
  const promptText = `Оберіть категорію для <b>${escapeHtml(tx.merchant_raw)}</b> (${amountStr}):`;

  await editTelegramMessageText(chatId, messageId, promptText, keyboard);
  await answerTelegramCallbackQuery(queryId);
  return true;
}

export async function handleSetCategoryCallback(
  queryId: string,
  chatId: number,
  messageId: number,
  data: string,
  supabaseAdmin: BotCallbackSupabase
): Promise<boolean> {
  const parts = data.split(":");
  if (parts.length !== 3 || !/^\d+$/.test(parts[1])) {
    await answerTelegramCallbackQuery(queryId, "Некоректна категорія", true);
    return false;
  }

  const txId = Number(parts[1]);
  const rawKey = parts[2];

  let newCategory: CategoryType | undefined = CATEGORY_BY_SLUG.get(rawKey);
  if (!newCategory && /^\d+$/.test(rawKey)) {
    const legacyIdx = Number(rawKey);
    if (legacyIdx >= 0 && legacyIdx < LEGACY_CATEGORIES_V1.length) {
      newCategory = LEGACY_CATEGORIES_V1[legacyIdx];
    }
  }

  if (!Number.isSafeInteger(txId) || txId <= 0 || !newCategory) {
    await answerTelegramCallbackQuery(queryId, "Некоректна категорія", true);
    return false;
  }

  // Оновлюємо транзакцію в Supabase (лише активну, не видалену в кошик)
  const { data: updatedTx, error: updateErr } = await supabaseAdmin
    .from("transactions")
    .update({ category_name: newCategory })
    .eq("id", txId)
    .is("deleted_at", null)
    .select()
    .maybeSingle();

  if (updateErr || !updatedTx) {
    await answerTelegramCallbackQuery(
      queryId,
      "Помилка оновлення категорії",
      true
    );
    return false;
  }

  // Розраховуємо актуальний щоденний бюджет
  const dailyBudget = await computeSafeDailyBudget(supabaseAdmin);
  const receiptItems = (updatedTx.metadata as Record<string, unknown> | null)
    ?.receipt_items;
  const confirmation = formatTransactionConfirmation({
    transaction: updatedTx as Transaction,
    dailyBudget,
    itemsCount: Array.isArray(receiptItems) ? receiptItems.length : 0,
  });

  const updatedText = `✅ <b>Категорію успішно змінено на ${getCategoryEmoji(newCategory)} ${escapeHtml(newCategory)}!</b>\n\n${confirmation.text}`;

  await editTelegramMessageText(
    chatId,
    messageId,
    updatedText,
    confirmation.replyMarkup
  );
  await answerTelegramCallbackQuery(
    queryId,
    `Категорію змінено: ${newCategory}`
  );
  return true;
}

export async function handleBackCategoryCallback(
  queryId: string,
  chatId: number,
  messageId: number,
  data: string,
  supabaseAdmin: BotCallbackSupabase
): Promise<boolean> {
  const txId = parseInt(data.split(":")[1], 10);
  if (!txId) return false;

  const { data: tx } = await supabaseAdmin
    .from("transactions")
    .select("*")
    .eq("id", txId)
    .is("deleted_at", null)
    .maybeSingle();

  if (!tx) {
    await answerTelegramCallbackQuery(queryId, "Транзакцію не знайдено", true);
    return false;
  }

  const dailyBudget = await computeSafeDailyBudget(supabaseAdmin);
  const receiptItems = (tx.metadata as Record<string, unknown> | null)
    ?.receipt_items;
  const confirmation = formatTransactionConfirmation({
    transaction: tx as Transaction,
    dailyBudget,
    itemsCount: Array.isArray(receiptItems) ? receiptItems.length : 0,
  });

  await editTelegramMessageText(
    chatId,
    messageId,
    confirmation.text,
    confirmation.replyMarkup
  );
  await answerTelegramCallbackQuery(queryId);
  return true;
}

export async function handleCancelTransactionCallback(
  queryId: string,
  chatId: number,
  messageId: number,
  data: string,
  supabaseAdmin: BotCallbackSupabase
): Promise<boolean> {
  const txId = parseInt(data.split(":")[1], 10);
  if (!txId) return false;

  const { data: tx } = await supabaseAdmin
    .from("transactions")
    .select("id, merchant_raw, amount, category_name")
    .eq("id", txId)
    .is("deleted_at", null)
    .maybeSingle();

  if (!tx) {
    await answerTelegramCallbackQuery(
      queryId,
      "Транзакцію вже скасовано",
      true
    );
    return false;
  }

  // Віднімаємо супутнє автоокруглення з «Фінансової подушки» перед каскадним видаленням
  await syncRoundupGoalForParentLifecycle(supabaseAdmin, txId, "revert");

  // М'яке видалення з фіксацією дати
  const nowIso = new Date().toISOString();
  await supabaseAdmin
    .from("transactions")
    .update({ deleted_at: nowIso })
    .eq("id", txId);

  // Каскадне переміщення дочірніх сплітів та округлень у кошик
  await supabaseAdmin
    .from("transactions")
    .update({ deleted_at: nowIso })
    .eq("parent_transaction_id", txId);

  const cancelledText = `❌ <b>Транзакцію скасовано!</b>\n💳 <b>${escapeHtml(tx.merchant_raw)}</b> на <b>${Number(tx.amount).toFixed(2)} ₴</b> переміщено в кошик.`;

  await editTelegramMessageText(chatId, messageId, cancelledText, {
    inline_keyboard: [],
  });
  await answerTelegramCallbackQuery(queryId, "Транзакцію скасовано");
  return true;
}

export async function handleSplitTransactionCallback(
  queryId: string,
  chatId: number,
  messageId: number,
  data: string,
  supabaseAdmin: BotCallbackSupabase
): Promise<boolean> {
  const txId = parseInt(data.split(":")[1], 10);
  if (!txId) return false;

  const { data: parentTx } = await supabaseAdmin
    .from("transactions")
    .select("*")
    .eq("id", txId)
    .is("deleted_at", null)
    .maybeSingle();

  if (!parentTx) {
    await answerTelegramCallbackQuery(queryId, "Транзакцію не знайдено", true);
    return false;
  }

  const existingTags = Array.isArray(parentTx.tags)
    ? (parentTx.tags as string[])
    : [];
  if (
    parentTx.parent_transaction_id != null ||
    parentTx.exclude_from_budget === true ||
    existingTags.includes("розділена")
  ) {
    await answerTelegramCallbackQuery(queryId, "Чек уже розділено", true);
    return false;
  }

  const rawItems = (parentTx.metadata as Record<string, unknown> | null)
    ?.receipt_items;
  const items: ParsedTelegramReceiptItem[] = Array.isArray(rawItems)
    ? (rawItems as ParsedTelegramReceiptItem[])
    : [];

  if (items.length === 0) {
    await answerTelegramCallbackQuery(
      queryId,
      "У чеку немає деталізованих позицій для розбиття",
      true
    );
    return false;
  }

  // Атомарно виключаємо батьківську транзакцію з бюджету (захист від повторного натискання)
  const updatedTags = Array.from(new Set([...existingTags, "розділена"]));

  let parentUpdateQuery: unknown = supabaseAdmin
    .from("transactions")
    .update({
      exclude_from_budget: true,
      tags: updatedTags,
    })
    .eq("id", txId);

  const parentUpdateChain = parentUpdateQuery as {
    eq?: (col: string, val: unknown) => unknown;
  };
  if (typeof parentUpdateChain.eq === "function") {
    const next = parentUpdateChain.eq("exclude_from_budget", false);
    if (next) parentUpdateQuery = next;
  }
  await parentUpdateQuery;

  // Додаємо дочірні транзакції
  const childRecords = items.map((it) => ({
    amount: it.price,
    currency: parentTx.currency || "UAH",
    merchant_raw: `${parentTx.merchant_raw}: ${it.name}`,
    category_name: it.suggested_category || parentTx.category_name,
    source: "telegram_bot",
    type: parentTx.type || "expense",
    created_at: parentTx.created_at,
    parent_transaction_id: txId,
    exclude_from_budget: false,
    tags: ["спліт"],
  }));

  const { error: insertErr } = await supabaseAdmin
    .from("transactions")
    .insert(childRecords);

  if (insertErr) {
    console.error("[Telegram Bot split error] Rollback parent:", insertErr);
    await supabaseAdmin
      .from("transactions")
      .update({
        exclude_from_budget: parentTx.exclude_from_budget ?? false,
        tags: existingTags,
      })
      .eq("id", txId);

    // Видаляємо лише частки спліту (ніколи не чіпаємо супутній transfer автоокруглення!)
    let cleanupQuery: unknown = supabaseAdmin
      .from("transactions")
      .delete()
      .eq("parent_transaction_id", txId);
    const cleanupChain = cleanupQuery as {
      neq?: (col: string, val: string) => unknown;
      contains?: (col: string, val: string[]) => unknown;
    };
    if (typeof cleanupChain.neq === "function") {
      const next = cleanupChain.neq("type", "transfer");
      if (next) cleanupQuery = next;
    }
    const afterNeq = cleanupQuery as typeof cleanupChain;
    if (typeof afterNeq.contains === "function") {
      const next = afterNeq.contains("tags", ["спліт"]);
      if (next) cleanupQuery = next;
    }
    await cleanupQuery;

    await answerTelegramCallbackQuery(queryId, "Помилка розбиття чеку", true);
    return false;
  }

  const splitLines = [
    `✂️ <b>Чек успішно розбито на ${items.length} позицій:</b>`,
    ``,
    ...items.map(
      (it) =>
        `• <b>${escapeHtml(it.name)}</b>: ${Number(it.price).toFixed(2)} ₴ (${getCategoryEmoji(it.suggested_category)} ${escapeHtml(it.suggested_category)})`
    ),
  ];

  await editTelegramMessageText(chatId, messageId, splitLines.join("\n"), {
    inline_keyboard: [],
  });
  await answerTelegramCallbackQuery(queryId, `Розбито на ${items.length} поз.`);
  return true;
}
