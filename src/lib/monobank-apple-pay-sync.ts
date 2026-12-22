import { SupabaseClient } from "@supabase/supabase-js";
import { cleanMerchantRaw, foldLatinDiacritics } from "@/lib/normalize";

// Максимальне вікно зіставлення одного карткового платежу при збігу назви мерчанта (3 хв)
export const APPLE_PAY_MONOBANK_SYNC_WINDOW_MS = 3 * 60 * 1000;

// Вузьке вікно зіставлення, коли банк передає ФОП/термінал, а Apple Wallet — бренд без спільних слів (45 с)
export const ZERO_OVERLAP_SYNC_WINDOW_MS = 45 * 1000;

// MCC-коди некарткових / P2P / готівкових операцій Monobank
const NON_POS_MCC_SET: ReadonlySet<number> = new Set([
  4829, // Грошові перекази (Wire / P2P)
  6010, // Видача готівки у відділенні
  6011, // Банкомати (ATM)
  6012, // Фінансові установи / погашення / P2P
  6536, // MoneySend внутрішній
  6538, // MoneySend / Visa Direct
]);

// Ознаки P2P-переказів, поповнень, банок, готівки та скасувань Monobank (з Unicode-межами слів)
const NON_POS_MONOBANK_PATTERN =
  /^(?:\d{4,6}\*+\d{2,4}$|(?:від|на картку|з картки|на банку|з банки|на білу картку|на чорну картку|переказ|поповнення|видача готівки|зняття готівки|оплата частинами|комісія|скасування|кешбек|виведення кешбеку|термінал mono)(?=[:.\s]|[^\p{L}\p{N}]|$))/iu;

export interface SyncCandidateRow {
  id: number;
  amount: number | string;
  currency: string;
  original_amount?: number | string | null;
  original_currency?: string | null;
  merchant_raw: string;
  category_name: string;
  source: string;
  type: string;
  external_id?: string | null;
  tags?: string[] | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
  deleted_at?: string | null;
}

export interface ApplePayReconcileParams {
  rawMerchant: string;
  cleanTitle: string;
  cleaned: string;
  categoryName: string;
  classificationSource: string;
  amount: number;
  currency: string;
  type: string;
  nowMs?: number;
}

export interface MonobankReconcileParams {
  externalId: string;
  itemTimeIso: string;
  amountUah: number;
  originalAmount: number | null;
  originalCurrency: string | null;
  merchantName: string;
  rawMerchantName: string;
  categoryName: string;
  ruleMatched: boolean;
  fastMatched: boolean;
  type: string;
  mcc?: number;
}

export interface ReconcileApplePayResult {
  matched: boolean;
  transaction?: SyncCandidateRow;
  alreadyHasRoundup?: boolean;
  previousState?: {
    merchant_raw: string;
    category_name: string;
    metadata: Record<string, unknown> | null;
  };
}

export interface ReconcileMonobankResult {
  matched: boolean;
  alreadyExists: boolean;
  currencyConvertedToUah?: boolean;
  transaction?: SyncCandidateRow;
}

interface SelectableTableLike {
  select?: (...args: unknown[]) => unknown;
}

function hasSelectMethod(
  supabaseAdmin: SupabaseClient,
  table: string
): boolean {
  const tableApi = supabaseAdmin.from(table) as unknown as SelectableTableLike;
  return typeof tableApi?.select === "function";
}

function sameCents(a: number, b: number): boolean {
  return (
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    Math.round(a * 100) === Math.round(b * 100)
  );
}

function normalizeForMatch(value: string): string {
  return foldLatinDiacritics(cleanMerchantRaw(value || "")).toLowerCase();
}

function extractMatchTokens(normalized: string): string[] {
  const stopWords = new Set(["fop", "tov", "shop", "фоп", "тов"]);
  return normalized
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 2 && !stopWords.has(token));
}

function isKnownBrandClassification(source: unknown): boolean {
  return source === "rule_engine" || source === "fast_heuristics";
}

