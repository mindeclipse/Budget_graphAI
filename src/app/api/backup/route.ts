import { z } from "zod";
import { checkAuthSession, getSafeErrorMessage } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getClientIp } from "@/lib/security";
import { checkAiRateLimit } from "@/lib/rate-limiter";
import { generateBackupData } from "@/lib/backup-service";
import { bondCouponSchema, boundedMetadataSchema } from "@/lib/validations";

const MAX_BACKUP_BODY_BYTES = 25 * 1024 * 1024; // 25 МБ
const MAX_RESTORE_ROWS_PER_TABLE = 20_000;
const MAX_TOTAL_RESTORE_ROWS = 50_000;

const finiteNumberSchema = z.preprocess(
  (val) => (typeof val === "string" && val.trim() !== "" ? Number(val) : val),
  z.number().finite()
);

const positiveIntIdSchema = z.preprocess(
  (val) => (typeof val === "string" && /^\d+$/.test(val) ? Number(val) : val),
  z.number().int().positive()
);

const nonNegativeNumberSchema = finiteNumberSchema.pipe(
  z.number().min(0).max(1_000_000_000)
);

const positiveAmountSchema = finiteNumberSchema.pipe(
  z.number().positive().max(1_000_000_000)
);

const currencySchema = z.enum(["UAH", "USD", "EUR", "PLN"]);

const isoCurrencyCodeSchema = z
  .string()
  .trim()
  .regex(/^[A-Z]{3}$/, "Некоректний ISO код валюти");

const timestampSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((val) => !Number.isNaN(Date.parse(val)), "Некоректний формат дати");

const dateOrTimestampSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/)
  .max(64);

const httpUrlOptionalSchema = z
  .string()
  .trim()
  .max(2000)
  .refine(
    (val) => {
      if (!val) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "Посилання повинно починатися з http:// або https://" }
  )
  .nullable()
  .optional();

const backupCategoryBudgetRowSchema = z.object({
  id: positiveIntIdSchema.optional(),
  category_name: z.string().trim().min(1).max(100),
  monthly_limit: positiveAmountSchema,
  created_at: timestampSchema.optional(),
});

const backupMerchantRuleRowSchema = z
  .object({
    id: positiveIntIdSchema.optional(),
    pattern: z.string().trim().min(1).max(255),
    clean_merchant: z.string().trim().max(255).optional(),
    normalized_name: z.string().trim().max(255).optional(),
    category_name: z.string().trim().min(1).max(100).default("Інше"),
    created_at: timestampSchema.nullable().optional(),
  })
  .transform((r) => ({
    ...(r.id !== undefined ? { id: r.id } : {}),
    pattern: r.pattern.toLowerCase(),
    clean_merchant: (r.clean_merchant || r.normalized_name || r.pattern).trim(),
    category_name: r.category_name,
    ...(r.created_at !== undefined ? { created_at: r.created_at } : {}),
  }));

const backupRecurringRowSchema = z.object({
  id: positiveIntIdSchema,
  title: z.string().trim().min(1).max(150),
  amount: positiveAmountSchema,
  currency: currencySchema.default("UAH"),
  category_name: z.string().trim().min(1).max(100).default("Інше"),
  day_of_month: z.number().int().min(1).max(31),
  is_active: z.boolean().default(true),
  created_at: timestampSchema.optional(),
});

const backupSavingsGoalRowSchema = z.object({
  id: positiveIntIdSchema,
  name: z.string().trim().min(1).max(150),
  target_amount: positiveAmountSchema.nullable().optional(),
  current_amount: nonNegativeNumberSchema.default(0),
  currency: currencySchema.default("UAH"),
  target_date: dateOrTimestampSchema.nullable().optional(),
  created_at: timestampSchema.optional(),
});

const backupInvestmentRowSchema = z.object({
  id: positiveIntIdSchema,
  asset_name: z.string().trim().min(1).max(150),
  asset_type: z.enum(["bonds", "stocks", "crypto", "deposit", "reit", "other"]),
  invested_amount: nonNegativeNumberSchema,
  current_value: nonNegativeNumberSchema,
  currency: currencySchema.default("UAH"),
  yield_percent: finiteNumberSchema
    .pipe(z.number().min(-100).max(10_000))
    .nullable()
    .optional(),
  maturity_date: dateOrTimestampSchema.nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  coupons: z.array(bondCouponSchema).max(200).nullable().optional(),
  quantity: nonNegativeNumberSchema.nullable().optional(),
  coupon_amount: nonNegativeNumberSchema.nullable().optional(),
  is_archived: z.boolean().nullable().optional(),
  created_at: timestampSchema.optional(),
});

