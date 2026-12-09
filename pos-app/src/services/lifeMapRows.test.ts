import { beforeEach, describe, expect, it, vi } from 'vitest';

// A fake Supabase holding rows as the database returns them, recording every write
type Row = Record<string, unknown> & { id: string };
const db: Record<string, Row[]> = { lifemap_nodes: [], lifemap_tasks: [] };
const writes: { op: 'upsert' | 'delete'; table: string; rows?: Row[]; ids?: string[] }[] = [];

const query = (table: string) => {
    let deleting = false;
    const q = {
        select: () => q,
        eq: () => q,
        delete: () => { deleting = true; return q; },
        in: (_k: string, ids: string[]) => {
            if (deleting) {
                writes.push({ op: 'delete', table, ids });
                db[table] = db[table].filter(r => !ids.includes(r.id));
            }
            return q;
        },
        upsert: (rows: Row | Row[]) => {
            const list = Array.isArray(rows) ? rows : [rows];
            writes.push({ op: 'upsert', table, rows: list });
            for (const r of list) {
                const clean = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)) as Row;
                const i = db[table].findIndex(x => x.id === r.id);
                if (i >= 0) db[table][i] = { ...db[table][i], ...clean };
                else db[table].push(clean);
            }
            return Promise.resolve({ error: null });
        },
        then: (resolve: (v: { data: Row[]; error: null }) => unknown) => resolve({ data: db[table], error: null }),
    };
    return q;
};
vi.mock('@/lib/supabase', () => ({ supabase: { from: (t: string) => query(t) } }));

const U = 'user-1';
// As the database returns them: its own timestamp format, keys in its own order, plus updated_at
const seed = () => {
    db.lifemap_nodes = [
        { user_id: U, id: 'center', type: 'center', parent_id: null, label: 'Me', status: 'in_progress', data: { hue: 0 }, created_at: '2026-01-01T00:00:00+00:00', updated_at: '2026-01-02T00:00:00+00:00' },
        { user_id: U, id: 'd1', type: 'domain', parent_id: 'center', label: 'Career', status: null, data: { hue: 210, expanded: true }, created_at: '2026-01-01T00:00:00+00:00', updated_at: '2026-01-02T00:00:00+00:00' },
        { user_id: U, id: 'p1', type: 'project', parent_id: 'd1', label: 'Job search', status: 'in_progress', data: { expanded: false, hue: 210 }, created_at: '2026-01-01T00:00:00+00:00', updated_at: '2026-01-02T00:00:00+00:00' },
        { user_id: U, id: 'm1', type: 'milestone', parent_id: 'p1', label: 'Applications', status: null, data: { resources: [{ url: 'https://x.test', id: 'r1', title: 'X', type: 'link' }], notes: '', hue: 210 }, created_at: '2026-01-01T00:00:00+00:00', updated_at: '2026-01-02T00:00:00+00:00' },
    ];
    db.lifemap_tasks = [
        { user_id: U, id: 't1', milestone_id: 'm1', text: 'Apply to A', status: 'done', type: 'task', owner: 'me', position: 0, priority: null, due_on: null, today_on: null, today_order: null, remind_at: null, notes: null, created_by: 'me', external_key: null, extra: {}, completed_at: '2026-02-01T10:00:00.5+00:00', created_at: '2026-01-05T00:00:00+00:00', updated_at: '2026-02-01T10:00:00+00:00' },
        { user_id: U, id: 't2', milestone_id: 'm1', text: 'Apply to B', status: 'not_started', type: 'task', owner: 'me', position: 1, priority: 'high', due_on: '2026-03-01', today_on: null, today_order: null, remind_at: null, notes: null, created_by: 'sam', external_key: null, extra: {}, completed_at: null, created_at: '2026-01-06T00:00:00+00:00', updated_at: '2026-01-06T00:00:00+00:00' },
    ];
    writes.length = 0;
};

const load = async () => {
    vi.resetModules();
    const rows = await import('./lifeMapRows');
    return { rows, map: await rows.loadLifeMap(U) };
};

