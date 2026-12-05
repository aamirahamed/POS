import { FC, useMemo, useState } from 'react';
import { ListChecks, Search } from 'lucide-react';
import { addDays, isDone, isOpen, melbourneDate, recentlyAddedByAgents, TaskItem, todayList, upcoming } from './taskSelectors';
import { useTaskItems, useToday } from './useTasks';
import { TaskRow } from './components/TaskRow';
import { MoveTaskDialog } from './components/MoveTaskDialog';

type Filter = 'open' | 'today' | 'upcoming' | 'new' | 'done';

const FILTERS: { key: Filter; label: string }[] = [
    { key: 'open', label: 'Open' },
    { key: 'today', label: 'Today' },
    { key: 'upcoming', label: 'Upcoming' },
    { key: 'new', label: 'New from agents' },
    { key: 'done', label: 'Done' },
];

// Every task, grouped by where it lives. The dashboard's Today section is for the day; this is the full list.
const TasksPage: FC = () => {
    const items = useTaskItems();
    const today = useToday();
    const [filter, setFilter] = useState<Filter>('open');
    const [query, setQuery] = useState('');
    const [moving, setMoving] = useState<TaskItem | null>(null);

    const lists = useMemo(() => {
        const twoWeeksAgo = addDays(today, -14);
        return {
            open: items.filter(i => isOpen(i.task)),
            today: todayList(items, today),
            upcoming: upcoming(items, today, 14),
            new: recentlyAddedByAgents(items, today, 14),
            done: items.filter(i => isDone(i.task) && typeof i.task.completedAt === 'number' && melbourneDate(i.task.completedAt) >= twoWeeksAgo)
                .sort((a, b) => (b.task.completedAt ?? 0) - (a.task.completedAt ?? 0)),
        } satisfies Record<Filter, TaskItem[]>;
    }, [items, today]);

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        return lists[filter].filter(i => !q || i.task.text.toLowerCase().includes(q) || i.path.toLowerCase().includes(q));
    }, [lists, filter, query]);

    // Open: grouped domain › project › milestone. The other filters are short, ordered lists.
    const grouped = useMemo(() => {
        if (filter !== 'open') return null;
        const domains = new Map<string, Map<string, Map<string, TaskItem[]>>>();
        for (const i of shown) {
            const d = domains.get(i.domain) ?? new Map();
            const p = d.get(i.project) ?? new Map();
            p.set(i.milestone, [...(p.get(i.milestone) ?? []), i]);
            d.set(i.project, p);
            domains.set(i.domain, d);
        }
        const sort = <T,>(m: Map<string, T>) => [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
        return sort(domains).map(([domain, projects]) => ({
            domain,
            hue: [...projects.values()][0] ? [...[...projects.values()][0].values()][0][0].hue : 230,
            count: [...projects.values()].reduce((n, p) => n + [...p.values()].reduce((m, l) => m + l.length, 0), 0),
            projects: sort(projects).map(([project, milestones]) => ({ project, milestones: sort(milestones) })),
        }));
    }, [shown, filter]);

    return (
        <div className="min-h-screen bg-background text-text-primary pb-24 md:pb-12">
            <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 sm:pt-10 flex flex-col gap-5">
                <div className="flex items-center gap-3">
                    <ListChecks size={22} className="text-accent" />
                    <div className="flex-1">
                        <h1 className="text-2xl font-bold tracking-tight text-white">Tasks</h1>
                        <p className="text-xs text-text-secondary">{lists.open.length} open across your Life Map. Pick a few for Today; the rest can wait here.</p>
                    </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
                    <div className="flex gap-1 overflow-x-auto no-scrollbar bg-surface p-1 rounded-xl border border-border">
                        {FILTERS.map(f => (
                            <button key={f.key} onClick={() => setFilter(f.key)}
                                className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${filter === f.key ? 'bg-surface-hover text-text-primary' : 'text-text-secondary hover:text-text-primary'}`}>
                                {f.label} <span className="text-text-secondary/60">{lists[f.key].length}</span>
                            </button>
                        ))}
                    </div>
                    <div className="relative flex-1">
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary" />
                        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search tasks, projects, milestones"
                            className="w-full bg-surface border border-border rounded-xl pl-8 pr-3 py-2 text-sm text-text-primary placeholder:text-text-secondary focus:outline-none focus:border-accent" />
                    </div>
                </div>

                {shown.length === 0 && (
                    <div className="bg-surface border border-border rounded-2xl p-10 text-center text-sm text-text-secondary">
                        {query ? 'No tasks match.' : filter === 'today' ? 'Nothing on Today. Plan your day from the dashboard.' : filter === 'new' ? 'Nothing new from Sam or Claude in the last two weeks.' : 'Nothing here.'}
                    </div>
                )}

                {grouped ? grouped.map(d => (
                    <section key={d.domain} className="bg-surface border border-border rounded-2xl overflow-hidden">
                        <div className="flex items-center gap-2 px-4 py-3 border-b border-border/70">
                            <span className="w-2 h-2 rounded-full" style={{ background: `hsl(${d.hue}, 70%, 62%)` }} />
                            <h2 className="text-sm font-bold text-white flex-1">{d.domain}</h2>
                            <span className="text-xs text-text-secondary">{d.count}</span>
                        </div>
                        <div className="px-2 sm:px-3 py-2 flex flex-col gap-3">
                            {d.projects.map(p => (
                                <div key={p.project}>
                                    <div className="px-2 pt-1 text-xs font-semibold text-text-primary">{p.project}</div>
                                    {p.milestones.map(([milestone, list]) => (
                                        <div key={milestone} className="mt-1">
                                            <div className="px-2 text-[11px] uppercase tracking-wider text-text-secondary/70">{milestone}</div>
                                            {list.map(i => <TaskRow key={i.task.id} item={i} today={today} onMove={setMoving} />)}
                                        </div>
                                    ))}
                                </div>
                            ))}
                        </div>
                    </section>
                )) : shown.length > 0 && (
                    <section className="bg-surface border border-border rounded-2xl px-2 sm:px-3 py-2">
                        {shown.map(i => <TaskRow key={i.task.id} item={i} today={today} showPath variant={filter === 'today' ? 'today' : 'list'} onMove={setMoving} />)}
                    </section>
                )}
            </div>
            <MoveTaskDialog item={moving} onClose={() => setMoving(null)} />
        </div>
    );
};

export default TasksPage;
