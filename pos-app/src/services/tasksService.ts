// To-dos are Life Map tasks. Sam (and, later, the dashboard) adds them through the database function
// lifemap_add_task, the same one the MCP server uses, so every agent places tasks the same way.
// Placement rules: agent-rules/task-placement.md. The MCP twin of this file: mcp-server/src/tasksService.ts.

import { supabase } from '@/lib/supabase';
import { LifeMapStatus } from '@/types/lifemap';

export const TASK_STATUSES: LifeMapStatus[] = ['not_started', 'in_progress', 'blocked', 'parked', 'done', 'dropped'];
const PRIORITIES = ['low', 'medium', 'high'];
const TYPES = ['task', 'decision', 'idea', 'bug'];
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const melbourneToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date());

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

export interface AddTaskResult {
    task_id: string;
    milestone_id: string;
    project_id: string;
    domain_id: string;
    path: string;
    created_project: boolean;
    created_milestone: boolean;
    already_existed: boolean;
}

export const addTask = async (a: AddTaskArgs, createdBy: 'sam' | 'me'): Promise<AddTaskResult> => {
    if (a.due_on && !isDate(a.due_on)) throw new Error('due_on must be YYYY-MM-DD');
    if (a.priority && !PRIORITIES.includes(a.priority)) throw new Error(`priority must be one of ${PRIORITIES.join(', ')}`);
    if (a.type && !TYPES.includes(a.type)) throw new Error(`type must be one of ${TYPES.join(', ')}`);
    const { data, error } = await supabase.rpc('lifemap_add_task', {
        p_text: a.text,
        p_milestone_id: a.milestone_id || null,
        p_project_id: a.project_id || null,
        p_domain_id: a.domain_id || null,
        p_new_project: a.new_project || null,
        p_new_milestone: a.new_milestone || null,
        p_due_on: a.due_on || null,
        p_priority: a.priority || null,
        p_notes: a.notes || null,
        p_type: a.type || 'task',
        p_owner: a.owner || 'me',
        p_created_by: createdBy,
        p_external_key: a.external_key || null,
    });
    if (error) throw new Error(error.message);
    return data as AddTaskResult;
};

export interface UpdateTaskArgs {
    text?: string;
    status?: string;
    completed?: boolean;
    priority?: string | null;
    due_on?: string | null;
    today?: boolean;
    notes?: string | null;
    type?: string;
    move_to_milestone_id?: string;
}

export const updateTask = async (taskId: string, a: UpdateTaskArgs) => {
    const patch: Record<string, unknown> = {};
    if (a.text !== undefined) patch.text = a.text;
    const status = a.status ?? (a.completed === undefined ? undefined : a.completed ? 'done' : 'not_started');
    if (status !== undefined) {
        if (!TASK_STATUSES.includes(status as LifeMapStatus)) throw new Error(`status must be one of ${TASK_STATUSES.join(', ')}`);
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
    if (a.move_to_milestone_id !== undefined) patch.milestone_id = a.move_to_milestone_id;
    if (!Object.keys(patch).length) throw new Error('Nothing to change');

    const { error } = await supabase.from('lifemap_tasks').update(patch).eq('id', taskId);
    if (error) throw new Error(error.message);
    const { data, error: readError } = await supabase.from('lifemap_task_list')
        .select('id, text, status, priority, due_on, today_on, path').eq('id', taskId).maybeSingle();
    if (readError) throw new Error(readError.message);
    if (!data) throw new Error(`Task ${taskId} not found`);
    return data;
};

export type TaskView = 'today' | 'overdue' | 'upcoming' | 'open' | 'recent' | 'done';

export interface TaskListItem {
    id: string;
    text: string;
    status: LifeMapStatus;
    type: string;
    priority: string | null;
    due_on: string | null;
    today_on: string | null;
    notes: string | null;
    created_by: string | null;
    created_at: string;
    completed_at: string | null;
    milestone_id: string;
    project_id: string;
    domain_id: string;
    path: string;
}

// Today: picked for today or due today, plus anything overdue. Upcoming: due in the next `days` days.
// Recent: added in the last `days` days. Done: completed in the last `days` days.
export const listTasks = async (view: TaskView = 'open', opts: { project_id?: string; milestone_id?: string; domain_id?: string; query?: string; days?: number; limit?: number } = {}) => {
    const today = melbourneToday();
    const days = opts.days ?? 7;
    const plus = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    let q = supabase.from('lifemap_task_list')
        .select('id, text, status, type, priority, due_on, today_on, notes, created_by, created_at, completed_at, milestone_id, project_id, domain_id, path');
    if (view === 'done') q = q.eq('status', 'done').gte('completed_at', `${plus(-days)}T00:00:00Z`);
    else q = q.in('status', ['not_started', 'in_progress', 'blocked']);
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
    return { today, view, tasks: (data ?? []) as TaskListItem[] };
};
