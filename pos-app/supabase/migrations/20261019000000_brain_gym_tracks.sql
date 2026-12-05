-- Brain Gym: two interview tracks, Senior BA (primary) and PM. The market analysis collects postings for
-- both and keeps a requirements matrix per track.

ALTER TABLE public.bg_job_postings ADD COLUMN IF NOT EXISTS track text NOT NULL DEFAULT 'pm' CHECK (track IN ('ba', 'pm'));
ALTER TABLE public.bg_job_postings DROP CONSTRAINT IF EXISTS bg_job_postings_level_check;
ALTER TABLE public.bg_job_postings ADD CONSTRAINT bg_job_postings_level_check
    CHECK (level IN ('apm', 'pm', 'senior', 'adjacent', 'ba', 'senior_ba'));

ALTER TABLE public.bg_requirements ADD COLUMN IF NOT EXISTS track text NOT NULL DEFAULT 'pm' CHECK (track IN ('ba', 'pm'));
ALTER TABLE public.bg_requirements DROP CONSTRAINT IF EXISTS bg_requirements_user_id_req_key_key;
ALTER TABLE public.bg_requirements ADD CONSTRAINT bg_requirements_user_track_key UNIQUE (user_id, track, req_key);
