// Очищення мерчантів від банківського сміття (захищено від ReDoS)
export function cleanMerchantRaw(raw: string): string {
  if (!raw) return "";

  // Обмежуємо довжину вхідного рядка та спершу схлопуємо пробіли (усуває O(N²) ReDoS на \s+\d+\b)
  const bounded = raw.slice(0, 1000).replace(/\s+/g, " ").trim();

  return (
    bounded
      // Прибираємо номери терміналів і кас (#376, №12 тощо)
      .replace(/[#№] ?\d+/gi, "")
      // Прибираємо типові міські мітки, які додають банки
      .replace(
        /(?:^|[^\p{L}\p{N}])(LVIV|ЛЬВІВ|KYIV|КИЇВ|DNIPRO|ДНІПРО|ODESA|ОДЕСА)(?=[^\p{L}\p{N}]|$)/giu,
        ""
      )
      // Прибираємо маски карток і технічні таймстемпи (4*01, 20:36 тощо)
      .replace(/\b\d\*\d{2}\b/g, "")
      .replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, "")
      // Прибираємо окремо стоячі цифри (номери будинків/точок, як у "Dk Shevchenka 8")
      // Пробіли вже схлопнуті, тому одиночний пробіл гарантує лінійний час O(N)
      .replace(/ \d+\b/g, "")
      // Прибираємо технічні приписки (ФОП, ТОВ тощо)
      .replace(/(?:^|[^\p{L}\p{N}])(FOP|ФОП|TOV|ТОВ)(?=[^\p{L}\p{N}]|$)/giu, "")
      // Схлопуємо подвійні пробіли та підчищаємо краї
      .replace(/\s+/g, " ")
      .trim()
  );
}

/**
 * Очищує та парсить числові значення з підтримкою українського (1 234,56),
 * європейського (1.234,56) та англомовного (1,234.56) форматів і символів валют.
 */
export function parseFlexibleNumber(val?: string | number | null): number {
  if (val == null) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;

  let clean = String(val).replace(/[\s\u00A0₴$€£]/g, "");
  if (!clean) return 0;

  const hasComma = clean.includes(",");
  const hasDot = clean.includes(".");

  if (hasComma && hasDot) {
    // Останній роздільник є десятковим: "1,234.56" -> "1234.56", "1.234,56" -> "1234.56"
    if (clean.lastIndexOf(".") > clean.lastIndexOf(",")) {
      clean = clean.replace(/,/g, "");
    } else {
      clean = clean.replace(/\./g, "").replace(",", ".");
    }
  } else if (hasComma) {
    const parts = clean.split(",");
    if (parts.length > 2) {
      // Кілька ком — роздільники тисяч ("1,234,567")
      clean = clean.replace(/,/g, "");
    } else {
      clean = clean.replace(",", ".");
    }
  }

  const num = parseFloat(clean);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Згортає латинські діакритичні знаки та лігатури (наприклад, "Döner" -> "Doner",
 * "Kebapçı" -> "Kebapci", "København" -> "Kobenhavn", "Cœur" -> "Coeur"),
 * зберігаючи кириличні літери з діакритикою ("й", "ї", "ё") незмінними.
 */
export function foldLatinDiacritics(value: string): string {
  if (!value) return "";
  return value
    .replace(/ß/g, "ss")
    .replace(/ẞ/g, "SS")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .replace(/ı/g, "i")
    .replace(/ø/g, "o")
    .replace(/Ø/g, "O")
    .replace(/[đð]/g, "d")
    .replace(/[ĐÐ]/g, "D")
    .replace(/æ/g, "ae")
    .replace(/Æ/g, "AE")
    .replace(/œ/g, "oe")
    .replace(/Œ/g, "OE")
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{Mn}+/gu, "$1")
    .normalize("NFC");
}

export interface MerchantRuleCandidate {
  pattern?: string | null;
  clean_merchant?: string | null;
  normalized_name?: string | null;
  category_name?: string | null;
}

function collapseSpaces(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

/**
 * Шукає найкраще правило з merchant_rules з урахуванням латинської діакритики,
 * нормалізованих пробілів і детермінованого сортування (довжина -> точний збіг -> алфавіт).
 */
export function matchMerchantRule<T extends MerchantRuleCandidate>(
  rules: T[] | null | undefined,
  rawMerchant: string,
  cleanedMerchant?: string
): T | undefined {
  if (!rules || rules.length === 0) return undefined;

  const lowerRaw = collapseSpaces(rawMerchant || "").toLowerCase();
  const lowerCleaned = collapseSpaces(cleanedMerchant || "").toLowerCase();
  if (!lowerRaw && !lowerCleaned) return undefined;

  const foldedRaw = foldLatinDiacritics(lowerRaw);
  const foldedCleaned = foldLatinDiacritics(lowerCleaned);

  const matchedEntries: Array<{
    rule: T;
    normPattern: string;
    isExact: boolean;
  }> = [];

  for (const rule of rules) {
    const normPattern = collapseSpaces(rule.pattern || "").toLowerCase();
    if (!normPattern) continue;
    const foldedPattern = foldLatinDiacritics(normPattern);

    const matches =
      lowerRaw.includes(normPattern) ||
      (lowerCleaned.length > 0 && lowerCleaned.includes(normPattern)) ||
      foldedRaw.includes(foldedPattern) ||
      (foldedCleaned.length > 0 && foldedCleaned.includes(foldedPattern));

    if (!matches) continue;

    const isExact =
      lowerRaw === normPattern ||
      (lowerCleaned.length > 0 && lowerCleaned === normPattern) ||
      foldedRaw === foldedPattern ||
      (foldedCleaned.length > 0 && foldedCleaned === foldedPattern);

    matchedEntries.push({ rule, normPattern, isExact });
  }

  if (matchedEntries.length === 0) return undefined;

  matchedEntries.sort((a, b) => {
    const lenDiff = b.normPattern.length - a.normPattern.length;
    if (lenDiff !== 0) return lenDiff;
    if (a.isExact !== b.isExact) return a.isExact ? -1 : 1;
    return a.normPattern.localeCompare(b.normPattern);
  });

  return matchedEntries[0].rule;
}
