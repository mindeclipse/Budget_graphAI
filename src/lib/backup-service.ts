import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { sendTelegramDocument } from "@/lib/telegram";
import { stripReceiptBase64 } from "@/lib/receipt-storage";
import { Transaction } from "@/types/finance";

export type BackupRow = Record<string, unknown>;

export interface BackupPayload {
  version: string;
  timestamp: string;
  app: string;
  notes?: {
    storageReceipts?: string;
  };
  data: {
    transactions: BackupRow[];
    budget_cycles: BackupRow[];
    recurring_templates: BackupRow[];
    merchant_rules: BackupRow[];
    savings_goals: BackupRow[];
    investments: BackupRow[];
    category_budgets: BackupRow[];
    wishlist_items: BackupRow[];
    cost_per_use_items: BackupRow[];
    financial_events: BackupRow[];
  };
  counts: {
    transactions: number;
    budget_cycles: number;
    recurring_templates: number;
    merchant_rules: number;
    savings_goals: number;
    investments: number;
    category_budgets: number;
    wishlist_items: number;
    cost_per_use_items: number;
    financial_events: number;
  };
}

/**
 * Вибірка всіх рядків з таблиці Supabase з автоматичною пагінацією
 * для обходу системного ліміту PostgREST у 1000 рядків.
 */
export async function fetchAllRowsFromTable<T = BackupRow>(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  tableName: string,
  orderColumn = "id",
  ascending = true
): Promise<T[]> {
  const PAGE_SIZE = 1000;
  const MAX_PAGES = 100; // Захисний ліміт (до 100 000 рядків) проти потенційних безкінечних циклів
  const allRows: T[] = [];
  let from = 0;
  let hasMore = true;
  let pages = 0;

  while (hasMore && pages < MAX_PAGES) {
    pages++;
    const { data, error } = await supabase
      .from(tableName)
      .select("*")
      .order(orderColumn, { ascending })
      .range(from, from + PAGE_SIZE - 1);

    if (error) {
      console.error(
        `[fetchAllRowsFromTable] Помилка завантаження з ${tableName}:`,
        error
      );
      throw error;
    }

    if (!data || data.length === 0) {
      hasMore = false;
    } else {
      allRows.push(...(data as T[]));
      if (data.length < PAGE_SIZE) {
        hasMore = false;
      } else {
        from += PAGE_SIZE;
      }
    }
  }

  return allRows;
}

/**
 * Генерує повний об'єкт бекапу з усіх таблиць бази даних Supabase
 */
export async function generateBackupData(): Promise<BackupPayload> {
  const supabase = getSupabaseAdmin();

  const [
    rawTransactions,
    budget_cycles,
    recurring_templates,
    merchant_rules,
    savings_goals,
    investments,
    category_budgets,
    wishlist_items,
    cost_per_use_items,
    financial_events,
  ] = await Promise.all([
    fetchAllRowsFromTable(supabase, "transactions", "id", true),
    fetchAllRowsFromTable(supabase, "budget_cycles", "start_date", true),
    fetchAllRowsFromTable(supabase, "recurring_templates", "id", true),
    fetchAllRowsFromTable(supabase, "merchant_rules", "id", true),
    fetchAllRowsFromTable(supabase, "savings_goals", "id", true),
    fetchAllRowsFromTable(supabase, "investments", "id", true),
    fetchAllRowsFromTable(supabase, "category_budgets", "id", true),
    fetchAllRowsFromTable(supabase, "wishlist_items", "id", true),
    fetchAllRowsFromTable(supabase, "cost_per_use_items", "id", true),
    fetchAllRowsFromTable(supabase, "financial_events", "id", true),
  ]);

  // Зрізаємо сирий base64 чеків у JSON-бекапі (бінарні файли зберігаються окремо у Supabase Storage bucket 'receipts')
  const transactions = rawTransactions.map(
    (tx) => stripReceiptBase64(tx as Partial<Transaction>) as BackupRow
  );

  const backupPayload: BackupPayload = {
    version: "1.0",
    timestamp: new Date().toISOString(),
    app: "BudgetGraph",
    notes: {
      storageReceipts:
        "JSON backup exports all PostgreSQL tables including receipt metadata/paths; binary PDF/image files in Supabase Storage bucket 'receipts' are stored separately.",
    },
    data: {
      transactions,
      budget_cycles,
      recurring_templates,
      merchant_rules,
      savings_goals,
      investments,
      category_budgets,
      wishlist_items,
      cost_per_use_items,
      financial_events,
    },
    counts: {
      transactions: transactions.length,
      budget_cycles: budget_cycles.length,
      recurring_templates: recurring_templates.length,
      merchant_rules: merchant_rules.length,
      savings_goals: savings_goals.length,
      investments: investments.length,
      category_budgets: category_budgets.length,
      wishlist_items: wishlist_items.length,
      cost_per_use_items: cost_per_use_items.length,
      financial_events: financial_events.length,
    },
  };

  return backupPayload;
}

/**
 * Генерує бекап та надсилає його файлом JSON у Telegram
 */
export async function sendBackupToTelegram(customCaption?: string): Promise<{
  success: boolean;
  error?: string;
  fileName?: string;
}> {
  try {
    const backup = await generateBackupData();
    const dateStr = new Date().toISOString().slice(0, 10);
    const fileName = `budgetgraph-backup-${dateStr}.json`;
    const jsonContent = JSON.stringify(backup, null, 2);

    const kyivFormattedDate = new Intl.DateTimeFormat("uk-UA", {
      timeZone: "Europe/Kyiv",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date());

    const caption =
      customCaption ||
      [
        `📦 <b>Резервна копія даних (Автобекап)</b>`,
        `🗓 <i>${kyivFormattedDate}</i>`,
        ``,
        `📊 <b>Вміст бекапу:</b>`,
        `• Транзакцій: <b>${backup.counts.transactions}</b>`,
        `• Правил мерчантів: <b>${backup.counts.merchant_rules}</b>`,
        `• Регулярних витрат: <b>${backup.counts.recurring_templates}</b>`,
        `• Цілей накопичення: <b>${backup.counts.savings_goals}</b>`,
        `• Інвестицій: <b>${backup.counts.investments}</b>`,
        `• Списку бажань: <b>${backup.counts.wishlist_items}</b>`,
        `• Речей (Cost per use): <b>${backup.counts.cost_per_use_items}</b>`,
        `• Подій календаря: <b>${backup.counts.financial_events}</b>`,
        ``,
        `ℹ️ <i>Файл придатний для миттєвого відновлення через додаток у розділі Налаштування. Бінарні файли чеків у Supabase Storage (bucket receipts) зберігаються окремо.</i>`,
      ].join("\n");

    const sent = await sendTelegramDocument(jsonContent, fileName, caption);
    if (!sent) {
      return {
        success: false,
        error: "Помилка відправки документа в Telegram",
      };
    }

    return { success: true, fileName };
  } catch (err: unknown) {
    console.error("[sendBackupToTelegram error]:", err);
    return {
      success: false,
      error: err instanceof Error ? err.message : "Не вдалося сформувати бекап",
    };
  }
}