describe('lifeMapRows', () => {
    beforeEach(seed);

    it('writes nothing before the map has loaded', async () => {
        vi.resetModules();
        const rows = await import('./lifeMapRows');
        await rows.saveLifeMapChanges(U, []);
        expect(writes).toHaveLength(0);
    });

    it('builds the map: tasks inside their milestone, domains under the center, parent edges', async () => {
        const { map } = await load();
        const m1 = map.nodes.find(n => n.id === 'm1')!;
        expect(m1.data.tasks!.map(t => t.text)).toEqual(['Apply to A', 'Apply to B']);
        expect(m1.data.tasks![0]).toMatchObject({ completed: true, status: 'done' });
        expect(m1.data.tasks![1]).toMatchObject({ priority: 'high', dueOn: '2026-03-01', createdBy: 'sam' });
        expect(map.nodes.find(n => n.id === 'd1')!.data.parentId).toBe('center');
        expect(map.edges.map(e => e.id).sort()).toEqual(['e-center-d1', 'e-d1-p1', 'e-p1-m1']);
        // p1 is collapsed, so its milestone is hidden
        expect(m1.hidden).toBe(true);
    });

    it('saves nothing when nothing changed, despite the database formats', async () => {
        const { rows, map } = await load();
        await rows.saveLifeMapChanges(U, map.nodes);
        expect(writes).toHaveLength(0);
    });

    it('saves only the task that changed, keeping its stored created_at', async () => {
        const { rows, map } = await load();
        const nodes = map.nodes.map(n => (n.id === 'm1'
            ? { ...n, data: { ...n.data, tasks: n.data.tasks!.map(t => (t.id === 't2' ? { ...t, text: 'Apply to B today' } : t)) } }
            : n));
        await rows.saveLifeMapChanges(U, nodes);
        expect(writes).toHaveLength(1);
        expect(writes[0]).toMatchObject({ op: 'upsert', table: 'lifemap_tasks' });
        expect(writes[0].rows).toHaveLength(1);
        expect(writes[0].rows![0]).toMatchObject({ id: 't2', text: 'Apply to B today', created_at: undefined });
        // and a second save of the same state writes nothing more
        await rows.saveLifeMapChanges(U, nodes);
        expect(writes).toHaveLength(1);
    });

    it('inserts a new task with its created_at, and deletes a removed node', async () => {
        const { rows, map } = await load();
        let nodes = map.nodes.map(n => (n.id === 'm1'
            ? { ...n, data: { ...n.data, tasks: [...n.data.tasks!, { id: 't3', text: 'New', completed: false, createdAt: Date.UTC(2026, 2, 1) }] } }
            : n));
        await rows.saveLifeMapChanges(U, nodes);
        expect(writes[0].rows![0]).toMatchObject({ id: 't3', milestone_id: 'm1', status: 'not_started', created_at: '2026-03-01T00:00:00.000Z' });

        writes.length = 0;
        nodes = nodes.filter(n => n.id !== 'm1');
        await rows.saveLifeMapChanges(U, nodes);
        expect(writes.find(w => w.table === 'lifemap_nodes')).toMatchObject({ op: 'delete', ids: ['m1'] });
        expect(writes.some(w => w.op === 'upsert')).toBe(false);
    });

    it('notices a change made elsewhere, and not its own saves', async () => {
        const { rows, map } = await load();
        const fresh = () => rows.fetchLifeMapRows(U);
        let r = await fresh();
        expect(rows.differsFromSaved(r.nodeRows, r.taskRows)).toBe(false);

        await rows.saveLifeMapChanges(U, map.nodes.map(n => (n.id === 'p1' ? { ...n, data: { ...n.data, label: 'Job hunt' } } : n)));
        r = await fresh();
        expect(rows.differsFromSaved(r.nodeRows, r.taskRows)).toBe(false);

        // Another writer (Sam, Claude) adds a task
        db.lifemap_tasks.push({ ...db.lifemap_tasks[1], id: 't9', text: 'From Claude', created_by: 'claude' });
        r = await fresh();
        expect(rows.differsFromSaved(r.nodeRows, r.taskRows)).toBe(true);
    });
});
