"use client";

export function ChartSkeleton({ height = "h-[300px]" }: { height?: string }) {
  return (
    <div
      className={`flex ${height} w-full animate-pulse flex-col justify-between rounded-2xl border border-zinc-800/60 bg-zinc-900/40 p-5`}
    >
      <div className="flex items-center justify-between">
        <div className="h-4 w-36 rounded bg-zinc-800/80" />
        <div className="h-6 w-20 rounded-lg bg-zinc-800/60" />
      </div>
      <div className="my-4 flex flex-1 items-end gap-2">
        {[40, 65, 50, 80, 55, 70, 45, 85, 60, 75].map((pct, i) => (
          <div
            key={i}
            className="flex-1 rounded-t-md bg-zinc-800/50"
            style={{ height: `${pct}%` }}
          />
        ))}
      </div>
      <div className="flex justify-between">
        <div className="h-3 w-16 rounded bg-zinc-800/60" />
        <div className="h-3 w-24 rounded bg-zinc-800/60" />
      </div>
    </div>
  );
}
