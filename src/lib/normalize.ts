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
