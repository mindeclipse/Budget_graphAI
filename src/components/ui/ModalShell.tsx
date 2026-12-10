"use client";

import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

interface ModalShellProps {
  isOpen: boolean;
  onClose: () => void;
  ariaLabel: string;
  children: React.ReactNode;
  containerClassName?: string;
  panelClassName?: string;
  usePortal?: boolean;
}

/**
 * Єдина доступна оболонка модальних вікон (WCAG 2.1 AA):
 * - role="dialog", aria-modal="true", aria-label
 * - закриття по Escape та кліку по підкладці
 * - блокування прокрутки body та відновлення фокусу після закриття
 */
export function ModalShell({
  isOpen,
  onClose,
  ariaLabel,
  children,
  containerClassName = "fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm",
  panelClassName = "relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl",
  usePortal = true,
}: ModalShellProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    // Переводимо фокус усередину діалогу
    panelRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevOverflow;
      previousFocusRef.current?.focus?.();
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === "undefined") {
    return null;
  }

  const content = (
    <div
      className={containerClassName}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      <div className="fixed inset-0" aria-hidden="true" onClick={onClose} />
      <div ref={panelRef} tabIndex={-1} className={panelClassName}>
        {children}
      </div>
    </div>
  );

  return usePortal ? createPortal(content, document.body) : content;
}