function asMetadataObject(meta: unknown): Record<string, unknown> {
  if (meta && typeof meta === "object" && !Array.isArray(meta)) {
    return meta as Record<string, unknown>;
  }
  return {};
}

export function isNonPosMonobankTransaction(
  rawMerchant: string,
  mcc?: number | null
): boolean {
  if (typeof mcc === "number" && NON_POS_MCC_SET.has(mcc)) {
    return true;
  }
  return NON_POS_MONOBANK_PATTERN.test((rawMerchant || "").trim());
}

export function mergeSyncedSources(
  existing: unknown,
  additions: string[]
): string[] {
  const base = Array.isArray(existing)
    ? existing.filter((s): s is string => typeof s === "string" && s.length > 0)
    : [];
  return Array.from(new Set([...base, ...additions]));
}

export function isCandidateAlreadySynced(
  candidate: SyncCandidateRow,
  incomingSource: "monobank" | "apple_pay"
): boolean {
  const meta = asMetadataObject(candidate.metadata);

  if (meta.apple_pay_synced === true) return true;
  if (
    Array.isArray(meta.synced_sources) &&
    meta.synced_sources.includes(incomingSource)
  ) {
    return true;
  }
  if (incomingSource === "monobank" && candidate.external_id != null) {
    return true;
  }
  return false;
}

export function evaluateAmountSyncMatch(
  candidate: SyncCandidateRow,
  target: {
    amount: number;
    currency: string;
    originalAmount?: number | null;
    originalCurrency?: string | null;
    type: string;
  }
): { matched: boolean; requiresMerchantOverlap: boolean } {
  if (candidate.type !== target.type) {
    return { matched: false, requiresMerchantOverlap: false };
  }

  const candAmount = Number(candidate.amount);
  if (
    candidate.currency === target.currency &&
    sameCents(candAmount, target.amount)
  ) {
    return { matched: true, requiresMerchantOverlap: false };
  }

  // Крос-валютний збіг: Apple Pay у EUR/USD vs списання Monobank у UAH (original_amount)
  if (
    candidate.currency === "UAH" &&
    target.currency !== "UAH" &&
    candidate.original_amount != null &&
    sameCents(Number(candidate.original_amount), target.amount)
  ) {
    const candOrigCurr =
      candidate.original_currency && candidate.original_currency !== "UAH"
        ? candidate.original_currency
        : null;
    if (candOrigCurr !== null) {
      return {
        matched: candOrigCurr === target.currency,
        requiresMerchantOverlap: false,
      };
    }
    return { matched: true, requiresMerchantOverlap: true };
  }

  if (
    target.originalAmount != null &&
    candidate.currency !== "UAH" &&
    sameCents(candAmount, target.originalAmount)
  ) {
    const targetOrigCurr =
      target.originalCurrency && target.originalCurrency !== "UAH"
        ? target.originalCurrency
        : null;
    if (targetOrigCurr !== null) {
      return {
        matched: candidate.currency === targetOrigCurr,
        requiresMerchantOverlap: false,
      };
    }
    return { matched: true, requiresMerchantOverlap: true };
  }

  return { matched: false, requiresMerchantOverlap: false };
}

export function amountsMatchForSync(
  candidate: SyncCandidateRow,
  target: {
    amount: number;
    currency: string;
    originalAmount?: number | null;
    originalCurrency?: string | null;
    type: string;
  }
): boolean {
  return evaluateAmountSyncMatch(candidate, target).matched;
}

export interface MerchantCompatibilityInput {
  monoRawMerchant: string;
  monoDisplayMerchant?: string;
  monoMcc?: number | null;
  monoClassificationSource?: unknown;
  appleRawMerchant: string;
  appleCleanTitle?: string;
  appleClassificationSource?: unknown;
  type?: string;
}

