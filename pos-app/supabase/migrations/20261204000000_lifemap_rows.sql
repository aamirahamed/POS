-- Life Map: one row per node and per task (backlog S6), replacing the single JSON map in life_maps.
-- Saving the whole map meant the last writer won: Sam in the browser and Claude through the MCP
-- server could overwrite each other. Rows also let the database enforce the hierarchy:
--   center > domain > project > milestone > task, and every task belongs to a milestone.
-- life_maps is left untouched as a backup and is no longer written.

-- ── Tables ────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.lifemap_nodes (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    id text NOT NULL,
    type text NOT NULL CHECK (type IN ('center', 'domain', 'project', 'milestone')),
    parent_id text, -- null only for the center
    label text NOT NULL DEFAULT '',
    status text, -- LifeMapStatus; legacy values still appear until backlog A4
    data jsonb NOT NULL DEFAULT '{}'::jsonb, -- everything else the app keeps on a node (hue, notes, resources, ...)
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id),
    -- Deleting a node deletes its descendants and their tasks, as the app always has
    FOREIGN KEY (user_id, parent_id) REFERENCES public.lifemap_nodes(user_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS public.lifemap_tasks (
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    id text NOT NULL,
    milestone_id text NOT NULL, -- every task has a milestone, and through it a project and a domain
    text text NOT NULL,
    status text NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'blocked', 'parked', 'done', 'dropped')),
    type text NOT NULL DEFAULT 'task' CHECK (type IN ('task', 'decision', 'idea', 'bug')),
    owner text NOT NULL DEFAULT 'me' CHECK (owner IN ('me', 'claude')),
    position integer,
    -- For the dashboard's to-do views (Today, Upcoming) and, later, reminders
    priority text CHECK (priority IN ('low', 'medium', 'high')),
    due_on date,
    today_on date, -- picked for the Today list on this date
    remind_at timestamptz,
    notes text,
    created_by text, -- 'me', 'sam' or 'claude'
    external_key text, -- idempotency key for agents
    extra jsonb NOT NULL DEFAULT '{}'::jsonb, -- any other fields an older client stored
    completed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id),
    FOREIGN KEY (user_id, milestone_id) REFERENCES public.lifemap_nodes(user_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX IF NOT EXISTS idx_lifemap_nodes_parent ON public.lifemap_nodes(user_id, parent_id);
CREATE INDEX IF NOT EXISTS idx_lifemap_tasks_milestone ON public.lifemap_tasks(user_id, milestone_id);
CREATE INDEX IF NOT EXISTS idx_lifemap_tasks_open ON public.lifemap_tasks(user_id, status, due_on, today_on);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lifemap_tasks_external_key ON public.lifemap_tasks(user_id, external_key) WHERE external_key IS NOT NULL;

-- ── Hierarchy rules ───────────────────────────────────────────────────────────
-- Checked at commit (deferred), so a parent and its child can be written in either order.

CREATE OR REPLACE FUNCTION public.lifemap_check_node() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    parent_type text;
    expected text;
BEGIN
    -- The row may have been deleted again before commit
    IF NOT EXISTS (SELECT 1 FROM public.lifemap_nodes WHERE user_id = NEW.user_id AND id = NEW.id) THEN
        RETURN NULL;
    END IF;
    expected := CASE NEW.type WHEN 'domain' THEN 'center' WHEN 'project' THEN 'domain' WHEN 'milestone' THEN 'project' END;
    IF NEW.type = 'center' THEN
        IF NEW.parent_id IS NOT NULL THEN
            RAISE EXCEPTION 'The center node has no parent';
        END IF;
        RETURN NULL;
    END IF;
    SELECT type INTO parent_type FROM public.lifemap_nodes WHERE user_id = NEW.user_id AND id = NEW.parent_id;
    IF parent_type IS DISTINCT FROM expected THEN
        RAISE EXCEPTION 'A % must sit under a % (% "%" is under %)', NEW.type, expected, NEW.type, NEW.label, coalesce(parent_type, 'nothing');
    END IF;
    IF NEW.type <> 'milestone' AND EXISTS (SELECT 1 FROM public.lifemap_tasks WHERE user_id = NEW.user_id AND milestone_id = NEW.id) THEN
        RAISE EXCEPTION '"%" has tasks, so it must stay a milestone', NEW.label;
    END IF;
    RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER lifemap_nodes_hierarchy
    AFTER INSERT OR UPDATE OF type, parent_id ON public.lifemap_nodes
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.lifemap_check_node();

CREATE OR REPLACE FUNCTION public.lifemap_check_task() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    node_type text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.lifemap_tasks WHERE user_id = NEW.user_id AND id = NEW.id) THEN
        RETURN NULL;
    END IF;
    SELECT type INTO node_type FROM public.lifemap_nodes WHERE user_id = NEW.user_id AND id = NEW.milestone_id;
    IF node_type IS DISTINCT FROM 'milestone' THEN
        RAISE EXCEPTION 'Tasks belong to a milestone; "%" is a %', NEW.milestone_id, coalesce(node_type, 'missing node');
    END IF;
    RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER lifemap_tasks_milestone
    AFTER INSERT OR UPDATE OF milestone_id ON public.lifemap_tasks
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.lifemap_check_task();

