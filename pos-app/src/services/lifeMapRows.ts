// The Life Map is stored one row per node (lifemap_nodes) and per task (lifemap_tasks); see
// supabase/migrations/20261204000000_lifemap_rows.sql. The app keeps its in-memory shape (nodes with
// data.tasks, edges for the canvas), so this file converts between the two, and saves only the rows that
// changed since the last load or save. That way the app no longer overwrites what Sam or Claude changed
// elsewhere in the map.

import { Edge } from '@xyflow/react';
import { supabase } from '@/lib/supabase';
import { LifeMapNode, LifeMapStatus, LifeMapTask, NodeType } from '@/types/lifemap';

interface NodeRow {
    user_id: string;
    id: string;
    type: NodeType;
    parent_id: string | null;
    label: string;
    status: string | null;
    data: Record<string, unknown>;
    created_at: string;
}

interface TaskRow {
    user_id: string;
    id: string;
    milestone_id: string;
    text: string;
    status: LifeMapStatus;
    type: NonNullable<LifeMapTask['type']>;
    owner: NonNullable<LifeMapTask['owner']>;
    position: number | null;
    priority: LifeMapTask['priority'] | null;
    due_on: string | null;
    today_on: string | null;
    today_order: number | null;
    remind_at: string | null;
    notes: string | null;
    created_by: string | null;
    external_key: string | null;
    extra: Record<string, unknown>;
    completed_at: string | null;
    created_at: string;
}

const NODE_COLUMNS = 'user_id, id, type, parent_id, label, status, data, created_at, updated_at';
const TASK_COLUMNS = 'user_id, id, milestone_id, text, status, type, owner, position, priority, due_on, today_on, today_order, remind_at, notes, created_by, external_key, extra, completed_at, created_at, updated_at';

// Node data kept in columns, or not worth storing (editing is transient UI state)
const NODE_DATA_OMIT = new Set(['label', 'status', 'parentId', 'tasks', 'editing', 'createdAt', 'updatedAt']);
const TASK_FIELDS = new Set(['id', 'text', 'completed', 'status', 'type', 'owner', 'position', 'priority', 'dueOn', 'todayOn', 'todayOrder', 'remindAt',
    'notes', 'createdBy', 'externalKey', 'external_key', 'createdAt', 'updatedAt', 'completedAt']);

const toIso = (ms: number | null | undefined) => (typeof ms === 'number' ? new Date(ms).toISOString() : null);
const toMs = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : null);
const STATUSES: LifeMapStatus[] = ['not_started', 'in_progress', 'blocked', 'parked', 'done', 'dropped'];

// ── Rows → map ────────────────────────────────────────────────────────────────

const ZINDEX: Record<NodeType, number> = { center: 100, domain: 50, project: 15, milestone: 10 };
const EDGE_STYLE: Record<Exclude<NodeType, 'center'>, Partial<Edge>> = {
    domain: { type: 'step', zIndex: 10 },
    project: { type: 'smoothstep', zIndex: 3 },
    milestone: { type: 'default', zIndex: 1 },
};

const rowToTask = (r: TaskRow): LifeMapTask => ({
    ...(r.extra ?? {}),
    id: r.id,
    text: r.text,
    completed: r.status === 'done',
    status: r.status,
    type: r.type,
    owner: r.owner,
    position: r.position ?? undefined,
    priority: r.priority ?? undefined,
    dueOn: r.due_on ?? undefined,
    todayOn: r.today_on ?? undefined,
    todayOrder: r.today_order ?? undefined,
    remindAt: r.remind_at ?? undefined,
    notes: r.notes ?? undefined,
    createdBy: r.created_by ?? undefined,
    externalKey: r.external_key ?? undefined,
    createdAt: toMs(r.created_at) ?? undefined,
    completedAt: toMs(r.completed_at),
});

