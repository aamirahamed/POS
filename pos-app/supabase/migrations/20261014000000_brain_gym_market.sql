-- Brain Gym phase 3: market analysis. The Market Analyst collects real PM postings (Melbourne, Sydney,
-- remote Australia), extracts each one's requirements against a fixed taxonomy, and builds the
-- requirements matrix with Aamir's readiness against it. Runs monthly and on demand, in stages
-- (collect -> analyse, repeated -> synthesise), each stage a separate call of bg-market.

CREATE TABLE IF NOT EXISTS public.bg_market_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'collecting' CHECK (status IN ('collecting', 'analysing', 'synthesising', 'done', 'failed')),
    stats jsonb NOT NULL DEFAULT '{}'::jsonb, -- counts per stage, shown while it runs
    insights jsonb, -- { headline, points[] } written by the synthesis
    error text,
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz
);

-- Postings are kept across runs, so the sample grows; the matrix uses the recent ones.
CREATE TABLE IF NOT EXISTS public.bg_job_postings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    run_id uuid REFERENCES public.bg_market_runs(id) ON DELETE SET NULL,
    url text NOT NULL,
    source text NOT NULL, -- 'search', 'greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workday', 'amazon', 'atlassian'
    title text NOT NULL,
    company text,
    location text,
    description text, -- trimmed plain text
    status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'analysed', 'out_of_scope', 'gone', 'failed')),
    level text CHECK (level IN ('apm', 'pm', 'senior', 'adjacent')),
    company_group text CHECK (company_group IN ('big_tech', 'scaleup', 'enterprise', 'other')),
    extracted jsonb, -- { domain, years_min, ai_role, salary, requirements: [{ key, text, must }] }
    first_seen date NOT NULL DEFAULT CURRENT_DATE,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, url)
);

-- The requirements matrix, rebuilt by each run
CREATE TABLE IF NOT EXISTS public.bg_requirements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    req_key text NOT NULL,
    name text NOT NULL,
    category text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('buildable', 'fixed')),
    stats jsonb NOT NULL, -- { core, core_must, by_level: {apm,pm,senior,adjacent}, by_group: {...} } as shares 0-1, plus counts
    examples jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{ text, company, title }]
    readiness text CHECK (readiness IN ('ready', 'partial', 'gap')),
    evidence jsonb NOT NULL DEFAULT '[]'::jsonb, -- [{ type: 'story' | 'project' | 'experience' | 'practice', ref, note }]
    next_step text, -- buildable: what to practise; fixed: how to handle it in an interview
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, req_key)
);

CREATE INDEX IF NOT EXISTS idx_bg_market_runs_user ON public.bg_market_runs(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_bg_job_postings_user ON public.bg_job_postings(user_id, status, first_seen);

ALTER TABLE public.bg_market_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bg_job_postings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bg_requirements ENABLE ROW LEVEL SECURITY;

-- The app only reads these; bg-market writes them with the service role
CREATE POLICY "Users read their own market runs" ON public.bg_market_runs FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users read their own job postings" ON public.bg_job_postings FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users read their own requirements" ON public.bg_requirements FOR SELECT USING (auth.uid() = user_id);
