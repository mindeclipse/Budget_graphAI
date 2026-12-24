import { SupabaseClient } from "@supabase/supabase-js";
import { CategoryType } from "@/constants/categories";
import { extractTagsAndComment } from "@/lib/tag-utils";
import { normalizeCategory } from "@/lib/bot/formatters/category";
import { getKyivDateString } from "@/lib/date-kyiv";
import {
  Transaction,
  TransactionMetadata,
  TransactionReceiptMetadata,
} from "@/types/finance";
import { ParsedTelegramReceiptItem } from "@/lib/bot/types";

export interface AttachReceiptIntent {
  isAttach: boolean;
  hintMerchant?: string;
  dayHint?: "today" | "yesterday" | "recent";
}

export interface ParsedReceiptCaption {
  tags: string[];
  comment?: string;
  category: CategoryType | null;
  attachIntent: AttachReceiptIntent;
}

export interface ReceiptMatchCandidate {
  transaction: Transaction;
  score: number;
  reason: string;
}

const HASHTAG_STRIP_REGEX = /(?:^|\s)#[a-zA-Z0-9а-яА-ЯіїєґІЇЄҐ_\-]+/gu;

const ATTACH_INTENT_PREFIX_REGEX =
  /^(?:прикріп(?:и|іть)?|прив['’]?яж(?:и|іть)?|дода(?:й|йте)|підкріп(?:и|іть)?|приєдна(?:й|йте)|attach)(?=\s|$|[.,!?;:])/i;

const ATTACH_INTENT_PHRASE_REGEX =
  /(?:^|\s)(?:прикріп(?:и|іть)?|прив['’]?яж(?:и|іть)?|дода(?:й|йте)|підкріп(?:и|іть)?)\s+(?:це\s+|чек\s+|квитанц[ію]+\s+|файл\s+)?(?:до|к)(?=\s|$)|(?:^|\s)(?:чек|квитанц[іія]+)\s+(?:до|для)\s+(?:вчорашн|сьогоднішн|транзакц|операц|покупк)/i;

const ATTACH_STOP_WORDS = new Set([
  "це",
  "цей",
  "цю",
  "чек",
  "квитанцію",
  "квитанція",
  "файл",
  "до",
  "для",
  "вчора",
  "вчорашньої",
  "вчорашній",
  "вчорашнього",
  "сьогодні",
  "сьогоднішньої",
  "сьогоднішній",
  "транзакції",
  "транзакці",
  "транзакцію",
  "транзакцій",
  "операції",
  "операція",
  "покупки",
  "покупка",
  "витрати",
  "витрата",
  "будь",
  "ласка",
]);

/**
 * Розпізнає інтент прикріпити чек/квитанцію до вже існуючої транзакції.
 */
export function detectAttachReceiptIntent(text: string): AttachReceiptIntent {
  const clean = text.trim();
  if (!clean) return { isAttach: false };

  const isAttach =
    ATTACH_INTENT_PREFIX_REGEX.test(clean) ||
    ATTACH_INTENT_PHRASE_REGEX.test(clean);

  if (!isAttach) {
    return { isAttach: false };
  }

  let dayHint: AttachReceiptIntent["dayHint"];
  if (/вчора/i.test(clean)) {
    dayHint = "yesterday";
  } else if (/сьогодні/i.test(clean)) {
    dayHint = "today";
  }

  // Витягуємо потенційну назву мерчанта, відкидаючи службові слова
  const tokens = clean
    .replace(/[.,!?;:"'«»()]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  const hintWords: string[] = [];
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (ATTACH_INTENT_PREFIX_REGEX.test(lower)) continue;
    if (ATTACH_STOP_WORDS.has(lower)) continue;
    if (/^\d+(?:[.,]\d+)?$/.test(lower)) continue;
    hintWords.push(token);
  }

  const hintMerchant =
    hintWords.length > 0 ? hintWords.join(" ").slice(0, 60) : undefined;

  return {
    isAttach: true,
    hintMerchant,
    dayHint,
  };
}

/**
 * Парсить підпис до фото/документа:
 * - відокремлює #теги перед визначенням категорії (щоб "Продукти #акція" працювало);
 * - розпізнає команду прикріплення (не записуючи її в metadata.comment);
 * - не засмічує metadata.comment чистими хештегами або голими назвами категорій.
 */
export function parseReceiptCaption(
  captionText?: string
): ParsedReceiptCaption {
  const caption = (captionText || "").trim();
  if (!caption) {
    return {
      tags: [],
      comment: undefined,
      category: null,
      attachIntent: { isAttach: false },
    };
  }

  const { tags } = extractTagsAndComment(caption);
  const textWithoutTags = caption
    .replace(HASHTAG_STRIP_REGEX, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  const attachIntent = detectAttachReceiptIntent(textWithoutTags);

  // Визначення категорії з тексту без хештегів
  let category: CategoryType | null = null;
  if (!attachIntent.isAttach && textWithoutTags) {
    const directCat = normalizeCategory(textWithoutTags);
    if (directCat !== "Інше") {
      category = directCat;
    } else {
      // Перевіряємо перше слово, якщо користувач написав напр. "Продукти купив для дому"
      const firstWord = textWithoutTags.split(/\s+/)[0];
      if (firstWord && firstWord.length >= 3) {
        const firstWordCat = normalizeCategory(firstWord);
        if (firstWordCat !== "Інше") {
          category = firstWordCat;
        }
      }
    }
  }

  // Формуємо чистий коментар лише коли це справжня нотатка, а не команда чи суто тег/категорія
  let comment: string | undefined;
  if (!attachIntent.isAttach && textWithoutTags) {
    const isPureCategoryHint =
      category !== null &&
      normalizeCategory(textWithoutTags) === category &&
      textWithoutTags.split(/\s+/).length <= 2;

    if (!isPureCategoryHint) {
      comment = textWithoutTags;
    }
  }

  return {
    tags,
    comment,
    category,
    attachIntent,
  };
}

function normalizeMerchantTokens(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function merchantsLookSimilar(a: string, b: string): boolean {
  const la = a.trim().toLowerCase();
  const lb = b.trim().toLowerCase();
  if (!la || !lb) return false;
  if (la.includes(lb) || lb.includes(la)) return true;

  const tokensA = normalizeMerchantTokens(la);
  const tokensB = normalizeMerchantTokens(lb);
  return tokensA.some((ta) =>
    tokensB.some((tb) => ta.includes(tb) || tb.includes(ta))
  );
}

/**
 * Шукає кандидатів у транзакціях для прикріплення чека (або антидубля).
 */
export async function findReceiptMatchCandidates(
  supabaseAdmin: Pick<SupabaseClient, "from"> | SupabaseClient,
  params: {
    amount: number;
    currency: string;
    merchant: string;
    receiptDateIso: string;
    attachIntent: AttachReceiptIntent;
    referenceDate?: Date;
  }
): Promise<ReceiptMatchCandidate[]> {
  if (!supabaseAdmin || typeof supabaseAdmin.from !== "function") {
    return [];
  }

  const refDate = params.referenceDate || new Date();
  const isAttach = params.attachIntent.isAttach;
  const lookbackDays = isAttach ? 7 : 3;

  const receiptTimeMs = new Date(params.receiptDateIso).getTime();
  const anchorMs = Number.isFinite(receiptTimeMs)
    ? Math.max(receiptTimeMs, refDate.getTime())
    : refDate.getTime();

  const fromIso = new Date(
    anchorMs - lookbackDays * 24 * 60 * 60 * 1000
  ).toISOString();

  try {
    const { data, error } = await supabaseAdmin
      .from("transactions")
      .select("*")
      .is("deleted_at", null)
      .gte("created_at", fromIso)
      .order("created_at", { ascending: false })
      .limit(60);

    if (error || !Array.isArray(data) || data.length === 0) {
      return [];
    }

    const targetYesterdayKyiv = getKyivDateString(
      new Date(refDate.getTime() - 24 * 60 * 60 * 1000)
    );
    const targetTodayKyiv = getKyivDateString(refDate);

    const candidates: ReceiptMatchCandidate[] = [];

    for (const row of data as Transaction[]) {
      if (row.type === "transfer") continue;
      const txAmount = Number(row.amount || 0);
      const amountExact = Math.abs(txAmount - params.amount) <= 0.01;
      const hasExistingReceipt = Boolean(
        row.metadata?.receipt?.hasContent ||
        row.metadata?.receipt?.storagePath ||
        row.metadata?.receipt?.base64
      );

      const hintMatched = params.attachIntent.hintMerchant
        ? merchantsLookSimilar(
            row.merchant_raw,
            params.attachIntent.hintMerchant
          )
        : false;
      const receiptMerchantMatched = merchantsLookSimilar(
        row.merchant_raw,
        params.merchant
      );

      const txKyivDay = getKyivDateString(new Date(row.created_at));
      const txMs = new Date(row.created_at).getTime();
      const diffHours = Number.isFinite(receiptTimeMs)
        ? Math.abs(receiptTimeMs - txMs) / (1000 * 60 * 60)
        : 999;

      if (!isAttach) {
        // Автоматичний антидубль: тільки без існуючого чека, точна сума, в межах ±48 год
        if (hasExistingReceipt || !amountExact || diffHours > 48) {
          continue;
        }

        // Для авто-антидубля вимагаємо або збіг мерчанта, або це банківська транзакція (monobank/apple_pay/pwa) за ту ж дату/добу
        const isBankOrManualSource = row.source !== "telegram_bot";
        if (
          !receiptMerchantMatched &&
          !(isBankOrManualSource && diffHours <= 24)
        ) {
          continue;
        }

        let score = 50;
        if (receiptMerchantMatched) score += 35;
        if (isBankOrManualSource) score += 15;
        if (diffHours <= 2) score += 10;

        candidates.push({
          transaction: row,
          score,
          reason: receiptMerchantMatched
            ? "Збіг суми та мерчанта"
            : "Збіг суми за останні 24 год",
        });
        continue;
      }

      // Режим явного інтенту прикріплення ("прикріпи це до ...")
      if (!amountExact && !hintMatched && !receiptMerchantMatched) {
        continue;
      }

      let score = 0;
      const reasons: string[] = [];

      if (amountExact) {
        score += 50;
        reasons.push("точна сума");
      }
      if (hintMatched) {
        score += 45;
        reasons.push("мерчант із підпису");
      } else if (receiptMerchantMatched) {
        score += 35;
        reasons.push("мерчант із чека");
      }

      if (
        params.attachIntent.dayHint === "yesterday" &&
        txKyivDay === targetYesterdayKyiv
      ) {
        score += 25;
        reasons.push("вчорашня дата");
      } else if (
        params.attachIntent.dayHint === "today" &&
        txKyivDay === targetTodayKyiv
      ) {
        score += 20;
        reasons.push("сьогоднішня дата");
      }

      if (!hasExistingReceipt) {
        score += 10;
      }

      if (score >= 45) {
        candidates.push({
          transaction: row,
          score,
          reason: reasons.join(", "),
        });
      }
    }

    return candidates.sort((a, b) => b.score - a.score).slice(0, 4);
  } catch {
    return [];
  }
}

/**
 * Прикріплює чек до існуючої транзакції, зберігаючи її існуючі коментарі/нотатки.
 */
export async function attachReceiptToTransaction(
  supabaseAdmin: Pick<SupabaseClient, "from"> | SupabaseClient,
  txId: number,
  params: {
    receipt: TransactionReceiptMetadata;
    receiptItems?: ParsedTelegramReceiptItem[];
    tags?: string[];
  }
): Promise<Transaction | null> {
  if (!supabaseAdmin || typeof supabaseAdmin.from !== "function") {
    return null;
  }

  const { data: currentTx, error: fetchErr } = await supabaseAdmin
    .from("transactions")
    .select("*")
    .eq("id", txId)
    .is("deleted_at", null)
    .maybeSingle();

  if (fetchErr || !currentTx) {
    return null;
  }

  const existingMeta: TransactionMetadata =
    currentTx.metadata && typeof currentTx.metadata === "object"
      ? { ...(currentTx.metadata as TransactionMetadata) }
      : {};

  const mergedMeta: TransactionMetadata = {
    ...existingMeta,
    receipt: params.receipt,
    ...(params.receiptItems && params.receiptItems.length > 0
      ? { receipt_items: params.receiptItems }
      : {}),
  };

  const existingTags = Array.isArray(currentTx.tags)
    ? (currentTx.tags as string[])
    : [];
  const mergedTags = Array.from(
    new Set([...existingTags, ...(params.tags || [])])
  );

  const { data: updatedTx, error: updateErr } = await supabaseAdmin
    .from("transactions")
    .update({
      metadata: mergedMeta,
      tags: mergedTags,
    })
    .eq("id", txId)
    .is("deleted_at", null)
    .select()
    .single();

  if (updateErr || !updatedTx) {
    console.error("[ReceiptMatcher] Failed to attach receipt:", updateErr);
    return null;
  }

  return updatedTx as Transaction;
}
