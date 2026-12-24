"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Transaction,
  TransactionMetadata,
  TransactionReceiptMetadata,
} from "@/types/finance";
import { ModalShell } from "@/components/ui/ModalShell";
import { triggerHaptic } from "@/lib/haptics";
import { toast } from "sonner";
import {
  extractTagsAndComment,
  formatInitialCommentAndTags,
  removeTagFromText,
} from "@/lib/tag-utils";
import { ActionSheetHeader } from "@/components/transaction-action-sheet/ActionSheetHeader";
import { ActionSheetMerchantSection } from "@/components/transaction-action-sheet/ActionSheetMerchantSection";
import { ActionSheetCategoryPicker } from "@/components/transaction-action-sheet/ActionSheetCategoryPicker";
import { ActionSheetAmortizationSection } from "@/components/transaction-action-sheet/ActionSheetAmortizationSection";
import { ActionSheetCommentSection } from "@/components/transaction-action-sheet/ActionSheetCommentSection";
import { ActionSheetReceiptSection } from "@/components/transaction-action-sheet/ActionSheetReceiptSection";
import { ActionSheetFooterActions } from "@/components/transaction-action-sheet/ActionSheetFooterActions";

export interface TransactionActionSheetProps {
  transaction: Transaction | null;
  onClose: () => void;
  onUpdateCategory: (
    txId: number,
    newCategory: string,
    cleanTitle?: string,
    saveAsRule?: boolean
  ) => void | Promise<void>;
  onDelete: (txId: number) => void | Promise<void>;
  onOpenSplit?: (tx: Transaction) => void;
  onOpenTagProject?: (tag: string) => void;
  onReceiptUpdated?: () => void;
  onUpdateTransaction?: (payload: {
    id: number;
    amount?: number;
    category_name?: string;
    clean_title?: string;
    merchant_raw?: string;
    tags?: string[];
    save_as_rule?: boolean;
    exclude_from_budget?: boolean;
    metadata?: TransactionMetadata;
  }) => void | Promise<unknown>;
}

