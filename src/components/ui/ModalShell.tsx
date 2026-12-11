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

let openModalCount = 0;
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
  transitionPreset = "none",
}: ModalShellProps) {
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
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
    }, 220);
    return () => window.clearTimeout(timer);
  }, [isClosing]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;

    if (openModalCount === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    openModalCount += 1;

    // Переводимо фокус усередину діалогу без стрибка прокрутки на iOS/desktop
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }

    const handleKeyDown = (e: KeyboardEvent) => {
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
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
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

  const content = (
    <div
      className={`${containerClassName}${isSheetAnimated ? "modal-sheet-backdrop" : ""}`}
      data-closing={isClosing ? "true" : undefined}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      <div
        className="fixed inset-0"
        aria-hidden="true"
        onClick={isClosing ? undefined : onClose}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        style={panelStyle}
        data-closing={isClosing ? "true" : undefined}
        className={`${panelClassName}${isSheetAnimated ? "modal-sheet-panel" : ""} focus:outline-none`}
      >
        {children}
      </div>
    </div>
  );

  return usePortal ? createPortal(content, document.body) : content;
}
