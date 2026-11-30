-- AI Prompt Builder sessions: lets the `prompt-builder` edge function count one whole
-- "Create with AI" session as ONE request and cap calls per session.
-- Stores NO prompt text, goal, answers or model output: ids, timestamps and counters only.
-- RLS enabled with no policies: only the service role (edge function) can read/write.
CREATE TABLE IF NOT EXISTS public.prompt_builder_sessions (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id),
  created_at TIMESTAMPTZ DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  calls_used INTEGER NOT NULL DEFAULT 1,
  charged BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_prompt_builder_sessions_user_created
  ON public.prompt_builder_sessions(user_id, created_at);
ALTER TABLE public.prompt_builder_sessions ENABLE ROW LEVEL SECURITY;

-- Cleanup: delete sessions older than 2 days (same pattern as audio_usage)
CREATE OR REPLACE FUNCTION cleanup_old_prompt_builder_sessions()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM public.prompt_builder_sessions
  WHERE created_at < NOW() - INTERVAL '2 days';

  GET DIAGNOSTICS deleted_count = ROW_COUNT;

  RAISE NOTICE 'Cleaned up % old prompt_builder_sessions records', deleted_count;
END;
$$;

SELECT cron.unschedule('cleanup-old-prompt-builder-sessions')
WHERE EXISTS (
  SELECT 1 FROM cron.job WHERE jobname = 'cleanup-old-prompt-builder-sessions'
);

SELECT cron.schedule(
  'cleanup-old-prompt-builder-sessions',
  '15 3 * * *',
  $$SELECT cleanup_old_prompt_builder_sessions()$$
);
