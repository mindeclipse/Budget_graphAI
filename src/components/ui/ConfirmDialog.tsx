"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
} from "react";
import { AlertTriangle, HelpCircle } from "lucide-react";
import { ModalShell } from "@/components/ui/ModalShell";
import { triggerHaptic } from "@/lib/haptics";

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "default";
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const [displayedOptions, setDisplayedOptions] =
    useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  if (options && options !== displayedOptions) {
    setDisplayedOptions(options);
  }

  const confirm = useCallback<ConfirmFn>((nextOptions) => {
    // Якщо попередній діалог ще відкритий, скасовуємо його
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }

    if (nextOptions.variant === "danger") {
      triggerHaptic("warning");
    } else {
      triggerHaptic("light");
    }

    setOptions(nextOptions);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  const handleClose = useCallback((result: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setOptions(null);
    resolve?.(result);
  }, []);

  const activeOptions = options ?? displayedOptions;
  const isDanger = activeOptions?.variant === "danger";

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <ModalShell
        isOpen={Boolean(options)}
        onClose={() => handleClose(false)}
        ariaLabel={activeOptions?.title || "Підтвердження дії"}
        containerClassName="fixed inset-0 z-[60] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
        panelClassName="relative z-10 w-full max-w-sm overflow-hidden rounded-t-[28px] border border-zinc-800 bg-zinc-950 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:p-6 sm:pb-6"
      >
        <div className="mx-auto mb-3 h-1.5 w-11 rounded-full bg-zinc-700/50 sm:hidden" />

        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
              isDanger
                ? "border-rose-500/30 bg-rose-500/10 text-rose-400"
                : "border-sky-500/30 bg-sky-500/10 text-sky-400"
            }`}
          >
            {isDanger ? <AlertTriangle size={18} /> : <HelpCircle size={18} />}
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-bold text-white">
              {activeOptions?.title}
            </h3>
            {activeOptions?.description && (
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                {activeOptions.description}
              </p>
            )}
          </div>
        </div>

        <div className="mt-5 flex gap-2.5">
          <button
            type="button"
            onClick={() => handleClose(false)}
            className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 py-2.5 text-xs font-semibold text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white active:scale-95"
          >
            {activeOptions?.cancelLabel || "Скасувати"}
          </button>
          <button
            type="button"
            onClick={() => handleClose(true)}
            className={`flex-1 rounded-xl py-2.5 text-xs font-semibold text-white transition-colors active:scale-95 ${
              isDanger
                ? "bg-rose-600 hover:bg-rose-500"
                : "bg-sky-600 hover:bg-sky-500"
            }`}
          >
            {activeOptions?.confirmLabel ||
              (isDanger ? "Видалити" : "Підтвердити")}
          </button>
        </div>
      </ModalShell>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error("useConfirm must be used within ConfirmProvider");
  }
  return ctx;
}
