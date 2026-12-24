import { SupabaseClient } from "@supabase/supabase-js";
import { Transaction } from "@/types/finance";
import { isValidReceiptStoragePath } from "@/lib/receipt-validation";

export const RECEIPTS_BUCKET = "receipts";
export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024; // 5 МБ

/**
 * Прибирає важкий base64 вміст квитанцій зі спискових відповідей транзакцій,
 * залишаючи метадані (fileName, fileSize, mimeType, storagePath, hasContent).
 * Усуває перевищення 4.5 МБ ліміту Vercel Serverless та економить пам'ять PWA.
 */
export function stripReceiptBase64<T extends Partial<Transaction>>(tx: T): T {
  const receipt = tx?.metadata?.receipt;
  if (!receipt || typeof receipt !== "object" || !("base64" in receipt)) {
    return tx;
  }

  const { base64, ...lightReceipt } = receipt;
  return {
    ...tx,
    metadata: {
      ...tx.metadata,
      receipt: {
        ...lightReceipt,
        hasContent: Boolean(base64 || lightReceipt.storagePath),
      },
    },
  };
}

/**
 * Завантажує бінарний чек у приватний Supabase Storage bucket `receipts`.
 * Повертає шлях `storagePath` або `null`, якщо bucket ще не створено.
 */
export async function uploadReceiptToStorage(
  supabase: SupabaseClient,
  buffer: Buffer | Uint8Array,
  fileName: string,
  mimeType: string
): Promise<string | null> {
  if (!supabase?.storage || typeof supabase.storage.from !== "function") {
    return null;
  }
  try {
    const ext =
      mimeType === "application/pdf"
        ? "pdf"
        : mimeType === "image/png"
          ? "png"
          : mimeType === "image/webp"
            ? "webp"
            : "jpg";
    const now = new Date();
    const ym = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const safeId = crypto.randomUUID();
    const storagePath = `${ym}/${safeId}.${ext}`;

    const { error } = await supabase.storage
      .from(RECEIPTS_BUCKET)
      .upload(storagePath, buffer, {
        contentType: mimeType,
        upsert: false,
      });

    if (error) {
      console.warn(
        "[ReceiptStorage] Upload skipped (bucket may not exist yet):",
        error.message
      );
      return null;
    }

    return storagePath;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn("[ReceiptStorage] Upload exception:", message);
    return null;
  }
}

/**
 * Завантажує бінарний чек із приватного Supabase Storage bucket `receipts`.
 */
export async function downloadReceiptFromStorage(
  supabase: SupabaseClient,
  storagePath: string
): Promise<Buffer | null> {
  if (!isValidReceiptStoragePath(storagePath)) {
    console.warn(
      "[ReceiptStorage] Rejected invalid receipt storagePath:",
      storagePath
    );
    return null;
  }

  try {
    const { data, error } = await supabase.storage
      .from(RECEIPTS_BUCKET)
      .download(storagePath);

    if (error || !data) {
      return null;
    }

    const arrayBuffer = await data.arrayBuffer();
    return Buffer.from(arrayBuffer);
  } catch {
    return null;
  }
}

/**
 * Видаляє тимчасовий або скасований чек із приватного Supabase Storage bucket `receipts`.
 */
export async function deleteReceiptFromStorage(
  supabase: Pick<SupabaseClient, "storage"> | SupabaseClient,
  storagePath: string
): Promise<boolean> {
  if (
    !supabase?.storage ||
    typeof supabase.storage.from !== "function" ||
    !isValidReceiptStoragePath(storagePath)
  ) {
    return false;
  }

  try {
    const { error } = await supabase.storage
      .from(RECEIPTS_BUCKET)
      .remove([storagePath]);
    return !error;
  } catch {
    return false;
  }
}
