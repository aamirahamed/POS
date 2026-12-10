-- Job outreach, follow-ups and outcomes (docs/specs/JOB_OUTREACH.md).
-- POS holds the people, messages, reminders and outcomes; Claude Code researches
-- people and drafts messages through the MCP server (service role). Aamir sends
-- every message himself.

-- Lower-cased company name without legal suffixes, so "Zeller Pty Ltd" and
-- "Zeller" match, and LinkedIn connections can be matched to companies.
CREATE OR REPLACE FUNCTION public.job_company_key(name text)
RETURNS text
LANGUAGE sql IMMUTABLE
AS $$
    SELECT btrim(regexp_replace(
        regexp_replace(lower(coalesce(name, '')), '\m(pty|ltd|limited|inc|llc|plc|co|corp|corporation|group|holdings|australia|aust)\M\.?', ' ', 'g'),
        '[^a-z0-9]+', ' ', 'g'))
$$;

-- One row per employer: jobs, people and connections meet here.
CREATE TABLE IF NOT EXISTS public.job_companies (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name text NOT NULL,
    name_key text NOT NULL,
    aliases text[] NOT NULL DEFAULT '{}',
    careers_url text,
    target_rank integer,          -- set for companies on the target list (no-ad outreach)
    target_status text NOT NULL DEFAULT 'not_started' CHECK (target_status IN ('not_started', 'researching', 'outreach', 'paused')),
    notes text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, name_key)
);

ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES public.job_companies(id) ON DELETE SET NULL;

-- A person at a company, optionally tied to one job.
CREATE TABLE IF NOT EXISTS public.job_contacts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    company_id uuid NOT NULL REFERENCES public.job_companies(id) ON DELETE CASCADE,
    job_id uuid REFERENCES public.jobs(id) ON DELETE SET NULL,
    name text NOT NULL,
    title text,
    kind text NOT NULL DEFAULT 'peer' CHECK (kind IN ('hiring_manager', 'recruiter', 'peer', 'mutual')),
    linkedin_url text,
    email text,                   -- only when publicly listed (e.g. in the ad)
    source text NOT NULL DEFAULT 'claude_research' CHECK (source IN ('claude_research', 'linkedin_connection', 'manual')),
    evidence_url text,            -- where Claude found them
    why text,                     -- one line on why this person
    status text NOT NULL DEFAULT 'suggested' CHECK (status IN (
        'suggested',     -- found by Claude, waiting for Aamir
        'confirmed',     -- Aamir agreed to reach out
        'connect_sent',  -- LinkedIn request sent without a note
        'connected',     -- request accepted; the drafted message can go
        'messaged',      -- message or email sent
        'replied',
        'no_reply',
        'dismissed'
    )),
    next_action_on date,
    status_changed_at timestamptz NOT NULL DEFAULT now(),
    notes text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS job_contacts_linkedin_key ON public.job_contacts(user_id, linkedin_url) WHERE linkedin_url IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_job_contacts_job ON public.job_contacts(job_id);
CREATE INDEX IF NOT EXISTS idx_job_contacts_company ON public.job_contacts(company_id);

-- Drafted and sent messages, per person.
CREATE TABLE IF NOT EXISTS public.contact_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    contact_id uuid NOT NULL REFERENCES public.job_contacts(id) ON DELETE CASCADE,
    channel text NOT NULL CHECK (channel IN ('linkedin_message', 'email')),
    purpose text NOT NULL DEFAULT 'intro' CHECK (purpose IN ('intro', 'follow_up_1', 'follow_up_2')),
    subject text,                 -- emails only
    draft text NOT NULL,          -- Claude's draft
    final_text text,              -- Aamir's edit, if any
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent')),
    sent_at timestamptz,
    replied_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_contact_messages_contact ON public.contact_messages(contact_id);
CREATE INDEX IF NOT EXISTS idx_contact_messages_sent ON public.contact_messages(user_id, sent_at);

