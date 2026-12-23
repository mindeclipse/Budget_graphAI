import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

describe("Database Migrations Integrity Linter", () => {
  const migrationsDir = path.resolve(
    import.meta.dirname,
    "../../supabase/migrations"
  );

  it("директорія міграцій існує та містить sql-файли", () => {
    expect(fs.existsSync(migrationsDir)).toBe(true);
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"));
    expect(files.length).toBeGreaterThanOrEqual(1);
  });

  it("усі міграції мають унікальний 14-значний timestamp-префікс без колізій і правильний порядок", () => {
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    const seenPrefixes = new Set<string>();
    for (const file of files) {
      expect(file).toMatch(/^\d{14}_[a-z0-9_]+\.sql$/);
      const prefix = file.slice(0, 14);
      expect(seenPrefixes.has(prefix)).toBe(false);
      seenPrefixes.add(prefix);
    }

    const secPerfIdx = files.findIndex((f) =>
      f.includes("security_and_performance")
    );
    const fullUniqueIdx = files.findIndex((f) =>
      f.includes("external_id_unique_and_revoked_sessions")
    );
    expect(secPerfIdx).toBeGreaterThanOrEqual(0);
    expect(fullUniqueIdx).toBeGreaterThan(secPerfIdx);
  });

  it("перевіряє ідемпотентність та закриття блоків у всіх SQL міграціях", () => {
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"));

    for (const file of files) {
      const fullPath = path.join(migrationsDir, file);
      const content = fs.readFileSync(fullPath, "utf-8");

      expect(content.trim().length).toBeGreaterThan(0);

      // Якщо є створення таблиці - має бути IF NOT EXISTS
      if (content.includes("CREATE TABLE")) {
        expect(content).toContain("IF NOT EXISTS");
      }

      // Якщо є CREATE POLICY - перед ним має бути DROP POLICY IF EXISTS
      if (/CREATE\s+POLICY\s+/i.test(content)) {
        expect(content).toMatch(/DROP\s+POLICY\s+IF\s+EXISTS/i);
      }

      // Якщо є блок DO $$, він має закриватися END $$;
      const doCount = (content.match(/\bDO\s+\$\$/gi) || []).length;
      const endCount = (content.match(/\bEND\s+\$\$;/gi) || []).length;
      expect(doCount).toBe(endCount);

      // Якщо є нові таблиці в міграції 20260909010000_financial_expansion, має бути ввімкнено RLS
      if (file.includes("financial_expansion")) {
        expect(content).toContain("ENABLE ROW LEVEL SECURITY");
      }
    }
  });
});
