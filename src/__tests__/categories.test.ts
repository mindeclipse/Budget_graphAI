import { describe, it, expect } from "vitest";
import {
  CATEGORIES,
  CATEGORY_SLUGS,
  CATEGORY_BY_SLUG,
  CATEGORY_ICONS,
  CATEGORY_COLORS,
  LEGACY_CATEGORIES_V1,
} from "@/constants/categories";
import { CATEGORY_EMOJIS } from "@/lib/bot/formatters/emojis";

describe("Categories Registry & Metadata Integrity", () => {
  it("містить категорію 'Улюбленці' у канонічному списку CATEGORIES", () => {
    expect(CATEGORIES).toContain("Улюбленці");
    expect(CATEGORIES.indexOf("Улюбленці")).toBe(
      CATEGORIES.indexOf("Покупки") + 1
    );
  });

  it("забезпечує наявність іконки, валідного hex-кольору, емодзі та унікального ASCII-слагу для кожної категорії", () => {
    const seenSlugs = new Set<string>();

    for (const cat of CATEGORIES) {
      expect(CATEGORY_ICONS[cat]).toBeDefined();
      expect(CATEGORY_COLORS[cat]).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(CATEGORY_EMOJIS[cat]).toBeDefined();

      const slug = CATEGORY_SLUGS[cat];
      expect(slug).toMatch(/^[a-z0-9_-]{1,16}$/);
      expect(seenSlugs.has(slug)).toBe(false);
      seenSlugs.add(slug);

      expect(CATEGORY_BY_SLUG.get(slug)).toBe(cat);

      const callbackData = `tg_setcat:999999999:${slug}`;
      expect(Buffer.byteLength(callbackData, "utf8")).toBeLessThanOrEqual(64);
    }

    expect(CATEGORY_EMOJIS["Улюбленці"]).toBe("🐾");
  });

  it("підтримує аліаси сумісності ('Зоотовари', 'Тварини') для іконок, кольорів та емодзі", () => {
    for (const alias of ["Зоотовари", "Тварини"]) {
      expect(CATEGORY_ICONS[alias]).toBe(CATEGORY_ICONS["Улюбленці"]);
      expect(CATEGORY_COLORS[alias]).toBe(CATEGORY_COLORS["Улюбленці"]);
      expect(CATEGORY_EMOJIS[alias]).toBe("🐾");
    }
  });

  it("зберігає заморожений кортеж LEGACY_CATEGORIES_V1 для зворотної сумісності індексів Telegram", () => {
    expect(LEGACY_CATEGORIES_V1).toHaveLength(16);
    expect(LEGACY_CATEGORIES_V1[3]).toBe("Транспорт");
    expect(LEGACY_CATEGORIES_V1[13]).toBe("Інвестиції");
    expect(LEGACY_CATEGORIES_V1[14]).toBe("Зарплата/ФОП");
    expect(LEGACY_CATEGORIES_V1[15]).toBe("Інше");
  });
});
