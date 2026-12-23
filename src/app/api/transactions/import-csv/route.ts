import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { verifySessionToken } from "@/lib/session";
import * as XLSX from "xlsx";
import { parseBankStatementRows } from "@/lib/bank-statement";
import { getCommercialRates } from "@/lib/currency";
import { convertToUah } from "@/lib/portfolio-analytics";

export const dynamic = "force-dynamic";

// Обмеження: максимум 5 МБ
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
// Розмір чанку для batch-insert
const BATCH_SIZE = 500;

function getSafeErrorMessage(err: unknown): string {
  return process.env.NODE_ENV === "production"
    ? "Помилка обробки файлу"
    : err instanceof Error && err.message
      ? err.message
      : "Помилка сервера";
}

export async function POST(req: Request) {
  try {
    // ── Аутентифікація ──────────────────────────────────────
    const cookieStore = await cookies();
    const session = cookieStore.get("finance_session")?.value;
    const { valid } = await verifySessionToken(session);

    if (!valid) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // ── Валідація файлу ─────────────────────────────────────
    const formData = await req.formData();
    const fileField = formData.get("file");
    const file = fileField instanceof File ? fileField : null;

    if (!file) {
      return NextResponse.json({ error: "Файл не надано" }, { status: 400 });
    }

    const lowerName = file.name.toLowerCase();
    if (
      !lowerName.endsWith(".xlsx") &&
      !lowerName.endsWith(".xls") &&
      !lowerName.endsWith(".csv")
    ) {
      return NextResponse.json(
        { error: "Дозволені лише формати .xlsx, .xls або .csv" },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { error: "Розмір файлу перевищує ліміт (максимум 5 МБ)" },
        { status: 400 }
      );
    }

    // ── Парсинг Excel / CSV ─────────────────────────────────
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Magic bytes — захист від підробленого розширення файлу
    const isXlsx = buffer[0] === 0x50 && buffer[1] === 0x4b; // PK ZIP (xlsx)
    const isXls =
      buffer[0] === 0xd0 &&
      buffer[1] === 0xcf &&
      buffer[2] === 0x11 &&
      buffer[3] === 0xe0; // Compound Document (xls)
    const isCsv = lowerName.endsWith(".csv"); // CSV — текстовий формат
    // Підтримка HTML-таблиць, які банки часто експортують з розширенням .xls
    const isHtmlXls =
      lowerName.endsWith(".xls") &&
      buffer.slice(0, 100).toString("utf8").toLowerCase().includes("<");

    if (!isXlsx && !isXls && !isCsv && !isHtmlXls) {
      return NextResponse.json(
        { error: "Вміст файлу не відповідає формату Excel або CSV" },
        { status: 400 }
      );
    }

    let workbook: XLSX.WorkBook;
    try {
      if (isCsv) {
        // Декодуємо CSV як рядок UTF-8, щоб запобігти спотворенню кирилиці SheetJS
        // raw: true зберігає дробові коми ("-8,00"), не даючи SheetJS перетворити їх на тисячі ("-800")
        const csvContent = buffer.toString("utf8");
        workbook = XLSX.read(csvContent, {
          type: "string",
          codepage: 65001,
          cellDates: true,
          cellNF: true,
          raw: true,
          sheetRows: 10000,
        });
      } else {
        workbook = XLSX.read(buffer, {
          type: "buffer",
          cellDates: true, // SheetJS повертає Date-об'єкти для дат
          cellNF: true, // зберігає числовий формат (для серійних дат)
          sheetRows: 10000,
        });
      }
    } catch {
      return NextResponse.json(
        {
          error:
            "Не вдалося прочитати файл таблиці. Перевірте цілісність файлу.",
        },
        { status: 400 }
      );
    }

    // Захист від DoS: надмірна кількість аркушів
    if (workbook.SheetNames.length > 20) {
      return NextResponse.json(
        { error: "Файл містить забагато аркушів (максимум 20)" },
        { status: 400 }
      );
    }

    // Шукаємо аркуш за ключовими словами виписки
    const SHEET_KEYWORDS = ["виписк", "операц", "statement", "history", "рух"];
    let sheetName = workbook.SheetNames[0];
    for (const name of workbook.SheetNames) {
      if (SHEET_KEYWORDS.some((kw) => name.toLowerCase().includes(kw))) {
        sheetName = name;
        break;
      }
    }

    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: true, // числа як числа, дати як Date-об'єкти (з cellDates)
      defval: null, // порожні комірки → null, а не undefined
    }) as unknown[][];

    if (!rows || rows.length < 3) {
      return NextResponse.json(
        { error: "Таблиця містить замало рядків для аналізу" },
        { status: 400 }
      );
    }

    // ── Парсинг рядків виписки через bank-statement-parser ────
    const {
      transactions: parsed,
      totalRows,
      skippedRows,
    } = parseBankStatementRows(rows);

    if (parsed.length === 0) {
      return NextResponse.json(
        { error: "У файлі не знайдено валідних операцій" },
        { status: 400 }
      );
    }

    // ── Дедуплікація через попередній SELECT ────────────────
    // Зчитуємо всі external_id з нового файлу
    const incomingIds = parsed.map((t) => t.external_id);

    const supabase = getSupabaseAdmin();

    // Вибираємо вже існуючі external_id з УСІЄЇ таблиці (включно з deleted_at IS NOT NULL та іншими sources),
    // щоб виключити порушення partial unique index idx_transactions_external_id_unique (23505)
    const existingIds = new Set<string>();
    for (let i = 0; i < incomingIds.length; i += 500) {
      const chunk = incomingIds.slice(i, i + 500);
      const { data, error: lookupErr } = await supabase
        .from("transactions")
        .select("external_id")
        .in("external_id", chunk);
      if (lookupErr) throw lookupErr;
      (data || []).forEach((r: { external_id: string | null }) => {
        if (r.external_id) existingIds.add(r.external_id);
      });
    }

    const seenInPayload = new Set<string>();
    const newTransactions = parsed.filter((t) => {
      if (existingIds.has(t.external_id) || seenInPayload.has(t.external_id)) {
        return false;
      }
      seenInPayload.add(t.external_id);
      return true;
    });
    const skippedDuplicates = parsed.length - newTransactions.length;

    if (newTransactions.length === 0) {
      return NextResponse.json({
        success: true,
        total_rows: totalRows,
        parsed_count: parsed.length,
        imported_count: 0,
        skipped_duplicates: skippedDuplicates,
        skipped_invalid: skippedRows,
        message: "Всі операції вже імпортовані раніше",
      });
    }

    // ── Застосування користувацьких правил з merchant_rules ────
    try {
      const { data: rulesData } = await supabase
        .from("merchant_rules")
        .select("pattern, clean_merchant, category_name");

      if (rulesData && rulesData.length > 0) {
        const sortedRules = [...rulesData].sort(
          (a, b) => (b.pattern?.length || 0) - (a.pattern?.length || 0)
        );

        for (const tx of newTransactions) {
          const lowerRaw = (tx.merchant_raw || "").toLowerCase();
          const matched = sortedRules.find((r) => {
            const p = (r.pattern || "").trim().toLowerCase();
            return p && lowerRaw.includes(p);
          });
          if (matched) {
            if (matched.category_name) {
              tx.category_name = matched.category_name;
            }
            if (matched.clean_merchant) {
              tx.merchant_raw = matched.clean_merchant;
            }
          }
        }
      }
    } catch (ruleErr) {
      console.warn("[ImportCSV] Merchant rules matching error:", ruleErr);
    }

    // ── Конвертація валютних операцій у UAH (зі збереженням original_*) ──
    const hasForeignCurrency = newTransactions.some(
      (tx) => String(tx.currency || "UAH").toUpperCase() !== "UAH"
    );
    const rates = hasForeignCurrency
      ? await getCommercialRates().catch(() => undefined)
      : undefined;

    const normalizedTransactions = newTransactions.map((tx) => {
      const origCurr = String(tx.currency || "UAH")
        .trim()
        .toUpperCase();
      if (origCurr !== "UAH" && rates) {
        const uahAmount =
          Math.round(convertToUah(tx.amount, origCurr, rates) * 100) / 100;
        return {
          ...tx,
          amount: uahAmount,
          currency: "UAH",
          original_amount: tx.amount,
          original_currency: origCurr,
        };
      }
      return tx;
    });

    // ── Batch INSERT (НЕ upsert — щоб уникнути race condition) ──
    let totalInserted = 0;

    for (let i = 0; i < normalizedTransactions.length; i += BATCH_SIZE) {
      const chunk = normalizedTransactions.slice(i, i + BATCH_SIZE);
      const { data, error } = await supabase
        .from("transactions")
        .insert(chunk)
        .select("id");

      if (error) throw error;
      totalInserted += data?.length || 0;
    }

    return NextResponse.json({
      success: true,
      total_rows: totalRows,
      parsed_count: parsed.length,
      imported_count: totalInserted,
      skipped_duplicates: skippedDuplicates,
      skipped_invalid: skippedRows,
    });
  } catch (err: unknown) {
    console.error("[PrivatBank Import Error]:", err);
    return NextResponse.json(
      { error: getSafeErrorMessage(err) },
      { status: 500 }
    );
  }
}