// Builds the app's nodes (tasks inside their milestone) and the parent edges the canvas draws
export const rowsToMap = (nodeRows: NodeRow[], taskRows: TaskRow[]): { nodes: LifeMapNode[]; edges: Edge[] } => {
    const tasksByMilestone = new Map<string, TaskRow[]>();
    for (const t of taskRows) tasksByMilestone.set(t.milestone_id, [...(tasksByMilestone.get(t.milestone_id) ?? []), t]);

    const byId = new Map(nodeRows.map(r => [r.id, r]));
    // A node is hidden while any ancestor is collapsed
    const collapsedAbove = (r: NodeRow): boolean => {
        let p = r.parent_id ? byId.get(r.parent_id) : undefined;
        while (p) {
            if (p.data?.expanded === false) return true;
            p = p.parent_id ? byId.get(p.parent_id) : undefined;
        }
        return false;
    };

    const nodes: LifeMapNode[] = nodeRows.map(r => {
        const tasks = r.type === 'milestone'
            ? (tasksByMilestone.get(r.id) ?? [])
                .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.created_at.localeCompare(b.created_at))
                .map(rowToTask)
            : undefined;
        return {
            id: r.id,
            type: r.type,
            position: { x: 0, y: 0 },
            hidden: collapsedAbove(r),
            zIndex: ZINDEX[r.type],
            ...(r.type === 'center' ? { draggable: false } : {}),
            data: {
                ...r.data,
                label: r.label,
                ...(r.status ? { status: r.status as LifeMapNode['data']['status'] } : {}),
                ...(r.parent_id ? { parentId: r.parent_id } : {}),
                ...(tasks ? { tasks } : {}),
                createdAt: toMs(r.created_at) ?? undefined,
            },
        };
    });

    const edges: Edge[] = nodeRows
        .filter((r): r is NodeRow & { type: Exclude<NodeType, 'center'> } => r.type !== 'center' && !!r.parent_id)
        .map(r => ({
            id: `e-${r.parent_id}-${r.id}`,
            source: r.parent_id!,
            target: r.id,
            animated: false,
            sourceHandle: 'source-bottom',
            targetHandle: 'target-top',
            ...EDGE_STYLE[r.type],
        }));

    return { nodes, edges };
};

// ── Map → rows ────────────────────────────────────────────────────────────────

const nodeToRow = (userId: string, node: LifeMapNode, centerId: string | undefined): NodeRow => {
    const data: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node.data)) if (!NODE_DATA_OMIT.has(k) && v !== undefined) data[k] = v;
    return {
        user_id: userId,
        id: node.id,
        type: node.type,
        // Domains hang off the center; older app code leaves their parentId empty
        parent_id: node.type === 'center' ? null : node.type === 'domain' ? (centerId ?? null) : (node.data.parentId ?? null),
        label: node.data.label ?? '',
        status: (node.data.status as string | undefined) ?? null,
        data,
        created_at: toIso(node.data.createdAt) ?? new Date(0).toISOString(),
    };
};

const taskToRow = (userId: string, milestoneId: string, t: LifeMapTask): TaskRow => {
    const extra: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(t)) if (!TASK_FIELDS.has(k) && v !== undefined) extra[k] = v;
    const status: LifeMapStatus = t.status && STATUSES.includes(t.status) ? t.status : t.completed ? 'done' : 'not_started';
    return {
        user_id: userId,
        id: t.id,
        milestone_id: milestoneId,
        text: t.text,
        status,
        type: t.type ?? 'task',
        owner: t.owner ?? 'me',
        position: t.position ?? null, // order falls back to creation time
        priority: t.priority ?? null,
        due_on: t.dueOn ?? null,
        today_on: t.todayOn ?? null,
        today_order: t.todayOrder ?? null,
        remind_at: t.remindAt ?? null,
        notes: t.notes ?? null,
        created_by: t.createdBy ?? 'me',
        external_key: t.externalKey ?? null,
        extra,
        completed_at: status === 'done' ? toIso(t.completedAt) : null,
        created_at: toIso(t.createdAt) ?? new Date().toISOString(),
    };
};

