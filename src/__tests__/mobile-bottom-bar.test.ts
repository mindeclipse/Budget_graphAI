import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const triggerHapticMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/haptics", () => ({
  triggerHaptic: triggerHapticMock,
}));

import {
  MobileBottomBar,
  MobileBottomBarProps,
} from "@/components/dashboard/MobileBottomBar";

interface ButtonPropsLike {
  type?: string;
  "aria-label"?: string;
  "aria-current"?: string;
  onClick?: () => void;
  children?: React.ReactNode;
}

function collectButtonElements(
  node: React.ReactNode
): React.ReactElement<ButtonPropsLike>[] {
  const result: React.ReactElement<ButtonPropsLike>[] = [];

  const visit = (current: React.ReactNode): void => {
    if (Array.isArray(current)) {
      current.forEach(visit);
      return;
    }
    if (!React.isValidElement(current)) return;

    if (current.type === "button") {
      result.push(current as React.ReactElement<ButtonPropsLike>);
    }

    const props = current.props as { children?: React.ReactNode } | undefined;
    if (props?.children !== undefined) {
      visit(props.children);
    }
  };

  visit(node);
  return result;
}

describe("MobileBottomBar Component (Production Implementation)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makeProps = (
    overrides: Partial<MobileBottomBarProps> = {}
  ): MobileBottomBarProps => ({
    activeTab: "overview",
    onTabChange: vi.fn(),
    onAddExpense: vi.fn(),
    onOpenAi: vi.fn(),
    ...overrides,
  });

  it("рендерить мобільну навігацію лише для мобільних екранів із safe-area-inset-bottom", () => {
    const html = renderToStaticMarkup(
      React.createElement(MobileBottomBar, makeProps())
    );

    expect(html).toContain('aria-label="Мобільна навігація"');
    expect(html).toContain("md:hidden");
    expect(html).toContain("env(safe-area-inset-bottom)");
    expect(html).toContain('aria-label="Швидко додати витрату"');
    expect(html).toContain("Аналітика");
    expect(html).toContain("Історія");
    expect(html).toContain("Капітал");
    expect(html).toContain('aria-label="AI Фінансовий Коуч"');
    expect(html).toContain("AI Коуч");
  });

  it("коректно виставляє aria-current='page' тільки для активної вкладки", () => {
    const overviewTree = MobileBottomBar(makeProps({ activeTab: "overview" }));
    const overviewButtons = collectButtonElements(overviewTree);
    expect(overviewButtons).toHaveLength(5);
    expect(overviewButtons[0].props["aria-current"]).toBe("page");
    expect(overviewButtons[1].props["aria-current"]).toBeUndefined();
    expect(overviewButtons[3].props["aria-current"]).toBeUndefined();

    const historyHtml = renderToStaticMarkup(
      React.createElement(MobileBottomBar, makeProps({ activeTab: "history" }))
    );
    const historyMatches = historyHtml.match(/aria-current="page"/g) || [];
    expect(historyMatches).toHaveLength(1);

    const wealthTree = MobileBottomBar(makeProps({ activeTab: "wealth" }));
    const wealthButtons = collectButtonElements(wealthTree);
    expect(wealthButtons[3].props["aria-current"]).toBe("page");
  });

  it("усі 5 кнопок мають type='button' та викликають реальні обробники з хаптіком", () => {
    const props = makeProps({ activeTab: "overview" });
    const tree = MobileBottomBar(props);
    const buttons = collectButtonElements(tree);

    expect(buttons.every((b) => b.props.type === "button")).toBe(true);

    // Клік по вже активній вкладці не перемикає стан і не спамить хаптік
    buttons[0].props.onClick?.();
    expect(props.onTabChange).not.toHaveBeenCalled();
    expect(triggerHapticMock).not.toHaveBeenCalled();

    // Клік по вкладці Історія
    buttons[1].props.onClick?.();
    expect(props.onTabChange).toHaveBeenCalledWith("history");
    expect(triggerHapticMock).toHaveBeenCalledWith("selection");

    // Центральна кнопка швидкого додавання витрати (+)
    buttons[2].props.onClick?.();
    expect(props.onAddExpense).toHaveBeenCalledTimes(1);
    expect(triggerHapticMock).toHaveBeenCalledWith("medium");

    // Вкладка Капітал
    buttons[3].props.onClick?.();
    expect(props.onTabChange).toHaveBeenCalledWith("wealth");

    // Кнопка ШІ-Асистента
    buttons[4].props.onClick?.();
    expect(props.onOpenAi).toHaveBeenCalledTimes(1);
    expect(triggerHapticMock).toHaveBeenCalledWith("light");
  });
});
