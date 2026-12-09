import { describe, expect, it } from 'vitest';
import { LifeMapNode, LifeMapTask } from '@/types/lifemap';
import { dueLabel, flattenTasks, recentlyAddedByAgents, suggestions, todayList, upcoming } from './taskSelectors';

const TODAY = '2026-12-05';
const at = (date: string, hour = 10) => Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00+11:00`); // Melbourne summer time

const task = (id: string, extra: Partial<LifeMapTask> = {}): LifeMapTask => ({
    id, text: id, completed: extra.status === 'done', status: 'not_started', createdAt: at('2026-11-01'), ...extra,
});

const map = (tasks: LifeMapTask[]): LifeMapNode[] => [
    { id: 'center', type: 'center', position: { x: 0, y: 0 }, data: { label: 'Me' } },
    { id: 'd1', type: 'domain', position: { x: 0, y: 0 }, data: { label: 'Career', parentId: 'center', hue: 210 } },
    { id: 'p1', type: 'project', position: { x: 0, y: 0 }, data: { label: 'Job search', parentId: 'd1' } },
    { id: 'm1', type: 'milestone', position: { x: 0, y: 0 }, data: { label: 'Applications', parentId: 'p1', tasks } },
];

const ids = (items: { task: LifeMapTask }[]) => items.map(i => i.task.id);

describe('flattenTasks', () => {
    it('gives each task its milestone, project, domain and path', () => {
        const [item] = flattenTasks(map([task('a')]));
        expect(item).toMatchObject({ milestoneId: 'm1', projectId: 'p1', domainId: 'd1', path: 'Career › Job search › Applications', hue: 210 });
    });
});

describe('todayList', () => {
    it('holds tasks picked for today and tasks due today, nothing else', () => {
        const items = flattenTasks(map([
            task('picked', { todayOn: TODAY }),
            task('due', { dueOn: TODAY }),
            task('overdue', { dueOn: '2026-12-01' }),
            task('pickedYesterday', { todayOn: '2026-12-04' }),
            task('someday'),
        ]));
        expect(ids(todayList(items, TODAY)).sort()).toEqual(['due', 'picked']);
    });

    it('keeps tasks finished today (ticked, at the end) and drops ones finished earlier or dropped', () => {
        const items = flattenTasks(map([
            task('doneToday', { todayOn: TODAY, status: 'done', completedAt: at(TODAY, 9) }),
            task('open', { todayOn: TODAY }),
            task('doneYesterday', { dueOn: TODAY, status: 'done', completedAt: at('2026-12-04') }),
            task('dropped', { todayOn: TODAY, status: 'dropped' }),
        ]));
        expect(ids(todayList(items, TODAY))).toEqual(['open', 'doneToday']);
    });

    it('keeps his order, with new tasks at the bottom whatever their priority', () => {
        const items = flattenTasks(map([
            task('newHigh', { todayOn: TODAY, priority: 'high', createdAt: at(TODAY, 9) }),
            task('older', { todayOn: TODAY, createdAt: at('2026-11-20') }),
            task('second', { todayOn: TODAY, todayOrder: 1 }),
            task('first', { dueOn: TODAY, todayOrder: 0 }),
        ]));
        expect(ids(todayList(items, TODAY))).toEqual(['first', 'second', 'older', 'newHigh']);
    });
});

describe('suggestions', () => {
    it('groups the morning shortlist, each task once, nothing already on Today', () => {
        const items = flattenTasks(map([
            task('yesterday', { todayOn: '2026-12-04', dueOn: '2026-12-01' }), // fits two groups: shown in the first
            task('overdue', { dueOn: '2026-12-02' }),
            task('soon', { dueOn: '2026-12-07' }),
            task('tooFar', { dueOn: '2026-12-20' }),
            task('high', { priority: 'high' }),
            task('bySam', { createdBy: 'sam', createdAt: at('2026-12-03') }),
            task('oldBySam', { createdBy: 'sam', createdAt: at('2026-11-01') }),
            task('alreadyToday', { todayOn: TODAY, priority: 'high' }),
            task('done', { status: 'done', dueOn: '2026-12-01' }),
        ]));
        const s = suggestions(items, TODAY);
        expect(ids(s.fromYesterday)).toEqual(['yesterday']);
        expect(ids(s.overdue)).toEqual(['overdue']);
        expect(ids(s.dueSoon)).toEqual(['soon']);
        expect(ids(s.highPriority)).toEqual(['high']);
        expect(ids(s.recentlyAdded)).toEqual(['bySam']);
    });
});

describe('upcoming and recently added', () => {
    it('lists the next week by due date, and recent agent additions newest first', () => {
        const items = flattenTasks(map([
            task('in3', { dueOn: '2026-12-08' }),
            task('in1', { dueOn: '2026-12-06' }),
            task('in10', { dueOn: '2026-12-15' }),
            task('claudeNew', { createdBy: 'claude', createdAt: at('2026-12-04') }),
            task('samNewer', { createdBy: 'sam', createdAt: at('2026-12-05', 8) }),
            task('mine', { createdBy: 'me', createdAt: at('2026-12-05') }),
        ]));
        expect(ids(upcoming(items, TODAY))).toEqual(['in1', 'in3']);
        expect(ids(recentlyAddedByAgents(items, TODAY))).toEqual(['samNewer', 'claudeNew']);
    });
});

describe('dueLabel', () => {
    it('reads naturally', () => {
        expect(dueLabel(TODAY, TODAY)).toEqual({ text: 'Due today', tone: 'today' });
        expect(dueLabel('2026-12-02', TODAY)).toEqual({ text: 'Overdue 3d', tone: 'overdue' });
        expect(dueLabel('2026-12-06', TODAY)).toEqual({ text: 'Tomorrow', tone: 'soon' });
        expect(dueLabel('2026-12-12', TODAY).tone).toBe('later');
    });
});
