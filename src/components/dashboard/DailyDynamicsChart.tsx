"use client";

import { useMemo, useState } from "react";
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  ReferenceLine,
  Cell,
} from "recharts";
import { DailyStatItem } from "@/hooks/useBudgetMetrics";
import { triggerHaptic } from "@/lib/haptics";

interface DailyDynamicsChartProps {
  dailyStats: DailyStatItem[];
  dailyLimit?: number;
  onSelectDay?: (dateKey: string) => void;
}

type Tier = "emerald" | "amber" | "rose";

interface EnrichedDayPoint {
  date: string;
  dateKey: string;
  amount: number;
  displayAmount: number;
  trend: number;
  isCapped: boolean;
  tier: Tier;
}

function formatCompactK(val: number): string {
  if (val === 0) return "0";
  if (val >= 1000) {
    const k = val / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return String(Math.round(val));
}

function getTier(amount: number, limit: number): Tier {
  if (limit <= 0) return "emerald";
  if (amount > limit * 2.2) return "rose";
  if (amount > limit) return "amber";
  return "emerald";
}

const TIER_GRADIENT: Record<Tier, string> = {
  emerald: "url(#dd-emerald)",
  amber: "url(#dd-amber)",
  rose: "url(#dd-rose)",
};

interface CustomBarShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string;
  payload?: EnrichedDayPoint;
  showStartLabels?: boolean;
  onSelectDay?: (dateKey: string) => void;
}

function CapsuleBarShape({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  fill = "url(#dd-emerald)",
  payload,
  showStartLabels = false,
  onSelectDay,
}: CustomBarShapeProps) {
  if (width <= 0 || height <= 0) return null;

  const r = Math.min(6, width / 2, height / 2);
  const cx = x + width / 2;
  const isCapped = Boolean(payload?.isCapped);
  const realAmount = payload?.amount ?? 0;

  const handleClick = (e: React.MouseEvent<SVGGElement>) => {
    if (!onSelectDay || !payload?.dateKey) return;
    e.stopPropagation();
    triggerHaptic("light");
    onSelectDay(payload.dateKey);
  };

  return (
    <g
      onClick={handleClick}
      className={
        onSelectDay
          ? "cursor-pointer transition-opacity hover:opacity-90"
          : undefined
      }
    >
      <rect x={x} y={y} width={width} height={height} rx={r} fill={fill} />

      {/* Візуальний розрив осі + бейдж повної суми для пікових витрат (напр. оренда) */}
      {isCapped && height >= 18 && (
        <g>
          <path
            d={`M ${x - 2} ${y + 14} L ${cx - 2} ${y + 10} L ${cx + 2} ${y + 14} L ${x + width + 2} ${y + 10}`}
            fill="none"
            stroke="#09090b"
            strokeWidth={3.5}
            strokeLinecap="round"
          />
          <path
            d={`M ${x - 2} ${y + 14} L ${cx - 2} ${y + 10} L ${cx + 2} ${y + 14} L ${x + width + 2} ${y + 10}`}
            fill="none"
            stroke="#fda4af"
            strokeWidth={1.2}
            strokeLinecap="round"
          />
          <rect
            x={cx - 25}
            y={Math.max(1, y - 19)}
            width={50}
            height={15}
            rx={7}
            fill="#4c0519"
            stroke="#fb7185"
            strokeOpacity={0.55}
            strokeWidth={1}
          />
          <text
            x={cx}
            y={Math.max(11, y - 8.5)}
            textAnchor="middle"
            fill="#fecdd3"
            fontSize={9.5}
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            fontWeight={700}
          >
            ⚡{formatCompactK(realAmount)}
          </text>
        </g>
      )}

      {/* На початку циклу (<= 5 днів) показуємо акуратну суму прямо над стовпчиком */}
      {showStartLabels && !isCapped && realAmount > 0 && (
        <text
          x={cx}
          y={Math.max(11, y - 7)}
          textAnchor="middle"
          fill="#e4e4e7"
          fontSize={10.5}
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          fontWeight={600}
        >
          {Math.round(realAmount).toLocaleString("uk-UA")} ₴
        </text>
      )}
    </g>
  );
}

