import { z } from "zod";
import { validateReceiptMetadataObject } from "@/lib/receipt-validation";

const isoDateOptionalSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Дата повинна бути у форматі РРРР-ММ-ДД")
  .nullable()
  .optional()
  .or(z.literal("").transform(() => null));

export const boundedMetadataSchema = z
  .record(z.string(), z.unknown())
  .refine(
    (obj) => {
      try {
        const { receipt, ...rest } = obj;
        const restSize = JSON.stringify(rest).length;
        if (restSize > 16_384) return false;
        if (receipt !== undefined) {
          if (JSON.stringify(receipt).length > 7_500_000) {
            return false;
          }
          if (!validateReceiptMetadataObject(receipt)) {
            return false;
          }
        }
        return true;
      } catch {
        return false;
      }
    },
    {
      message:
        "Некоректні або завеликі метадані транзакції (дозволені лише PDF/JPEG/PNG/WEBP квитанції)",
    }
  )
  .optional()
  .nullable();

export const transactionCreateSchema = z.object({
  amount: z
    .number()
    .positive("Сума повинна бути більшою за нуль")
    .max(10_000_000, "Сума перевищує допустимий ліміт"),
  currency: z.enum(["UAH", "USD", "EUR", "PLN"]).default("UAH"),
  merchant_raw: z
    .string()
    .trim()
    .min(1, "Назва не може бути порожньою")
    .max(255),
  category_name: z.string().trim().min(1).max(100).default("Інше"),
  source: z
    .enum([
      "manual",
      "monobank",
      "recurring",
      "csv",
      "inzhur_statement",
      "bank_receipt_pdf",
      "privatbank_statement",
      "apple_pay",
    ])
    .default("manual"),
  type: z
    .enum(["expense", "income", "investment", "transfer"])
    .default("expense"),
  created_at: z.string().datetime().optional(),
  parent_transaction_id: z.number().int().positive().optional().nullable(),
  original_amount: z.number().positive().optional().nullable(),
  original_currency: z.string().optional().nullable(),
  exclude_from_budget: z.boolean().optional(),
  external_id: z.string().trim().min(1).max(200).optional().nullable(),
  tags: z
    .array(z.string().trim().min(1).max(50))
    .max(30, "Максимум 30 тегів")
    .optional(),
  metadata: boundedMetadataSchema,
});

export const transactionUpdateSchema = z.object({
  id: z.coerce.number().int().positive("ID повинен бути додатним числом"),
  amount: z
    .number()
    .finite("Сума повинна бути коректним числом")
    .positive("Сума повинна бути більшою за нуль")
    .max(10_000_000, "Сума перевищує допустимий ліміт")
    .optional(),
  category_name: z.string().trim().min(1).max(100).optional(),
  merchant_raw: z.string().trim().min(1).max(255).optional(),
  clean_title: z.string().trim().min(1).max(255).optional(),
  tags: z
    .array(z.string().trim().min(1).max(50))
    .max(30, "Максимум 30 тегів")
    .optional(),
  save_as_rule: z.boolean().optional(),
  exclude_from_budget: z.boolean().optional(),
  metadata: boundedMetadataSchema,
});

export const transactionReimbursementSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("apply"),
    expenseTxId: z.coerce.number().int().positive(),
    incomeTxId: z.coerce.number().int().positive(),
    offsetAmount: z
      .number()
      .finite()
      .positive()
      .max(10_000_000)
      .optional(),
  }),
  z.object({
    action: z.literal("revert"),
    expenseTxId: z.coerce.number().int().positive(),
  }),
]);

export const recurringTemplateSchema = z.object({
  title: z.string().trim().min(1, "Назва обов'язкова").max(150),
  amount: z
    .number()
    .positive("Сума має бути додатною")
    .max(10_000_000, "Сума перевищує допустимий ліміт"),
  currency: z.enum(["UAH", "USD", "EUR", "PLN"]).default("UAH"),
  category_name: z.string().trim().min(1).max(100).default("Інше"),
  day_of_month: z.number().int().min(1).max(31, "День має бути від 1 до 31"),
  is_active: z.boolean().default(true),
});

