-- Plan approval from MCP, auto-approve, and documents stored in POS
-- (docs/specs/JOB_OUTREACH.md → A4).
--
-- 1. Who approved a CV and cover letter plan, and when. One function does the
--    approval for the app's button and the hosted connector's approve_plan, so
--    both behave the same: only a plan waiting for approval moves, and approving
--    twice changes nothing.
-- 2. A per-user setting: plans Claude starts through MCP can skip approval.
--    The choice is stamped on the queue item when the plan is queued.
-- 3. A private bucket for the built files. Claude Code on the Mac uploads them
--    (service role); the app and the hosted connector read them only through
--    signed links, under the policy below.

-- ── 1. Approval ──────────────────────────────────────────────────────────────

ALTER TABLE public.jobs
    ADD COLUMN IF NOT EXISTS docs_approved_at timestamptz,
    ADD COLUMN IF NOT EXISTS docs_approved_by text;

ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_docs_approved_by_check;
ALTER TABLE public.jobs
    ADD CONSTRAINT jobs_docs_approved_by_check CHECK (docs_approved_by IS NULL OR docs_approved_by IN ('aamir-app', 'claude-mcp', 'claude-mcp-auto'));

-- Returns { changed, status, approved_by, approved_at }. Runs as the caller, so
-- row-level security limits it to the caller's own jobs.
CREATE OR REPLACE FUNCTION public.approve_docs_plan(p_job_id uuid, p_by text, p_note text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
    j public.jobs%ROWTYPE;
    stamp text;
BEGIN
    IF p_by NOT IN ('aamir-app', 'claude-mcp', 'claude-mcp-auto') THEN
        RAISE EXCEPTION 'approved_by must be aamir-app, claude-mcp or claude-mcp-auto';
    END IF;

    SELECT * INTO j FROM public.jobs WHERE id = p_job_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No job with ID %', p_job_id;
    END IF;

    IF j.docs_status IS DISTINCT FROM 'waiting_on_you' OR j.docs_plan IS NULL THEN
        RETURN jsonb_build_object('changed', false, 'status', j.docs_status, 'approved_by', j.docs_approved_by, 'approved_at', j.docs_approved_at);
    END IF;

    stamp := to_char(now() AT TIME ZONE 'Australia/Melbourne', 'FMDD Mon');
    UPDATE public.jobs SET
        docs_status = 'approved',
        docs_approved_at = now(),
        docs_approved_by = p_by,
        docs_message = NULL,
        docs_updated_at = now(),
        notes = CASE
            WHEN nullif(trim(coalesce(p_note, '')), '') IS NULL THEN notes
            WHEN notes IS NULL OR notes = '' THEN stamp || ': ' || trim(p_note)
            ELSE notes || E'\n\n' || stamp || ': ' || trim(p_note)
        END,
        updated_at = now()
    WHERE id = p_job_id;

    INSERT INTO public.job_activities (job_id, user_id, type, content, activity_date)
    VALUES (p_job_id, j.user_id, 'note', CASE p_by
        WHEN 'aamir-app' THEN 'Approved the CV and cover letter plan'
        WHEN 'claude-mcp' THEN 'CV and cover letter plan approved by Claude (MCP)'
        ELSE 'CV and cover letter plan auto-approved (started by Claude)'
    END, now());

    RETURN jsonb_build_object('changed', true, 'status', 'approved', 'approved_by', p_by, 'approved_at', now());
END;
$$;

REVOKE ALL ON FUNCTION public.approve_docs_plan(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_docs_plan(uuid, text, text) TO authenticated, service_role;

-- ── 2. Auto-approve ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.job_settings (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    auto_approve_claude_plans boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.job_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users manage their own job settings" ON public.job_settings;
CREATE POLICY "Users manage their own job settings" ON public.job_settings FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Who queued an item ('app' or 'claude-mcp'), and whether its plan may skip approval
-- (set from the setting when Claude queues it; plans from the app always wait).
ALTER TABLE public.job_queue
    ADD COLUMN IF NOT EXISTS requested_by text NOT NULL DEFAULT 'app',
    ADD COLUMN IF NOT EXISTS auto_approve boolean NOT NULL DEFAULT false;

-- ── 3. Document storage ──────────────────────────────────────────────────────
-- Files live at <user id>/<job id>/<kind>.<ext>. Only PDF and plain text, 10 MB each.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('job-docs', 'job-docs', false, 10485760, ARRAY['application/pdf', 'text/plain'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760, allowed_mime_types = ARRAY['application/pdf', 'text/plain'];

-- Read access (what signed links need) to your own folder only. No insert, update
-- or delete policy: only the Mac's service role writes here.
DROP POLICY IF EXISTS "Users read their own job documents" ON storage.objects;
CREATE POLICY "Users read their own job documents" ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'job-docs' AND (storage.foldername(name))[1] = auth.uid()::text);