export function TransactionActionSheet({
  transaction: incomingTransaction,
  onClose,
  onUpdateCategory,
  onDelete,
  onOpenSplit,
  onOpenTagProject,
  onReceiptUpdated,
  onUpdateTransaction,
}: TransactionActionSheetProps) {
  const queryClient = useQueryClient();
  const [displayedTransaction, setDisplayedTransaction] =
    useState<Transaction | null>(incomingTransaction);
  const [cleanTitleInput, setCleanTitleInput] = useState("");
  const [amountInput, setAmountInput] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [saveAsRule, setSaveAsRule] = useState(true);
  const [commentInput, setCommentInput] = useState("");
  const [initialCommentFormatted, setInitialCommentFormatted] = useState("");
  const [currentTags, setCurrentTags] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  // Стан форс-мажору (подушка) та амортизації
  const [isEmergency, setIsEmergency] = useState(false);
  const [initialIsEmergency, setInitialIsEmergency] = useState(false);
  const [amortizationMonths, setAmortizationMonths] = useState(1);
  const [initialAmortizationMonths, setInitialAmortizationMonths] = useState(1);

  // Стан прикріпленої квитанції
  const [currentReceipt, setCurrentReceipt] =
    useState<TransactionReceiptMetadata | null>(null);

  const [prevTransaction, setPrevTransaction] = useState<Transaction | null>(
    null
  );

  if (incomingTransaction !== prevTransaction) {
    setPrevTransaction(incomingTransaction);
    if (incomingTransaction) {
      setDisplayedTransaction(incomingTransaction);
      setCleanTitleInput(incomingTransaction.merchant_raw || "");
      setAmountInput(String(Number(incomingTransaction.amount || 0)));
      setSelectedCategory(incomingTransaction.category_name || "");
      setCurrentTags(incomingTransaction.tags || []);
      setSaveAsRule(true);
      setIsConfirmingDelete(false);
      setCurrentReceipt(
        (incomingTransaction.metadata?.receipt as TransactionReceiptMetadata) ||
          null
      );

      const existingComment =
        incomingTransaction.metadata?.comment ||
        incomingTransaction.metadata?.note ||
        "";
      const formatted = formatInitialCommentAndTags(
        existingComment,
        incomingTransaction.tags
      );
      setCommentInput(formatted);
      setInitialCommentFormatted(formatted);

      const emergencyInit = Boolean(
        incomingTransaction.metadata?.is_emergency ||
        (Array.isArray(incomingTransaction.tags) &&
          incomingTransaction.tags.includes("форсмажор"))
      );
      setIsEmergency(emergencyInit);
      setInitialIsEmergency(emergencyInit);

      const amortInit =
        Number(incomingTransaction.metadata?.amortization?.months) || 1;
      setAmortizationMonths(amortInit);
      setInitialAmortizationMonths(amortInit);
    }
  }

  const transaction = incomingTransaction ?? displayedTransaction;
  if (!transaction) return null;

  const txTags = Array.isArray(transaction.tags) ? transaction.tags : [];
  const isSplitTransaction =
    txTags.includes("розділена") ||
    (transaction.parent_transaction_id != null && txTags.includes("спліт"));

  const parsedAmount = Number(amountInput.replace(",", "."));
  const isValidAmount =
    Number.isFinite(parsedAmount) &&
    parsedAmount > 0 &&
    parsedAmount <= 10_000_000;
  const isAmountModified =
    !isSplitTransaction &&
    isValidAmount &&
    Math.abs(parsedAmount - Number(transaction.amount || 0)) > 0.001;

  const isTitleModified =
    cleanTitleInput.trim() !== "" &&
    cleanTitleInput.trim() !== transaction.merchant_raw;

  const isEmergencyModified = isEmergency !== initialIsEmergency;
  const isAmortizationModified =
    amortizationMonths !== initialAmortizationMonths;
  const isCommentModified =
    commentInput.trim() !== initialCommentFormatted.trim();
  const isDirty =
    isTitleModified ||
    isAmountModified ||
    isEmergencyModified ||
    isAmortizationModified ||
    isCommentModified;

  const handleSave = async (targetCategory: string = selectedCategory) => {
    if (!transaction || isSubmitting) return;
    if (!isSplitTransaction && !isValidAmount) {
      toast.error("Вкажіть коректну додатну суму");
      return;
    }

    setIsSubmitting(true);
    try {
      triggerHaptic("success");

      const effectiveAmount = isAmountModified
        ? Math.round(parsedAmount * 100) / 100
        : Number(transaction.amount || 0);

      const existingMetadata = transaction.metadata || {};
      const newMetadata: TransactionMetadata = { ...existingMetadata };
      // Не перезаписуємо серверну квитанцію клієнтською версією без base64
      delete newMetadata.receipt;

      if (isEmergency) {
        newMetadata.is_emergency = true;
        delete newMetadata.amortization;
      } else {
        delete newMetadata.is_emergency;
        if (amortizationMonths > 1) {
          const monthlyAmount = Math.round(
            effectiveAmount / amortizationMonths
          );
          newMetadata.amortization = {
            months: amortizationMonths,
            monthly_amount: monthlyAmount,
            start_date: transaction.created_at,
          };
        } else {
          delete newMetadata.amortization;
        }
      }

      const parsed = extractTagsAndComment(commentInput);
      let updatedTags = [...parsed.tags];
      if (isEmergency && !updatedTags.includes("форсмажор")) {
        updatedTags.push("форсмажор");
      } else if (!isEmergency && updatedTags.includes("форсмажор")) {
        updatedTags = updatedTags.filter((t) => t !== "форсмажор");
      }

      if (parsed.comment) {
        newMetadata.comment = parsed.comment;
        newMetadata.note = parsed.comment;
      } else {
        newMetadata.comment = null;
        newMetadata.note = null;
      }

      const preservedExcludeFromBudget = Boolean(
        transaction.exclude_from_budget
      );

      if (onUpdateTransaction) {
        await onUpdateTransaction({
          id: transaction.id,
          ...(isAmountModified ? { amount: effectiveAmount } : {}),
          category_name: targetCategory,
          clean_title: cleanTitleInput.trim() || transaction.merchant_raw,
          merchant_raw: transaction.merchant_raw,
          save_as_rule: saveAsRule,
          tags: updatedTags,
          exclude_from_budget: preservedExcludeFromBudget,
          metadata: newMetadata,
        });
      } else {
        const res = await fetch("/api/transactions", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: transaction.id,
            ...(isAmountModified ? { amount: effectiveAmount } : {}),
            category_name: targetCategory,
            clean_title: cleanTitleInput.trim() || transaction.merchant_raw,
            merchant_raw: transaction.merchant_raw,
            save_as_rule: saveAsRule,
            tags: updatedTags,
            exclude_from_budget: preservedExcludeFromBudget,
            metadata: newMetadata,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.error || "Помилка оновлення транзакції");
        }
        await onUpdateCategory(
          transaction.id,
          targetCategory,
          cleanTitleInput.trim() || transaction.merchant_raw,
          saveAsRule
        );
        if (onReceiptUpdated) {
          onReceiptUpdated();
        }
      }
      toast.success("Зміни збережено!");
      onClose();
    } catch (err) {
      triggerHaptic("error");
      console.error("Не вдалося оновити транзакцію:", err);
      toast.error("Помилка збереження змін");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRevertReimbursement = async () => {
    if (!transaction || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/transactions/reimbursement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "revert",
          expenseTxId: transaction.id,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Не вдалося скасувати компенсацію");
      }
      await queryClient.invalidateQueries({ queryKey: ["transactions"] });
      await queryClient.invalidateQueries({ queryKey: ["analytics"] });
      await queryClient.invalidateQueries({ queryKey: ["wealth", "summary"] });
      onReceiptUpdated?.();
      toast.success("Компенсацію скасовано, суму відновлено!");
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Помилка скасування компенсації"
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCommentChange = (text: string) => {
    setCommentInput(text);
    const parsed = extractTagsAndComment(text);
    const newTags = [...parsed.tags];
    if (isEmergency && !newTags.includes("форсмажор")) {
      newTags.push("форсмажор");
    }
    setCurrentTags(newTags);
  };

  const handleRemoveTag = (tagToRemove: string) => {
    triggerHaptic("selection");
    if (tagToRemove === "форсмажор") {
      setIsEmergency(false);
    }
    const updated = removeTagFromText(commentInput, tagToRemove);
    setCommentInput(updated);
    const parsed = extractTagsAndComment(updated);
    const newTags = [...parsed.tags];
    if (
      isEmergency &&
      tagToRemove !== "форсмажор" &&
      !newTags.includes("форсмажор")
    ) {
      newTags.push("форсмажор");
    }
    setCurrentTags(newTags);
  };

  const handleCategorySelect = (catName: string) => {
    setSelectedCategory(catName);
    handleSave(catName);
  };

  return (
    <ModalShell
      isOpen={Boolean(incomingTransaction)}
      onClose={onClose}
      ariaLabel={`Редагування транзакції: ${transaction.merchant_raw}`}
      containerClassName="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      panelClassName="relative z-10 flex max-h-[88vh] min-h-0 w-full max-w-lg flex-col overscroll-contain rounded-t-[28px] border border-zinc-800/80 bg-zinc-950 p-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl sm:max-h-[90vh] sm:rounded-3xl sm:p-6 sm:pb-6"
    >
      <ActionSheetHeader transaction={transaction} onClose={onClose} />

      {/* Скрол-зона вмісту форми з ізольованим overscroll */}
      <div className="min-h-0 flex-1 [scrollbar-width:thin] space-y-4 overflow-y-auto overscroll-contain pr-1">
        <ActionSheetMerchantSection
          cleanTitleInput={cleanTitleInput}
          onChangeTitle={setCleanTitleInput}
          isTitleModified={isTitleModified}
          onSaveTitle={() => handleSave(selectedCategory)}
          isSubmitting={isSubmitting}
          saveAsRule={saveAsRule}
          onToggleSaveAsRule={setSaveAsRule}
        />

        {/* Поле редагування суми */}
        <div>
          <label className="mb-1.5 flex items-center justify-between text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
            <span>Сума (₴)</span>
            {isSplitTransaction && (
              <span className="text-[10px] font-normal text-amber-400 normal-case">
                Заблоковано для спліт-операцій
              </span>
            )}
          </label>
          <input
            type="number"
            step="0.01"
            min="0.01"
            disabled={isSplitTransaction || isSubmitting}
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            className="w-full rounded-xl border border-zinc-800 bg-zinc-900/80 px-3.5 py-2.5 font-mono text-base text-white tabular-nums placeholder-zinc-600 transition-colors focus:border-zinc-600 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-xs"
          />
        </div>

        {/* Інформація про компенсацію / спільний чек */}
        {transaction.metadata?.reimbursement && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs">
            <div className="text-emerald-200">
              <div className="font-semibold">Частково компенсовано</div>
              <div className="mt-0.5 text-[11px] text-emerald-300/80">
                Початково:{" "}
                {Number(
                  transaction.metadata.reimbursement.original_amount
                ).toFixed(2)}{" "}
                ₴ • Повернуто:{" "}
                {Number(
                  transaction.metadata.reimbursement.offset_amount
                ).toFixed(2)}{" "}
                ₴
              </div>
            </div>
            <button
              type="button"
              onClick={handleRevertReimbursement}
              disabled={isSubmitting}
              className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-2.5 py-1.5 text-[11px] font-medium text-emerald-200 transition-colors hover:bg-emerald-500/30 disabled:opacity-50"
            >
              Скасувати
            </button>
          </div>
        )}

        {transaction.metadata?.reimbursement_for && (
          <div className="rounded-2xl border border-zinc-700/60 bg-zinc-900/60 p-3 text-xs text-zinc-300">
            <span className="font-semibold">Компенсаційний переказ:</span>{" "}
            виключено з бюджету для взаємозаліку витрати (
            {Number(
              transaction.metadata.reimbursement_for.offset_amount
            ).toFixed(2)}{" "}
            ₴).
          </div>
        )}

        <ActionSheetAmortizationSection
          amount={
            isValidAmount ? parsedAmount : Number(transaction.amount || 0)
          }
          isEmergency={isEmergency}
          onToggleEmergency={setIsEmergency}
          amortizationMonths={amortizationMonths}
          onChangeAmortization={setAmortizationMonths}
        />

        <ActionSheetCategoryPicker
          selectedCategory={selectedCategory}
          onSelectCategory={handleCategorySelect}
          isSubmitting={isSubmitting}
        />

        <ActionSheetCommentSection
          commentInput={commentInput}
          currentTags={currentTags}
          onChangeComment={handleCommentChange}
          onRemoveTag={handleRemoveTag}
          onOpenTagProject={(tag) => {
            onClose();
            onOpenTagProject?.(tag);
          }}
        />

        <ActionSheetReceiptSection
          transactionId={transaction.id}
          currentReceipt={currentReceipt}
          onReceiptChange={setCurrentReceipt}
          onReceiptUpdated={onReceiptUpdated}
        />

        <ActionSheetFooterActions
          isDirty={isDirty}
          isSubmitting={isSubmitting}
          onSave={() => handleSave(selectedCategory)}
          canSplit={Boolean(onOpenSplit && !transaction.parent_transaction_id)}
          onSplit={() => {
            onOpenSplit?.(transaction);
            onClose();
          }}
          isConfirmingDelete={isConfirmingDelete}
          onConfirmDeleteChange={setIsConfirmingDelete}
          onDelete={() => onDelete(transaction.id)}
        />
      </div>
    </ModalShell>
  );
}