const backupBudgetCycleRowSchema = z.object({
  id: z.union([
    z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9_-]+$/, "Некоректний ID циклу"),
    positiveIntIdSchema,
  ]),
  name: z.string().trim().min(1).max(150),
  start_date: timestampSchema,
  end_date: timestampSchema.nullable().optional(),
  budget_limit: nonNegativeNumberSchema,
  is_active: z.boolean(),
  created_at: timestampSchema.optional(),
});

const backupTransactionRowSchema = z.object({
  id: positiveIntIdSchema,
  amount: positiveAmountSchema,
  currency: currencySchema.nullable().optional(),
  category_name: z.string().trim().min(1).max(100),
  merchant_raw: z.string().max(500).nullable().optional(),
  source: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_-]+$/i, "Некоректне джерело транзакції")
    .nullable()
    .optional(),
  type: z.enum(["expense", "income", "investment", "transfer"]),
  metadata: boundedMetadataSchema,
  created_at: timestampSchema.optional(),
  tags: z.array(z.string().max(50)).max(50).nullable().optional(),
  external_id: z.string().max(255).nullable().optional(),
  exclude_from_budget: z.boolean().nullable().optional(),
  parent_transaction_id: positiveIntIdSchema.nullable().optional(),
  original_amount: positiveAmountSchema.nullable().optional(),
  original_currency: isoCurrencyCodeSchema.nullable().optional(),
  deleted_at: timestampSchema.nullable().optional(),
});

const backupWishlistRowSchema = z.object({
  id: positiveIntIdSchema,
  title: z.string().trim().min(1).max(200),
  estimated_price: positiveAmountSchema,
  currency: currencySchema.default("UAH"),
  category_name: z.string().trim().min(1).max(100).default("Інше"),
  url: httpUrlOptionalSchema,
  notes: z.string().max(1000).nullable().optional(),
  cooling_days: z.number().int().min(1).max(365),
  cooling_end_date: timestampSchema,
  status: z.enum(["cooling", "ready", "purchased", "saved"]),
  resolved_at: timestampSchema.nullable().optional(),
  initial_price: positiveAmountSchema.nullable().optional(),
  target_price: positiveAmountSchema.nullable().optional(),
  price_history: z
    .array(
      z.object({
        date: z.string().max(64),
        price: positiveAmountSchema,
        source: z.enum(["manual", "auto"]).optional(),
        notes: z.string().max(300).optional(),
      })
    )
    .max(500)
    .nullable()
    .optional(),
  savings_goal_id: positiveIntIdSchema.nullable().optional(),
  created_at: timestampSchema.optional(),
});

const backupCostPerUseRowSchema = z.object({
  id: positiveIntIdSchema,
  item_name: z.string().trim().min(1).max(200),
  category_name: z.string().trim().min(1).max(100).default("Інше"),
  purchase_price: positiveAmountSchema,
  currency: currencySchema.default("UAH"),
  purchase_date: dateOrTimestampSchema,
  total_uses: z.number().int().min(0).max(1_000_000),
  benchmark_cost_per_use: positiveAmountSchema.nullable().optional(),
  target_cost_per_use: positiveAmountSchema.nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  last_used_at: timestampSchema.nullable().optional(),
  created_at: timestampSchema.optional(),
});

const backupFinancialEventRowSchema = z.object({
  id: positiveIntIdSchema,
  title: z.string().trim().min(1).max(200),
  amount: positiveAmountSchema.nullable().optional(),
  currency: currencySchema.default("UAH"),
  event_date: dateOrTimestampSchema,
  is_recurring: z.boolean().default(false),
  category: z.string().max(100).nullable().optional(),
  event_type: z.enum(["expense", "income", "reminder"]).default("reminder"),
  notify_days_before: z
    .array(z.number().int().min(0).max(365))
    .max(15)
    .default([7, 3, 1]),
  is_completed: z.boolean().default(false),
  last_notified_at: timestampSchema.nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  created_at: timestampSchema.optional(),
});

class BackupValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "BackupValidationError";
    this.status = status;
  }
}