CREATE OR REPLACE FUNCTION public.lifemap_touch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END $$;

CREATE TRIGGER lifemap_nodes_touch BEFORE UPDATE ON public.lifemap_nodes FOR EACH ROW EXECUTE FUNCTION public.lifemap_touch();
CREATE TRIGGER lifemap_tasks_touch BEFORE UPDATE ON public.lifemap_tasks FOR EACH ROW EXECUTE FUNCTION public.lifemap_touch();

-- ── Access ────────────────────────────────────────────────────────────────────

ALTER TABLE public.lifemap_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lifemap_tasks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage their own life map nodes" ON public.lifemap_nodes
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users manage their own life map tasks" ON public.lifemap_tasks
    FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Live updates in the app when an agent changes the map
ALTER PUBLICATION supabase_realtime ADD TABLE public.lifemap_nodes, public.lifemap_tasks;

-- ── Copy the maps over ────────────────────────────────────────────────────────

-- Epoch milliseconds as stored by the app, or null
CREATE OR REPLACE FUNCTION pg_temp.ms_ts(v jsonb) RETURNS timestamptz
LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN jsonb_typeof(v) = 'number' THEN to_timestamp((v #>> '{}')::numeric / 1000) END
$$;

WITH src AS (
    SELECT m.user_id, n AS node,
           (SELECT c ->> 'id' FROM jsonb_array_elements(m.nodes) c WHERE c ->> 'type' = 'center' LIMIT 1) AS center_id
    FROM public.life_maps m, jsonb_array_elements(m.nodes) n
)
INSERT INTO public.lifemap_nodes (user_id, id, type, parent_id, label, status, data, created_at, updated_at)
SELECT user_id,
       node ->> 'id',
       node ->> 'type',
       CASE node ->> 'type' WHEN 'center' THEN NULL WHEN 'domain' THEN center_id ELSE node -> 'data' ->> 'parentId' END,
       coalesce(node -> 'data' ->> 'label', ''),
       node -> 'data' ->> 'status',
       (node -> 'data') - 'label' - 'status' - 'parentId' - 'tasks' - 'editing' - 'createdAt' - 'updatedAt',
       coalesce(pg_temp.ms_ts(node -> 'data' -> 'createdAt'), now()),
       coalesce(pg_temp.ms_ts(node -> 'data' -> 'updatedAt'), pg_temp.ms_ts(node -> 'data' -> 'createdAt'), now())
FROM src
ON CONFLICT (user_id, id) DO NOTHING;

-- Tasks kept directly on a project (only in an old account) get a "Tasks" milestone under it
INSERT INTO public.lifemap_nodes (user_id, id, type, parent_id, label, status, data)
SELECT m.user_id, (n ->> 'id') || '-tasks', 'milestone', n ->> 'id', 'Tasks', 'in_progress', jsonb_build_object('hue', n -> 'data' -> 'hue')
FROM public.life_maps m, jsonb_array_elements(m.nodes) n
WHERE n ->> 'type' = 'project' AND jsonb_array_length(coalesce(n -> 'data' -> 'tasks', '[]'::jsonb)) > 0
ON CONFLICT (user_id, id) DO NOTHING;

INSERT INTO public.lifemap_tasks (user_id, id, milestone_id, text, status, type, owner, position, external_key, extra, completed_at, created_at, updated_at, created_by)
SELECT m.user_id,
       t ->> 'id',
       CASE WHEN n ->> 'type' = 'milestone' THEN n ->> 'id' ELSE (n ->> 'id') || '-tasks' END,
       coalesce(t ->> 'text', ''),
       CASE WHEN t ->> 'status' IN ('not_started', 'in_progress', 'blocked', 'parked', 'done', 'dropped') THEN t ->> 'status'
            WHEN (t ->> 'completed')::boolean THEN 'done' ELSE 'not_started' END,
       CASE WHEN t ->> 'type' IN ('task', 'decision', 'idea', 'bug') THEN t ->> 'type' ELSE 'task' END,
       CASE WHEN t ->> 'owner' IN ('me', 'claude') THEN t ->> 'owner' ELSE 'me' END,
       CASE WHEN jsonb_typeof(t -> 'position') = 'number' THEN (t ->> 'position')::numeric::integer END,
       t ->> 'external_key',
       t - 'id' - 'text' - 'status' - 'completed' - 'type' - 'owner' - 'position' - 'external_key' - 'createdAt' - 'updatedAt' - 'completedAt',
       pg_temp.ms_ts(t -> 'completedAt'),
       coalesce(pg_temp.ms_ts(t -> 'createdAt'), now()),
       coalesce(pg_temp.ms_ts(t -> 'updatedAt'), pg_temp.ms_ts(t -> 'createdAt'), now()),
       'me'
FROM public.life_maps m, jsonb_array_elements(m.nodes) n, jsonb_array_elements(coalesce(n -> 'data' -> 'tasks', '[]'::jsonb)) t
WHERE n ->> 'type' IN ('milestone', 'project')
ON CONFLICT (user_id, id) DO NOTHING;

COMMENT ON TABLE public.life_maps IS 'Frozen backup of the JSON Life Map from before 2026-12-04. The app and MCP server use lifemap_nodes and lifemap_tasks.';
