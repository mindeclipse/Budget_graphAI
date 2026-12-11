import { checkAuthSession, getSafeErrorMessage } from "@/lib/api-auth";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getClientIp } from "@/lib/security";
import { checkAiRateLimit } from "@/lib/rate-limiter";
import { generateBackupData } from "@/lib/backup-service";

const MAX_RESTORE_ROWS_PER_TABLE = 20_000;

function validateTableRows(
  rows: unknown,
  tableName: string
): Record<string, unknown>[] | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  if (rows.length > MAX_RESTORE_ROWS_PER_TABLE) {
    throw new Error(
      `Перевищено ліміт рядків для таблиці ${tableName} (макс. ${MAX_RESTORE_ROWS_PER_TABLE})`
    );
  }
  const validRows = rows.filter(
    (r): r is Record<string, unknown> =>
      r !== null && typeof r === "object" && !Array.isArray(r)
  );
  if (validRows.length !== rows.length) {
    throw new Error(`Некоректний формат записів у таблиці ${tableName}`);
  }
  return validRows;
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

    const payload = await req.json();
    const data = payload.data || payload;

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return NextResponse.json(
        { error: "Некоректний формат файлу бекапу" },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const restoredSummary: Record<string, number> = {};
    const restoreErrors: Record<string, string> = {};

    const upsertTable = async (
      tableName: string,
      rows: unknown,
      onConflict: string,
      transform?: (r: Record<string, unknown>) => Record<string, unknown>
    ) => {
      const validRows = validateTableRows(rows, tableName);
      if (!validRows) return;
      const finalRows = transform ? validRows.map(transform) : validRows;
      const { error } = await supabase
        .from(tableName)
        .upsert(finalRows, { onConflict });
      if (error) {
        console.error(`[API backup restore] Error in ${tableName}:`, error);
        restoreErrors[tableName] = error.message;
      } else {
        restoredSummary[tableName] = finalRows.length;
      }
    };

    await upsertTable(
      "category_budgets",
      data.category_budgets,
      "category_name"
    );
    await upsertTable(
      "merchant_rules",
      data.merchant_rules,
      "pattern",
      (r) => ({
        pattern: String(r.pattern || "")
          .trim()
          .toLowerCase(),
        clean_merchant: String(
          r.clean_merchant || r.normalized_name || r.pattern || ""
        ).trim(),
        category_name: String(r.category_name || "Інше").trim(),
      })
    );
    await upsertTable("recurring_templates", data.recurring_templates, "id");
    await upsertTable("savings_goals", data.savings_goals, "id");
    await upsertTable("investments", data.investments, "id");
    await upsertTable("budget_cycles", data.budget_cycles, "id");

    // 7. Відновлення транзакцій (порціями по 250 для безпечного відновлення великих бекапів)
    const validTxRows = validateTableRows(data.transactions, "transactions");
    if (validTxRows) {
      const BATCH_SIZE = 250;
      let restoredCount = 0;
      for (let i = 0; i < validTxRows.length; i += BATCH_SIZE) {
        const chunk = validTxRows.slice(i, i + BATCH_SIZE);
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

    await upsertTable("wishlist_items", data.wishlist_items, "id");
    await upsertTable("cost_per_use_items", data.cost_per_use_items, "id");
    await upsertTable("financial_events", data.financial_events, "id");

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
    console.error("[API backup POST error]:", err);
    return NextResponse.json(
      { error: getSafeErrorMessage(err) },
      { status: 500 }
    );
  }
}
