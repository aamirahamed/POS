-- Job autopilot (docs/specs/JOB_OUTREACH.md → Autopilot). "Create plan" on a job
-- queues one item that a worker on Aamir's Mac hands to Claude Code (headless):
-- career-ops evaluation, people to reach, and a CV and cover letter plan that
-- Aamir approves in POS before anything is built. Confirming a person queues
-- their message draft automatically.

-- New queue kinds: the whole plan, and the evaluation on its own.
ALTER TABLE public.job_queue DROP CONSTRAINT IF EXISTS job_queue_kind_check;
ALTER TABLE public.job_queue
    ADD CONSTRAINT job_queue_kind_check CHECK (kind IN ('create_plan', 'evaluate', 'find_people', 'draft_intro', 'draft_followup', 'gambit_company'));

-- The worker counts its attempts so a run that never picks an item up can't loop.
ALTER TABLE public.job_queue ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;

-- The CV and cover letter plan now waits in POS: Claude saves it (docs_plan,
-- status waiting_on_you), Aamir approves (status approved) or asks for changes
-- (status requested, with his note), and the worker builds once approved.
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS docs_plan text;
ALTER TABLE public.jobs DROP CONSTRAINT IF EXISTS jobs_docs_status_check;
ALTER TABLE public.jobs
    ADD CONSTRAINT jobs_docs_status_check CHECK (docs_status IS NULL OR docs_status = ANY (ARRAY['requested', 'in_progress', 'waiting_on_you', 'approved', 'ready', 'failed']));

-- Pressing "Reach out" on a person queues their first message, once.
CREATE OR REPLACE FUNCTION public.job_contacts_queue_draft()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.status = 'confirmed' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'confirmed')
       AND NOT EXISTS (SELECT 1 FROM public.contact_messages m WHERE m.contact_id = NEW.id AND m.purpose = 'intro')
       AND NOT EXISTS (SELECT 1 FROM public.job_queue q WHERE q.contact_id = NEW.id AND q.kind = 'draft_intro' AND q.status IN ('requested', 'in_progress'))
    THEN
        INSERT INTO public.job_queue (user_id, kind, job_id, company_id, contact_id)
        VALUES (NEW.user_id, 'draft_intro', NEW.job_id, NEW.company_id, NEW.id);
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS job_contacts_queue_draft ON public.job_contacts;
CREATE TRIGGER job_contacts_queue_draft AFTER INSERT OR UPDATE OF status ON public.job_contacts
    FOR EACH ROW EXECUTE FUNCTION public.job_contacts_queue_draft();
