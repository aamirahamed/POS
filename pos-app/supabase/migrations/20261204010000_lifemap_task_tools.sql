-- To-dos, phase 2: one set of task operations shared by every agent (Sam in the browser, Claude through
-- the MCP server). Adding a task, including finding or creating its home, is one database function, so
-- both agents behave the same. Placement rules for the agents: pos-app/agent-rules/task-placement.md.

-- ── completed_at follows status, whoever writes the task ─────────────────────

CREATE OR REPLACE FUNCTION public.lifemap_task_completed_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status = 'done' THEN
        NEW.completed_at := coalesce(NEW.completed_at, now());
    ELSE
        NEW.completed_at := NULL;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER lifemap_tasks_completed_at BEFORE INSERT OR UPDATE OF status, completed_at ON public.lifemap_tasks
    FOR EACH ROW EXECUTE FUNCTION public.lifemap_task_completed_at();

-- ── Every task with its home ──────────────────────────────────────────────────

CREATE OR REPLACE VIEW public.lifemap_task_list WITH (security_invoker = true) AS
SELECT t.user_id, t.id, t.text, t.status, t.type, t.owner, t.priority, t.due_on, t.today_on, t.remind_at, t.notes,
       t.created_by, t.external_key, t.position, t.completed_at, t.created_at, t.updated_at,
       t.milestone_id, m.label AS milestone,
       p.id AS project_id, p.label AS project,
       d.id AS domain_id, d.label AS domain,
       d.label || ' › ' || p.label || ' › ' || m.label AS path
FROM public.lifemap_tasks t
JOIN public.lifemap_nodes m ON m.user_id = t.user_id AND m.id = t.milestone_id
JOIN public.lifemap_nodes p ON p.user_id = m.user_id AND p.id = m.parent_id
JOIN public.lifemap_nodes d ON d.user_id = p.user_id AND d.id = p.parent_id;

GRANT SELECT ON public.lifemap_task_list TO authenticated, service_role;

-- ── Adding a task, with its home ──────────────────────────────────────────────
-- The home is one of:
--   p_milestone_id                                   an existing milestone
--   p_project_id + p_new_milestone                   a milestone under an existing project
--   p_domain_id + p_new_project + p_new_milestone    a new project and milestone under a domain
-- A "new" project or milestone whose name matches an existing one in the same place is reused, so an
-- agent can't create duplicates. Runs as the caller: RLS applies in the app; the MCP server (service
-- role) passes p_user_id.