export function evaluateMerchantCompatibility(
  monoMerchantOrOpts: string | MerchantCompatibilityInput,
  appleRawMerchantArg?: string,
  appleCleanTitleArg?: string
): { compatible: boolean; exactOrTokenMatch: boolean } {
  const opts: MerchantCompatibilityInput =
    typeof monoMerchantOrOpts === "string"
      ? {
          monoRawMerchant: monoMerchantOrOpts,
          appleRawMerchant: appleRawMerchantArg || "",
          appleCleanTitle: appleCleanTitleArg,
          type: "expense",
        }
      : monoMerchantOrOpts;

  const monoVariants = [
    normalizeForMatch(opts.monoRawMerchant),
    normalizeForMatch(opts.monoDisplayMerchant || ""),
  ].filter(Boolean);

  const appleVariants = [
    normalizeForMatch(opts.appleRawMerchant),
    normalizeForMatch(opts.appleCleanTitle || ""),
  ].filter(Boolean);

  let exactOrTokenMatch = false;
  outer: for (const monoNorm of monoVariants) {
    const monoTokens = extractMatchTokens(monoNorm);
    for (const appleNorm of appleVariants) {
      if (monoNorm === appleNorm) {
        exactOrTokenMatch = true;
        break outer;
      }
      if (
        (monoNorm.length >= 3 && appleNorm.includes(monoNorm)) ||
        (appleNorm.length >= 3 && monoNorm.includes(appleNorm))
      ) {
        exactOrTokenMatch = true;
        break outer;
      }
      const appleTokens = new Set(extractMatchTokens(appleNorm));
      if (monoTokens.some((token) => appleTokens.has(token))) {
        exactOrTokenMatch = true;
        break outer;
      }
    }
  }

  if (exactOrTokenMatch) {
    return { compatible: true, exactOrTokenMatch: true };
  }

  const txType = opts.type || "expense";
  if (txType !== "expense") {
    return { compatible: false, exactOrTokenMatch: false };
  }

  if (isNonPosMonobankTransaction(opts.monoRawMerchant, opts.monoMcc)) {
    return { compatible: false, exactOrTokenMatch: false };
  }

  // Якщо обидві сторони впевнено класифікували відомі бренди, але назви не перетинаються
  // (наприклад, PrivatBank "АТБ" та Monobank "Аптека Подорожник") — не зливаємо
  if (
    isKnownBrandClassification(opts.monoClassificationSource) &&
    isKnownBrandClassification(opts.appleClassificationSource)
  ) {
    return { compatible: false, exactOrTokenMatch: false };
  }

  return { compatible: true, exactOrTokenMatch: false };
}

export function selectSyncCandidates(
  rows: SyncCandidateRow[],
  options: {
    incomingSource: "monobank" | "apple_pay";
    targetTimestampMs: number;
    amount: number;
    currency: string;
    originalAmount?: number | null;
    originalCurrency?: string | null;
    type: string;
    merchantForCompatibility: (
      row: SyncCandidateRow
    ) => MerchantCompatibilityInput;
    windowMs?: number;
    zeroOverlapWindowMs?: number;
  }
): SyncCandidateRow[] {
  const windowMs = options.windowMs ?? APPLE_PAY_MONOBANK_SYNC_WINDOW_MS;
  const zeroOverlapWindowMs =
    options.zeroOverlapWindowMs ?? ZERO_OVERLAP_SYNC_WINDOW_MS;

  const ranked: Array<{
    row: SyncCandidateRow;
    score: number;
    timeDiffMs: number;
  }> = [];

  for (const row of rows) {
    if (row.deleted_at != null) continue;
    if (isCandidateAlreadySynced(row, options.incomingSource)) continue;

    const amountMatch = evaluateAmountSyncMatch(row, {
      amount: options.amount,
      currency: options.currency,
      originalAmount: options.originalAmount,
      originalCurrency: options.originalCurrency,
      type: options.type,
    });
    if (!amountMatch.matched) continue;

    const rowTimeMs = new Date(row.created_at).getTime();
    if (!Number.isFinite(rowTimeMs)) continue;
    const timeDiffMs = Math.abs(rowTimeMs - options.targetTimestampMs);
    if (timeDiffMs > windowMs) continue;

    const compat = evaluateMerchantCompatibility(
      options.merchantForCompatibility(row)
    );
    if (!compat.compatible) continue;
    if (amountMatch.requiresMerchantOverlap && !compat.exactOrTokenMatch) {
      continue;
    }
    if (!compat.exactOrTokenMatch && timeDiffMs > zeroOverlapWindowMs) {
      continue;
    }

    ranked.push({
      row,
      score: compat.exactOrTokenMatch ? 1 : 0,
      timeDiffMs,
    });
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.timeDiffMs !== b.timeDiffMs) return a.timeDiffMs - b.timeDiffMs;
    return b.row.id - a.row.id;
  });

  return ranked.map((entry) => entry.row);
}

