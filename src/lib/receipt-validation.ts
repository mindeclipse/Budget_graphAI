export type AllowedReceiptMimeType =
  "application/pdf" | "image/jpeg" | "image/png" | "image/webp";

export const MAX_RECEIPT_FILE_BYTES = 5 * 1024 * 1024; // 5 МБ

/**
 * Визначає дійсний MIME-тип квитанції за magic bytes вмісту файлу.
 * Для PDF шукає сигнатуру `%PDF-` у межах перших 1024 байт (підтримує BOM / провідні байти).
 */
export function detectReceiptMimeType(
  bytes: Uint8Array
): AllowedReceiptMimeType | null {
  if (!bytes || bytes.length < 3) return null;

  // PDF: %PDF- у межах перших 1024 байт
  const pdfSearchLimit = Math.min(bytes.length, 1024);
  for (let i = 0; i <= pdfSearchLimit - 5; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return "application/pdf";
    }
  }

  // PNG: 89 50 4E 47
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

/**
 * Повертає безпечну назву файлу квитанції (додаючи розширення, якщо воно відсутнє,
 * напр. при експорті з iOS Share Sheet / QuickLook).
 */
export function normalizeReceiptFileName(
  rawName: string | undefined,
  mimeType: AllowedReceiptMimeType
): string {
  const cleaned = (rawName || "").trim().slice(0, 200);
  const extByMime: Record<AllowedReceiptMimeType, string> = {
    "application/pdf": ".pdf",
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
  };
  const ext = extByMime[mimeType];
  if (!cleaned) return `Квитанція${ext}`;
  const lower = cleaned.toLowerCase();
  if (
    lower.endsWith(".pdf") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".png") ||
    lower.endsWith(".webp")
  ) {
    return cleaned;
  }
  return `${cleaned.slice(0, 200 - ext.length)}${ext}`;
}
