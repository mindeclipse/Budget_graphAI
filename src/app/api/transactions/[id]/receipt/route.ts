import { NextResponse } from "next/server";
import { checkAuthSession } from "@/lib/api-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  downloadReceiptFromStorage,
  uploadReceiptToStorage,
  MAX_RECEIPT_BYTES,
} from "@/lib/receipt-storage";
import {
  detectReceiptMimeType,
  normalizeReceiptFileName,
} from "@/lib/receipt-validation";
import { TransactionReceiptMetadata } from "@/types/finance";

function parseTxId(rawId: string): number | null {
  const num = Number(rawId);
  if (!rawId || !Number.isInteger(num) || num <= 0) return null;
  return num;
}

/**
 * GET /api/transactions/[id]/receipt — ліниве завантаження бінарної квитанції
 * із Supabase Storage або legacy metadata.receipt.base64
 */
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const txId = parseTxId(id);
    if (!txId) {
      return NextResponse.json(
        { error: "Некоректний ID транзакції" },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("transactions")
      .select("metadata")
      .eq("id", txId)
      .maybeSingle();

    if (error) {
      console.error("[API receipt GET] DB error:", error);
      return NextResponse.json(
        { error: "Помилка завантаження квитанції" },
        { status: 500 }
      );
    }

    const receipt = data?.metadata?.receipt as
      TransactionReceiptMetadata | undefined;

    if (!receipt) {
      return NextResponse.json(
        { error: "Квитанцію не знайдено" },
        { status: 404 }
      );
    }

    let binary: Buffer | null = null;

    if (receipt.storagePath) {
      binary = await downloadReceiptFromStorage(supabase, receipt.storagePath);
    }

    if (!binary && receipt.base64) {
      binary = Buffer.from(receipt.base64, "base64");
    }

    if (!binary) {
      return NextResponse.json(
        { error: "Вміст квитанції недоступний" },
        { status: 404 }
      );
    }

    // Повторна перевірка magic bytes перед віддачею (захист від Stored XSS через підроблений mimeType/SVG/HTML)
    const verifiedMime = detectReceiptMimeType(new Uint8Array(binary));
    if (!verifiedMime) {
      console.warn(
        "[API receipt GET] Blocked unverified receipt binary for tx:",
        txId
      );
      return NextResponse.json(
        { error: "Непідтримуваний або пошкоджений формат квитанції" },
        { status: 415 }
      );
    }

    const safeFileName = normalizeReceiptFileName(
      (receipt.fileName || "receipt").replace(/["\r\n]/g, "_"),
      verifiedMime
    );

    return new Response(new Uint8Array(binary), {
      status: 200,
      headers: {
        "Content-Type": verifiedMime,
        "Content-Disposition": `inline; filename="${encodeURIComponent(safeFileName)}"`,
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy":
          "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'; form-action 'none'; base-uri 'none'",
      },
    });
  } catch (err) {
    console.error("[API receipt GET] Unexpected error:", err);
    return NextResponse.json(
      { error: "Помилка завантаження квитанції" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/transactions/[id]/receipt — завантаження PDF/зображення чеку
 * у Supabase Storage (з fallback на metadata.receipt.base64, якщо bucket ще не створено)
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await checkAuthSession())) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    const txId = parseTxId(id);
    if (!txId) {
      return NextResponse.json(
        { error: "Некоректний ID транзакції" },
        { status: 400 }
      );
    }

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof Blob)) {
      console.warn("[API receipt POST] Missing file in formData for tx:", txId);
      return NextResponse.json(
        { error: "Файл квитанції не передано" },
        { status: 400 }
      );
    }

    if (file.size === 0 || file.size > MAX_RECEIPT_BYTES) {
      console.warn("[API receipt POST] Invalid file size:", file.size);
      return NextResponse.json(
        { error: "Розмір файлу має бути від 1 байта до 5 МБ" },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const mimeType = detectReceiptMimeType(bytes);

    if (!mimeType) {
      console.warn(
        "[API receipt POST] Unsupported file magic bytes for tx:",
        txId
      );
      return NextResponse.json(
        { error: "Дозволені лише дійсні PDF, JPEG, PNG або WEBP файли" },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    const { data: currentTx, error: txFetchErr } = await supabase
      .from("transactions")
      .select("id, metadata")
      .eq("id", txId)
      .is("deleted_at", null)
      .maybeSingle();

    if (txFetchErr) {
      console.error("[API receipt POST] TX fetch error:", txFetchErr);
      return NextResponse.json(
        { error: "Не вдалося перевірити транзакцію" },
        { status: 500 }
      );
    }
    if (!currentTx) {
      return NextResponse.json(
        { error: "Транзакцію не знайдено" },
        { status: 404 }
      );
    }

    const rawFileName = file instanceof File ? file.name : "receipt";
    const normalizedFileName = normalizeReceiptFileName(rawFileName, mimeType);
    const buffer = Buffer.from(arrayBuffer);

    const storagePath = await uploadReceiptToStorage(
      supabase,
      buffer,
      normalizedFileName,
      mimeType
    );

    const receiptPayload: TransactionReceiptMetadata = {
      fileName: normalizedFileName,
      fileSize: file.size,
      mimeType,
      ...(storagePath
        ? { storagePath, hasContent: true }
        : { base64: buffer.toString("base64"), hasContent: true }),
      attachedAt: new Date().toISOString(),
    };

    const existingMeta =
      currentTx.metadata && typeof currentTx.metadata === "object"
        ? currentTx.metadata
        : {};

    const { error: updateErr } = await supabase
      .from("transactions")
      .update({
        metadata: {
          ...existingMeta,
          receipt: receiptPayload,
        },
      })
      .eq("id", txId);

    if (updateErr) {
      console.error("[API receipt POST] DB update error:", updateErr);
      return NextResponse.json(
        { error: "Не вдалося зберегти метадані квитанції" },
        { status: 500 }
      );
    }

    const { base64: _omitBase64, ...lightReceipt } = receiptPayload;
    return NextResponse.json({
      success: true,
      receipt: lightReceipt,
      storedInBucket: Boolean(storagePath),
    });
  } catch (err) {
    console.error("[API receipt POST] Unexpected error:", err);
    return NextResponse.json(
      { error: "Помилка прикріплення квитанції" },
      { status: 500 }
    );
  }
}
