import { supabase, MCP_USER_ID } from './supabase.js';

// The Life Map is stored one row per node (lifemap_nodes) and per task (lifemap_tasks). Every write here
// touches only the rows it changes, so it can't overwrite what the web app or Sam changed elsewhere.
// The database enforces the hierarchy: center > domain > project > milestone > task. Every task
// belongs to a milestone.

export interface LifeMapNode {
    id: string;
    type: string;
    position: { x: number; y: number };
    data: any;
    zIndex?: number;
}

export interface Edge {
    id: string;
    source: string;
    target: string;
    type?: string;
    animated?: boolean;
    zIndex?: number;
    sourceHandle?: string;
    targetHandle?: string;
}

interface NodeRow { id: string; type: string; parent_id: string | null; label: string; status: string | null; data: Record<string, unknown>; created_at: string }
interface TaskRow {
    id: string; milestone_id: string; text: string; status: string; type: string; owner: string; position: number | null;
    priority: string | null; due_on: string | null; today_on: string | null; notes: string | null; created_by: string | null;
    external_key: string | null; extra: Record<string, unknown>; completed_at: string | null; created_at: string;
}

const TASK_STATUSES = ['not_started', 'in_progress', 'blocked', 'parked', 'done', 'dropped'];
const ms = (iso: string | null) => (iso ? new Date(iso).getTime() : null);
const newId = (prefix: string) => `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

const taskForAgent = (t: TaskRow) => ({
    ...(t.extra ?? {}),
    id: t.id,
    text: t.text,
    completed: t.status === 'done',
    status: t.status,
    type: t.type,
    owner: t.owner,
    position: t.position ?? undefined,
    priority: t.priority ?? undefined,
    dueOn: t.due_on ?? undefined,
    todayOn: t.today_on ?? undefined,
    notes: t.notes ?? undefined,
    createdBy: t.created_by ?? undefined,
    external_key: t.external_key ?? undefined,
    createdAt: ms(t.created_at),
    completedAt: ms(t.completed_at),
});

const getNodeRow = async (id: string): Promise<NodeRow | null> => {
    const { data, error } = await supabase.from('lifemap_nodes').select('id, type, parent_id, label, status, data, created_at')
        .eq('user_id', MCP_USER_ID).eq('id', id).maybeSingle();
    if (error) throw new Error(`Failed to read node ${id}: ${error.message}`);
    return data as NodeRow | null;
};

const requireNode = async (id: string, type?: string): Promise<NodeRow> => {
    const node = await getNodeRow(id);
    if (!node) throw new Error(`Node ${id} not found`);
    if (type && node.type !== type) throw new Error(`Node ${id} ("${node.label}") is a ${node.type}, not a ${type}`);
    return node;
};

// The whole map in the shape the tools have always returned: nodes with data.tasks, plus parent edges
export const fetchLifeMap = async () => {
    const [nodes, tasks] = await Promise.all([
        supabase.from('lifemap_nodes').select('id, type, parent_id, label, status, data, created_at').eq('user_id', MCP_USER_ID),
        supabase.from('lifemap_tasks').select('*').eq('user_id', MCP_USER_ID),
    ]);
    if (nodes.error) throw new Error(`Failed to fetch life map: ${nodes.error.message}`);
    if (tasks.error) throw new Error(`Failed to fetch tasks: ${tasks.error.message}`);
    const byMilestone = new Map<string, TaskRow[]>();
    for (const t of (tasks.data ?? []) as TaskRow[]) byMilestone.set(t.milestone_id, [...(byMilestone.get(t.milestone_id) ?? []), t]);

    const mapNodes: LifeMapNode[] = ((nodes.data ?? []) as NodeRow[]).map(r => ({
        id: r.id,
        type: r.type,
        position: { x: 0, y: 0 },
        data: {
            ...r.data,
            label: r.label,
            ...(r.status ? { status: r.status } : {}),
            ...(r.parent_id ? { parentId: r.parent_id } : {}),
            ...(r.type === 'milestone' ? {
                tasks: (byMilestone.get(r.id) ?? [])
                    .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.created_at.localeCompare(b.created_at))
                    .map(taskForAgent),
            } : {}),
        },
    }));
    const edges: Edge[] = mapNodes.filter(n => n.data.parentId).map(n => ({ id: `e-${n.data.parentId}-${n.id}`, source: n.data.parentId, target: n.id }));
    return { nodes: mapNodes, edges };
};

export const logActivity = async (
    nodeId: string | null,
    taskId: string | null,
    actor: 'me' | 'claude',
    action: string,
    detail: string
) => {
    const { error } = await supabase
        .from('lifemap_activity')
        .insert([{
            user_id: MCP_USER_ID,
            node_id: nodeId,
            task_id: taskId,
            actor,
            action,
            detail
        }]);
    if (error) {
        console.error('Failed to log activity:', error.message);
    }
};

const insertNode = async (row: { id: string; type: string; parent_id: string | null; label: string; status?: string; data: Record<string, unknown> }) => {
    const { error } = await supabase.from('lifemap_nodes').insert({ user_id: MCP_USER_ID, ...row });
    if (error) throw new Error(`Failed to create ${row.type} "${row.label}": ${error.message}`);
};

export const createProject = async (parentId: string, label: string) => {
    const parent = await requireNode(parentId, 'domain');
    const projectId = newId('pjt');
    await insertNode({ id: projectId, type: 'project', parent_id: parentId, label, status: 'not_started', data: { expanded: true, hue: parent.data?.hue ?? 210 } });
    await logActivity(projectId, null, 'claude', 'node_created', `Created project "${label}"`);
    return projectId;
};

export const createMilestone = async (parentId: string, label: string) => {
    const parent = await requireNode(parentId, 'project');
    const milestoneId = newId('m');
    await insertNode({ id: milestoneId, type: 'milestone', parent_id: parentId, label, status: 'not_started', data: { expanded: false, hue: parent.data?.hue ?? 210, resources: [] } });
    await logActivity(milestoneId, null, 'claude', 'node_created', `Created milestone "${label}"`);
    return milestoneId;
};

export const addTaskToNode = async (
    nodeId: string,
    taskText: string,
    type?: string,
    owner?: string,
    position?: number,
    external_key?: string
) => {
    const node = await getNodeRow(nodeId);
    if (!node) throw new Error(`Node ${nodeId} not found`);
    if (node.type !== 'milestone') {
        throw new Error(`Tasks must go inside a milestone, and "${node.label}" (${nodeId}) is a ${node.type}. Use an existing milestone under it, or create one with create_milestone first.`);
    }

    // Idempotency: an agent retrying with the same key doesn't create a duplicate
    if (external_key) {
        const { data: existing } = await supabase.from('lifemap_tasks').select('id').eq('user_id', MCP_USER_ID).eq('external_key', external_key).maybeSingle();
        if (existing) return;
    }

    let pos = position;
    if (pos === undefined) {
        const { count } = await supabase.from('lifemap_tasks').select('*', { count: 'exact', head: true }).eq('user_id', MCP_USER_ID).eq('milestone_id', nodeId);
        pos = count ?? 0;
    }
    const taskId = newId('task');
    const { error } = await supabase.from('lifemap_tasks').insert({
        user_id: MCP_USER_ID,
        id: taskId,
        milestone_id: nodeId,
        text: taskText,
        type: type || 'task',
        owner: owner || 'me',
        position: pos,
        external_key: external_key ?? null,
        created_by: 'claude',
    });
    if (error) {
        if (error.code === '23505') return; // the same external_key won a race
        throw new Error(`Failed to add task: ${error.message}`);
    }
    await logActivity(nodeId, taskId, 'claude', 'task_added', `Added task "${taskText}"`);
};

const PILLAR_HUES = [210, 270, 330, 40, 150, 180, 30, 240];

export const createDomain = async (label: string) => {
    const { data: center } = await supabase.from('lifemap_nodes').select('id').eq('user_id', MCP_USER_ID).eq('type', 'center').maybeSingle();
    if (!center) throw new Error('The Life Map has no center node');
    const { count } = await supabase.from('lifemap_nodes').select('*', { count: 'exact', head: true }).eq('user_id', MCP_USER_ID).eq('type', 'domain');
    const domainId = newId('d');
    await insertNode({ id: domainId, type: 'domain', parent_id: center.id, label, data: { expanded: true, hue: PILLAR_HUES[(count ?? 0) % PILLAR_HUES.length] } });
    await logActivity(domainId, null, 'claude', 'node_created', `Created domain "${label}"`);
    return domainId;
};

export const updateNode = async (
    nodeId: string,
    label?: string,
    status?: string,
    manual_status_override?: boolean,
    kind?: string,
    repo_url?: string,
    _position?: { x: number; y: number } // positions are laid out by the app and no longer stored
) => {
    void _position;
    const node = await requireNode(nodeId);
    const data = { ...(node.data ?? {}) };
    if (manual_status_override !== undefined) data.manual_status_override = manual_status_override;
    if (kind !== undefined) data.kind = kind;
    if (repo_url !== undefined) data.repo_url = repo_url;

    const { error } = await supabase.from('lifemap_nodes')
        .update({ ...(label !== undefined ? { label } : {}), ...(status !== undefined ? { status } : {}), data })
        .eq('user_id', MCP_USER_ID).eq('id', nodeId);
    if (error) throw new Error(`Failed to update node ${nodeId}: ${error.message}`);

    let detail = `Updated node`;
    if (label && status) detail = `Updated node label to "${label}" and status to "${status}"`;
    else if (label) detail = `Renamed node to "${label}"`;
    else if (status) detail = `Changed node status to "${status}"`;
    await logActivity(nodeId, null, 'claude', 'node_updated', detail);
};

export const updateTask = async (
    nodeId: string,
    taskId: string,
    text?: string,
    completed?: boolean,
    status?: string,
    type?: string,
    owner?: string,
    position?: number
) => {
    const { data: task, error: readError } = await supabase.from('lifemap_tasks').select('id, milestone_id, status, completed_at')
        .eq('user_id', MCP_USER_ID).eq('id', taskId).maybeSingle();
    if (readError) throw new Error(`Failed to read task ${taskId}: ${readError.message}`);
    if (!task || task.milestone_id !== nodeId) throw new Error(`Task ${taskId} in Node ${nodeId} not found`);

    // completed and status are kept in step; an explicit status wins
    let newStatus: string | undefined = status;
    if (newStatus === undefined && completed !== undefined) newStatus = completed ? 'done' : 'not_started';
    if (newStatus !== undefined && !TASK_STATUSES.includes(newStatus)) throw new Error(`Unknown status "${newStatus}"`);

    const patch: Record<string, unknown> = {};
    if (text !== undefined) patch.text = text;
    if (newStatus !== undefined) {
        patch.status = newStatus;
        patch.completed_at = newStatus === 'done' ? (task.completed_at ?? new Date().toISOString()) : null;
    }
    if (type !== undefined) patch.type = type;
    if (owner !== undefined) patch.owner = owner;
    if (position !== undefined) patch.position = position;

    const { error } = await supabase.from('lifemap_tasks').update(patch).eq('user_id', MCP_USER_ID).eq('id', taskId);
    if (error) throw new Error(`Failed to update task ${taskId}: ${error.message}`);

    let detail = `Updated task`;
    if (text !== undefined && completed !== undefined) detail = `Updated task text to "${text}" and completion to ${completed}`;
    else if (text !== undefined) detail = `Updated task text to "${text}"`;
    else if (completed !== undefined) detail = `Changed task completion to ${completed}`;
    else if (status !== undefined) detail = `Changed task status to ${status}`;
    await logActivity(nodeId, taskId, 'claude', 'task_updated', detail);
};

export const deleteNode = async (nodeId: string) => {
    await requireNode(nodeId);
    // Descendants and their tasks are deleted with it (database cascade)
    const { count } = await supabase.from('lifemap_nodes').select('*', { count: 'exact', head: true }).eq('user_id', MCP_USER_ID);
    const { error } = await supabase.from('lifemap_nodes').delete().eq('user_id', MCP_USER_ID).eq('id', nodeId);
    if (error) throw new Error(`Failed to delete node ${nodeId}: ${error.message}`);
    const { count: after } = await supabase.from('lifemap_nodes').select('*', { count: 'exact', head: true }).eq('user_id', MCP_USER_ID);
    await logActivity(nodeId, null, 'claude', 'node_deleted', `Deleted node and ${Math.max(0, (count ?? 0) - (after ?? 0) - 1)} descendants`);
};

export const deleteTask = async (nodeId: string, taskId: string) => {
    const { data, error } = await supabase.from('lifemap_tasks').delete()
        .eq('user_id', MCP_USER_ID).eq('id', taskId).eq('milestone_id', nodeId).select('id');
    if (error) throw new Error(`Failed to delete task ${taskId}: ${error.message}`);
    if (!data?.length) throw new Error(`Task ${taskId} in Node ${nodeId} not found`);
    await logActivity(nodeId, taskId, 'claude', 'task_deleted', `Deleted task`);
};

export const getProject = async (projectId: string) => {
    const project = await getNodeRow(projectId);
    if (!project) throw new Error(`Project ${projectId} not found`);
    const { data: milestones, error } = await supabase.from('lifemap_nodes').select('id, label, status')
        .eq('user_id', MCP_USER_ID).eq('parent_id', projectId).eq('type', 'milestone');
    if (error) throw new Error(`Failed to read milestones: ${error.message}`);
    const ids = (milestones ?? []).map(m => m.id);
    const { data: tasks } = ids.length
        ? await supabase.from('lifemap_tasks').select('*').eq('user_id', MCP_USER_ID).in('milestone_id', ids)
        : { data: [] as TaskRow[] };

    return {
        id: project.id,
        label: project.label,
        type: 'project',
        status: project.status,
        milestones: (milestones ?? []).map(m => ({
            id: m.id,
            label: m.label,
            status: m.status,
            tasks: ((tasks ?? []) as TaskRow[]).filter(t => t.milestone_id === m.id)
                .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.created_at.localeCompare(b.created_at))
                .map(taskForAgent),
        })),
    };
};

export const getActivity = async (limit: number = 50, projectId?: string, actor?: string) => {
    let query = supabase.from('lifemap_activity').select('*').eq('user_id', MCP_USER_ID).order('created_at', { ascending: false }).limit(limit);
    if (actor) query = query.eq('actor', actor);
    // projectId filtering would require joining or recursive lookup since node_id might be a milestone under the project
    // For simplicity, we just return the raw node_id

    const { data, error } = await query;
    if (error) throw new Error(`Failed to fetch activity: ${error.message}`);
    return data;
};

export const searchMap = async (query: string, _projectId?: string) => {
    void _projectId; // search covers the whole map
    const q = `%${query.replace(/[%_]/g, m => `\\${m}`)}%`;
    const [nodes, tasks] = await Promise.all([
        supabase.from('lifemap_nodes').select('id, label, type').eq('user_id', MCP_USER_ID).ilike('label', q),
        supabase.from('lifemap_tasks').select('id, milestone_id, text, status').eq('user_id', MCP_USER_ID).ilike('text', q),
    ]);
    if (nodes.error) throw new Error(`Search failed: ${nodes.error.message}`);
    if (tasks.error) throw new Error(`Search failed: ${tasks.error.message}`);
    return [
        ...(nodes.data ?? []).map(n => ({ type: 'node', id: n.id, label: n.label, nodeType: n.type })),
        ...(tasks.data ?? []).map(t => ({ type: 'task', id: t.id, nodeId: t.milestone_id, text: t.text, status: t.status })),
    ];
};

export const getNeedsYou = async () => {
    const { data: tasks, error } = await supabase.from('lifemap_tasks').select('id, milestone_id, text, status, type, owner').eq('user_id', MCP_USER_ID);
    if (error) throw new Error(`Failed to read tasks: ${error.message}`);
    const needs = (tasks ?? []).filter(t =>
        t.status === 'blocked' || t.type === 'decision' || (t.owner === 'me' && !['done', 'dropped', 'parked'].includes(t.status)));
    const ids = [...new Set(needs.map(t => t.milestone_id))];
    const { data: nodes } = ids.length
        ? await supabase.from('lifemap_nodes').select('id, label').eq('user_id', MCP_USER_ID).in('id', ids)
        : { data: [] as { id: string; label: string }[] };
    const labels = new Map((nodes ?? []).map(n => [n.id, n.label]));
    return needs.map(t => ({
        nodeId: t.milestone_id,
        nodeLabel: labels.get(t.milestone_id),
        taskId: t.id,
        text: t.text,
        status: t.status,
        type: t.type,
        owner: t.owner,
    }));
};

// Creates projects or milestones (with their tasks) under one parent, all or nothing
export const createSubtree = async (parentId: string, newNodes: any[]) => {
    const parent = await requireNode(parentId);
    const nodeRows: Record<string, unknown>[] = [];
    const taskRows: Record<string, unknown>[] = [];

    newNodes.forEach((item, i) => {
        if (item.type !== 'project' && item.type !== 'milestone') return;
        if (item.type === 'project' && (item.tasks ?? []).length) {
            throw new Error(`"${item.label}": tasks go inside a milestone, not directly on a project. Create the project, then a milestone under it holding the tasks.`);
        }
        const id = newId(item.type === 'project' ? 'pjt' : 'm') + `-${i}`;
        nodeRows.push({
            user_id: MCP_USER_ID, id, type: item.type, parent_id: parentId, label: item.label, status: 'not_started',
            data: { expanded: item.type === 'project', hue: parent.data?.hue ?? 210, ...(item.type === 'milestone' ? { resources: [] } : {}) },
        });
        (item.tasks ?? []).forEach((t: { text: string; type?: string; owner?: string }, j: number) => taskRows.push({
            user_id: MCP_USER_ID, id: `${newId('task')}-${i}-${j}`, milestone_id: id, text: t.text,
            type: t.type || 'task', owner: t.owner || 'claude', position: j, created_by: 'claude',
        }));
    });

    const { error } = await supabase.from('lifemap_nodes').insert(nodeRows);
    if (error) throw new Error(`Failed to create nodes under ${parentId}: ${error.message}`);
    if (taskRows.length) {
        const { error: taskError } = await supabase.from('lifemap_tasks').insert(taskRows);
        if (taskError) {
            // Undo the nodes so nothing is left half-built
            await supabase.from('lifemap_nodes').delete().eq('user_id', MCP_USER_ID).in('id', nodeRows.map(r => r.id));
            throw new Error(`Failed to create tasks, nothing was created: ${taskError.message}`);
        }
    }
    await logActivity(parentId, null, 'claude', 'subtree_created', `Created ${nodeRows.length} nested nodes`);
    return nodeRows.map(r => r.id as string);
};

export const applyTemplate = async (templateName: string, label: string, parentId: string) => {
    if (templateName === 'software_build') {
        const [projectId] = await createSubtree(parentId, [{ type: 'project', label, tasks: [] }]);
        const milestones = [
            { type: 'milestone', label: '1. Discovery & Design', tasks: [{text: 'Define requirements', owner: 'me'}, {text: 'Create technical plan'}] },
            { type: 'milestone', label: '2. Core Implementation', tasks: [{text: 'Setup repository'}, {text: 'Implement core logic'}] },
            { type: 'milestone', label: '3. Testing & Polish', tasks: [{text: 'Write unit tests'}, {text: 'Fix bugs', type: 'bug'}] },
            { type: 'milestone', label: '4. Deployment', tasks: [{text: 'Setup CI/CD'}, {text: 'Deploy to production'}] }
        ];
        await createSubtree(projectId, milestones);
        return projectId;
    }
    throw new Error(`Unknown template: ${templateName}`);
};

export const addRelation = async (sourceId: string, targetId: string, relationType: string) => {
    const { error } = await supabase
        .from('lifemap_relations')
        .insert([{
            user_id: MCP_USER_ID,
            source_id: sourceId,
            target_id: targetId,
            relation_type: relationType
        }]);

    if (error) {
        if (error.code === '23505') return; // Unique constraint violation, already exists
        throw new Error(`Failed to add relation: ${error.message}`);
    }
    await logActivity(sourceId, null, 'claude', 'relation_added', `Added ${relationType} relation to ${targetId}`);
};

export const removeRelation = async (sourceId: string, targetId: string, relationType?: string) => {
    let query = supabase
        .from('lifemap_relations')
        .delete()
        .eq('user_id', MCP_USER_ID)
        .eq('source_id', sourceId)
        .eq('target_id', targetId);

    if (relationType) {
        query = query.eq('relation_type', relationType);
    }

    const { error } = await query;
    if (error) throw new Error(`Failed to remove relation: ${error.message}`);
    await logActivity(sourceId, null, 'claude', 'relation_removed', `Removed relation to ${targetId}`);
};
