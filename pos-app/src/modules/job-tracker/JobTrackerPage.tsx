import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, LayoutGrid, List, Plus, Puzzle, Search, SlidersHorizontal, Target, UserPlus, Users, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { useJobTrackerStore } from '@/store/useJobTrackerStore';
import { JobBoard } from './components/JobBoard';
import { JobTableView } from './components/JobTableView';
import { SkillsView } from './components/SkillsView';
import { TargetsView } from './components/TargetsView';
import { NetworkingView } from './components/NetworkingView';
import { AddJobDialog } from './components/AddJobDialog';
import { NeedsYouButton, TrackerInsights } from './components/TrackerInsights';
import { TrackerSettings } from './components/TrackerSettings';
import { isQueued } from './components/DocsBadge';
import { sentThisWeek } from './outreach';
import { JOB_SORT_OPTIONS, JobSort, sortJobs } from './sortJobs';
import { STATUS_GROUPS, StatusGroup, inGroup } from './jobInsights';
import { FIELD, PRIMARY } from './jobStyles';
import { EmploymentType } from './types';

// The Job Tracker: the numbers and what needs you first, then a calm list.
// Views: Pipeline (list or board), Networking, Targets, Skills.

type View = 'pipeline' | 'network' | 'targets' | 'skills';
type Layout = 'list' | 'board';

const SORT_KEY = 'job-tracker-sort';
const LAYOUT_KEY = 'job-tracker-layout';

const readStored = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
    try {
        const saved = localStorage.getItem(key);
        return allowed.includes(saved as T) ? (saved as T) : fallback;
    } catch {
        return fallback;
    }
};
const store = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* storage unavailable */ } };

const TYPES: { value: EmploymentType; label: string }[] = [
    { value: 'full-time', label: 'Full-time' },
    { value: 'part-time', label: 'Part-time' },
    { value: 'contract', label: 'Contract' },
    { value: 'intern', label: 'Internship' },
];

const VIEWS: { id: View; label: string; icon: typeof Workflow }[] = [
    { id: 'pipeline', label: 'Pipeline', icon: Workflow },
    { id: 'network', label: 'Networking', icon: Users },
    { id: 'targets', label: 'Targets', icon: Target },
    { id: 'skills', label: 'Skills', icon: Puzzle },
];

const SEGMENT = 'flex items-center gap-1 rounded-2xl border border-white/[0.12] bg-white/[0.05] p-1';
const segmentButton = (active: boolean) => cn(
    'flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium transition-all',
    active ? 'bg-gradient-to-br from-indigo-500/40 to-sky-500/20 text-white ring-1 ring-inset ring-indigo-300/40' : 'text-slate-300 hover:bg-white/[0.07] hover:text-white',
);
const OPTION = (active: boolean) => cn('flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors', active ? 'bg-indigo-500/20 text-white' : 'text-slate-200 hover:bg-white/[0.07]');

