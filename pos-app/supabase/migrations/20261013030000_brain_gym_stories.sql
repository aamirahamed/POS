-- Brain Gym phase 3: the story bank. STAR stories from Aamir's career, tagged by competency. The Story
-- Builder drafts them and keeps follow-up questions (gaps) where a story lacks numbers or detail; each
-- answer is folded back into the story and kept in `answered` as the source.

CREATE TABLE IF NOT EXISTS public.bg_stories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    title text NOT NULL,
    context text, -- where and when, e.g. "Mygate · Product Manager · 2024"
    situation text NOT NULL DEFAULT '',
    task text NOT NULL DEFAULT '',
    action text NOT NULL DEFAULT '',
    result text NOT NULL DEFAULT '',
    competencies text[] NOT NULL DEFAULT '{}',
    strength text NOT NULL DEFAULT 'solid' CHECK (strength IN ('strong', 'solid', 'thin')),
    gaps jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{ id, question, why }]
    answered jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{ question, answer, at }]
    position integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_bg_stories_user ON public.bg_stories(user_id, position);

ALTER TABLE public.bg_stories ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage their own brain gym stories" ON public.bg_stories
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
