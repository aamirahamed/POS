// The POS connector's tools for Claude on the phone and Apple Watch (and anywhere else Claude's hosted
// connectors run). Every query runs as the signed-in user, so row-level security limits it to their data.
// Replies are short plain text, since they're often read aloud.
//
// A focused set: to-dos, plus enough of the map to place them. Deleting projects and editing briefs stay
// with the desktop connector (mcp-server/). Adding a task goes through lifemap_add_task, the same database
// function Sam and the desktop connector use. No Deno- or Node-specific APIs, so scripts can test it.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

type Db = SupabaseClient;

const STATUSES = ['not_started', 'in_progress', 'blocked', 'parked', 'done', 'dropped'];
const OPEN = ['not_started', 'in_progress', 'blocked'];
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

export const melbourneToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date());
const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekday = (date: string) => new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

interface TaskRow {
  id: string; text: string; status: string; type: string; priority: string | null; due_on: string | null; today_on: string | null;
  created_by: string | null; created_at: string; completed_at: string | null; milestone_id: string; milestone: string;
  project_id: string; project: string; domain_id: string; domain: string; path: string;
}
const TASK_COLUMNS = 'id, text, status, type, priority, due_on, today_on, created_by, created_at, completed_at, milestone_id, milestone, project_id, project, domain_id, domain, path';

const describeTask = (t: TaskRow, today: string, withPath = true) => {
  const bits: string[] = [];
  if (t.status === 'done') bits.push('done');
  else if (t.status !== 'not_started') bits.push(t.status.replace('_', ' '));
  if (t.due_on && t.status !== 'done') bits.push(t.due_on === today ? 'due today' : t.due_on < today ? `overdue since ${weekday(t.due_on)}` : `due ${weekday(t.due_on)}`);
  if (t.priority === 'high') bits.push('high priority');
  return `- ${t.text}${withPath ? ` (${t.project} › ${t.milestone})` : ''}${bits.length ? `, ${bits.join(', ')}` : ''} [id ${t.id}]`;
};

const fail = (message: string): never => { throw new Error(message); };

// ── Reading ──────────────────────────────────────────────────────────────────

export type View = 'today' | 'overdue' | 'upcoming' | 'open' | 'recent' | 'done';

export const listTasks = async (db: Db, a: { view?: View; days?: number; project_id?: string; query?: string; limit?: number }) => {
  const today = melbourneToday();
  const view = a.view ?? 'today';
  const days = a.days ?? 7;
  let q = db.from('lifemap_task_list').select(TASK_COLUMNS);
  if (view === 'done') q = q.eq('status', 'done').gte('completed_at', `${addDays(today, -days)}T00:00:00Z`);
  else q = q.in('status', OPEN);
  // Today mirrors the dashboard: picked for today or due today (overdue ones are listed separately), in his own order
  if (view === 'today') q = q.or(`today_on.eq.${today},due_on.eq.${today}`);
  if (view === 'overdue') q = q.lt('due_on', today);
  if (view === 'upcoming') q = q.gt('due_on', today).lte('due_on', addDays(today, days));
  if (view === 'recent') q = q.gte('created_at', `${addDays(today, -days)}T00:00:00Z`);
  if (a.project_id) q = q.eq('project_id', a.project_id);
  if (a.query) q = q.ilike('text', `%${a.query.replace(/[%_]/g, m => `\\${m}`)}%`);
  q = view === 'recent' ? q.order('created_at', { ascending: false })
    : view === 'done' ? q.order('completed_at', { ascending: false })
      : view === 'today' ? q.order('today_order', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true })
        : q.order('due_on', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true });
  const { data, error } = await q.limit(a.limit ?? 30);
  if (error) fail(`Couldn't list tasks: ${error.message}`);
  const tasks = (data ?? []) as TaskRow[];

  // Today also shows tasks finished today, like the dashboard, so progress is visible
  let finished: TaskRow[] = [];
  if (view === 'today') {
    const { data: doneToday } = await db.from('lifemap_task_list').select(TASK_COLUMNS).eq('status', 'done')
      .or(`today_on.eq.${today},due_on.eq.${today}`);
    finished = ((doneToday ?? []) as TaskRow[]).filter(t => t.completed_at && melbourneToday() === new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date(t.completed_at)));
  }

  const label: Record<View, string> = {
    today: 'on Today', overdue: 'overdue', upcoming: `due in the next ${days} days`, open: 'open', recent: `added in the last ${days} days`, done: `done in the last ${days} days`,
  };
  if (!tasks.length && !finished.length) {
    return view === 'today'
      ? `Nothing on Today (${weekday(today)}). Tasks can be added to Today with update_task (today: true).`
      : `No tasks ${label[view]}.`;
  }
  const head = view === 'today' && finished.length
    ? `Today, ${weekday(today)}: ${finished.length} of ${tasks.length + finished.length} done.`
    : `${tasks.length} task${tasks.length === 1 ? '' : 's'} ${label[view]} (today is ${weekday(today)}).`;
  return [head, ...tasks.map(t => describeTask(t, today)), ...(finished.length ? ['Done today:', ...finished.map(t => describeTask(t, today))] : [])].join('\n');
};