async function hasExistingRoundupChild(
  supabaseAdmin: SupabaseClient,
  parentTxId: number
): Promise<boolean> {
  try {
    if (!hasSelectMethod(supabaseAdmin, "transactions")) return false;

    const { data, error } = await supabaseAdmin
      .from("transactions")
      .select("id")
      .eq("parent_transaction_id", parentTxId)
      .eq("type", "transfer")
      .is("deleted_at", null)
      .limit(1);

    if (error) {
      console.warn(
        "[ApplePay-Monobank Sync] Roundup child lookup error (skipping roundup conservatively):",
        error
      );
      return true;
    }

    return Array.isArray(data) && data.length > 0;
  } catch (err) {
    console.warn("[ApplePay-Monobank Sync] Roundup lookup exception:", err);
    return false;
  }
}

const SYNC_SELECT_COLUMNS =
  "id, amount, currency, original_amount, original_currency, merchant_raw, category_name, source, type, external_id, tags, metadata, created_at, deleted_at";

/**
 * Коли Apple Pay (POST /api/classify) приходить ПІСЛЯ вебхуку Monobank:
 * знаходить непарну транзакцію source="monobank" і зливає їх без дублікату.
 */
export async function reconcileApplePayWithMonobank(
  supabaseAdmin: SupabaseClient,
  params: ApplePayReconcileParams
): Promise<ReconcileApplePayResult> {
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const windowStartIso = new Date(
    nowMs - APPLE_PAY_MONOBANK_SYNC_WINDOW_MS
  ).toISOString();
  const windowEndIso = new Date(
    nowMs + APPLE_PAY_MONOBANK_SYNC_WINDOW_MS
  ).toISOString();

  try {
    if (!hasSelectMethod(supabaseAdmin, "transactions")) {
      return { matched: false };
    }

    const { data: candidates, error } = await supabaseAdmin
      .from("transactions")
      .select(SYNC_SELECT_COLUMNS)
      .eq("source", "monobank")
      .eq("type", params.type)
      .is("deleted_at", null)
      .gte("created_at", windowStartIso)
      .lte("created_at", windowEndIso)
      .order("created_at", { ascending: false })
      .limit(15);

    if (error) {
      console.warn(
        "[ApplePay-Monobank Sync] Classify candidate select error:",
        error
      );
      return { matched: false };
    }

    if (!Array.isArray(candidates) || candidates.length === 0) {
      return { matched: false };
    }

    const ranked = selectSyncCandidates(candidates as SyncCandidateRow[], {
      incomingSource: "apple_pay",
      targetTimestampMs: nowMs,
      amount: params.amount,
      currency: params.currency,
      type: params.type,
      merchantForCompatibility: (row) => {
        const meta = asMetadataObject(row.metadata);
        return {
          monoRawMerchant:
            typeof meta.mono_merchant_raw === "string" && meta.mono_merchant_raw
              ? meta.mono_merchant_raw
              : row.merchant_raw,
          monoDisplayMerchant: row.merchant_raw,
          monoMcc: typeof meta.mono_mcc === "number" ? meta.mono_mcc : null,
          monoClassificationSource: meta.classification_source,
          appleRawMerchant: params.rawMerchant,
          appleCleanTitle: params.cleanTitle,
          appleClassificationSource: params.classificationSource,
          type: params.type,
        };
      },
    });

    for (const candidate of ranked) {
      const existingMeta = asMetadataObject(candidate.metadata);
      const monoMatchedRule =
        existingMeta.classification_source === "rule_engine";
      const appleHasClassified = params.classificationSource !== "fallback";

      const nextMerchant =
        !monoMatchedRule && appleHasClassified
          ? params.cleanTitle || params.cleaned || candidate.merchant_raw
          : candidate.merchant_raw;

      const nextCategory =
        !monoMatchedRule &&
        appleHasClassified &&
        params.categoryName &&
        params.categoryName !== "Інше"
          ? params.categoryName
          : candidate.category_name;

      const effectiveClassificationSource = monoMatchedRule
        ? "rule_engine"
        : appleHasClassified
          ? params.classificationSource
          : typeof existingMeta.classification_source === "string"
            ? existingMeta.classification_source
            : params.classificationSource;

      const nextMeta: Record<string, unknown> = {
        ...existingMeta,
        raw_merchant: params.rawMerchant,
        mono_merchant_raw:
          typeof existingMeta.mono_merchant_raw === "string" &&
          existingMeta.mono_merchant_raw
            ? existingMeta.mono_merchant_raw
            : candidate.merchant_raw,
        classification_source: effectiveClassificationSource,
        apple_pay_synced: true,
        apple_pay_synced_at: nowIso,
        synced_sources: mergeSyncedSources(existingMeta.synced_sources, [
          "monobank",
          "apple_pay",
        ]),
      };

      const { data: updated, error: updateErr } = await supabaseAdmin
        .from("transactions")
        .update({
          merchant_raw: nextMerchant,
          category_name: nextCategory,
          metadata: nextMeta,
        })
        .eq("id", candidate.id)
        .eq("source", "monobank")
        .is("deleted_at", null)
        .or(
          "metadata.is.null,metadata->>apple_pay_synced.is.null,metadata->>apple_pay_synced.neq.true"
        )
        .select()
        .maybeSingle();

      if (updateErr) {
        console.warn(
          "[ApplePay-Monobank Sync] Conditional Monobank row update error:",
          updateErr
        );
        continue;
      }

      if (updated) {
        const alreadyHasRoundup = await hasExistingRoundupChild(
          supabaseAdmin,
          candidate.id
        );
        return {
          matched: true,
          transaction: updated as SyncCandidateRow,
          alreadyHasRoundup,
          previousState: {
            merchant_raw: candidate.merchant_raw,
            category_name: candidate.category_name,
            metadata: candidate.metadata ?? null,
          },
        };
      }
    }
  } catch (err) {
    console.warn(
      "[ApplePay-Monobank Sync] Classify pre-check failed open:",
      err
    );
  }

  return { matched: false };
}

