-- ============================================================
-- Довготривала пам'ять AI-радника (ai_memories)
-- та історія Telegram-дайджестів із feedback loop (ai_digest_history)
-- ============================================================

-- 1. Персональні факти, цілі та правила користувача для Gemini AI
CREATE TABLE IF NOT EXISTS public.ai_memories (
  id BIGSERIAL PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'rule'
    CHECK (category IN ('investment', 'lifestyle', 'goal', 'rule')),
  content TEXT NOT NULL CHECK (char_length(trim(content)) >= 3 AND char_length(content) <= 600),
  source TEXT NOT NULL DEFAULT 'web'
    CHECK (source IN ('web', 'telegram', 'seed')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.ai_memories ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_ai_memories_active_created
  ON public.ai_memories (is_active, created_at DESC);

-- 2. Історія надісланих Telegram-дайджестів та оцінки користувача (👍 / 👎)
CREATE TABLE IF NOT EXISTS public.ai_digest_history (
  id BIGSERIAL PRIMARY KEY,
  digest_type TEXT NOT NULL CHECK (digest_type IN ('weekly', 'cycle')),
  period_key TEXT NOT NULL,
  summary_text TEXT NOT NULL,
  ai_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  feedback TEXT CHECK (feedback IN ('helpful', 'not_helpful')),
  feedback_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.ai_digest_history ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_ai_digest_history_type_created
  ON public.ai_digest_history (digest_type, created_at DESC);

-- Примітка: Персональні правила користувача керуються через UI / API (/api/ai/memories)
-- і не зберігаються у відкритих SQL-міграціях репозиторію.
