-- Networking and roles to review (docs/specs/JOB_OUTREACH.md).
--
-- 1. Roles Claude finds (Claude in the app, career-ops scans) land in a new
--    status, to_review. Aamir qualifies one (moves it to wishlist) before a plan
--    is built, or passes on it (archived).
-- 2. People no longer need a job or a company: the Networking page tracks
--    recruiters, hiring managers and potential referrers on their own. Agency
--    recruiters still sit under their agency when one is given.

ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_status_check;
ALTER TABLE public.jobs
    ADD CONSTRAINT jobs_status_check CHECK (status = ANY (ARRAY['to_review', 'wishlist', 'applied', 'interviewing', 'offer', 'rejected', 'archived', 'unavailable', 'no_reply']));

ALTER TABLE public.job_contacts ALTER COLUMN company_id DROP NOT NULL;

ALTER TABLE public.job_contacts DROP CONSTRAINT IF EXISTS job_contacts_kind_check;
ALTER TABLE public.job_contacts
    ADD CONSTRAINT job_contacts_kind_check CHECK (kind IN ('hiring_manager', 'recruiter', 'referrer', 'peer', 'mutual', 'other'));

CREATE INDEX IF NOT EXISTS idx_job_contacts_user_status ON public.job_contacts(user_id, status, status_changed_at DESC);
