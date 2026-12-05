// What the to-do views show, worked out from the Life Map (tasks live inside milestones). Pure functions,
// so the rules are tested in taskSelectors.test.ts.
//
// Today = tasks picked for today, plus tasks due today. Finished ones stay (ticked) for the rest of the
// day. Overdue tasks are suggested in the morning, never forced onto Today. Unfinished picks from an
// earlier day don't roll over by themselves: they're offered as "from yesterday".

import { LifeMapNode, LifeMapTask } from '@/types/lifemap';

export interface TaskItem {
    task: LifeMapTask;
    milestoneId: string;
    milestone: string;
    projectId: string;
    project: string;
    domainId: string;
    domain: string;
    path: string;
    hue: number;
}

const OPEN = new Set(['not_started', 'in_progress', 'blocked']);
export const isOpen = (t: LifeMapTask) => OPEN.has(t.status ?? (t.completed ? 'done' : 'not_started'));
export const isDone = (t: LifeMapTask) => (t.status ?? (t.completed ? 'done' : 'not_started')) === 'done';

export const addDays = (date: string, n: number) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
};

// The Melbourne calendar date of an epoch-ms time
export const melbourneDate = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date(ms));

// Every task with its milestone, project and domain
export const flattenTasks = (nodes: LifeMapNode[]): TaskItem[] => {
    const byId = new Map(nodes.map(n => [n.id, n]));
    const items: TaskItem[] = [];
    for (const m of nodes) {
        if (m.type !== 'milestone' || !m.data.tasks?.length) continue;
        const p = byId.get(m.data.parentId ?? '');
        const d = p ? byId.get(p.data.parentId ?? '') : undefined;
        for (const task of m.data.tasks) {
            items.push({
                task,
                milestoneId: m.id,
                milestone: m.data.label,
                projectId: p?.id ?? '',
                project: p?.data.label ?? '',
                domainId: d?.id ?? '',
                domain: d?.data.label ?? '',
                path: [d?.data.label, p?.data.label, m.data.label].filter(Boolean).join(' › '),
                hue: m.data.hue ?? p?.data.hue ?? d?.data.hue ?? 230,
            });
        }
    }
    return items;
};

const doneToday = (t: LifeMapTask, today: string) => isDone(t) && typeof t.completedAt === 'number' && melbourneDate(t.completedAt) === today;

const isOnToday = (t: LifeMapTask, today: string) => t.todayOn === today || t.dueOn === today;

// Picked for today or due today: open ones, and ones finished today
export const todayList = (items: TaskItem[], today: string): TaskItem[] =>
    items
        .filter(i => isOnToday(i.task, today) && (isOpen(i.task) || doneToday(i.task, today)))
        .sort((a, b) => Number(isDone(a.task)) - Number(isDone(b.task))
            || Number(b.task.dueOn === today) - Number(a.task.dueOn === today)
            || rankPriority(a.task) - rankPriority(b.task)
            || (a.task.createdAt ?? 0) - (b.task.createdAt ?? 0));

const rankPriority = (t: LifeMapTask) => (t.priority === 'high' ? 0 : t.priority === 'medium' ? 1 : t.priority === 'low' ? 3 : 2);

export interface Suggestions {
    fromYesterday: TaskItem[]; // picked for an earlier day, not finished
    overdue: TaskItem[];
    dueSoon: TaskItem[]; // due in the next 3 days
    highPriority: TaskItem[];
    recentlyAdded: TaskItem[]; // added by Sam or Claude in the last 7 days
}

// The morning shortlist. Each task appears in the first group it fits; nothing already on Today.
export const suggestions = (items: TaskItem[], today: string): Suggestions => {
    const open = items.filter(i => isOpen(i.task) && !isOnToday(i.task, today));
    const taken = new Set<string>();
    const take = (pred: (i: TaskItem) => boolean, sort?: (a: TaskItem, b: TaskItem) => number) => {
        const list = open.filter(i => !taken.has(i.task.id) && pred(i));
        if (sort) list.sort(sort);
        list.forEach(i => taken.add(i.task.id));
        return list;
    };
    const byDue = (a: TaskItem, b: TaskItem) => (a.task.dueOn ?? '').localeCompare(b.task.dueOn ?? '');
    const weekAgo = Date.parse(`${addDays(today, -7)}T00:00:00Z`);
    return {
        fromYesterday: take(i => !!i.task.todayOn && i.task.todayOn < today, (a, b) => (b.task.todayOn ?? '').localeCompare(a.task.todayOn ?? '')),
        overdue: take(i => !!i.task.dueOn && i.task.dueOn < today, byDue),
        dueSoon: take(i => !!i.task.dueOn && i.task.dueOn > today && i.task.dueOn <= addDays(today, 3), byDue),
        highPriority: take(i => i.task.priority === 'high'),
        recentlyAdded: take(i => (i.task.createdBy === 'sam' || i.task.createdBy === 'claude') && (i.task.createdAt ?? 0) >= weekAgo,
            (a, b) => (b.task.createdAt ?? 0) - (a.task.createdAt ?? 0)),
    };
};

// Due after today and within `days` days, not already on Today
export const upcoming = (items: TaskItem[], today: string, days = 7) =>
    items.filter(i => isOpen(i.task) && i.task.dueOn && i.task.dueOn > today && i.task.dueOn <= addDays(today, days) && i.task.todayOn !== today)
        .sort((a, b) => (a.task.dueOn ?? '').localeCompare(b.task.dueOn ?? ''));

// Added by Sam or Claude in the last `days` days, still open: the ones to check were filed well
export const recentlyAddedByAgents = (items: TaskItem[], today: string, days = 7) => {
    const since = Date.parse(`${addDays(today, -days)}T00:00:00Z`);
    return items.filter(i => isOpen(i.task) && (i.task.createdBy === 'sam' || i.task.createdBy === 'claude') && (i.task.createdAt ?? 0) >= since)
        .sort((a, b) => (b.task.createdAt ?? 0) - (a.task.createdAt ?? 0));
};

// Short form of a due date for badges: "Today", "Tomorrow", "Overdue 3d", "Fri 12 Dec"
export const dueLabel = (dueOn: string, today: string): { text: string; tone: 'overdue' | 'today' | 'soon' | 'later' } => {
    if (dueOn === today) return { text: 'Due today', tone: 'today' };
    if (dueOn < today) {
        const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueOn}T00:00:00Z`)) / 86_400_000);
        return { text: `Overdue ${days}d`, tone: 'overdue' };
    }
    if (dueOn === addDays(today, 1)) return { text: 'Tomorrow', tone: 'soon' };
    const d = new Date(`${dueOn}T00:00:00Z`);
    const text = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
    return { text, tone: dueOn <= addDays(today, 3) ? 'soon' : 'later' };
};