CREATE OR REPLACE FUNCTION public.lifemap_add_task(
    p_text text,
    p_milestone_id text DEFAULT NULL,
    p_project_id text DEFAULT NULL,
    p_domain_id text DEFAULT NULL,
    p_new_project text DEFAULT NULL,
    p_new_milestone text DEFAULT NULL,
    p_due_on date DEFAULT NULL,
    p_today boolean DEFAULT false,
    p_priority text DEFAULT NULL,
    p_notes text DEFAULT NULL,
    p_type text DEFAULT 'task',
    p_owner text DEFAULT 'me',
    p_created_by text DEFAULT NULL,
    p_external_key text DEFAULT NULL,
    p_user_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE
    uid uuid := coalesce(auth.uid(), p_user_id);
    stamp text := (extract(epoch FROM clock_timestamp()) * 1000)::bigint::text;
    node record;
    v_domain_id text;
    v_project_id text;
    v_milestone_id text;
    created_project boolean := false;
    created_milestone boolean := false;
    existing record;
    v_task_id text;
    v_position integer;
BEGIN
    IF uid IS NULL THEN
        RAISE EXCEPTION 'No user: sign in, or pass p_user_id from a trusted server';
    END IF;
    IF auth.uid() IS NOT NULL AND p_user_id IS NOT NULL AND p_user_id <> auth.uid() THEN
        RAISE EXCEPTION 'p_user_id does not match the signed-in user';
    END IF;
    IF coalesce(btrim(p_text), '') = '' THEN
        RAISE EXCEPTION 'The task needs some text';
    END IF;

    -- The same agent request twice (a retry) returns the task it already made
    IF p_external_key IS NOT NULL THEN
        SELECT * INTO existing FROM public.lifemap_task_list WHERE user_id = uid AND external_key = p_external_key;
        IF FOUND THEN
            RETURN jsonb_build_object('task_id', existing.id, 'milestone_id', existing.milestone_id, 'project_id', existing.project_id,
                'domain_id', existing.domain_id, 'path', existing.path, 'created_project', false, 'created_milestone', false, 'already_existed', true);
        END IF;
    END IF;

    IF p_milestone_id IS NOT NULL THEN
        SELECT * INTO node FROM public.lifemap_nodes WHERE user_id = uid AND id = p_milestone_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'No milestone with ID "%"', p_milestone_id;
        ELSIF node.type <> 'milestone' THEN
            RAISE EXCEPTION '"%" (%) is a %, not a milestone. Pass its ID as p_project_id or p_domain_id with a new milestone (and project) name instead.', node.label, node.id, node.type;
        END IF;
        v_milestone_id := node.id;
    ELSE
        IF coalesce(btrim(p_new_milestone), '') = '' THEN
            RAISE EXCEPTION 'Choose a home for the task: an existing milestone (p_milestone_id), or a new milestone name (p_new_milestone) under a project or domain';
        END IF;

        IF p_project_id IS NOT NULL THEN
            SELECT * INTO node FROM public.lifemap_nodes WHERE user_id = uid AND id = p_project_id;
            IF NOT FOUND OR node.type <> 'project' THEN
                RAISE EXCEPTION '"%" is not a project', p_project_id;
            END IF;
            v_project_id := node.id;
        ELSIF p_domain_id IS NOT NULL THEN
            SELECT * INTO node FROM public.lifemap_nodes WHERE user_id = uid AND id = p_domain_id;
            IF NOT FOUND OR node.type <> 'domain' THEN
                RAISE EXCEPTION '"%" is not a domain', p_domain_id;
            END IF;
            IF coalesce(btrim(p_new_project), '') = '' THEN
                RAISE EXCEPTION 'A new home under a domain needs a project name (p_new_project) as well as a milestone name';
            END IF;
            -- Reuse a project of the same name under this domain
            SELECT id INTO v_project_id FROM public.lifemap_nodes
                WHERE user_id = uid AND parent_id = node.id AND type = 'project' AND lower(btrim(label)) = lower(btrim(p_new_project)) LIMIT 1;
            IF v_project_id IS NULL THEN
                v_project_id := 'pjt-' || stamp || '-' || floor(random() * 1000)::int;
                INSERT INTO public.lifemap_nodes (user_id, id, type, parent_id, label, status, data)
                VALUES (uid, v_project_id, 'project', node.id, btrim(p_new_project), 'not_started',
                        jsonb_build_object('expanded', true, 'hue', coalesce(node.data -> 'hue', '210'::jsonb)));
                created_project := true;
            END IF;
        ELSE
            RAISE EXCEPTION 'Choose where the new milestone goes: p_project_id (existing project) or p_domain_id with p_new_project';
        END IF;

        -- Reuse a milestone of the same name under this project
        SELECT id INTO v_milestone_id FROM public.lifemap_nodes
            WHERE user_id = uid AND parent_id = v_project_id AND type = 'milestone' AND lower(btrim(label)) = lower(btrim(p_new_milestone)) LIMIT 1;
        IF v_milestone_id IS NULL THEN
            v_milestone_id := 'm-' || stamp || '-' || floor(random() * 1000)::int;
            INSERT INTO public.lifemap_nodes (user_id, id, type, parent_id, label, status, data)
            SELECT uid, v_milestone_id, 'milestone', v_project_id, btrim(p_new_milestone), 'not_started',
                   jsonb_build_object('expanded', false, 'hue', coalesce(p.data -> 'hue', '210'::jsonb), 'resources', '[]'::jsonb)
            FROM public.lifemap_nodes p WHERE p.user_id = uid AND p.id = v_project_id;
            created_milestone := true;
        END IF;
    END IF;

    SELECT count(*) INTO v_position FROM public.lifemap_tasks WHERE user_id = uid AND milestone_id = v_milestone_id;
    v_task_id := 'task-' || stamp || '-' || floor(random() * 1000)::int;
    INSERT INTO public.lifemap_tasks (user_id, id, milestone_id, text, type, owner, position, priority, due_on, today_on, notes, created_by, external_key)
    VALUES (uid, v_task_id, v_milestone_id, btrim(p_text), coalesce(p_type, 'task'), coalesce(p_owner, 'me'), v_position, p_priority, p_due_on,
            CASE WHEN p_today THEN (now() AT TIME ZONE 'Australia/Melbourne')::date END, nullif(btrim(p_notes), ''), p_created_by, p_external_key);

    SELECT * INTO existing FROM public.lifemap_task_list WHERE user_id = uid AND id = v_task_id;
    RETURN jsonb_build_object('task_id', v_task_id, 'milestone_id', v_milestone_id, 'project_id', existing.project_id,
        'domain_id', existing.domain_id, 'path', existing.path, 'created_project', created_project, 'created_milestone', created_milestone,
        'already_existed', false);
END $$;

GRANT EXECUTE ON FUNCTION public.lifemap_add_task(text, text, text, text, text, text, date, boolean, text, text, text, text, text, text, uuid)
    TO authenticated, service_role;
