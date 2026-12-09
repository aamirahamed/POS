-- The order of the Today list, set by dragging on the dashboard (2026-12-09). Lower comes first; a task
-- without one (just added, or just picked) goes at the bottom. Kept on the task so every device and agent
-- reads the list in the same order.

ALTER TABLE public.lifemap_tasks ADD COLUMN IF NOT EXISTS today_order integer;

-- A task picked for a different day starts at the bottom of that day's list, whoever moves it
CREATE OR REPLACE FUNCTION public.lifemap_task_today_order() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.today_on IS DISTINCT FROM OLD.today_on AND NEW.today_order IS NOT DISTINCT FROM OLD.today_order THEN
        NEW.today_order := NULL;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS lifemap_tasks_today_order ON public.lifemap_tasks;
CREATE TRIGGER lifemap_tasks_today_order BEFORE UPDATE ON public.lifemap_tasks
    FOR EACH ROW EXECUTE FUNCTION public.lifemap_task_today_order();

-- The agents' view, with the order (new columns can only go at the end)
CREATE OR REPLACE VIEW public.lifemap_task_list WITH (security_invoker = true) AS
SELECT t.user_id, t.id, t.text, t.status, t.type, t.owner, t.priority, t.due_on, t.today_on, t.remind_at, t.notes,
       t.created_by, t.external_key, t.position, t.completed_at, t.created_at, t.updated_at,
       t.milestone_id, m.label AS milestone,
       p.id AS project_id, p.label AS project,
       d.id AS domain_id, d.label AS domain,
       d.label || ' › ' || p.label || ' › ' || m.label AS path,
       t.today_order
FROM public.lifemap_tasks t
JOIN public.lifemap_nodes m ON m.user_id = t.user_id AND m.id = t.milestone_id
JOIN public.lifemap_nodes p ON p.user_id = m.user_id AND p.id = m.parent_id
JOIN public.lifemap_nodes d ON d.user_id = p.user_id AND d.id = p.parent_id;