/**
 * Захист від race condition після INSERT у /api/classify:
 * 1) перевіряє, чи insertedTx ще не був забраний вебхуком Monobank;
 * 2) атомарно видаляє insertedTx і у разі 0 видалених рядків відкочує apple_pay_synced,
 *    унеможливлюючи захоплення чужої другої покупки.
 */
export async function reconcilePostInsertRaceWithMonobank(
  supabaseAdmin: SupabaseClient,
  insertedTx: SyncCandidateRow,
  params: ApplePayReconcileParams
): Promise<ReconcileApplePayResult> {
  try {
    if (!hasSelectMethod(supabaseAdmin, "transactions")) {
      return { matched: false };
    }

    // 1. Якщо Monobank webhook вже забрав insertedTx — нічого не чіпаємо
    const { data: freshRow } = await supabaseAdmin
      .from("transactions")
      .select("id, source, external_id")
      .eq("id", insertedTx.id)
      .maybeSingle();

    if (
      freshRow &&
      (freshRow.external_id != null || freshRow.source !== "apple_pay")
    ) {
      return { matched: false };
    }

    const insertedTimeMs = new Date(insertedTx.created_at).getTime();
    const targetMs = Number.isFinite(insertedTimeMs)
      ? insertedTimeMs
      : (params.nowMs ?? Date.now());

    const result = await reconcileApplePayWithMonobank(supabaseAdmin, {
      ...params,
      nowMs: targetMs,
    });

    if (
      !result.matched ||
      !result.transaction ||
      result.transaction.id === insertedTx.id
    ) {
      return { matched: false };
    }

    // 2. Атомарне видалення сироти лише якщо вона досі незайнята (external_id IS NULL)
    const { data: deletedRow, error: delErr } = await supabaseAdmin
      .from("transactions")
      .delete()
      .eq("id", insertedTx.id)
      .eq("source", "apple_pay")
      .is("external_id", null)
      .select("id")
      .maybeSingle();

    if (delErr || !deletedRow) {
      console.warn(
        "[ApplePay-Monobank Sync] Race row already claimed or delete failed; rolling back Monobank sync mark:",
        delErr
      );
      if (result.previousState) {
        await supabaseAdmin
          .from("transactions")
          .update({
            merchant_raw: result.previousState.merchant_raw,
            category_name: result.previousState.category_name,
            metadata: result.previousState.metadata,
          })
          .eq("id", result.transaction.id);
      }
      return { matched: false };
    }

    return result;
  } catch (err) {
    console.warn("[ApplePay-Monobank Sync] Post-insert race check error:", err);
    return { matched: false };
  }
}

