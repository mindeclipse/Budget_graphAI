import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { verifySessionToken } from "@/lib/session";
import {
  getGeminiClient,
  GEMINI_MODELS,
  getThinkingConfigForModel,
} from "@/lib/gemini";
import { getSafeErrorMessage } from "@/lib/api-auth";
import { getClientIp } from "@/lib/security";
import { checkAiRateLimit } from "@/lib/rate-limiter";
import { CATEGORIES } from "@/constants/categories";
import { normalizeCategory } from "@/lib/bot/formatters/category";
import { getCommercialRates } from "@/lib/currency";
import { convertToUah } from "@/lib/portfolio-analytics";
import { uploadReceiptToStorage } from "@/lib/receipt-storage";
import {
  AllowedReceiptMimeType,
  normalizeReceiptFileName,
} from "@/lib/receipt-validation";
import { z } from "zod";

export const dynamic = "force-dynamic";

// Обмеження розміру PDF: максимум 5 МБ
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

const receiptResultSchema = z.object({
  amount: z.number().positive(),
  currency: z.string().default("UAH"),
  recipient: z.string().min(1),
  purpose: z.string().default(""),
  date: z.string(),
  type: z.enum(["expense", "investment"]).default("expense"),
  suggested_category: z.string().default("Інше"),
  payer: z.string().optional(),
  bank_name: z.string().optional(),
});

async function checkAuth(req: Request): Promise<boolean> {
  let sessionValue: string | undefined;
  try {
    const cookieStore = await cookies();
    sessionValue = cookieStore.get("finance_session")?.value;
  } catch {
    // Резервний витяг cookie з заголовків для стійкості
  }

  if (!sessionValue) {
    const cookieHeader = req.headers.get("cookie") || "";
    const match = cookieHeader.match(/finance_session=([^;]+)/);
    if (match) sessionValue = match[1];
  }

  const { valid } = await verifySessionToken(sessionValue);
  return valid;
}

