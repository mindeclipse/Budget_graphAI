"use client";

import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";

const emptySubscribe = () => () => {};

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

const openModalStack: symbol[] = [];
let savedBodyOverflow: string | null = null;

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
  ).filter((el) => {
    if (el.getAttribute("aria-hidden") === "true") return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  });
}

export function splitContainerAndScrimClasses(containerClassName: string): {
  layoutClassName: string;
  scrimClassName: string;
} {
  const tokens = containerClassName.split(/\s+/).filter(Boolean);
  const layoutTokens: string[] = [];
  const scrimTokens: string[] = [];

  for (const token of tokens) {
    // Виносимо затемнення фону на окремий sibling GPU-шар, щоб уникнути
    // дорогого compositing-злиття з панеллю на iOS WebKit.
    // Повноекранний backdrop-blur на мобільному (<640px) прибираємо,
    // залишаючи легкий blur лише для десктопу.
    if (/^(?:[a-z0-9-]+:)*bg-/.test(token)) {
      scrimTokens.push(token);
    } else if (/^(?:[a-z0-9-]+:)*backdrop-blur/.test(token)) {
      if (
        token.startsWith("sm:") ||
        token.startsWith("md:") ||
        token.startsWith("lg:") ||
        token.startsWith("xl:")
      ) {
        scrimTokens.push(token);
      }
    } else if (token === "transition-opacity") {
      // Керується через .modal-scrim-layer
      continue;
    } else {
      layoutTokens.push(token);
    }
  }

  const baseScrim =
    scrimTokens.length > 0 ? scrimTokens.join(" ") : "bg-black/75";
  const hasDesktopBlur = scrimTokens.some((t) => t.includes("backdrop-blur"));

  return {
    layoutClassName: layoutTokens.join(" "),
    scrimClassName: hasDesktopBlur
      ? baseScrim
      : `${baseScrim} sm:backdrop-blur-[2px]`,
  };
}

interface ModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  ariaLabel: string;
  children: React.ReactNode;
  containerClassName?: string;
  panelClassName?: string;
  panelStyle?: React.CSSProperties;
  usePortal?: boolean;
  transitionPreset?: "none" | "sheet";
}

/**
 * Єдина доступна оболонка модальних вікон та drawer-ів (WCAG 2.1 AA):
 * - role="dialog", aria-modal="true", aria-label
 * - focus-trap (циклічна навігація Tab / Shift+Tab усередині діалогу)
 * - закриття по Escape та кліку по підкладці
 * - безпечне блокування прокрутки body (з підтримкою вкладених модалок) та відновлення фокусу
 */
export function ModalShell({
  isOpen,
  onClose,
  ariaLabel,
  children,
  containerClassName = "fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm",
  panelClassName = "relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl",
  panelStyle,
  usePortal = true,
  transitionPreset = "sheet",
}: ModalShellProps) {
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const modalIdRef = useRef<symbol | null>(null);
  if (modalIdRef.current === null) {
    modalIdRef.current = Symbol("ModalShell");
  }
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  const [isClosing, setIsClosing] = useState(false);

  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      setIsClosing(false);
    } else if (transitionPreset !== "none") {
      setIsClosing(true);
    }
  }

  useEffect(() => {
    if (!isClosing) return;
    const timer = window.setTimeout(() => {
      setIsClosing(false);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [isClosing]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;

    const modalId = modalIdRef.current!;
    previousFocusRef.current = document.activeElement as HTMLElement | null;

    if (openModalStack.length === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    if (!openModalStack.includes(modalId)) {
      openModalStack.push(modalId);
    }

    // Переводимо фокус усередину діалогу без стрибка прокрутки на iOS/desktop
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      // Обробляємо Escape / Tab лише для верхньої модалки у стеку
      if (openModalStack[openModalStack.length - 1] !== modalId) {
        return;
      }

      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key === "Tab" && panelRef.current) {
        const focusables = getFocusableElements(panelRef.current);
        if (focusables.length === 0) {
          e.preventDefault();
          panelRef.current.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (
            !active ||
            active === first ||
            active === panelRef.current ||
            !panelRef.current.contains(active)
          ) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (
            !active ||
            active === last ||
            !panelRef.current.contains(active)
          ) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      const idx = openModalStack.lastIndexOf(modalId);
      if (idx !== -1) {
        openModalStack.splice(idx, 1);
      }
      if (openModalStack.length === 0) {
        document.body.style.overflow = savedBodyOverflow ?? "";
        savedBodyOverflow = null;
      }
      previousFocusRef.current?.focus?.({ preventScroll: true });
    };
  }, [isOpen]);

  const shouldRender = isOpen || isClosing;
  if (!shouldRender || !isClient) {
    return null;
  }

  const isSheetAnimated = transitionPreset === "sheet";
  const { layoutClassName, scrimClassName } =
    splitContainerAndScrimClasses(containerClassName);

  const scrimClasses = [
    "fixed inset-0",
    scrimClassName,
    isSheetAnimated && "modal-scrim-layer",
  ]
    .filter(Boolean)
    .join(" ");

  const panelClasses = [
    panelClassName,
    isSheetAnimated && "modal-sheet-panel",
    "focus:outline-none",
  ]
    .filter(Boolean)
    .join(" ");

  const content = (
    <div
      className={layoutClassName}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      {/* Окремий sibling GPU-шар затемнення (без full-screen blur на мобільному) */}
      <div
        className={scrimClasses}
        data-closing={isClosing ? "true" : undefined}
        aria-hidden="true"
        onClick={isClosing ? undefined : onClose}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        style={panelStyle}
        data-closing={isClosing ? "true" : undefined}
        className={panelClasses}
      >
        {children}
      </div>
    </div>
  );

  return usePortal ? createPortal(content, document.body) : content;
}
