-- ============================================================
-- Повний UNIQUE індекс на transactions(external_id) для ON CONFLICT (external_id)
-- та персистентна таблиця відкликаних сесій (jti) для Vercel Serverless
-- ============================================================

-- 1. Таблиця відкликаних сесійних токенів (персистентний logout між serverless інстансами)
CREATE TABLE IF NOT EXISTS public.revoked_sessions (
  jti TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.revoked_sessions ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_revoked_sessions_expires_at
  ON public.revoked_sessions (expires_at);

-- 2. Повний (не-partial) UNIQUE індекс на external_id для сумісності з ON CONFLICT (external_id)
-- У PostgreSQL стандартний UNIQUE індекс дозволяє довільну кількість NULL без конфліктів.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'transactions'
  ) THEN
    BEGIN
      CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_external_id_full_unique
        ON public.transactions (external_id);

      -- Прибираємо старий partial-індекс, якщо повний успішно створено
      DROP INDEX IF EXISTS public.idx_transactions_external_id_unique;
    EXCEPTION WHEN unique_violation THEN
      RAISE NOTICE '⚠️ Знайдено дублікати external_id — очистіть дублікати перед створенням повного UNIQUE індексу.';
    END;
  END IF;
END $$;
