-- ============================================================
-- Фаза 1: Безпека (WebAuthn Anti-Replay, Atomic Rate Limiter),
-- продуктивні partial-індекси та приватний Storage bucket для чеків
-- ============================================================

-- 1. Таблиця одноразових серверних WebAuthn challenges (Anti-Replay)
CREATE TABLE IF NOT EXISTS public.webauthn_challenges (
  challenge TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('login', 'register')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.webauthn_challenges ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_expires_at
  ON public.webauthn_challenges (expires_at);

-- 2. Атомарний Postgres RPC для rate-limiter (усуває TOCTOU race condition)
CREATE OR REPLACE FUNCTION public.increment_auth_rate_limit(
  p_ip TEXT,
  p_max_attempts INTEGER DEFAULT 5,
  p_block_minutes INTEGER DEFAULT 15,
  p_window_minutes INTEGER DEFAULT 15
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_window INTERVAL := make_interval(mins => p_window_minutes);
  v_block INTERVAL := make_interval(mins => p_block_minutes);
BEGIN
  INSERT INTO public.auth_rate_limits (ip, attempts, blocked_until, last_attempt_at)
  VALUES (
    p_ip,
    1,
    CASE WHEN 1 >= p_max_attempts THEN v_now + v_block ELSE NULL END,
    v_now
  )
  ON CONFLICT (ip) DO UPDATE SET
    attempts = CASE
      WHEN auth_rate_limits.last_attempt_at < (v_now - v_window) THEN 1
      ELSE auth_rate_limits.attempts + 1
    END,
    blocked_until = CASE
      WHEN (
        CASE
          WHEN auth_rate_limits.last_attempt_at < (v_now - v_window) THEN 1
          ELSE auth_rate_limits.attempts + 1
        END
      ) >= p_max_attempts THEN v_now + v_block
      ELSE auth_rate_limits.blocked_until
    END,
    last_attempt_at = v_now;
END;
$$;

-- 3. Відсутні продуктивні partial-індекси на transactions
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'transactions'
  ) THEN
    -- Індекс для дедуплікації Monobank та CSV по external_id
    BEGIN
      CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_external_id_unique
        ON public.transactions (external_id)
        WHERE external_id IS NOT NULL;
    EXCEPTION WHEN unique_violation THEN
      CREATE INDEX IF NOT EXISTS idx_transactions_external_id_lookup
        ON public.transactions (external_id)
        WHERE external_id IS NOT NULL;
      RAISE NOTICE '⚠️ Знайдено дублікати external_id — створено звичайний partial-індекс замість UNIQUE.';
    END;

    -- Partial-індекс для каскадного soft-delete дочірніх сплітів
    CREATE INDEX IF NOT EXISTS idx_transactions_parent_id_partial
      ON public.transactions (parent_transaction_id)
      WHERE parent_transaction_id IS NOT NULL;

    -- Partial-індекси активних (не видалених) транзакцій
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = 'deleted_at'
    ) THEN
      CREATE INDEX IF NOT EXISTS idx_transactions_active_type_created
        ON public.transactions (type, created_at DESC)
        WHERE deleted_at IS NULL;

      CREATE INDEX IF NOT EXISTS idx_transactions_active_created
        ON public.transactions (created_at DESC)
        WHERE deleted_at IS NULL;

      CREATE INDEX IF NOT EXISTS idx_transactions_active_amount_created
        ON public.transactions (amount, created_at DESC)
        WHERE deleted_at IS NULL;
    END IF;
  END IF;

  -- 4. Приватний Supabase Storage bucket для PDF/фото чеків (замість Base64 у JSONB)
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'receipts',
      'receipts',
      FALSE,
      5242880,
      ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
    )
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;