export const JobTrackerPage = () => {
    const { jobs, fetchJobs } = useJobTrackerStore();
    const [params, setParams] = useSearchParams();
    const [isAddOpen, setIsAddOpen] = useState(false);
    const [isPersonOpen, setIsPersonOpen] = useState(false);
    const [search, setSearch] = useState('');
    const [group, setGroup] = useState<StatusGroup>('active');
    const [sortBy, setSortBy] = useState<JobSort>(() => readStored(SORT_KEY, JOB_SORT_OPTIONS.map(o => o.value), 'newest'));
    const [typeFilter, setTypeFilter] = useState<EmploymentType | 'all'>('all');
    const [locationFilter, setLocationFilter] = useState('all');
    const [queuedOnly, setQueuedOnly] = useState(false);
    const [sentWeek, setSentWeek] = useState<number | null>(null);
    const [now] = useState(() => Date.now());

    // Old links used ?tab=kanban / table; they land on the Pipeline in that layout.
    const rawTab = params.get('tab');
    const view: View = rawTab === 'skills' || rawTab === 'targets' || rawTab === 'network' ? rawTab : 'pipeline';
    const [layout, setLayout] = useState<Layout>(() => (rawTab === 'kanban' ? 'board' : readStored<Layout>(LAYOUT_KEY, ['list', 'board'], 'list')));
    const changeView = (v: View) => { setSearch(''); setParams(v === 'pipeline' ? {} : { tab: v }, { replace: true }); };
    const changeLayout = (l: Layout) => { setLayout(l); store(LAYOUT_KEY, l); };
    const changeSort = (s: JobSort) => { setSortBy(s); store(SORT_KEY, s); };

    useEffect(() => {
        fetchJobs();
        sentThisWeek().then(setSentWeek).catch(() => setSentWeek(null));
    }, [fetchJobs]);

    const locations = useMemo(() => Array.from(new Set(jobs.map(j => j.location).filter(Boolean))).sort() as string[], [jobs]);

    // Search and the Filters menu apply everywhere; the status group only to the list.
    const base = useMemo(() => {
        const q = search.trim().toLowerCase();
        return jobs.filter(j =>
            (!q || j.company.toLowerCase().includes(q) || j.role.toLowerCase().includes(q)) &&
            (typeFilter === 'all' || j.employment_type === typeFilter) &&
            (locationFilter === 'all' || j.location === locationFilter) &&
            (!queuedOnly || isQueued(j.docs_status)));
    }, [jobs, search, typeFilter, locationFilter, queuedOnly]);

    const groupCounts = useMemo(() => Object.fromEntries(STATUS_GROUPS.map(g => [g.id, base.filter(j => inGroup(j, g.id)).length])) as Record<StatusGroup, number>, [base]);
    const listJobs = useMemo(() => sortJobs(base.filter(j => inGroup(j, group)), sortBy), [base, group, sortBy]);
    const boardJobs = useMemo(() => base.filter(j => j.status !== 'unavailable'), [base]);

    const activeFilters = (typeFilter !== 'all' ? 1 : 0) + (locationFilter !== 'all' ? 1 : 0) + (queuedOnly ? 1 : 0) + (sortBy !== 'newest' ? 1 : 0);
    const activeCount = jobs.filter(j => inGroup(j, 'active')).length;

    const searchBox = (placeholder: string) => (
        <div className="relative w-full sm:w-64">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input value={search} onChange={e => setSearch(e.target.value)} placeholder={placeholder} className={cn(FIELD, 'h-10 rounded-full pl-10 text-sm')} />
        </div>
    );

    return (
        <div className="h-full overflow-y-auto">
            <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
                {/* Header */}
                <div className="flex flex-wrap items-end justify-between gap-4">
                    <div className="space-y-1">
                        <h1 className="text-3xl font-bold tracking-tight text-white">Job Tracker</h1>
                        <p className="text-slate-300">{activeCount} active {activeCount === 1 ? 'role' : 'roles'}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                        <nav className={SEGMENT} aria-label="Views">
                            {VIEWS.map(v => (
                                <button key={v.id} type="button" onClick={() => changeView(v.id)} className={segmentButton(view === v.id)} aria-current={view === v.id ? 'page' : undefined}>
                                    <v.icon className="h-4 w-4" /> <span className="hidden sm:inline">{v.label}</span>
                                </button>
                            ))}
                        </nav>
                        <NeedsYouButton jobs={jobs} now={now} />
                        <TrackerSettings />
                        {view === 'network' ? (
                            <Button onClick={() => setIsPersonOpen(true)} className={PRIMARY}>
                                <UserPlus className="h-4 w-4" /> Add a person
                            </Button>
                        ) : (
                            <Button onClick={() => setIsAddOpen(true)} className={PRIMARY}>
                                <Plus className="h-4 w-4" /> Add a job
                            </Button>
                        )}
                    </div>
                </div>

                {view === 'pipeline' && (
                    <>
                        <TrackerInsights jobs={jobs} sentWeek={sentWeek} now={now} />

                        {/* List toolbar */}
                        <div className="flex flex-wrap items-center gap-3 pt-2">
                            {layout === 'list' ? (
                                <div className={cn(SEGMENT, 'overflow-x-auto [scrollbar-width:none]')} role="tablist" aria-label="Status">
                                    {STATUS_GROUPS.map(g => (
                                        <button key={g.id} type="button" role="tab" aria-selected={group === g.id} onClick={() => setGroup(g.id)} className={cn(segmentButton(group === g.id), 'shrink-0 py-1.5')}>
                                            {g.label} <span className={cn('tabular-nums text-xs', group === g.id ? 'text-indigo-100' : 'text-slate-400')}>{groupCounts[g.id]}</span>
                                        </button>
                                    ))}
                                </div>
                            ) : <span className="text-sm text-slate-300">Drag a card to change its status.</span>}

                            <div className="ml-auto flex w-full flex-wrap items-center gap-2 sm:w-auto">
                                {searchBox('Search roles or companies')}
                                <div className={cn(SEGMENT, 'p-0.5')}>
                                    <button type="button" onClick={() => changeLayout('list')} className={cn(segmentButton(layout === 'list'), 'px-2.5 py-1.5')} aria-label="List" aria-pressed={layout === 'list'}><List className="h-4 w-4" /></button>
                                    <button type="button" onClick={() => changeLayout('board')} className={cn(segmentButton(layout === 'board'), 'px-2.5 py-1.5')} aria-label="Board" aria-pressed={layout === 'board'}><LayoutGrid className="h-4 w-4" /></button>
                                </div>
                                <Popover>
                                    <PopoverTrigger className={cn('flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors',
                                        activeFilters ? 'border-indigo-300/40 bg-indigo-500/20 text-white' : 'border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.1]')}>
                                        <SlidersHorizontal className="h-4 w-4" /> Filters
                                        {activeFilters > 0 && <span className="rounded-full bg-indigo-400/40 px-1.5 text-xs">{activeFilters}</span>}
                                    </PopoverTrigger>
                                    <PopoverContent align="end" className="w-72 space-y-4 rounded-2xl border-white/15 bg-[#243044]/95 p-4 backdrop-blur-xl">
                                        <div className="space-y-1">
                                            <div className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">Sort</div>
                                            {JOB_SORT_OPTIONS.map(o => (
                                                <button key={o.value} type="button" onClick={() => changeSort(o.value)} className={OPTION(sortBy === o.value)}>
                                                    {o.label} {sortBy === o.value && <Check className="h-4 w-4" />}
                                                </button>
                                            ))}
                                        </div>
                                        <div className="space-y-1">
                                            <div className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">Type</div>
                                            <div className="flex flex-wrap gap-1.5">
                                                {[{ value: 'all' as const, label: 'Any' }, ...TYPES].map(t => (
                                                    <button key={t.value} type="button" onClick={() => setTypeFilter(t.value)}
                                                        className={cn('rounded-full px-3 py-1 text-xs font-medium ring-1 transition-colors', typeFilter === t.value ? 'bg-indigo-500/25 text-white ring-indigo-300/40' : 'text-slate-200 ring-white/15 hover:bg-white/[0.07]')}>
                                                        {t.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                        {locations.length > 0 && (
                                            <div className="space-y-1">
                                                <div className="px-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">Location</div>
                                                <div className="max-h-40 overflow-y-auto">
                                                    {['all', ...locations].map(l => (
                                                        <button key={l} type="button" onClick={() => setLocationFilter(l)} className={OPTION(locationFilter === l)}>
                                                            <span className="truncate">{l === 'all' ? 'Anywhere' : l}</span> {locationFilter === l && <Check className="h-4 w-4 shrink-0" />}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                        <button type="button" onClick={() => setQueuedOnly(v => !v)} className={OPTION(queuedOnly)}>
                                            Only roles Claude is working on {queuedOnly && <Check className="h-4 w-4" />}
                                        </button>
                                        {activeFilters > 0 && (
                                            <button type="button" onClick={() => { setTypeFilter('all'); setLocationFilter('all'); setQueuedOnly(false); changeSort('newest'); }}
                                                className="w-full rounded-lg px-2.5 py-1.5 text-center text-sm text-indigo-200 hover:bg-white/[0.07] hover:text-white">
                                                Clear all
                                            </button>
                                        )}
                                    </PopoverContent>
                                </Popover>
                            </div>
                        </div>

                        {layout === 'list'
                            ? <JobTableView jobs={listJobs} now={now} />
                            : <div className="h-[70vh] min-h-[480px]"><JobBoard jobs={boardJobs} sortBy={sortBy} /></div>}
                    </>
                )}

                {view === 'network' && (
                    <div className="space-y-4">
                        {searchBox('Search people, companies or roles')}
                        <NetworkingView searchQuery={search} addOpen={isPersonOpen} onAddOpenChange={setIsPersonOpen} />
                    </div>
                )}

                {view === 'targets' && (
                    <div className="space-y-4">
                        {searchBox('Search companies')}
                        <TargetsView searchQuery={search} />
                    </div>
                )}

                {view === 'skills' && (
                    <div className="space-y-4">
                        {searchBox('Search skills')}
                        <SkillsView searchQuery={search} />
                    </div>
                )}
            </div>

            <AddJobDialog open={isAddOpen} onOpenChange={setIsAddOpen} />
        </div>
    );
};