const mapToRows = (userId: string, nodes: LifeMapNode[]) => {
    const centerId = nodes.find(n => n.type === 'center')?.id;
    const nodeRows = nodes.map(n => nodeToRow(userId, n, centerId));
    const taskRows = nodes
        .filter(n => n.type === 'milestone')
        .flatMap(n => (n.data.tasks ?? []).map(t => taskToRow(userId, n.id, t)));
    return { nodeRows, taskRows };
};

// ── What the database holds, as last loaded or saved ──────────────────────────

const saved = { nodes: new Map<string, string>(), tasks: new Map<string, string>() };
let loaded = false;

// Compares rows the way the database stores them: object keys in any order, timestamps in any format.
// created_at and updated_at are left out (set by the database), and so is user_id.
const sortKeys = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v && typeof v === 'object') {
        return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined)
            .sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sortKeys(x)]));
    }
    return v;
};
const OMIT_FROM_FINGERPRINT = ['user_id', 'created_at', 'updated_at'];
const fingerprint = (row: NodeRow | TaskRow): string => {
    const rest: Record<string, unknown> = { ...row };
    for (const k of OMIT_FROM_FINGERPRINT) delete rest[k];
    if ('milestone_id' in row) {
        rest.remind_at = toMs(row.remind_at);
        rest.completed_at = toMs(row.completed_at);
    }
    return JSON.stringify(sortKeys(rest));
};

const remember = (nodeRows: NodeRow[], taskRows: TaskRow[]) => {
    saved.nodes = new Map(nodeRows.map(r => [r.id, fingerprint(r)]));
    saved.tasks = new Map(taskRows.map(r => [r.id, fingerprint(r)]));
    loaded = true;
};

// ── Loading ───────────────────────────────────────────────────────────────────

export const fetchLifeMapRows = async (userId: string): Promise<{ nodeRows: NodeRow[]; taskRows: TaskRow[] }> => {
    const [nodes, tasks] = await Promise.all([
        supabase.from('lifemap_nodes').select(NODE_COLUMNS).eq('user_id', userId),
        supabase.from('lifemap_tasks').select(TASK_COLUMNS).eq('user_id', userId),
    ]);
    if (nodes.error) throw new Error(`Failed to load the Life Map: ${nodes.error.message}`);
    if (tasks.error) throw new Error(`Failed to load tasks: ${tasks.error.message}`);
    return { nodeRows: (nodes.data ?? []) as NodeRow[], taskRows: (tasks.data ?? []) as TaskRow[] };
};

// Loads the map and records it as the saved state, so the next save writes only what changes after this
export const loadLifeMap = async (userId: string) => {
    const { nodeRows, taskRows } = await fetchLifeMapRows(userId);
    remember(nodeRows, taskRows);
    return rowsToMap(nodeRows, taskRows);
};

// True when the database differs from what this app last loaded or saved (someone else changed it)
export const differsFromSaved = (nodeRows: NodeRow[], taskRows: TaskRow[]) =>
    nodeRows.length !== saved.nodes.size || taskRows.length !== saved.tasks.size
    || nodeRows.some(r => saved.nodes.get(r.id) !== fingerprint(r))
    || taskRows.some(r => saved.tasks.get(r.id) !== fingerprint(r));

export const acceptRemote = (nodeRows: NodeRow[], taskRows: TaskRow[]) => {
    remember(nodeRows, taskRows);
    return rowsToMap(nodeRows, taskRows);
};

// ── Saving ────────────────────────────────────────────────────────────────────

const DEPTH: Record<NodeType, number> = { center: 0, domain: 1, project: 2, milestone: 3 };

