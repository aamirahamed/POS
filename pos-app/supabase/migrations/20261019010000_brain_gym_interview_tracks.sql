-- Brain Gym: a BA interview rep and BA mock interview beside the PM ones. The Session Builder writes both
-- tracks; each morning Aamir picks BA, PM or both, and the module he didn't pick is removed.

ALTER TABLE public.bg_modules DROP CONSTRAINT IF EXISTS bg_modules_module_key_check;
ALTER TABLE public.bg_modules ADD CONSTRAINT bg_modules_module_key_check CHECK (module_key IN (
    'recall', 'ai_briefing', 'interview_rep', 'think', 'numbers', 'lesson', 'history', 'close',
    'mock_interview', 'weekly_review', 'teardown', 'ba_rep', 'ba_mock'
));

-- The interview tracks chosen for the day ('ba', 'pm'); null until he chooses
ALTER TABLE public.bg_days ADD COLUMN IF NOT EXISTS tracks text[];
