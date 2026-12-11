"use client";

import {
  ArrowUpRight,
  ArrowDownRight,
  ChevronUp,
  ChevronDown,
} from "lucide-react";
import { CategoryDiff } from "./types";

interface CategoryDiffTableProps {
  categoryDiffs: CategoryDiff[];
  isExpanded: boolean;
  onToggleExpand: () => void;
  currentMonthLabel: string;
  previousMonthLabel: string;
  defaultVisibleCount?: number;
}

export function CategoryDiffTable({
  categoryDiffs,
  isExpanded,
  onToggleExpand,
  currentMonthLabel,
  previousMonthLabel,
  defaultVisibleCount = 5,
}: CategoryDiffTableProps) {
  const displayedRows = isExpanded
    ? categoryDiffs
    : categoryDiffs.slice(0, defaultVisibleCount);
  const hiddenCount = categoryDiffs.length - defaultVisibleCount;

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-zinc-900 text-[10px] leading-tight tracking-wider text-zinc-500 uppercase">
              <th className="w-full pr-2 pb-2 text-left font-normal">
                Категорія
              </th>
              <th className="pb-2 pl-2.5 text-right font-normal sm:pl-4">
                {previousMonthLabel}
              </th>
              <th className="pb-2 pl-2.5 text-right font-normal sm:pl-4">
                {currentMonthLabel}
              </th>
              <th className="pb-2 pl-2.5 text-right font-normal whitespace-nowrap sm:pl-4">
                Зміна
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-zinc-900">
            {displayedRows.map((row) => {
              const isIncreased = row.diffAmount > 0;
              const isDecreased = row.diffAmount < 0;

              return (
                <tr
                  key={row.category}
                  className="text-xs transition-colors hover:bg-white/[0.02]"
                >
                  <td className="max-w-0 truncate py-2.5 pr-2 font-medium text-zinc-200">
                    {row.category}
                  </td>

                  {/* Минулий період */}
                  <td className="py-2.5 pl-2.5 text-right font-mono text-[11px] whitespace-nowrap text-zinc-500 tabular-nums sm:pl-4">
                    {row.prevAmount > 0
                      ? `${row.prevAmount.toLocaleString("uk-UA")}\u00A0₴`
                      : "—"}
                  </td>

                  {/* Поточний період */}
                  <td className="py-2.5 pl-2.5 text-right font-mono text-[11px] font-semibold whitespace-nowrap text-zinc-200 tabular-nums sm:pl-4">
                    {row.currentAmount > 0
                      ? `${row.currentAmount.toLocaleString("uk-UA")}\u00A0₴`
                      : "0\u00A0₴"}
                  </td>

                  <td className="py-2.5 pl-2.5 text-right font-mono text-[11px] whitespace-nowrap tabular-nums sm:pl-4">
                    <div className="inline-flex items-center justify-end gap-0.5">
                      {isIncreased && (
                        <span className="inline-flex items-center text-rose-400">
                          <ArrowUpRight size={11} />
                          {row.percentChange !== null
                            ? `+${row.percentChange.toFixed(0)}%`
                            : "Нова"}
                        </span>
                      )}
                      {isDecreased && (
                        <span className="inline-flex items-center text-emerald-400">
                          <ArrowDownRight size={11} />
                          {row.percentChange !== null
                            ? `${row.percentChange.toFixed(0)}%`
                            : "—"}
                        </span>
                      )}
                      {!isIncreased && !isDecreased && (
                        <span className="text-zinc-600">—</span>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {categoryDiffs.length > defaultVisibleCount && (
        <button
          type="button"
          onClick={onToggleExpand}
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-800/80 bg-zinc-900/40 py-2 text-xs font-medium text-zinc-400 transition-all hover:border-zinc-700 hover:bg-zinc-800/60 hover:text-zinc-200"
        >
          {isExpanded ? (
            <>
              <ChevronUp size={13} /> Згорнути
            </>
          ) : (
            <>
              <ChevronDown size={13} /> Показати всі (+{hiddenCount})
            </>
          )}
        </button>
      )}
    </>
  );
}