// Domains, projects and milestones with IDs: what Claude needs to choose a task's home
export const mapOutline = async (db: Db) => {
  const [nodes, tasks] = await Promise.all([
    db.from('lifemap_nodes').select('id, type, parent_id, label').neq('type', 'center'),
    db.from('lifemap_tasks').select('milestone_id, status'),
  ]);
  if (nodes.error) fail(`Couldn't read the map: ${nodes.error.message}`);
  const open = new Map<string, number>();
  for (const t of tasks.data ?? []) if (OPEN.includes(t.status)) open.set(t.milestone_id, (open.get(t.milestone_id) ?? 0) + 1);
  const all = nodes.data ?? [];
  const kids = (id: string, type: string) => all.filter(n => n.parent_id === id && n.type === type).sort((a, b) => a.label.localeCompare(b.label));
  const lines: string[] = [];
  for (const d of all.filter(n => n.type === 'domain').sort((a, b) => a.label.localeCompare(b.label))) {
    lines.push(`${d.label} [domain ${d.id}]`);
    for (const p of kids(d.id, 'project')) {
      lines.push(`  ${p.label} [project ${p.id}]`);
      for (const m of kids(p.id, 'milestone')) lines.push(`    ${m.label} [milestone ${m.id}]${open.get(m.id) ? ` ${open.get(m.id)} open` : ''}`);
    }
  }
  return lines.join('\n');
};

export const search = async (db: Db, query: string) => {
  const q = `%${query.replace(/[%_]/g, m => `\\${m}`)}%`;
  const [nodes, tasks] = await Promise.all([
    db.from('lifemap_nodes').select('id, type, label').ilike('label', q).neq('type', 'center').limit(15),
    db.from('lifemap_task_list').select(TASK_COLUMNS).ilike('text', q).limit(15),
  ]);
  if (nodes.error || tasks.error) fail(`Search failed: ${(nodes.error ?? tasks.error)!.message}`);
  const today = melbourneToday();
  const lines = [
    ...(nodes.data ?? []).map(n => `- ${n.type} "${n.label}" [${n.type} ${n.id}]`),
    ...((tasks.data ?? []) as TaskRow[]).map(t => describeTask(t, today)),
  ];
  return lines.length ? lines.join('\n') : `Nothing matches "${query}".`;
};