export async function POST(req: Request) {
  try {
    // 1. Перевірка авторизованої сесії користувача
    if (!(await checkAuth(req))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 1б. Захист квоти мультимодального Gemini Vision (макс. 15 чеків / хв)
    const ip = getClientIp(new Headers(req.headers));
    const rate = checkAiRateLimit(`parse_receipt_${ip}`, 15, 60 * 1000);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: `Забагато запитів розпізнавання чеків. Зачекайте ${rate.retryAfterSeconds} с.`,
        },
        { status: 429 }
      );
    }

    // 2. Валідація завантаженого файлу
    const formData = await req.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: "Файл не надано" }, { status: 400 });
    }

    const lowerName = file.name.toLowerCase();
    const isPdfExt = lowerName.endsWith(".pdf");
    const isPngExt = lowerName.endsWith(".png");
    const isJpgExt = lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg");
    const isWebpExt = lowerName.endsWith(".webp");

    if (!isPdfExt && !isPngExt && !isJpgExt && !isWebpExt) {
      return NextResponse.json(
        {
          error:
            "Дозволені лише файли квитанцій у форматі .pdf, .png, .jpg, .webp",
        },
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

    // 3. Перевірка magic bytes для безпеки:
    // PDF: %PDF- (0x25 0x50 0x44 0x46)
    const isPdf =
      buffer.length >= 4 &&
      buffer[0] === 0x25 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x44 &&
      buffer[3] === 0x46;

    // PNG: \x89PNG\r\n\x1a\n (0x89 0x50 0x4E 0x47)
    const isPng =
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47;

    // JPEG: 0xFF 0xD8 0xFF
    const isJpeg =
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;

    // WEBP: RIFF....WEBP (0x52 0x49 0x46 0x46 .... 0x57 0x45 0x42 0x50)
    const isWebp =
      buffer.length >= 12 &&
      buffer[0] === 0x52 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x46 &&
      buffer[3] === 0x46 &&
      buffer[8] === 0x57 &&
      buffer[9] === 0x45 &&
      buffer[10] === 0x42 &&
      buffer[11] === 0x50;

    let mimeType: AllowedReceiptMimeType = "application/pdf";
    if (isPdfExt && isPdf) {
      mimeType = "application/pdf";
    } else if (isPngExt && isPng) {
      mimeType = "image/png";
    } else if (isJpgExt && isJpeg) {
      mimeType = "image/jpeg";
    } else if (isWebpExt && isWebp) {
      mimeType = "image/webp";
    } else {
      return NextResponse.json(
        {
          error: "Вміст файлу не відповідає дійсному формату PDF чи зображення",
        },
        { status: 400 }
      );
    }

    // 4. Виклик Gemini для інтелектуального парсингу платіжки або фото чека
    const ai = getGeminiClient();
    const base64File = buffer.toString("base64");

    const prompt = `Проаналізуй цю банківську квитанцію, платіжну інструкцію або чек та витягни дані для фінансового обліку.
Поверни ВИКЛЮЧНО валідний JSON-об'єкт без будь-якого форматування markdown, лапок чи пояснень, із такими полями:
- amount: число (сума операції, наприклад 35758.74)
- currency: рядок (валюта, наприклад UAH, USD, EUR)
- recipient: рядок (назва отримувача або торговця)
- purpose: рядок (призначення платежу або опис)
- date: рядок ISO 8601 (дата і точний час виконання або валютування, наприклад 2026-09-10T13:57:00)
- type: 'expense' або 'investment' (якщо платіж пов'язаний з інвестиціями, купівлею цінних паперів, ОВДП, фондів, брокерським рахунком, Inzhur, криптовалютою тощо — ОБОВ'ЯЗКОВО вкажи 'investment', інакше 'expense')
- suggested_category: рядок українською, суворо одна з наступних категорій: ${CATEGORIES.join(", ")}
- payer: рядок (ім'я або код платника, якщо вказано)
- bank_name: рядок (банк платника/надавач послуг, наприклад ПриватБанк, Monobank тощо)`;

    let rawAiText = "";
    try {
      const aiResponse = await ai.models.generateContent({
        model: GEMINI_MODELS.BALANCED,
        contents: [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: base64File,
                },
              },
              { text: prompt },
            ],
          },
        ],
        config: {
          responseMimeType: "application/json",
          maxOutputTokens: 4096,
          thinkingConfig: getThinkingConfigForModel(GEMINI_MODELS.BALANCED),
        },
      });
      rawAiText = aiResponse.text || "";
    } catch (aiErr: unknown) {
      console.warn(
        "[parse-receipt] Error with primary model, trying fallback:",
        aiErr
      );
      const fallbackResponse = await ai.models.generateContent({
        model: GEMINI_MODELS.FAST,
        contents: [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: base64File,
                },
              },
              { text: prompt },
            ],
          },
        ],
        config: {
          responseMimeType: "application/json",
          maxOutputTokens: 4096,
          thinkingConfig: getThinkingConfigForModel(GEMINI_MODELS.FAST),
        },
      });
      rawAiText = fallbackResponse.text || "";
    }

    // Очищення відповіді від можливих markdown-блоків \`\`\`json ... \`\`\`
    const cleanedJson = rawAiText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    let parsedData: unknown;
    try {
      parsedData = JSON.parse(cleanedJson);
    } catch {
      console.error("[parse-receipt] Failed to parse AI JSON:", rawAiText);
      return NextResponse.json(
        {
          error:
            "Не вдалося автоматично розпізнати квитанцію. Перевірте читабельність документа.",
        },
        { status: 422 }
      );
    }

    const validated = receiptResultSchema.safeParse(parsedData);
    if (!validated.success) {
      console.error(
        "[parse-receipt] Validation failed:",
        validated.error.issues
      );
      return NextResponse.json(
        { error: "Некоректна структура розпізнаних даних квитанції" },
        { status: 422 }
      );
    }

    const receipt = validated.data;
    const normalizedCurrency =
      (receipt.currency || "UAH").trim().toUpperCase() || "UAH";
    receipt.currency = normalizedCurrency;

    // Нормалізація категорії від AI по allowlist (захист від prompt injection)
    receipt.suggested_category = normalizeCategory(receipt.suggested_category);
    if (
      receipt.type === "investment" &&
      receipt.suggested_category === "Інше"
    ) {
      receipt.suggested_category = "Інвестиції";
    }

    const supabase = getSupabaseAdmin();

    // 5. Застосування правил мерчантів користувача (після allowlist-нормалізації AI, щоб правила користувача мали пріоритет)
    const { data: rules, error: rulesError } = await supabase
      .from("merchant_rules")
      .select("id, pattern, clean_merchant, category_name");
    if (rulesError) {
      console.warn("[parse-receipt] Merchant rules fetch error:", rulesError);
    }
    if (rules && rules.length > 0) {
      const lowerRecipient = receipt.recipient.toLowerCase();
      const lowerPurpose = receipt.purpose.toLowerCase();
      const sortedRules = [...rules].sort(
        (a, b) => (b.pattern?.length || 0) - (a.pattern?.length || 0)
      );

      for (const rule of sortedRules) {
        const pattern = String(rule.pattern || "")
          .trim()
          .toLowerCase();
        if (
          pattern &&
          (lowerRecipient.includes(pattern) || lowerPurpose.includes(pattern))
        ) {
          receipt.recipient = rule.clean_merchant || receipt.recipient;
          receipt.suggested_category =
            rule.category_name || receipt.suggested_category;
          break;
        }
      }
    }

    // 6. Перевірка на потенційний дублікат в БД (у межах 3 днів для клірингу, з урахуванням валюти)
    const txDate = new Date(receipt.date);
    let isPotentialDuplicate = false;
    let duplicateTxId: number | null = null;
    let amountUahEquivalent = receipt.amount;

    if (receipt.currency !== "UAH") {
      const rates = await getCommercialRates().catch(() => undefined);
      if (rates) {
        amountUahEquivalent =
          Math.round(
            convertToUah(receipt.amount, receipt.currency, rates) * 100
          ) / 100;
      }
    }

    if (!isNaN(txDate.getTime())) {
      const windowStart = new Date(txDate.getTime() - 3 * 24 * 60 * 60 * 1000);
      const windowEnd = new Date(txDate.getTime() + 3 * 24 * 60 * 60 * 1000);

      if (receipt.currency === "UAH") {
        const { data: existingMatches } = await supabase
          .from("transactions")
          .select("id, amount, merchant_raw, created_at")
          .gte("created_at", windowStart.toISOString())
          .lte("created_at", windowEnd.toISOString())
          .eq("amount", receipt.amount)
          .is("deleted_at", null);

        if (existingMatches && existingMatches.length > 0) {
          isPotentialDuplicate = true;
          duplicateTxId = existingMatches[0].id;
        }
      } else {
        const { data: windowRows } = await supabase
          .from("transactions")
          .select(
            "id, amount, original_amount, original_currency, merchant_raw, created_at"
          )
          .gte("created_at", windowStart.toISOString())
          .lte("created_at", windowEnd.toISOString())
          .is("deleted_at", null);

        const matchedForeign = (windowRows || []).find((row) => {
          const rAmt = Number(row.amount || 0);
          const rOrigAmt = Number(row.original_amount || 0);
          const rOrigCurr = String(row.original_currency || "").toUpperCase();
          return (
            (rOrigCurr === receipt.currency &&
              Math.abs(rOrigAmt - receipt.amount) < 0.01) ||
            Math.abs(rAmt - amountUahEquivalent) < 0.01 ||
            Math.abs(rAmt - receipt.amount) < 0.01
          );
        });
        if (matchedForeign) {
          isPotentialDuplicate = true;
          duplicateTxId = matchedForeign.id;
        }
      }
    }

    const safeFileName = normalizeReceiptFileName(file.name, mimeType);
    const storagePath = await uploadReceiptToStorage(
      supabase,
      buffer,
      safeFileName,
      mimeType
    );

    return NextResponse.json({
      success: true,
      receipt: {
        amount: receipt.amount,
        currency: receipt.currency || "UAH",
        amountUah: amountUahEquivalent,
        recipient: receipt.recipient,
        purpose: receipt.purpose,
        date: receipt.date,
        type: receipt.type,
        category: receipt.suggested_category,
        payer: receipt.payer,
        bankName: receipt.bank_name,
        isPotentialDuplicate,
        duplicateTxId,
      },
      fileMeta: {
        fileName: safeFileName,
        fileSize: file.size,
        mimeType,
        ...(storagePath
          ? { storagePath, hasContent: true }
          : { base64: base64File, hasContent: true }),
      },
    });
  } catch (err: unknown) {
    console.error("[API transactions/parse-receipt error]:", err);
    return NextResponse.json(
      { error: getSafeErrorMessage(err) },
      { status: 500 }
    );
  }
}
