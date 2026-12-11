-- ============================================================
-- Історичні знімки чистого капіталу (Net Worth Snapshots)
-- Для відстеження динаміки капіталу, пасивного доходу та Runway
-- між зарплатними циклами та у щотижневому фоні.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.net_worth_snapshots (
  id BIGSERIAL PRIMARY KEY,
  snapshot_date DATE NOT NULL,
  snapshot_type TEXT NOT NULL CHECK (snapshot_type IN ('weekly', 'cycle')),
  cycle_id TEXT,
  net_worth_uah NUMERIC(14, 2) NOT NULL DEFAULT 0,
  net_worth_usd NUMERIC(14, 2) NOT NULL DEFAULT 0,
  investments_uah NUMERIC(14, 2) NOT NULL DEFAULT 0,
  savings_uah NUMERIC(14, 2) NOT NULL DEFAULT 0,
  weighted_yield_pct NUMERIC(6, 2) NOT NULL DEFAULT 0,
  passive_income_monthly_uah NUMERIC(12, 2) NOT NULL DEFAULT 0,
  runway_months NUMERIC(6, 1) NOT NULL DEFAULT 0,
  currency_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  asset_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Zero-Trust RLS: прямий доступ через anon/authenticated заборонено;
-- читання та запис відбуваються виключно через серверний supabaseAdmin (service_role).
ALTER TABLE public.net_worth_snapshots ENABLE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS idx_net_worth_snapshots_date_type
  ON public.net_worth_snapshots (snapshot_date, snapshot_type);

CREATE INDEX IF NOT EXISTS idx_net_worth_snapshots_type_date_desc
  ON public.net_worth_snapshots (snapshot_type, snapshot_date DESC);