export const project = async (db: Db, projectId: string) => {
  const { data: p, error } = await db.from('lifemap_nodes').select('id, label, type, status').eq('id', projectId).maybeSingle();
  if (error) fail(error.message);
  if (!p || p.type !== 'project') fail(`No project with ID ${projectId}`);
  const { data: tasks } = await db.from('lifemap_task_list').select(TASK_COLUMNS).eq('project_id', projectId).in('status', OPEN);
  const { data: milestones } = await db.from('lifemap_nodes').select('id, label').eq('parent_id', projectId).eq('type', 'milestone');
  const today = melbourneToday();
  const lines = [`${p!.label} [project ${p!.id}]`];
  for (const m of (milestones ?? []).sort((a, b) => a.label.localeCompare(b.label))) {
    const mine = ((tasks ?? []) as TaskRow[]).filter(t => t.milestone_id === m.id);
    lines.push(`  ${m.label} [milestone ${m.id}]${mine.length ? '' : ': no open tasks'}`);
    for (const t of mine) lines.push(`  ${describeTask(t, today, false)}`);
  }
  return lines.join('\n');
};

// What's waiting on him: blocked tasks, open decisions, and anything overdue
export const needsYou = async (db: Db) => {
  const today = melbourneToday();
  const { data, error } = await db.from('lifemap_task_list').select(TASK_COLUMNS).in('status', OPEN)
    .or(`status.eq.blocked,type.eq.decision,due_on.lt.${today}`).order('due_on', { ascending: true, nullsFirst: false }).limit(20);
  if (error) fail(error.message);
  const rows = (data ?? []) as TaskRow[];
  return rows.length ? [`${rows.length} need${rows.length === 1 ? 's' : ''} you:`, ...rows.map(t => describeTask(t, today))].join('\n') : 'Nothing is blocked, overdue or waiting on a decision.';
};

// ── Changing ─────────────────────────────────────────────────────────────────

export interface AddArgs {
  text: string; milestone_id?: string; project_id?: string; domain_id?: string; new_project?: string; new_milestone?: string;
  due_on?: string; priority?: string; notes?: string; type?: string;
}

export const addTask = async (db: Db, a: AddArgs) => {
  if (a.due_on && !isDate(a.due_on)) fail('due_on must be YYYY-MM-DD');
  const { data, error } = await db.rpc('lifemap_add_task', {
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
    p_created_by: 'claude',
  });
  if (error) fail(error.message);
  const made = data.created_project ? ' (new project and milestone)' : data.created_milestone ? ' (new milestone)' : '';
  const when = ['on Today', a.due_on ? `due ${weekday(a.due_on)}` : ''].filter(Boolean).join(', ');
  return `Added "${a.text}" to ${data.path}${made}${when ? `, ${when}` : ''}. [id ${data.task_id}]`;
};

export interface UpdateArgs {
  task_id: string; text?: string; status?: string; done?: boolean; today?: boolean; due_on?: string | null;
  priority?: string | null; notes?: string; move_to_milestone_id?: string;
}

export const updateTask = async (db: Db, a: UpdateArgs) => {
  const patch: Record<string, unknown> = {};
  if (a.text !== undefined) patch.text = a.text;
  const status = a.status ?? (a.done === undefined ? undefined : a.done ? 'done' : 'not_started');
  if (status !== undefined) {
    if (!STATUSES.includes(status)) fail(`status must be one of ${STATUSES.join(', ')}`);
    patch.status = status;
  }
  if (a.today !== undefined) patch.today_on = a.today ? melbourneToday() : null;
  if (a.due_on !== undefined) {
    if (a.due_on !== null && !isDate(a.due_on)) fail('due_on must be YYYY-MM-DD, or null to clear it');
    patch.due_on = a.due_on;
  }
  if (a.priority !== undefined) patch.priority = a.priority;
  if (a.notes !== undefined) patch.notes = a.notes;
  if (a.move_to_milestone_id !== undefined) patch.milestone_id = a.move_to_milestone_id;
  if (!Object.keys(patch).length) fail('Nothing to change');

  const { data, error } = await db.from('lifemap_tasks').update(patch).eq('id', a.task_id).select('id');
  if (error) fail(error.message);
  if (!data?.length) fail(`No task with ID ${a.task_id}`);
  const { data: t } = await db.from('lifemap_task_list').select(TASK_COLUMNS).eq('id', a.task_id).single();
  return `Updated: ${describeTask(t as TaskRow, melbourneToday()).slice(2)}`;
};
