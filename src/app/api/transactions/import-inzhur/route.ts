import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { verifySessionToken } from "@/lib/session";
import * as XLSX from "xlsx";
import {
  parseInzhurStatementRows,
  ParsedInzhurTransaction,
} from "@/lib/inzhur";

export const dynamic = "force-dynamic";

// Обмеження розміру файлу: 5 МБ
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
// Розмір чанка для вставки в базу
const BATCH_SIZE = 500;

interface ExistingInvestmentRow {
  id: number;
  external_id?: string | null;
  amount: number;
  currency?: string | null;
  created_at: string;
  source?: string | null;
  merchant_raw?: string | null;
}

function isCompatibleInzhurMatch(
  existing: ExistingInvestmentRow,
  incoming: ParsedInzhurTransaction
): boolean {
  // Ніколи не перезаписуємо вже прив'язаний зовнішній ID (наприклад mono_... або pb_...)
  if (existing.external_id) return false;

  const existingMerchant = (existing.merchant_raw || "").toLowerCase();
  const incomingMerchant = (incoming.merchant_raw || "").toLowerCase();

  // Зіставлення дозволено лише для банківських PDF-квитанцій або явних Inzhur/ОВДП/REIT-операцій
  const isPdfReceipt = existing.source === "bank_receipt_pdf";
  const hasInzhurHint =
    existingMerchant.includes("інжур") ||
    existingMerchant.includes("inzhur") ||
    existingMerchant.includes("овдп") ||
    existingMerchant.includes("reit");

  if (!isPdfReceipt && !hasInzhurHint) {
    return false;
  }

  // Якщо обидві назви містять код ОВДП (UA4000...), коди мають збігатися
  const existingIsin = existingMerchant.match(/ua\d{10}/i)?.[0];
  const incomingIsin = incomingMerchant.match(/ua\d{10}/i)?.[0];
  if (existingIsin && incomingIsin && existingIsin !== incomingIsin) {
    return false;
  }

  // Якщо в існуючій PDF-квитанції згадано конкретного іншого брокера/криптобіржу — не зливаємо
  if (
    /whitebit|binance|coinbase|ibkr|kraken|freedom/i.test(existingMerchant) &&
    !existingMerchant.includes("inzhur") &&
    !existingMerchant.includes("інжур")
  ) {
    return false;
  }

  return true;
}