-- Aamir's LinkedIn connections, from LinkedIn's own data export. Replaced on each import.
CREATE TABLE IF NOT EXISTS public.linkedin_connections (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    first_name text,
    last_name text,
    linkedin_url text,
    email text,
    company text,
    company_key text,
    position text,
    connected_on date,
    imported_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_linkedin_connections_company ON public.linkedin_connections(user_id, company_key);

-- Work queued for Claude Code ("run the job queue").
CREATE TABLE IF NOT EXISTS public.job_queue (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('find_people', 'draft_intro', 'draft_followup', 'gambit_company')),
    job_id uuid REFERENCES public.jobs(id) ON DELETE CASCADE,
    company_id uuid REFERENCES public.job_companies(id) ON DELETE CASCADE,
    contact_id uuid REFERENCES public.job_contacts(id) ON DELETE CASCADE,
    status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'in_progress', 'waiting_on_you', 'ready', 'failed')),
    note text,                    -- Aamir's note
    message text,                 -- Claude's report
    requested_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_job_queue_open ON public.job_queue(user_id, status, requested_at);

-- Outcomes: a separate status for applications that went quiet, the date he
-- applied (follow-ups count from it) and how the application came about.
ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_status_check;
ALTER TABLE public.jobs
    ADD CONSTRAINT jobs_status_check CHECK (status = ANY (ARRAY['wishlist', 'applied', 'interviewing', 'offer', 'rejected', 'archived', 'unavailable', 'no_reply']));
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS applied_at timestamptz;
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS source_channel text CHECK (source_channel IN ('direct', 'agency', 'referral', 'outreach'));

-- Backfill: applied_at from the first "Moved to applied" activity, else the last update.
UPDATE public.jobs j
SET applied_at = coalesce(
    (SELECT min(a.activity_date) FROM public.job_activities a
     WHERE a.job_id = j.id AND a.type = 'status_change' AND a.content ILIKE 'Moved to applied%'),
    j.updated_at)
WHERE j.applied_at IS NULL AND j.status IN ('applied', 'interviewing', 'offer', 'rejected');

-- Set applied_at the first time a job moves to applied, from any writer.
CREATE OR REPLACE FUNCTION public.jobs_set_applied_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.status = 'applied' AND NEW.applied_at IS NULL THEN
        NEW.applied_at := now();
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS jobs_set_applied_at ON public.jobs;
CREATE TRIGGER jobs_set_applied_at BEFORE INSERT OR UPDATE OF status ON public.jobs
    FOR EACH ROW EXECUTE FUNCTION public.jobs_set_applied_at();

-- Backfill companies from existing jobs and link them.
INSERT INTO public.job_companies (user_id, name, name_key)
SELECT DISTINCT ON (user_id, public.job_company_key(company)) user_id, company, public.job_company_key(company)
FROM public.jobs
WHERE public.job_company_key(company) <> ''
ORDER BY user_id, public.job_company_key(company), created_at DESC
ON CONFLICT (user_id, name_key) DO NOTHING;

UPDATE public.jobs j
SET company_id = c.id
FROM public.job_companies c
WHERE j.company_id IS NULL AND c.user_id = j.user_id AND c.name_key = public.job_company_key(j.company);

-- New jobs from any writer (app, extension, career-ops) get their company, created if needed.
CREATE OR REPLACE FUNCTION public.jobs_link_company()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    k text := public.job_company_key(NEW.company);
    cid uuid;
BEGIN
    IF NEW.company_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.company IS NOT DISTINCT FROM OLD.company) THEN
        RETURN NEW;
    END IF;
    IF k = '' THEN
        RETURN NEW;
    END IF;
    SELECT id INTO cid FROM public.job_companies WHERE user_id = NEW.user_id AND name_key = k;
    IF cid IS NULL THEN
        INSERT INTO public.job_companies (user_id, name, name_key) VALUES (NEW.user_id, NEW.company, k)
        ON CONFLICT (user_id, name_key) DO UPDATE SET updated_at = now()
        RETURNING id INTO cid;
    END IF;
    NEW.company_id := cid;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS jobs_link_company ON public.jobs;
CREATE TRIGGER jobs_link_company BEFORE INSERT OR UPDATE OF company ON public.jobs
    FOR EACH ROW EXECUTE FUNCTION public.jobs_link_company();

-- Row level security: the app reads and edits; Claude writes through the MCP server.
ALTER TABLE public.job_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contact_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.linkedin_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_queue ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage their own companies" ON public.job_companies FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users manage their own contacts" ON public.job_contacts FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users manage their own contact messages" ON public.contact_messages FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users manage their own connections" ON public.linkedin_connections FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users manage their own job queue" ON public.job_queue FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