/**
 * Коли вебхук Monobank приходить ПІСЛЯ Apple Pay (POST /api/classify):
 * перевіряє ідемпотентність за external_id, шукає непарну apple_pay-транзакцію
 * та прив'язує до неї mono_<id> замість створення дубліката.
 */
export async function reconcileMonobankWithApplePay(
  supabaseAdmin: SupabaseClient,
  params: MonobankReconcileParams
): Promise<ReconcileMonobankResult> {
  try {
    if (!hasSelectMethod(supabaseAdmin, "transactions")) {
      return { matched: false, alreadyExists: false };
    }

    // 1. Ідемпотентність вебхуку Monobank
    const { data: existingExternal } = await supabaseAdmin
      .from("transactions")
      .select("id")
      .eq("external_id", params.externalId)
      .maybeSingle();

    if (existingExternal) {
      return { matched: true, alreadyExists: true };
    }

    // 2. Пошук непарної Apple Pay операції
    const itemTimeMs = new Date(params.itemTimeIso).getTime();
    if (!Number.isFinite(itemTimeMs)) {
      return { matched: false, alreadyExists: false };
    }

    const windowStartIso = new Date(
      itemTimeMs - APPLE_PAY_MONOBANK_SYNC_WINDOW_MS
    ).toISOString();
    const windowEndIso = new Date(
      itemTimeMs + APPLE_PAY_MONOBANK_SYNC_WINDOW_MS
    ).toISOString();

    const { data: candidates, error: fetchErr } = await supabaseAdmin
      .from("transactions")
      .select(SYNC_SELECT_COLUMNS)
      .eq("source", "apple_pay")
      .eq("type", params.type)
      .is("external_id", null)
      .is("deleted_at", null)
      .gte("created_at", windowStartIso)
      .lte("created_at", windowEndIso)
      .order("created_at", { ascending: false })
      .limit(15);

    if (fetchErr) {
      console.warn(
        "[ApplePay-Monobank Sync] Webhook candidate select error:",
        fetchErr
      );
      return { matched: false, alreadyExists: false };
    }

    if (!Array.isArray(candidates) || candidates.length === 0) {
      return { matched: false, alreadyExists: false };
    }

    const monoClassSource = params.ruleMatched
      ? "rule_engine"
      : params.fastMatched
        ? "fast_heuristics"
        : "mcc_fallback";

    const ranked = selectSyncCandidates(candidates as SyncCandidateRow[], {
      incomingSource: "monobank",
      targetTimestampMs: itemTimeMs,
      amount: params.amountUah,
      currency: "UAH",
      originalAmount: params.originalAmount,
      originalCurrency: params.originalCurrency,
      type: params.type,
      merchantForCompatibility: (row) => {
        const meta = asMetadataObject(row.metadata);
        return {
          monoRawMerchant: params.rawMerchantName,
          monoDisplayMerchant: params.merchantName,
          monoMcc: params.mcc ?? null,
          monoClassificationSource: monoClassSource,
          appleRawMerchant: String(meta.raw_merchant || row.merchant_raw || ""),
          appleCleanTitle: row.merchant_raw,
          appleClassificationSource: meta.classification_source,
          type: params.type,
        };
      },
    });

    for (const candidate of ranked) {
      const existingMeta = asMetadataObject(candidate.metadata);

      const nextMerchant =
        params.ruleMatched ||
        (existingMeta.classification_source === "fallback" &&
          params.fastMatched)
          ? params.merchantName
          : candidate.merchant_raw;

      const nextCategory = params.ruleMatched
        ? params.categoryName
        : candidate.category_name && candidate.category_name !== "Інше"
          ? candidate.category_name
          : params.categoryName;

      const currencyConvertedToUah = candidate.currency !== "UAH";

      const patch: Record<string, unknown> = {
        external_id: params.externalId,
        source: "monobank",
        merchant_raw: nextMerchant,
        category_name: nextCategory,
        metadata: {
          ...existingMeta,
          mono_merchant_raw: params.rawMerchantName,
          mono_mcc: params.mcc ?? null,
          mono_time: params.itemTimeIso,
          apple_pay_synced: true,
          synced_sources: mergeSyncedSources(existingMeta.synced_sources, [
            "apple_pay",
            "monobank",
          ]),
        },
      };

      if (currencyConvertedToUah) {
        patch.amount = params.amountUah;
        patch.currency = "UAH";
        patch.original_amount =
          params.originalAmount ?? Number(candidate.amount);
        patch.original_currency = params.originalCurrency ?? candidate.currency;
      }

      const { data: updated, error: updateErr } = await supabaseAdmin
        .from("transactions")
        .update(patch)
        .eq("id", candidate.id)
        .eq("source", "apple_pay")
        .is("external_id", null)
        .is("deleted_at", null)
        .select()
        .maybeSingle();

      if (updateErr?.code === "23505") {
        return { matched: true, alreadyExists: true };
      }

      if (updateErr) {
        console.warn(
          "[ApplePay-Monobank Sync] Conditional Apple Pay row update error:",
          updateErr
        );
        continue;
      }

      if (updated) {
        return {
          matched: true,
          alreadyExists: false,
          currencyConvertedToUah,
          transaction: updated as SyncCandidateRow,
        };
      }
    }
  } catch (err) {
    console.warn(
      "[ApplePay-Monobank Sync] Webhook pre-check failed open:",
      err
    );
  }

  return { matched: false, alreadyExists: false };
}