export function DailyDynamicsChart({
  dailyStats,
  dailyLimit = 0,
  onSelectDay,
}: DailyDynamicsChartProps) {
  const [scaleMode, setScaleMode] = useState<"smart" | "raw">("smart");

  const { chartData, hasOutlier, yDomainMax, effectiveLimit } = useMemo(() => {
    if (!dailyStats || dailyStats.length === 0) {
      return {
        chartData: [] as EnrichedDayPoint[],
        hasOutlier: false,
        yDomainMax: 1000,
        effectiveLimit: 0,
      };
    }

    const amounts = dailyStats.map((d) => Number(d.amount) || 0);
    const maxAmount = Math.max(...amounts, 0);
    const sorted = [...amounts].sort((a, b) => a - b);
    const nonZero = sorted.filter((a) => a > 0);
    const median =
      nonZero.length > 0 ? nonZero[Math.floor(nonZero.length / 2)] : 0;

    // Якщо денний ліміт не передано (напр. минулий закритий цикл) — беремо медіанний орієнтир
    const limitRef = dailyLimit > 0 ? dailyLimit : Math.round(median * 1.25);

    // Визначаємо, чи є різкий пік (оренда / велика разова покупка), що "приплющує" інші дні:
    // порівнюємо максимум із 2-м за величиною днем, щоб обрізати лише справжній викид без накладання плашок
    const secondMax =
      sorted.length >= 2 ? sorted[sorted.length - 2] || 0 : maxAmount;
    const outlierDetected =
      dailyStats.length >= 5 &&
      secondMax > 0 &&
      maxAmount > secondMax * 2.0 &&
      maxAmount > limitRef * 2.5;

    const smartCapValue = outlierDetected
      ? Math.ceil(Math.max(secondMax * 1.15, limitRef * 1.6) / 500) * 500
      : null;

    const useCap = outlierDetected && scaleMode === "smart" && smartCapValue;

    const displayAmounts = amounts.map((amt) =>
      useCap ? Math.min(amt, smartCapValue) : amt
    );

    const enriched: EnrichedDayPoint[] = dailyStats.map((d, idx) => {
      const amt = amounts[idx];
      const disp = displayAmounts[idx];
      const winStart = Math.max(0, idx - 2);
      const slice = displayAmounts.slice(winStart, idx + 1);
      const trend = Math.round(
        slice.reduce((sum, v) => sum + v, 0) / slice.length
      );

      return {
        date: d.date,
        dateKey: d.dateKey,
        amount: amt,
        displayAmount: disp,
        trend,
        isCapped: Boolean(useCap && amt > smartCapValue),
        tier: getTier(amt, limitRef),
      };
    });

    const maxDisplay = Math.max(...displayAmounts, limitRef, 500);
    const domainMax = useCap
      ? smartCapValue
      : Math.ceil((maxDisplay * 1.12) / 500) * 500;

    return {
      chartData: enriched,
      hasOutlier: outlierDetected,
      yDomainMax: domainMax,
      effectiveLimit: limitRef,
    };
  }, [dailyStats, dailyLimit, scaleMode]);

  const isStartMode = chartData.length > 0 && chartData.length <= 5;
  const showTrendLine = chartData.length >= 4;

  return (
    <div className="relative rounded-2xl border border-zinc-800/80 bg-zinc-900/40 p-5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold tracking-wider text-zinc-400 uppercase">
          Динаміка витрат за днями
        </p>

        <div className="flex items-center gap-2">
          {hasOutlier && (
            <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950/80 p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => setScaleMode("smart")}
                title="Розумний масштаб: пікові витрати (напр. оренда) не стискають звичайні дні"
                className={`rounded-md px-2 py-0.5 font-semibold transition-colors ${
                  scaleMode === "smart"
                    ? "bg-emerald-500/20 text-emerald-400"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                Smart
              </button>
              <button
                type="button"
                onClick={() => setScaleMode("raw")}
                title="Повна пропорційна шкала 1:1"
                className={`rounded-md px-2 py-0.5 font-semibold transition-colors ${
                  scaleMode === "raw"
                    ? "bg-zinc-800 text-zinc-100"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                1:1
              </button>
            </div>
          )}
          <span className="font-mono text-xs text-zinc-500">UAH</span>
        </div>
      </div>

      {chartData.length > 0 ? (
        <div
          className="h-44 w-full md:h-52"
          data-hide-touch-tooltip={onSelectDay ? "true" : undefined}
        >
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={chartData}
              margin={{ top: 22, right: 10, left: 0, bottom: 0 }}
              style={{ cursor: onSelectDay ? "pointer" : undefined }}
              onClick={(state) => {
                if (!onSelectDay) return;
                const idx =
                  state.activeTooltipIndex != null
                    ? Number(state.activeTooltipIndex)
                    : NaN;
                const point =
                  Number.isInteger(idx) && idx >= 0 && idx < chartData.length
                    ? chartData[idx]
                    : state.activeLabel != null
                      ? chartData.find(
                          (d) => d.date === String(state.activeLabel)
                        )
                      : undefined;
                if (point?.dateKey) {
                  triggerHaptic("light");
                  onSelectDay(point.dateKey);
                }
              }}
            >
              <defs>
                <linearGradient id="dd-emerald" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#34D399" stopOpacity={0.92} />
                  <stop offset="100%" stopColor="#059669" stopOpacity={0.18} />
                </linearGradient>
                <linearGradient id="dd-amber" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FBBF24" stopOpacity={0.92} />
                  <stop offset="100%" stopColor="#D97706" stopOpacity={0.18} />
                </linearGradient>
                <linearGradient id="dd-rose" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FB7185" stopOpacity={0.95} />
                  <stop offset="100%" stopColor="#E11D48" stopOpacity={0.22} />
                </linearGradient>
              </defs>

              <CartesianGrid
                stroke="#27272a"
                strokeDasharray="2 4"
                vertical={false}
              />

              <XAxis
                dataKey="date"
                stroke="#71717a"
                fontSize={11}
                tickLine={false}
                axisLine={false}
              />

              <YAxis
                width={38}
                domain={[0, yDomainMax]}
                stroke="#71717a"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val) => formatCompactK(Number(val) || 0)}
              />

              {effectiveLimit > 0 && effectiveLimit <= yDomainMax && (
                <ReferenceLine
                  y={effectiveLimit}
                  stroke="#10B981"
                  strokeOpacity={0.45}
                  strokeDasharray="4 4"
                  label={
                    effectiveLimit >= yDomainMax * 0.12
                      ? {
                          value: `ліміт ~${formatCompactK(effectiveLimit)}`,
                          position: "insideBottomRight",
                          fill: "#34D399",
                          fontSize: 10,
                          opacity: 0.85,
                        }
                      : undefined
                  }
                />
              )}

              <Tooltip
                cursor={{ fill: "rgba(255, 255, 255, 0.04)" }}
                content={({ active, payload }) => {
                  if (active && payload && payload.length) {
                    const point = payload[0].payload as EnrichedDayPoint;
                    return (
                      <div className="rounded-xl border border-zinc-700/80 bg-zinc-900/95 px-3 py-2 text-xs shadow-2xl backdrop-blur">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-zinc-400">{point.date}</span>
                          {point.isCapped && (
                            <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                              ⚡ Пік
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 font-mono text-sm font-bold text-white tabular-nums">
                          {Math.round(point.amount).toLocaleString("uk-UA")} ₴
                        </p>
                        {showTrendLine && (
                          <p className="mt-0.5 text-[10px] text-zinc-400 tabular-nums">
                            Тренд (3 дн.): ~
                            {point.trend.toLocaleString("uk-UA")} ₴/д
                          </p>
                        )}
                        {onSelectDay && (
                          <p className="mt-1 text-[10px] text-emerald-400/90">
                            Натисніть для історії за день
                          </p>
                        )}
                      </div>
                    );
                  }
                  return null;
                }}
              />

              <Bar
                dataKey="displayAmount"
                maxBarSize={isStartMode ? 32 : 16}
                shape={
                  <CapsuleBarShape
                    showStartLabels={isStartMode}
                    onSelectDay={onSelectDay}
                  />
                }
                isAnimationActive={false}
              >
                {chartData.map((entry, idx) => (
                  <Cell key={`cell-${idx}`} fill={TIER_GRADIENT[entry.tier]} />
                ))}
              </Bar>

              {showTrendLine && (
                <Line
                  type="monotone"
                  dataKey="trend"
                  stroke="#e4e4e7"
                  strokeOpacity={0.72}
                  strokeWidth={1.8}
                  dot={false}
                  activeDot={{ r: 3.5, fill: "#ffffff", stroke: "#09090b" }}
                  isAnimationActive={false}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="flex h-40 items-center justify-center text-xs text-zinc-600">
          Немає даних за цей місяць
        </div>
      )}
    </div>
  );
}