function parseValidatedTableRows<T extends Record<string, unknown>>(
  rows: unknown,
  tableName: string,
  rowSchema: z.ZodType<T>
): T[] | null {
  if (rows === undefined || rows === null) return null;
  if (!Array.isArray(rows)) {
    throw new BackupValidationError(
      `Таблиця ${tableName} повинна бути масивом записів`
    );
  }
  if (rows.length === 0) return null;
  if (rows.length > MAX_RESTORE_ROWS_PER_TABLE) {
    throw new BackupValidationError(
      `Перевищено ліміт рядків для таблиці ${tableName} (макс. ${MAX_RESTORE_ROWS_PER_TABLE})`
    );
  }

  const parsedRows: T[] = [];
  for (let i = 0; i < rows.length; i++) {
    const parsed = rowSchema.safeParse(rows[i]);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const fieldPath = firstIssue?.path?.join(".") || "row";
      throw new BackupValidationError(
        `Некоректні дані у таблиці ${tableName} (рядок ${i + 1}, поле ${fieldPath}): ${firstIssue?.message || "помилка схеми"}`
      );
    }
    parsedRows.push(parsed.data);
  }

  return parsedRows;
}

export async function GET(req: Request) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ip = getClientIp(new Headers(req.headers));
    const rate = checkAiRateLimit(`backup_get_${ip}`, 5, 60 * 1000);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: `Забагато запитів бекапу. Зачекайте ${rate.retryAfterSeconds} с.`,
        },
        { status: 429 }
      );
    }

    const backupPayload = await generateBackupData();

    return new Response(JSON.stringify(backupPayload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
        "Content-Disposition": `attachment; filename="budgetgraph-backup-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  } catch (err: unknown) {
    console.error("[API backup GET error]:", err);
    return NextResponse.json(
      { error: getSafeErrorMessage(err) },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ip = getClientIp(new Headers(req.headers));
    const rate = checkAiRateLimit(`backup_post_${ip}`, 3, 60 * 1000);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: `Забагато запитів відновлення. Зачекайте ${rate.retryAfterSeconds} с.`,
        },
        { status: 429 }
      );
    }

    const contentLengthHeader = req.headers.get("content-length");
    if (
      contentLengthHeader &&
      Number(contentLengthHeader) > MAX_BACKUP_BODY_BYTES
    ) {
      return NextResponse.json(
        { error: "Файл резервної копії перевищує ліміт 25 МБ" },
        { status: 413 }
      );
    }

    const rawBody = await req.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BACKUP_BODY_BYTES) {
      return NextResponse.json(
        { error: "Файл резервної копії перевищує ліміт 25 МБ" },
        { status: 413 }
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        { error: "Некоректний JSON у файлі резервної копії" },
        { status: 400 }
      );
    }

    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return NextResponse.json(
        { error: "Некоректний формат файлу бекапу" },
        { status: 400 }
      );
    }

    const rawObj = payload as Record<string, unknown>;
    const candidateData = rawObj.data !== undefined ? rawObj.data : rawObj;

    if (
      !candidateData ||
      typeof candidateData !== "object" ||
      Array.isArray(candidateData)
    ) {
      return NextResponse.json(
        { error: "Некоректний формат файлу бекапу" },
        { status: 400 }
      );
    }

    const data = candidateData as Record<string, unknown>;

    // Попередня атомарна валідація всіх таблиць ДО першого звернення до Supabase (service_role)
    const validatedCategoryBudgets = parseValidatedTableRows(
      data.category_budgets,
      "category_budgets",
      backupCategoryBudgetRowSchema
    );
    const validatedMerchantRules = parseValidatedTableRows(
      data.merchant_rules,
      "merchant_rules",
      backupMerchantRuleRowSchema
    );
    const validatedRecurring = parseValidatedTableRows(
      data.recurring_templates,
      "recurring_templates",
      backupRecurringRowSchema
    );
    const validatedSavingsGoals = parseValidatedTableRows(
      data.savings_goals,
      "savings_goals",
      backupSavingsGoalRowSchema
    );
    const validatedInvestments = parseValidatedTableRows(
      data.investments,
      "investments",
      backupInvestmentRowSchema
    );
    const validatedBudgetCycles = parseValidatedTableRows(
      data.budget_cycles,
      "budget_cycles",
      backupBudgetCycleRowSchema
    );
    const validatedTransactions = parseValidatedTableRows(
      data.transactions,
      "transactions",
      backupTransactionRowSchema
    );
    const validatedWishlist = parseValidatedTableRows(
      data.wishlist_items,
      "wishlist_items",
      backupWishlistRowSchema
    );
    const validatedCostPerUse = parseValidatedTableRows(
      data.cost_per_use_items,
      "cost_per_use_items",
      backupCostPerUseRowSchema
    );
    const validatedFinancialEvents = parseValidatedTableRows(
      data.financial_events,
      "financial_events",
      backupFinancialEventRowSchema
    );

    const totalRows =
      (validatedCategoryBudgets?.length ?? 0) +
      (validatedMerchantRules?.length ?? 0) +
      (validatedRecurring?.length ?? 0) +
      (validatedSavingsGoals?.length ?? 0) +
      (validatedInvestments?.length ?? 0) +
      (validatedBudgetCycles?.length ?? 0) +
      (validatedTransactions?.length ?? 0) +
      (validatedWishlist?.length ?? 0) +
      (validatedCostPerUse?.length ?? 0) +
      (validatedFinancialEvents?.length ?? 0);

    if (totalRows > MAX_TOTAL_RESTORE_ROWS) {
      return NextResponse.json(
        {
          error: `Перевищено загальний ліміт записів у бекапі (макс. ${MAX_TOTAL_RESTORE_ROWS})`,
        },
        { status: 413 }
      );
    }

    const supabase = getSupabaseAdmin();
    const restoredSummary: Record<string, number> = {};
    const restoreErrors: Record<string, string> = {};

    const upsertValidatedTable = async (
      tableName: string,
      rows: Record<string, unknown>[] | null,
      onConflict: string
    ) => {
      if (!rows || rows.length === 0) return;
      const { error } = await supabase
        .from(tableName)
        .upsert(rows, { onConflict });
      if (error) {
        console.error(`[API backup restore] Error in ${tableName}:`, error);
        restoreErrors[tableName] = error.message;
      } else {
        restoredSummary[tableName] = rows.length;
      }
    };

    await upsertValidatedTable(
      "category_budgets",
      validatedCategoryBudgets,
      "category_name"
    );
    await upsertValidatedTable(
      "merchant_rules",
      validatedMerchantRules,
      "pattern"
    );
    await upsertValidatedTable("recurring_templates", validatedRecurring, "id");
    await upsertValidatedTable("savings_goals", validatedSavingsGoals, "id");
    await upsertValidatedTable("investments", validatedInvestments, "id");
    await upsertValidatedTable("budget_cycles", validatedBudgetCycles, "id");

    // 7. Відновлення транзакцій (порціями по 250 для безпечного відновлення великих бекапів)
    if (validatedTransactions && validatedTransactions.length > 0) {
      const BATCH_SIZE = 250;
      let restoredCount = 0;
      for (let i = 0; i < validatedTransactions.length; i += BATCH_SIZE) {
        const chunk = validatedTransactions.slice(i, i + BATCH_SIZE);
        const { error } = await supabase
          .from("transactions")
          .upsert(chunk, { onConflict: "id" });
        if (error) {
          console.error(
            "[API backup restore] Помилка пакетного відновлення транзакцій:",
            error
          );
          throw error;
        }
        restoredCount += chunk.length;
      }
      restoredSummary.transactions = restoredCount;
    }

    await upsertValidatedTable("wishlist_items", validatedWishlist, "id");
    await upsertValidatedTable("cost_per_use_items", validatedCostPerUse, "id");
    await upsertValidatedTable(
      "financial_events",
      validatedFinancialEvents,
      "id"
    );

    const hasPartialErrors = Object.keys(restoreErrors).length > 0;
    return NextResponse.json(
      {
        success: !hasPartialErrors,
        message: hasPartialErrors
          ? "Дані відновлено частково з помилками"
          : "Дані успішно відновлено",
        restored: restoredSummary,
        ...(hasPartialErrors
          ? { failedTables: Object.keys(restoreErrors) }
          : {}),
      },
      { status: hasPartialErrors ? 207 : 200 }
    );
  } catch (err: unknown) {
    if (err instanceof BackupValidationError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[API backup POST error]:", err);
    return NextResponse.json(
      { error: getSafeErrorMessage(err) },
      { status: 500 }
    );
  }
}