/**
 * Симетричний захист від race condition (інтерлівінг A1 < B1 < A2 < A3 < B2):
 * після того, як Monobank вставив новий запис insertedMonoId, перевіряє, чи паралельно
 * не з'явився незайнятий apple_pay-дублікат, переносить його округлення та прибирає дубль.
 */
export async function reconcilePostUpsertMonobankWithApplePay(
  supabaseAdmin: SupabaseClient,
  insertedMonoId: number,
  params: MonobankReconcileParams
): Promise<boolean> {
  try {
    if (!hasSelectMethod(supabaseAdmin, "transactions")) {
      return false;
    }

    const { data: monoRow } = await supabaseAdmin
      .from("transactions")
      .select(SYNC_SELECT_COLUMNS)
      .eq("id", insertedMonoId)
      .maybeSingle();

    if (
      !monoRow ||
      isCandidateAlreadySynced(monoRow as SyncCandidateRow, "apple_pay")
    ) {
      return false;
    }

    const itemTimeMs = new Date(params.itemTimeIso).getTime();
    if (!Number.isFinite(itemTimeMs)) return false;

    const windowStartIso = new Date(
      itemTimeMs - APPLE_PAY_MONOBANK_SYNC_WINDOW_MS
    ).toISOString();
    const windowEndIso = new Date(
      itemTimeMs + APPLE_PAY_MONOBANK_SYNC_WINDOW_MS
    ).toISOString();

    const { data: candidates } = await supabaseAdmin
      .from("transactions")
      .select(SYNC_SELECT_COLUMNS)
      .eq("source", "apple_pay")
      .eq("type", params.type)
      .is("external_id", null)
      .is("deleted_at", null)
      .gte("created_at", windowStartIso)
      .lte("created_at", windowEndIso)
      .order("created_at", { ascending: false })
      .limit(10);

    if (!Array.isArray(candidates) || candidates.length === 0) {
      return false;
    }

    const monoClassSource = params.ruleMatched
      ? "rule_engine"
      : params.fastMatched
        ? "fast_heuristics"
        : "mcc_fallback";

    const ranked = selectSyncCandidates(candidates as SyncCandidateRow[], {
      incomingSource: "monobank",
      targetTimestampMs: itemTimeMs,
      amount: params.amountUah,
      currency: "UAH",
      originalAmount: params.originalAmount,
      originalCurrency: params.originalCurrency,
      type: params.type,
      merchantForCompatibility: (row) => {
        const meta = asMetadataObject(row.metadata);
        return {
          monoRawMerchant: params.rawMerchantName,
          monoDisplayMerchant: params.merchantName,
          monoMcc: params.mcc ?? null,
          monoClassificationSource: monoClassSource,
          appleRawMerchant: String(meta.raw_merchant || row.merchant_raw || ""),
          appleCleanTitle: row.merchant_raw,
          appleClassificationSource: meta.classification_source,
          type: params.type,
        };
      },
    });

    for (const orphanApple of ranked) {
      const appleMeta = asMetadataObject(orphanApple.metadata);
      // 1. Спершу переносимо можливе дочірнє округлення до видалення, щоб ON DELETE CASCADE не знищив його
      await supabaseAdmin
        .from("transactions")
        .update({ parent_transaction_id: insertedMonoId })
        .eq("parent_transaction_id", orphanApple.id);

      const { data: deletedRow, error: delErr } = await supabaseAdmin
        .from("transactions")
        .delete()
        .eq("id", orphanApple.id)
        .eq("source", "apple_pay")
        .is("external_id", null)
        .select("id")
        .maybeSingle();

      if (delErr || !deletedRow) {
        await supabaseAdmin
          .from("transactions")
          .update({ parent_transaction_id: orphanApple.id })
          .eq("parent_transaction_id", insertedMonoId);
        continue;
      }

      const monoMeta = asMetadataObject((monoRow as SyncCandidateRow).metadata);
      const nextMerchant = params.ruleMatched
        ? params.merchantName
        : orphanApple.merchant_raw || params.merchantName;
      const nextCategory = params.ruleMatched
        ? params.categoryName
        : orphanApple.category_name && orphanApple.category_name !== "Інше"
          ? orphanApple.category_name
          : params.categoryName;

      await supabaseAdmin
        .from("transactions")
        .update({
          merchant_raw: nextMerchant,
          category_name: nextCategory,
          metadata: {
            ...monoMeta,
            ...appleMeta,
            mono_merchant_raw: params.rawMerchantName,
            mono_mcc: params.mcc ?? null,
            apple_pay_synced: true,
            synced_sources: mergeSyncedSources(monoMeta.synced_sources, [
              "monobank",
              "apple_pay",
            ]),
          },
        })
        .eq("id", insertedMonoId);

      return true;
    }
  } catch (err) {
    console.warn("[ApplePay-Monobank Sync] Post-upsert race check error:", err);
  }

  return false;
}
