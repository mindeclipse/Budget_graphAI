-- ============================================================
-- Хвиля P0: Закриття публічного доступу до SECURITY DEFINER RPC
-- public.increment_auth_rate_limit та обмеження вхідних параметрів
-- ============================================================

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
  v_ip TEXT := LEFT(COALESCE(NULLIF(TRIM(p_ip), ''), '127.0.0.1'), 128);
  v_max_attempts INTEGER := LEAST(GREATEST(COALESCE(p_max_attempts, 5), 1), 100);
  v_block_mins INTEGER := LEAST(GREATEST(COALESCE(p_block_minutes, 15), 1), 1440);
  v_window_mins INTEGER := LEAST(GREATEST(COALESCE(p_window_minutes, 15), 1), 1440);
  v_now TIMESTAMPTZ := NOW();
  v_window INTERVAL := make_interval(mins => v_window_mins);
  v_block INTERVAL := make_interval(mins => v_block_mins);
BEGIN
  INSERT INTO public.auth_rate_limits (ip, attempts, blocked_until, last_attempt_at)
  VALUES (
    v_ip,
    1,
    CASE WHEN 1 >= v_max_attempts THEN v_now + v_block ELSE NULL END,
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
      ) >= v_max_attempts THEN v_now + v_block
      ELSE auth_rate_limits.blocked_until
    END,
    last_attempt_at = v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_auth_rate_limit(TEXT, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_auth_rate_limit(TEXT, INTEGER, INTEGER, INTEGER) TO service_role;
