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

-- 3. Стартові персональні правила користувача (додаються один раз, якщо таблиця порожня)
INSERT INTO public.ai_memories (category, content, source, is_active)
SELECT v.category, v.content, 'seed', TRUE
FROM (
  VALUES
    (
      'lifestyle',
      'Зараз я тимчасово безробітній (у перехідному періоді / живу з накопичень та резерву). Побутові покупки в будь-який час доби — це нормальне забезпечення життя, а у фінансових порадах головний пріоритет — збереження ліквідності, контроль Runway та обережне витрачання без зайвих ризиків.'
    ),
    (
      'investment',
      'Інвестиції в закордонні Акції / ETF (зокрема через іноземних брокерів на кшталт IBKR) не в пріоритеті через українську податкову специфіку (18% ПДФО + 5% ВЗ, декларування курсової різниці) і складність/комісії поповнення брокера. Є лише одна невелика позиція в ETF (VEA на IBKR ~$117), щодо якої розглядається продаж. Пріоритетні напрями: ОВДП, нерухомість (Inzhur REIT), валютна подушка безпеки (кеш/скарбнички) та помірна частка криптовалюти.'
    )
) AS v(category, content)
WHERE NOT EXISTS (SELECT 1 FROM public.ai_memories LIMIT 1);
