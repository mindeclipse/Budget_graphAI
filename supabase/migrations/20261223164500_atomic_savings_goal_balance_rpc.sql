-- ============================================================
-- Атомарна зміна балансу скарбнички (усуває lost-update race condition)
-- ============================================================

CREATE OR REPLACE FUNCTION public.adjust_savings_goal_balance(
  p_goal_id BIGINT,
  p_delta NUMERIC
)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_balance NUMERIC;
BEGIN
  IF p_goal_id IS NULL OR p_delta IS NULL THEN
    RETURN NULL;
  END IF;

  UPDATE public.savings_goals
  SET current_amount = GREATEST(
    0,
    ROUND((COALESCE(current_amount, 0) + p_delta)::numeric, 2)
  )
  WHERE id = p_goal_id
  RETURNING current_amount INTO v_new_balance;

  RETURN v_new_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_savings_goal_balance(BIGINT, NUMERIC) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.adjust_savings_goal_balance(BIGINT, NUMERIC) FROM anon;
REVOKE ALL ON FUNCTION public.adjust_savings_goal_balance(BIGINT, NUMERIC) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_savings_goal_balance(BIGINT, NUMERIC) TO service_role;
