-- Atomic helpers for the `prompt-builder` edge function (service role only).
-- Stores NO prompt text, goal, answers or model output.

-- Start a NEW session: per-user advisory lock serializes concurrent starts, so the
-- "<= p_max_per_hour sessions per hour" cap cannot be exceeded by parallel requests.
CREATE OR REPLACE FUNCTION public.start_prompt_builder_session(
  p_user_id uuid,
  p_ttl_minutes int,
  p_max_per_hour int
)
RETURNS TABLE(session_id uuid, calls_used int, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_recent int;
  v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('prompt_builder:' || p_user_id::text, 0));

  SELECT count(*) INTO v_recent
  FROM public.prompt_builder_sessions s
  WHERE s.user_id = p_user_id
    AND s.created_at >= now() - interval '1 hour';

  IF v_recent >= p_max_per_hour THEN
    RETURN QUERY SELECT NULL::uuid, 0, 'rate_limited'::text;
    RETURN;
  END IF;

  INSERT INTO public.prompt_builder_sessions (user_id, expires_at, calls_used)
  VALUES (p_user_id, now() + make_interval(mins => p_ttl_minutes), 1)
  RETURNING id INTO v_id;

  RETURN QUERY SELECT v_id, 1, 'ok'::text;
END;
$$;

-- Charge a session ONCE, atomically: claim + api_usage row + free lifetime +1 in one
-- transaction. Returns true when this call charged, false when already charged / not found.
-- Any error propagates and rolls back every step (including the claim).
CREATE OR REPLACE FUNCTION public.charge_prompt_builder_session(
  p_session_id uuid,
  p_user_id uuid,
  p_model text,
  p_is_paid boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_claimed uuid;
BEGIN
  UPDATE public.prompt_builder_sessions
  SET charged = true
  WHERE id = p_session_id AND user_id = p_user_id AND charged = false
  RETURNING id INTO v_claimed;

  IF v_claimed IS NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.api_usage (user_id, ai_model, tokens_used, request_count)
  VALUES (p_user_id, 'prompt_builder:' || p_model, 0, 1);

  IF NOT p_is_paid THEN
    UPDATE public.users
    SET lifetime_ai_calls = COALESCE(lifetime_ai_calls, 0) + 1
    WHERE id = p_user_id;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.start_prompt_builder_session(uuid, int, int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.charge_prompt_builder_session(uuid, uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_prompt_builder_session(uuid, int, int) TO service_role;
GRANT EXECUTE ON FUNCTION public.charge_prompt_builder_session(uuid, uuid, text, boolean) TO service_role;
