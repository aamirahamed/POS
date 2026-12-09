import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { supabase, MCP_USER_ID } from './supabase.js';

// To-dos are Life Map tasks. Adding one (and creating its home when needed) is the database function
// lifemap_add_task, the same one Sam calls in the app, so both agents place tasks the same way.
// The placement rules every agent follows live in pos-app/agent-rules/task-placement.md.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const readTaskRules = (): string => {
    try {
        return fs.readFileSync(path.resolve(__dirname, '../../agent-rules/task-placement.md'), 'utf8');
    } catch {
        return 'Every task goes in a milestone, inside a project, inside a domain. Use add_task.';
    }
};

const STATUSES = ['not_started', 'in_progress', 'blocked', 'parked', 'done', 'dropped'];
const PRIORITIES = ['low', 'medium', 'high'];
const TYPES = ['task', 'decision', 'idea', 'bug'];
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const melbourneToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date());

// Domains, projects and milestones with their IDs and open task counts: enough to choose a home
export const getMapOutline = async () => {
    const [nodes, tasks] = await Promise.all([
        supabase.from('lifemap_nodes').select('id, type, parent_id, label, status').eq('user_id', MCP_USER_ID).neq('type', 'center'),
        supabase.from('lifemap_tasks').select('milestone_id, status').eq('user_id', MCP_USER_ID),
    ]);
    if (nodes.error) throw new Error(`Failed to read the map: ${nodes.error.message}`);
    if (tasks.error) throw new Error(`Failed to read tasks: ${tasks.error.message}`);
    const open = new Map<string, number>();
    for (const t of tasks.data ?? []) if (!['done', 'dropped'].includes(t.status)) open.set(t.milestone_id, (open.get(t.milestone_id) ?? 0) + 1);
    const all = nodes.data ?? [];
    const childrenOf = (id: string, type: string) => all.filter(n => n.parent_id === id && n.type === type).sort((a, b) => a.label.localeCompare(b.label));
    return all.filter(n => n.type === 'domain').sort((a, b) => a.label.localeCompare(b.label)).map(d => ({
        id: d.id,
        domain: d.label,
        projects: childrenOf(d.id, 'project').map(p => ({
            id: p.id,
            project: p.label,
            status: p.status,
            milestones: childrenOf(p.id, 'milestone').map(m => ({ id: m.id, milestone: m.label, status: m.status, open_tasks: open.get(m.id) ?? 0 })),
        })),
    }));
};

export interface AddTaskArgs {
    text: string;
    milestone_id?: string;
    project_id?: string;
    domain_id?: string;
    new_project?: string;
    new_milestone?: string;
    due_on?: string;
    priority?: string;
    notes?: string;
    type?: string;
    owner?: string;
    external_key?: string;
}

export const addTask = async (a: AddTaskArgs) => {
    if (a.due_on !== undefined && !isDate(a.due_on)) throw new Error('due_on must be YYYY-MM-DD');
    if (a.priority !== undefined && !PRIORITIES.includes(a.priority)) throw new Error(`priority must be one of ${PRIORITIES.join(', ')}`);
    if (a.type !== undefined && !TYPES.includes(a.type)) throw new Error(`type must be one of ${TYPES.join(', ')}`);
    const { data, error } = await supabase.rpc('lifemap_add_task', {
        p_text: a.text,
        p_milestone_id: a.milestone_id ?? null,
        p_project_id: a.project_id ?? null,
        p_domain_id: a.domain_id ?? null,
        p_new_project: a.new_project ?? null,
        p_new_milestone: a.new_milestone ?? null,
        p_due_on: a.due_on ?? null,
        p_priority: a.priority ?? null,
        p_notes: a.notes ?? null,
        p_type: a.type ?? 'task',
        p_owner: a.owner ?? 'me',
        p_created_by: 'claude',
        p_external_key: a.external_key ?? null,
        p_user_id: MCP_USER_ID,
    });
    if (error) throw new Error(error.message);
    await supabase.from('lifemap_activity').insert({
        user_id: MCP_USER_ID, node_id: data.milestone_id, task_id: data.task_id, actor: 'claude', action: 'task_added',
        detail: `Added task "${a.text}" to ${data.path}${data.created_project ? ' (new project)' : data.created_milestone ? ' (new milestone)' : ''}`,
    });
    return data as { task_id: string; milestone_id: string; project_id: string; domain_id: string; path: string; created_project: boolean; created_milestone: boolean; already_existed: boolean };
};

export interface UpdateTaskArgs {
    task_id: string;
    node_id?: string; // older callers pass the milestone; it must match if given
    text?: string;
    completed?: boolean;
    status?: string;
    priority?: string | null;
    due_on?: string | null;
    today?: boolean;
    notes?: string | null;
    type?: string;
    owner?: string;
    position?: number;
    move_to_milestone_id?: string;
}

