import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { verifySessionToken } from "@/lib/session";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  downloadReceiptFromStorage,
  uploadReceiptToStorage,
  MAX_RECEIPT_BYTES,
} from "@/lib/receipt-storage";
import { TransactionReceiptMetadata } from "@/types/finance";

async function checkAuth(): Promise<boolean> {
  const cookieStore = await cookies();
  const session = cookieStore.get("finance_session")?.value;
  const { valid } = await verifySessionToken(session);
  return valid;
}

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
    if (!(await checkAuth())) {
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

    const safeFileName = (receipt.fileName || "receipt.pdf").replace(
      /["\r\n]/g,
      "_"
    );

    return new Response(new Uint8Array(binary), {
      status: 200,
      headers: {
        "Content-Type": receipt.mimeType || "application/pdf",
        "Content-Disposition": `inline; filename="${encodeURIComponent(safeFileName)}"`,
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
        "X-Content-Type-Options": "nosniff",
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
    if (!(await checkAuth())) {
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
    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Файл квитанції не передано" },
        { status: 400 }
      );
    }

    if (file.size === 0 || file.size > MAX_RECEIPT_BYTES) {
      return NextResponse.json(
        { error: "Розмір файлу має бути від 1 байта до 5 МБ" },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);

    const isPdf =
      bytes.length >= 4 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46;
    const isJpeg =
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff;
    const isPng =
      bytes.length >= 4 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47;

    if (!isPdf && !isJpeg && !isPng) {
      return NextResponse.json(
        { error: "Дозволені лише дійсні PDF, JPEG або PNG файли" },
        { status: 400 }
      );
    }

    const mimeType = isPdf
      ? "application/pdf"
      : isPng
        ? "image/png"
        : "image/jpeg";
    const buffer = Buffer.from(arrayBuffer);
    const supabase = getSupabaseAdmin();

    const storagePath = await uploadReceiptToStorage(
      supabase,
      buffer,
      file.name,
      mimeType
    );

    const receiptPayload: TransactionReceiptMetadata = {
      fileName: file.name.slice(0, 200),
      fileSize: file.size,
      mimeType,
      ...(storagePath
        ? { storagePath, hasContent: true }
        : { base64: buffer.toString("base64"), hasContent: true }),
      attachedAt: new Date().toISOString(),
    };

    const { data: currentTx } = await supabase
      .from("transactions")
      .select("metadata")
      .eq("id", txId)
      .maybeSingle();

    const existingMeta =
      currentTx?.metadata && typeof currentTx.metadata === "object"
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
