export const ALLOWED_RECEIPT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedReceiptMimeType =
  (typeof ALLOWED_RECEIPT_MIME_TYPES)[number];

export const MAX_RECEIPT_FILE_BYTES = 5 * 1024 * 1024; // 5 МБ
const MAX_RECEIPT_BASE64_LENGTH =
  Math.ceil((MAX_RECEIPT_FILE_BYTES * 4) / 3) + 64;

const ALLOWED_MIME_SET: ReadonlySet<string> = new Set(
  ALLOWED_RECEIPT_MIME_TYPES
);

// Дозволений формат шляху у Supabase Storage: YYYY/MM/<safe-id>.<ext> (без .. або зайвих сегментів)
const SAFE_RECEIPT_STORAGE_PATH_REGEX =
  /^\d{4}\/(?:0[1-9]|1[0-2])\/[A-Za-z0-9_-]{4,64}\.(?:pdf|jpg|jpeg|png|webp)$/;

const BASE64_FORMAT_REGEX = /^[A-Za-z0-9+/=\r\n]+$/;

export function isAllowedReceiptMimeType(
  mime: unknown
): mime is AllowedReceiptMimeType {
  return typeof mime === "string" && ALLOWED_MIME_SET.has(mime);
}

export function isValidReceiptStoragePath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    path.length <= 120 &&
    !path.includes("..") &&
    SAFE_RECEIPT_STORAGE_PATH_REGEX.test(path)
  );
}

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

/**
 * Перевіряє перші байти base64-вмісту квитанції за magic bytes без алокації всього 5 МБ буфера.
 */
export function validateBase64ReceiptContent(
  base64: string,
  declaredMime?: string | null
): AllowedReceiptMimeType | null {
  if (
    typeof base64 !== "string" ||
    base64.length < 8 ||
    base64.length > MAX_RECEIPT_BASE64_LENGTH ||
    !BASE64_FORMAT_REGEX.test(base64)
  ) {
    return null;
  }

  // Перші 1400 base64-символів (~1050 байт) достатні для %PDF- (до 1024 байт) та JPEG/PNG/WEBP
  const prefixClean = base64.replace(/[\r\n]/g, "").slice(0, 1400);
  const alignedLen = prefixClean.length - (prefixClean.length % 4);
  if (alignedLen < 4) return null;

  try {
    let headerBytes: Uint8Array;
    if (typeof Buffer !== "undefined") {
      headerBytes = new Uint8Array(
        Buffer.from(prefixClean.slice(0, alignedLen), "base64")
      );
    } else {
      const bin = atob(prefixClean.slice(0, alignedLen));
      headerBytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        headerBytes[i] = bin.charCodeAt(i);
      }
    }

    const detected = detectReceiptMimeType(headerBytes);
    if (!detected) return null;
    if (declaredMime && detected !== declaredMime) return null;
    return detected;
  } catch {
    return null;
  }
}

/**
 * Перевіряє безпечність об'єкта `metadata.receipt` (блокує SVG/HTML XSS, path traversal і підроблені байти).
 */
export function validateReceiptMetadataObject(receipt: unknown): boolean {
  if (receipt === undefined || receipt === null) return true;
  if (typeof receipt !== "object" || Array.isArray(receipt)) return false;

  const rec = receipt as Record<string, unknown>;

  if (
    rec.fileName !== undefined &&
    (typeof rec.fileName !== "string" || rec.fileName.length > 255)
  ) {
    return false;
  }

  if (
    rec.fileSize !== undefined &&
    (typeof rec.fileSize !== "number" ||
      !Number.isFinite(rec.fileSize) ||
      rec.fileSize < 0 ||
      rec.fileSize > MAX_RECEIPT_FILE_BYTES)
  ) {
    return false;
  }

  if (rec.mimeType !== undefined && !isAllowedReceiptMimeType(rec.mimeType)) {
    return false;
  }

  if (
    rec.storagePath !== undefined &&
    rec.storagePath !== null &&
    !isValidReceiptStoragePath(rec.storagePath)
  ) {
    return false;
  }

  if (rec.base64 !== undefined && rec.base64 !== null) {
    if (typeof rec.base64 !== "string") return false;
    const declaredMime =
      typeof rec.mimeType === "string" ? rec.mimeType : undefined;
    if (!validateBase64ReceiptContent(rec.base64, declaredMime)) {
      return false;
    }
  }

  return true;
}