export const updateTaskById = async (a: UpdateTaskArgs) => {
    const { data: task, error: readError } = await supabase.from('lifemap_task_list').select('id, milestone_id, text, path')
        .eq('user_id', MCP_USER_ID).eq('id', a.task_id).maybeSingle();
    if (readError) throw new Error(`Failed to read task: ${readError.message}`);
    if (!task || (a.node_id && a.node_id !== task.milestone_id)) throw new Error(`Task ${a.task_id} not found`);

    const patch: Record<string, unknown> = {};
    if (a.text !== undefined) patch.text = a.text;
    const status = a.status ?? (a.completed === undefined ? undefined : a.completed ? 'done' : 'not_started');
    if (status !== undefined) {
        if (!STATUSES.includes(status)) throw new Error(`status must be one of ${STATUSES.join(', ')}`);
        patch.status = status;
    }
    if (a.priority !== undefined) {
        if (a.priority !== null && !PRIORITIES.includes(a.priority)) throw new Error(`priority must be one of ${PRIORITIES.join(', ')}, or null`);
        patch.priority = a.priority;
    }
    if (a.due_on !== undefined) {
        if (a.due_on !== null && !isDate(a.due_on)) throw new Error('due_on must be YYYY-MM-DD, or null to clear it');
        patch.due_on = a.due_on;
    }
    if (a.today !== undefined) patch.today_on = a.today ? melbourneToday() : null;
    if (a.notes !== undefined) patch.notes = a.notes;
    if (a.type !== undefined) {
        if (!TYPES.includes(a.type)) throw new Error(`type must be one of ${TYPES.join(', ')}`);
        patch.type = a.type;
    }
    if (a.owner !== undefined) patch.owner = a.owner;
    if (a.position !== undefined) patch.position = a.position;
    if (a.move_to_milestone_id !== undefined) patch.milestone_id = a.move_to_milestone_id;
    if (!Object.keys(patch).length) throw new Error('Nothing to change');

    const { error } = await supabase.from('lifemap_tasks').update(patch).eq('user_id', MCP_USER_ID).eq('id', a.task_id);
    if (error) throw new Error(error.message);

    const { data: after } = await supabase.from('lifemap_task_list').select('id, text, status, priority, due_on, today_on, path')
        .eq('user_id', MCP_USER_ID).eq('id', a.task_id).single();
    await supabase.from('lifemap_activity').insert({
        user_id: MCP_USER_ID, node_id: after?.path ? (patch.milestone_id as string | undefined) ?? task.milestone_id : task.milestone_id,
        task_id: a.task_id, actor: 'claude', action: 'task_updated', detail: `Updated "${after?.text ?? task.text}": ${Object.keys(patch).join(', ')}`,
    });
    return after;
};

export const deleteTaskById = async (taskId: string, nodeId?: string) => {
    let q = supabase.from('lifemap_tasks').delete().eq('user_id', MCP_USER_ID).eq('id', taskId);
    if (nodeId) q = q.eq('milestone_id', nodeId);
    const { data, error } = await q.select('id, milestone_id, text');
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error(`Task ${taskId} not found`);
    await supabase.from('lifemap_activity').insert({ user_id: MCP_USER_ID, node_id: data[0].milestone_id, task_id: taskId, actor: 'claude', action: 'task_deleted', detail: `Deleted "${data[0].text}"` });
};

export type TaskView = 'today' | 'overdue' | 'upcoming' | 'open' | 'recent' | 'done';

// Today: picked for today or due today, plus anything overdue. Upcoming: due in the next `days` days.
// Recent: added in the last `days` days. Done: completed in the last `days` days.
export const listTasks = async (view: TaskView = 'open', opts: { project_id?: string; milestone_id?: string; domain_id?: string; query?: string; days?: number; limit?: number } = {}) => {
    const today = melbourneToday();
    const days = opts.days ?? 7;
    const plus = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    let q = supabase.from('lifemap_task_list')
        .select('id, text, status, type, priority, due_on, today_on, notes, created_by, created_at, completed_at, milestone_id, project_id, domain_id, path')
        .eq('user_id', MCP_USER_ID);
    const openStatuses = ['not_started', 'in_progress', 'blocked'];
    if (view === 'done') q = q.eq('status', 'done').gte('completed_at', `${plus(-days)}T00:00:00Z`);
    else q = q.in('status', openStatuses);
    if (view === 'today') q = q.or(`today_on.eq.${today},due_on.lte.${today}`);
    if (view === 'overdue') q = q.lt('due_on', today);
    if (view === 'upcoming') q = q.gt('due_on', today).lte('due_on', plus(days));
    if (view === 'recent') q = q.gte('created_at', `${plus(-days)}T00:00:00Z`);
    if (opts.project_id) q = q.eq('project_id', opts.project_id);
    if (opts.milestone_id) q = q.eq('milestone_id', opts.milestone_id);
    if (opts.domain_id) q = q.eq('domain_id', opts.domain_id);
    if (opts.query) q = q.ilike('text', `%${opts.query.replace(/[%_]/g, m => `\\${m}`)}%`);
    q = view === 'recent' ? q.order('created_at', { ascending: false })
        : view === 'done' ? q.order('completed_at', { ascending: false })
            : view === 'today' ? q.order('today_order', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true }) // his own order
                : q.order('due_on', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true });
    const { data, error } = await q.limit(opts.limit ?? 100);
    if (error) throw new Error(`Failed to list tasks: ${error.message}`);
    return { today, view, tasks: data ?? [] };
};