export const recurringUpdateSchema = recurringTemplateSchema.partial().extend({
  id: z.coerce.number().int().positive("ID повинен бути додатним числом"),
});

export const savingsGoalSchema = z.object({
  name: z.string().trim().min(1, "Назва обов'язкова").max(150),
  target_amount: z.preprocess(
    (val) => (val === "" || val === undefined ? null : val),
    z
      .number()
      .positive("Цільова сума має бути більшою за нуль")
      .max(100_000_000)
      .nullable()
      .optional()
  ),
  current_amount: z.preprocess(
    (val) => (val === "" || val === undefined ? 0 : val),
    z.coerce.number().min(0, "Сума не може бути від'ємною").default(0)
  ),
  currency: z.enum(["UAH", "USD", "EUR", "PLN"]).default("UAH"),
  target_date: isoDateOptionalSchema,
});

export const savingsGoalUpdateSchema = savingsGoalSchema.partial().extend({
  id: z.coerce.number().int().positive("ID повинен бути додатним числом"),
});

export const bondCouponSchema = z.object({
  id: z.string().optional(),
  amount: z.coerce.number().positive("Сума купону має бути більшою за нуль"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Формат дати YYYY-MM-DD"),
});

export const investmentAssetSchema = z.object({
  asset_name: z.string().trim().min(1, "Назва активу обов'язкова").max(150),
  asset_type: z.enum(["bonds", "stocks", "crypto", "deposit", "reit", "other"]),
  invested_amount: z.number().min(0, "Вкладена сума не може бути від'ємною"),
  current_value: z.number().min(0, "Поточна вартість не може бути від'ємною"),
  currency: z.enum(["UAH", "USD", "EUR", "PLN"]).default("UAH"),
  yield_percent: z.number().nullable().optional(),
  maturity_date: isoDateOptionalSchema,
  notes: z.string().trim().max(500).nullable().optional(),
  coupons: z.array(bondCouponSchema).max(120).optional().default([]),
  quantity: z.preprocess(
    (val) => (val === "" || val === undefined ? null : val),
    z.coerce
      .number()
      .positive("Кількість має бути більшою за нуль")
      .nullable()
      .optional()
  ),
  coupon_amount: z.preprocess(
    (val) => (val === "" || val === undefined ? null : val),
    z.coerce
      .number()
      .positive("Сума купона має бути більшою за нуль")
      .nullable()
      .optional()
  ),
  is_archived: z.boolean().optional().default(false),
});

export const investmentAssetUpdateSchema = investmentAssetSchema
  .partial()
  .extend({
    id: z.coerce.number().int().positive("ID повинен бути додатним числом"),
  });

export const categoryBudgetSchema = z.object({
  category_name: z.string().trim().min(1, "Категорія обов'язкова").max(100),
  monthly_limit: z
    .number()
    .positive("Ліміт має бути більшим за нуль")
    .max(10_000_000),
});

export const transactionSplitSchema = z.object({
  parent_transaction_id: z
    .number()
    .int()
    .positive("ID батьківської транзакції обов'язковий"),
  items: z
    .array(
      z.object({
        amount: z.number().positive("Сума частини має бути більшою за нуль"),
        category_name: z
          .string()
          .trim()
          .min(1, "Категорія обов'язкова")
          .max(100),
        merchant_raw: z.string().trim().min(1).max(255).optional(),
      })
    )
    .min(2, "Для спліту необхідно щонайменше 2 частини")
    .max(50, "Максимум 50 частин у спліті"),
});

export const wishlistItemSchema = z.object({
  title: z.string().trim().min(1, "Назва бажання обов'язкова").max(200),
  estimated_price: z
    .number()
    .positive("Орієнтовна сума має бути більшою за нуль")
    .max(100_000_000),
  currency: z.enum(["UAH", "USD", "EUR", "PLN"]).default("UAH"),
  category_name: z.string().trim().min(1).max(100).default("Інше"),
  url: z
    .string()
    .trim()
    .max(2000, "Посилання занадто довге")
    .refine(
      (val) => {
        if (!val || val === "") return true;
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
    .optional()
    .or(z.literal("")),
  notes: z.string().trim().max(1000).nullable().optional(),
  cooling_days: z
    .number()
    .int()
    .min(1, "Період охолодження має бути щонайменше 1 день")
    .max(365)
    .default(14),
  cooling_end_date: z.string().optional(),
  initial_price: z.number().positive().max(100_000_000).nullable().optional(),
  target_price: z.number().positive().max(100_000_000).nullable().optional(),
  price_history: z
    .array(
      z.object({
        date: z.string(),
        price: z.number().positive(),
        source: z.enum(["manual", "auto"]).optional(),
        notes: z.string().max(300).optional(),
      })
    )
    .max(500)
    .optional(),
  savings_goal_id: z.number().int().positive().nullable().optional(),
});

export const wishlistItemUpdateSchema = wishlistItemSchema.partial().extend({
  id: z.coerce.number().int().positive("ID повинен бути додатним числом"),
  status: z.enum(["cooling", "ready", "purchased", "saved"]).optional(),
  resolved_at: z.string().nullable().optional(),
});

export const wishlistResolveSchema = z.object({
  id: z.coerce.number().int().positive("ID обов'язковий"),
  action: z.enum([
    "saved",
    "purchased",
    "extend",
    "update_price",
    "link_savings_goal",
  ]),
  extend_days: z.number().int().positive().max(365).optional(),
  new_price: z.number().positive().max(100_000_000).optional(),
  price_source: z.enum(["manual", "auto"]).optional(),
  price_notes: z.string().max(200).optional(),
  savings_goal_id: z.number().int().positive().nullable().optional(),
});

export const costPerUseSchema = z.object({
  item_name: z.string().trim().min(1, "Назва речі обов'язкова").max(200),
  category_name: z.string().trim().min(1).max(100).default("Інше"),
  purchase_price: z
    .number()
    .positive("Вартість покупки має бути більшою за нуль")
    .max(100_000_000),
  currency: z.enum(["UAH", "USD", "EUR", "PLN"]).default("UAH"),
  purchase_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Дата повинна бути у форматі РРРР-ММ-ДД")
    .optional(),
  total_uses: z.number().int().min(0).default(1),
  benchmark_cost_per_use: z.number().positive().nullable().optional(),
  target_cost_per_use: z.number().positive().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export const costPerUseUpdateSchema = costPerUseSchema.partial().extend({
  id: z.coerce.number().int().positive("ID повинен бути додатним числом"),
  total_uses: z.number().int().min(0).optional(),
  last_used_at: z.string().nullable().optional(),
});

export const costPerUseActionSchema = z.object({
  id: z.coerce.number().int().positive("ID обов'язковий"),
  action: z.literal("log_use"),
  increment: z.number().int().positive().max(1000).default(1),
});

export const financialEventCreateSchema = z.object({
  title: z.string().trim().min(1, "Назва події обов'язкова").max(200),
  amount: z
    .number()
    .positive("Сума повинна бути більшою за нуль")
    .nullable()
    .optional(),
  currency: z.enum(["UAH", "USD", "EUR", "PLN"]).default("UAH"),
  event_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Дата повинна бути у форматі РРРР-ММ-ДД"),
  is_recurring: z.boolean().default(false),
  category: z.string().trim().max(100).nullable().optional(),
  event_type: z.enum(["expense", "income", "reminder"]).default("reminder"),
  notify_days_before: z
    .array(z.number().int().min(0).max(30))
    .max(10)
    .default([7, 3, 1]),
  is_completed: z.boolean().default(false),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export const financialEventUpdateSchema = financialEventCreateSchema
  .partial()
  .extend({
    id: z.coerce.number().int().positive("ID обов'язковий"),
    last_notified_at: z.string().nullable().optional(),
  });