// Upserts in one statement; if the database rejects it (one bad row fails the lot), retries row by row
// so the valid rows still save. Returns the ids that saved; rejected rows stay unsaved and are retried
// with the next save.
const upsertRows = async <R extends { id: string; created_at?: string }>(table: string, rows: R[], isNew: (id: string) => boolean): Promise<string[]> => {
    const payload = rows.map(r => (isNew(r.id) ? r : { ...r, created_at: undefined }));
    const { error } = await supabase.from(table).upsert(payload, { onConflict: 'user_id,id' });
    if (!error) return rows.map(r => r.id);
    const ok: string[] = [];
    for (const row of payload) {
        const { error: rowError } = await supabase.from(table).upsert(row, { onConflict: 'user_id,id' });
        if (rowError) console.error(`Life Map: ${table} row ${row.id} was rejected: ${rowError.message}`);
        else ok.push(row.id);
    }
    return ok;
};

let queue: Promise<void> = Promise.resolve();
let inFlight = 0;
export const isSaving = () => inFlight > 0;
// Resolves once every queued save has finished
export const whenSaved = () => queue;

const writeChanges = async (userId: string, nodes: LifeMapNode[]) => {
    const { nodeRows, taskRows } = mapToRows(userId, nodes);
    const changedNodes = nodeRows.filter(r => saved.nodes.get(r.id) !== fingerprint(r));
    const changedTasks = taskRows.filter(r => saved.tasks.get(r.id) !== fingerprint(r));
    const nodeIds = new Set(nodeRows.map(r => r.id));
    const taskIds = new Set(taskRows.map(r => r.id));
    const removedNodes = [...saved.nodes.keys()].filter(id => !nodeIds.has(id));
    const removedTasks = [...saved.tasks.keys()].filter(id => !taskIds.has(id));
    if (!changedNodes.length && !changedTasks.length && !removedNodes.length && !removedTasks.length) return;

    // Parents before children, tasks after their milestone, deletions last (they cascade to descendants)
    // created_at only matters on insert; existing rows keep their stored date
    if (changedNodes.length) {
        changedNodes.sort((a, b) => DEPTH[a.type] - DEPTH[b.type]);
        const ok = new Set(await upsertRows('lifemap_nodes', changedNodes, id => !saved.nodes.has(id)));
        for (const r of changedNodes) if (ok.has(r.id)) saved.nodes.set(r.id, fingerprint(r));
    }
    if (changedTasks.length) {
        const ok = new Set(await upsertRows('lifemap_tasks', changedTasks, id => !saved.tasks.has(id)));
        for (const r of changedTasks) if (ok.has(r.id)) saved.tasks.set(r.id, fingerprint(r));
    }
    if (removedTasks.length) {
        const { error } = await supabase.from('lifemap_tasks').delete().eq('user_id', userId).in('id', removedTasks);
        if (error) throw new Error(`Deleting tasks failed: ${error.message}`);
        for (const id of removedTasks) saved.tasks.delete(id);
    }
    if (removedNodes.length) {
        const { error } = await supabase.from('lifemap_nodes').delete().eq('user_id', userId).in('id', removedNodes);
        if (error) throw new Error(`Deleting map items failed: ${error.message}`);
        for (const id of removedNodes) saved.nodes.delete(id);
        // Their tasks went with them (cascade)
        const { taskRows: remaining } = mapToRows(userId, nodes);
        const keep = new Set(remaining.map(r => r.id));
        for (const id of [...saved.tasks.keys()]) if (!keep.has(id)) saved.tasks.delete(id);
    }
};

// Saves what changed since the last load or save. Saves run one at a time, in order. Before the map has
// been loaded nothing is written: a stale copy from this browser must never overwrite the database.
export const saveLifeMapChanges = (userId: string, nodes: LifeMapNode[]): Promise<void> => {
    if (!loaded) return Promise.resolve();
    inFlight++;
    queue = queue
        .then(() => writeChanges(userId, nodes))
        .catch(e => console.error('Life Map save failed:', e))
        .finally(() => { inFlight--; });
    return queue;
};
