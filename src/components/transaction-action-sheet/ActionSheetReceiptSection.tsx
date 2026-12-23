"use client";

import { useId, useRef, useState } from "react";
import {
  FileText,
  FileCheck,
  ExternalLink,
  Paperclip,
  Trash2,
  Loader2,
} from "lucide-react";
import { TransactionReceiptMetadata } from "@/types/finance";
import { triggerHaptic } from "@/lib/haptics";
import { formatFileSize } from "@/lib/transaction-helpers";
import {
  detectReceiptMimeType,
  MAX_RECEIPT_FILE_BYTES,
  normalizeReceiptFileName,
} from "@/lib/receipt-validation";
import { toast } from "sonner";

interface ActionSheetReceiptSectionProps {
  transactionId: number;
  currentReceipt: TransactionReceiptMetadata | null;
  onReceiptChange: (receipt: TransactionReceiptMetadata | null) => void;
  onReceiptUpdated?: () => void;
}

export function ActionSheetReceiptSection({
  transactionId,
  currentReceipt,
  onReceiptChange,
  onReceiptUpdated,
}: ActionSheetReceiptSectionProps) {
  const [isAttachingReceipt, setIsAttachingReceipt] = useState(false);
  const receiptFileInputRef = useRef<HTMLInputElement>(null);
  const receiptInputId = useId();

  const handleViewReceipt = () => {
    try {
      if (currentReceipt?.base64) {
        const byteCharacters = atob(currentReceipt.base64);
        const byteNumbers = new Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i++) {
          byteNumbers[i] = byteCharacters.charCodeAt(i);
        }
        const byteArray = new Uint8Array(byteNumbers);
        const blob = new Blob([byteArray], {
          type: currentReceipt.mimeType || "application/pdf",
        });
        const blobUrl = URL.createObjectURL(blob);
        window.open(blobUrl, "_blank", "noopener,noreferrer");
        setTimeout(() => {
          URL.revokeObjectURL(blobUrl);
        }, 60_000);
        return;
      }

      if (currentReceipt && transactionId) {
        window.open(
          `/api/transactions/${transactionId}/receipt`,
          "_blank",
          "noopener,noreferrer"
        );
        return;
      }

      toast.error("Вміст квитанції відсутній");
    } catch (err: unknown) {
      console.error("Помилка відкриття квитанції:", err);
      toast.error("Не вдалося відкрити квитанцію");
    }
  };

  const handleFileInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file || !transactionId) return;

    if (file.size === 0) {
      toast.error(
        "Файл порожній (0 байтів) — переконайтесь, що він завантажений на пристрій"
      );
      if (receiptFileInputRef.current) receiptFileInputRef.current.value = "";
      return;
    }

    if (file.size > MAX_RECEIPT_FILE_BYTES) {
      toast.error("Розмір файлу перевищує 5 МБ");
      if (receiptFileInputRef.current) receiptFileInputRef.current.value = "";
      return;
    }

    try {
      setIsAttachingReceipt(true);
      const arrayBuffer = await file.arrayBuffer();
      const uint8 = new Uint8Array(arrayBuffer);
      const detectedMime = detectReceiptMimeType(uint8);

      if (!detectedMime) {
        toast.error("Дозволені лише дійсні файли PDF, JPG, PNG або WEBP");
        return;
      }

      const normalizedName = normalizeReceiptFileName(file.name, detectedMime);
      const formData = new FormData();
      formData.append("file", file, normalizedName);

      const res = await fetch(`/api/transactions/${transactionId}/receipt`, {
        method: "POST",
        body: formData,
      });

      if (!res.ok) {
        let errMsg = `Помилка сервера (${res.status})`;
        try {
          const errData = await res.json();
          if (errData?.error) errMsg = errData.error;
        } catch {
          if (res.status === 413) {
            errMsg = "Файл занадто великий для завантаження";
          }
        }
        throw new Error(errMsg);
      }

      const data = await res.json();
      onReceiptChange(data.receipt);
      triggerHaptic("success");
      toast.success("Квитанцію успішно прикріплено!");
      onReceiptUpdated?.();
    } catch (err: unknown) {
      triggerHaptic("error");
      toast.error(
        err instanceof Error ? err.message : "Помилка прикріплення файлу"
      );
    } finally {
      setIsAttachingReceipt(false);
      if (receiptFileInputRef.current) receiptFileInputRef.current.value = "";
    }
  };

  const handleDeleteReceipt = async () => {
    if (!transactionId) return;
    try {
      setIsAttachingReceipt(true);
      const res = await fetch("/api/transactions", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: transactionId,
          metadata: {
            receipt: null,
          },
        }),
      });
      if (!res.ok) throw new Error("Не вдалося видалити квитанцію");
      onReceiptChange(null);
      triggerHaptic("selection");
      toast.success("Квитанцію видалено");
      onReceiptUpdated?.();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Помилка");
    } finally {
      setIsAttachingReceipt(false);
    }
  };

  return (
    <div className="border-t border-zinc-800/80 pt-4">
      <div className="mb-2 flex items-center justify-between">
        <label className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
          <FileText size={12} className="text-zinc-500" /> Квитанція / Чек
        </label>
        {Boolean(currentReceipt?.fileSize) && (
          <span className="text-[10px] text-zinc-500">
            {formatFileSize(currentReceipt?.fileSize)}
          </span>
        )}
      </div>

      {currentReceipt ? (
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-3.5 transition-all">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-400">
                <FileCheck size={18} />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-white">
                  {currentReceipt.fileName || "Квитанція.pdf"}
                </p>
                <p className="text-[10px] text-zinc-400">
                  {currentReceipt.bankName
                    ? `${currentReceipt.bankName} • `
                    : ""}
                  {currentReceipt.mimeType?.startsWith("image/")
                    ? "Оригінал чека збережено"
                    : "Оригінал PDF збережено"}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={handleViewReceipt}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-emerald-500 active:scale-95"
                title="Відкрити квитанцію / чек"
              >
                <ExternalLink size={13} />
                <span>Відкрити</span>
              </button>
              <button
                type="button"
                onClick={handleDeleteReceipt}
                disabled={isAttachingReceipt}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-rose-500/20 hover:text-rose-400"
                title="Видалити квитанцію"
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>

          {currentReceipt.purpose && (
            <p className="mt-2.5 line-clamp-2 rounded-lg bg-zinc-950/40 p-2 text-[10px] leading-relaxed text-zinc-400">
              {currentReceipt.purpose}
            </p>
          )}
        </div>
      ) : (
        <div className="relative">
          <input
            id={receiptInputId}
            ref={receiptFileInputRef}
            type="file"
            accept="application/pdf,.pdf,image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            className="sr-only"
            onChange={handleFileInputChange}
            disabled={isAttachingReceipt}
          />
          <label
            htmlFor={receiptInputId}
            aria-disabled={isAttachingReceipt}
            className={`flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-zinc-800 bg-zinc-900/30 py-2.5 text-xs font-medium text-zinc-300 transition-all hover:border-zinc-700 hover:bg-zinc-900/60 active:scale-[0.99] ${
              isAttachingReceipt ? "pointer-events-none opacity-60" : ""
            }`}
          >
            {isAttachingReceipt ? (
              <>
                <Loader2 size={14} className="animate-spin text-emerald-400" />
                <span>Прикріплення квитанції...</span>
              </>
            ) : (
              <>
                <Paperclip size={14} className="text-zinc-500" />
                <span>Прикріпити квитанцію (PDF або фото)</span>
              </>
            )}
          </label>
        </div>
      )}
    </div>
  );
}