export async function POST(req: Request) {
  try {
    const cookieStore = await cookies();
    const session = cookieStore.get("finance_session")?.value;
    const { valid } = await verifySessionToken(session);

    if (!valid) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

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
        { error: "Дозволені лише файли звітів .xlsx або .xls" },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { error: "Розмір файлу перевищує ліміт (максимум 5 МБ)" },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Magic bytes — захист від підробленого розширення файлу
    const isXlsxInzhur = buffer[0] === 0x50 && buffer[1] === 0x4b; // PK ZIP (xlsx)
    const isXlsInzhur =
      buffer[0] === 0xd0 &&
      buffer[1] === 0xcf &&
      buffer[2] === 0x11 &&
      buffer[3] === 0xe0; // Compound Document (xls)
    const isCsvInzhur = lowerName.endsWith(".csv");

    if (!isXlsxInzhur && !isXlsInzhur && !isCsvInzhur) {
      return NextResponse.json(
        { error: "Вміст файлу не відповідає формату Excel або CSV" },
        { status: 400 }
      );
    }

    let rows: unknown[][];
    try {
      const workbook = isCsvInzhur
        ? XLSX.read(buffer.toString("utf8"), {
            type: "string",
            codepage: 65001,
            cellDates: true,
            cellNF: true,
            raw: true,
            sheetRows: 10000,
          })
        : XLSX.read(buffer, {
            type: "buffer",
            cellDates: true,
            cellNF: true,
            sheetRows: 10000,
          });

      // Захист від DoS: надмірна кількість аркушів
      if (workbook.SheetNames.length > 20) {
        return NextResponse.json(
          { error: "Файл містить забагато аркушів (максимум 20)" },
          { status: 400 }
        );
      }

      // Пошук цільового аркуша (пріоритет аркушам з випискою/транзакціями)
      const targetSheetName =
        workbook.SheetNames.find((name) => {
          const lower = name.toLowerCase();
          return (
            lower.includes("виписка") ||
            lower.includes("операці") ||
            lower.includes("рух") ||
            lower.includes("statement") ||
            lower.includes("transact") ||
            lower.includes("звіт")
          );
        }) || workbook.SheetNames[0];

      if (!targetSheetName) {
        return NextResponse.json(
          { error: "Файл Excel не містить аркушів" },
          { status: 400 }
        );
      }
      const sheet = workbook.Sheets[targetSheetName];

      rows = XLSX.utils.sheet_to_json(sheet, {
        header: 1,
        raw: true,
        defval: null,
      }) as unknown[][];
    } catch (parseErr: unknown) {
      return NextResponse.json(
        {
          error:
            "Помилка читання Excel-файлу: " +
            (parseErr instanceof Error ? parseErr.message : ""),
        },
        { status: 400 }
      );
    }

    if (!rows || rows.length < 2) {
      return NextResponse.json(
        { error: "Таблиця містить замало рядків для аналізу" },
        { status: 400 }
      );
    }

    let parsedResult;
    try {
      parsedResult = parseInzhurStatementRows(rows);
    } catch (err: unknown) {
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Не вдалося розпізнати структуру виписки Inzhur",
        },
        { status: 400 }
      );
    }

    const { transactions: validatedTransactions, totalRows } = parsedResult;

    if (validatedTransactions.length === 0) {
      return NextResponse.json(
        {
          error:
            "Не знайдено жодної валідної операції. Перевірте, чи це виписка Inzhur.",
        },
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();

    // 1а. Перевіряємо УСІ наявні external_id (включно з soft-deleted), щоб уникнути 23505
    const incomingExternalIds = validatedTransactions.map((t) => t.external_id);
    const existingIds = new Set<string>();
    for (let i = 0; i < incomingExternalIds.length; i += 500) {
      const chunk = incomingExternalIds.slice(i, i + 500);
      const { data: idRows, error: idErr } = await supabaseAdmin
        .from("transactions")
        .select("external_id")
        .in("external_id", chunk);

      if (idErr) {
        console.error("[Inzhur Import] Error checking external_ids:", idErr);
        throw idErr;
      }
      for (const r of (idRows || []) as Array<{ external_id: string | null }>) {
        if (r.external_id) existingIds.add(r.external_id);
      }
    }

    // 1б. Пагінована вибірка активних квитанцій/записів для крос-дедуплікації (без 1000-row truncation)
    const nonInzhurRecords: ExistingInvestmentRow[] = [];
    const PAGE_SIZE = 1000;
    let offset = 0;
    while (offset < 20_000) {
      const { data: invPage, error: fetchErr } = await supabaseAdmin
        .from("transactions")
        .select(
          "id, external_id, amount, currency, created_at, source, merchant_raw"
        )
        .is("deleted_at", null)
        .eq("type", "investment")
        .neq("source", "inzhur_statement")
        .order("id", { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (fetchErr) {
        console.error(
          "[Inzhur Import] Error fetching existing rows:",
          fetchErr
        );
        throw fetchErr;
      }

      const typedPage = (invPage || []) as ExistingInvestmentRow[];
      nonInzhurRecords.push(...typedPage);
      if (typedPage.length < PAGE_SIZE) break;
      offset += typedPage.length;
    }

    const newItems: ParsedInzhurTransaction[] = [];
    const seenBatchExternalIds = new Set<string>();
    const pendingMatchUpdates: Array<{
      id: number;
      updateData: Record<string, unknown>;
    }> = [];

    for (const item of validatedTransactions) {
      // А. Дедуплікація за точним external_id (включно з кошиком та дублікатами у файлі)
      if (
        existingIds.has(item.external_id) ||
        seenBatchExternalIds.has(item.external_id)
      ) {
        continue;
      }

      // Б. Точкова дедуплікація проти PDF-квитанцій / Inzhur-записів без external_id
      const itemTime = new Date(item.created_at).getTime();
      const matchIndex = nonInzhurRecords.findIndex((existing) => {
        if (!isCompatibleInzhurMatch(existing, item)) return false;
        const existingTime = new Date(existing.created_at).getTime();
        const diffDays =
          Math.abs(itemTime - existingTime) / (1000 * 60 * 60 * 24);
        return (
          Math.abs(Number(existing.amount) - Number(item.amount)) < 0.01 &&
          diffDays <= 3
        );
      });

      if (matchIndex !== -1) {
        const matched = nonInzhurRecords[matchIndex];
        nonInzhurRecords.splice(matchIndex, 1);
        existingIds.add(item.external_id);
        seenBatchExternalIds.add(item.external_id);

        const updateData: Record<string, unknown> = {
          external_id: item.external_id,
        };

        if (
          matched.merchant_raw &&
          (matched.merchant_raw.toLowerCase().includes("інжур") ||
            matched.merchant_raw.toLowerCase().includes("inzhur")) &&
          item.merchant_raw
        ) {
          updateData.merchant_raw = item.merchant_raw;
        }

        pendingMatchUpdates.push({ id: matched.id, updateData });
        continue;
      }

      seenBatchExternalIds.add(item.external_id);
      newItems.push(item);
    }

    // Батчове паралельне оновлення зіставлених записів (лише коли external_id ще NULL)
    const UPDATE_CONCURRENCY = 20;
    for (let i = 0; i < pendingMatchUpdates.length; i += UPDATE_CONCURRENCY) {
      const batch = pendingMatchUpdates.slice(i, i + UPDATE_CONCURRENCY);
      await Promise.all(
        batch.map(({ id, updateData }) =>
          supabaseAdmin
            .from("transactions")
            .update(updateData)
            .eq("id", id)
            .is("external_id", null)
        )
      );
    }

    const skippedDuplicates = validatedTransactions.length - newItems.length;

    // 2. Якщо нових записів немає — повертаємо інформативну відповідь
    if (newItems.length === 0) {
      return NextResponse.json({
        success: true,
        imported_count: 0,
        skipped_duplicates: skippedDuplicates,
        total_rows: totalRows,
        message:
          "Усі операції з файлу вже були завантажені раніше (дублікати).",
      });
    }

    // 3. Вставка частинами (батчами)
    for (let i = 0; i < newItems.length; i += BATCH_SIZE) {
      const chunk = newItems.slice(i, i + BATCH_SIZE);
      const { error: insertErr } = await supabaseAdmin
        .from("transactions")
        .insert(chunk);

      if (insertErr) {
        console.error("[Inzhur Import] DB Insert error:", insertErr);
        throw insertErr;
      }
    }

    return NextResponse.json({
      success: true,
      imported_count: newItems.length,
      skipped_duplicates: skippedDuplicates,
      total_rows: totalRows,
      message: `Успішно імпортовано ${newItems.length} операцій капіталу (${skippedDuplicates} дублікатів пропущено).`,
    });
  } catch (error: unknown) {
    console.error("[API transactions/import-inzhur POST error]:", error);
    return NextResponse.json(
      {
        error:
          process.env.NODE_ENV === "production"
            ? "Помилка обробки файлу"
            : error instanceof Error
              ? error.message
              : "Помилка сервера",
      },
      { status: 500 }
    );
  }
}
