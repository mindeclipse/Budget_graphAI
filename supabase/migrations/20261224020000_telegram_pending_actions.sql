-- ============================================================
-- Захищене сховище двофазних підтверджень для Telegram-бота
-- (прикріплення чеків, антидубль, підтвердження змін від AI)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.telegram_pending_actions (
  id BIGSERIAL PRIMARY KEY,
  chat_id TEXT NOT NULL,
  message_id BIGINT,
  action_type TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'consumed', 'cancelled', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '15 minutes'),
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_telegram_pending_actions_status_expires
  ON public.telegram_pending_actions (status, expires_at);

CREATE INDEX IF NOT EXISTS idx_telegram_pending_actions_chat_id
  ON public.telegram_pending_actions (chat_id, created_at DESC);

-- Default-Deny RLS: доступ лише через service_role
ALTER TABLE public.telegram_pending_actions ENABLE ROW LEVEL SECURITY;

-- Атомарне одноразове споживання pending-дії з перевіркою chat_id та TTL
CREATE OR REPLACE FUNCTION public.consume_telegram_pending_action(
  p_id BIGINT,
  p_chat_id TEXT,
  p_next_status TEXT DEFAULT 'consumed'
)
RETURNS SETOF public.telegram_pending_actions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_id IS NULL OR p_chat_id IS NULL OR length(trim(p_chat_id)) = 0 THEN
    RETURN;
  END IF;

  IF p_next_status NOT IN ('consumed', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid pending action status transition: %', p_next_status;
  END IF;

  RETURN QUERY
  UPDATE public.telegram_pending_actions
  SET
    status = p_next_status,
    consumed_at = NOW()
  WHERE id = p_id
    AND chat_id = p_chat_id
    AND status = 'pending'
    AND expires_at > NOW()
  RETURNING *;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_telegram_pending_action(BIGINT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consume_telegram_pending_action(BIGINT, TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.consume_telegram_pending_action(BIGINT, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.consume_telegram_pending_action(BIGINT, TEXT, TEXT) TO service_role;
