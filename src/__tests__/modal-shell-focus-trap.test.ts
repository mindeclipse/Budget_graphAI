import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  getFocusableElements,
  splitContainerAndScrimClasses,
} from "@/components/ui/ModalShell";

describe("ModalShell Focus Trap & Architecture", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("getFocusableElements фільтрує приховані та aria-hidden елементи", () => {
    const visibleBtn = {
      getAttribute: () => null,
      closest: () => null,
      _display: "inline-flex",
      _visibility: "visible",
    };
    const hiddenBtn = {
      getAttribute: () => null,
      closest: () => null,
      _display: "none",
      _visibility: "visible",
    };
    const ariaHiddenBtn = {
      getAttribute: (name: string) => (name === "aria-hidden" ? "true" : null),
      closest: () => null,
      _display: "inline-flex",
      _visibility: "visible",
    };
    const invisibleBtn = {
      getAttribute: () => null,
      closest: () => null,
      _display: "block",
      _visibility: "hidden",
    };

    vi.stubGlobal("window", {
      getComputedStyle: (el: { _display: string; _visibility: string }) => ({
        display: el._display,
        visibility: el._visibility,
      }),
    });

    const fakeContainer = {
      querySelectorAll: () => [
        visibleBtn,
        hiddenBtn,
        ariaHiddenBtn,
        invisibleBtn,
      ],
    } as unknown as HTMLElement;

    const result = getFocusableElements(fakeContainer);
    expect(result).toHaveLength(1);
    expect(result[0]).toBe(visibleBtn);
  });

  it("усі модальні вікна та drawer-и використовують ModalShell (відсутні ad-hoc fixed inset-0 z-50)", () => {
    const componentsDir = path.resolve(import.meta.dirname, "../components");
    const offenders: string[] = [];

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(fullPath);
        } else if (entry.name.endsWith(".tsx")) {
          const rel = path.relative(componentsDir, fullPath);
          if (rel === path.join("ui", "ModalShell.tsx")) continue;
          const content = fs.readFileSync(fullPath, "utf-8");
          if (/<div[^>]*className=["'][^"']*fixed inset-0 z-50/.test(content)) {
            offenders.push(rel);
          }
        }
      }
    };

    walk(componentsDir);
    expect(offenders).toEqual([]);
  });

  it("splitContainerAndScrimClasses виносить scrim на окремий шар і прибирає full-screen blur на мобільному", () => {
    const { layoutClassName, scrimClassName } = splitContainerAndScrimClasses(
      "fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    );

    expect(layoutClassName).toContain("fixed inset-0 z-50");
    expect(layoutClassName).not.toContain("bg-black");
    expect(layoutClassName).not.toContain("backdrop-blur");

    expect(scrimClassName).toContain("bg-black/75");
    expect(scrimClassName).not.toMatch(/(^|\s)backdrop-blur-/);
    expect(scrimClassName).toContain("sm:backdrop-blur-");
  });
});
