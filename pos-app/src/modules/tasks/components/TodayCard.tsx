import { FC, useMemo, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, CalendarDays, CheckCircle2, ChevronDown, ChevronRight, ChevronUp, History, ListPlus, Sparkles, Sun } from 'lucide-react';
import { closestCenter, DndContext, DragEndEvent, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useLifeMapStore } from '@/store/useLifeMapStore';
import { isDone, recentlyAddedByAgents, suggestions, TaskItem, todayList, upcoming } from '../taskSelectors';
import { useTaskActions, useTaskItems, useToday } from '../useTasks';
import { MoveTaskDialog } from './MoveTaskDialog';
import { PlanDayPanel } from './PlanDayPanel';
import { TaskDetail } from './TaskDetail';
import { TaskRow } from './TaskRow';
import { TodayRow } from './TodayRow';

const Ring: FC<{ done: number; total: number }> = ({ done, total }) => {
    const r = 22;
    const c = 2 * Math.PI * r;
    const pct = total ? done / total : 0;
    return (
        <svg width="54" height="54" viewBox="0 0 54 54" className="shrink-0" aria-hidden>
            <circle cx="27" cy="27" r={r} stroke="rgba(255,255,255,0.08)" strokeWidth="5" fill="none" />
            <circle cx="27" cy="27" r={r} stroke={pct === 1 ? '#34d399' : '#818cf8'} strokeWidth="5" fill="none" strokeLinecap="round" transform="rotate(-90 27 27)"
                strokeDasharray={c} strokeDashoffset={c * (1 - pct)} style={{ transition: 'stroke-dashoffset 300ms' }} />
            <text x="27" y="32" textAnchor="middle" className="fill-white text-[15px] font-bold">{done}/{total}</text>
        </svg>
    );
};

// Wide enough for the list and the selected task side by side (Tailwind's lg)
const wide = window.matchMedia('(min-width: 1024px)');
const useIsWide = () => useSyncExternalStore(
    cb => { wide.addEventListener('change', cb); return () => wide.removeEventListener('change', cb); },
    () => wide.matches,
);

// Picked on an earlier day and not finished: decide, don't let them pile up
const FromBefore: FC<{ items: TaskItem[] }> = ({ items }) => {
    const a = useTaskActions();
    const [open, setOpen] = useState(true);
    if (!items.length) return null;
    return (
        <div className="rounded-2xl border border-amber-300/25 bg-amber-300/5">
            <div className="flex items-center gap-2 pr-3">
                <button onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex-1 flex items-center gap-2 px-4 min-h-12 text-sm font-semibold text-amber-100">
                    <History size={16} className="text-amber-300" /> From before ({items.length}) {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                </button>
                {open && items.length > 1 && <button onClick={() => items.forEach(i => a.addToToday(i.task))} className="px-2 min-h-10 text-sm font-medium text-amber-100 hover:text-white">Keep all</button>}
            </div>
            {open && (
                <ul className="px-4 pb-3 flex flex-col gap-3 max-h-80 overflow-y-auto">
                    {items.map(i => (
                        <li key={i.task.id} className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1">
                            <div className="basis-full sm:basis-auto flex-1 min-w-0">
                                <div className="text-[15px] leading-snug text-text-primary">{i.task.text}</div>
                                <div className="text-[13px] text-text-secondary">{i.project}</div>
                            </div>
                            <div className="flex gap-2 shrink-0">
                                <button onClick={() => a.addToToday(i.task)} className="min-h-9 px-3 rounded-lg bg-amber-300/15 hover:bg-amber-300/25 text-sm font-medium text-amber-100">Keep</button>
                                <button onClick={() => a.letGo(i.task)} className="min-h-9 px-3 rounded-lg hover:bg-surface-hover text-sm text-text-secondary hover:text-text-primary">Let go</button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
};

// The dashboard's main widget. Left: today's tasks in his order (drag to change it). Right: the selected
// one (the first by default) with Lock in, quick actions and notes. On a phone that opens under the row.
export const TodayCard: FC = () => {
    const navigate = useNavigate();
    const items = useTaskItems();
    const today = useToday();
    const isWide = useIsWide();
    const reorderToday = useLifeMapStore(s => s.reorderToday);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [planning, setPlanning] = useState(false);
    const [moving, setMoving] = useState<TaskItem | null>(null);
    const [showDone, setShowDone] = useState(false);
    const [tab, setTab] = useState<'overdue' | 'upcoming' | 'new' | null>(null);

    const list = useMemo(() => todayList(items, today), [items, today]);
    const open = useMemo(() => list.filter(i => !isDone(i.task)), [list]);
    const done = useMemo(() => list.filter(i => isDone(i.task)), [list]);
    const s = useMemo(() => suggestions(items, today), [items, today]);
    const lists = useMemo(() => {
        const onToday = new Set(list.map(i => i.task.id));
        return {
            overdue: s.overdue,
            upcoming: upcoming(items, today),
            // New tasks already land on Today, so this only lists the ones he has since moved off it
            new: recentlyAddedByAgents(items, today).filter(i => !onToday.has(i.task.id)),
        };
    }, [items, today, list, s]);

    const chosen = open.find(i => i.task.id === selectedId);
    const selected = isWide ? chosen ?? open[0] : chosen;

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
    );
    const ids = open.map(i => i.task.id);
    const onDragEnd = ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) return;
        reorderToday(arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
    };

    const dateText = new Intl.DateTimeFormat('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${today}T00:00:00Z`));
    const TABS = [
        { key: 'overdue', label: 'Overdue', icon: AlertCircle },
        { key: 'upcoming', label: 'Due this week', icon: CalendarDays },
        { key: 'new', label: 'New from agents', icon: Sparkles },
    ] as const;

    return (
        <section className="bg-surface border border-border rounded-3xl shadow-sm overflow-hidden" aria-label="Today">
            <div className="flex items-center gap-4 px-4 sm:px-6 py-5">
                {list.length > 0 ? <Ring done={done.length} total={list.length} /> : <Sun size={36} className="text-amber-300 shrink-0" />}
                <div className="flex-1 min-w-0">
                    <h2 className="text-2xl font-bold text-white leading-tight">Today</h2>
                    <div className="text-sm text-text-secondary">{dateText}</div>
                </div>
                <button onClick={() => setPlanning(true)} className="shrink-0 flex items-center gap-2 min-h-11 px-4 rounded-xl bg-accent/15 hover:bg-accent/25 text-sm font-semibold text-indigo-200">
                    <ListPlus size={17} /> Plan day
                </button>
            </div>

            <div className={`border-t border-border/70 ${open.length ? 'lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : ''}`}>
                <div className="p-2 sm:p-4 flex flex-col gap-3">
                    {open.length === 0 ? (
                        <div className="py-10 px-4 text-center flex flex-col items-center gap-3">
                            {done.length > 0 && <CheckCircle2 size={36} className="text-emerald-400" />}
                            <div className="text-lg font-semibold text-white">{done.length > 0 ? "That's everything for today" : 'Nothing planned yet'}</div>
                            <div className="text-sm text-text-secondary">{done.length > 0 ? `${done.length} done. Pick another if you have time.` : 'Pick a few tasks to focus on today.'}</div>
                        </div>
                    ) : (
                        <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={onDragEnd}>
                            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
                                <ol className="flex flex-col gap-1">
                                    {open.map((i, n) => (
                                        <TodayRow key={i.task.id} item={i} today={today} place={n + 1} selected={i === selected}
                                            onSelect={() => setSelectedId(!isWide && i === selected ? null : i.task.id)}>
                                            {!isWide && i === selected && (
                                                <div className="px-4 pb-4 pt-1"><TaskDetail item={i} today={today} onMove={setMoving} showTitle={false} /></div>
                                            )}
                                        </TodayRow>
                                    ))}
                                </ol>
                            </SortableContext>
                        </DndContext>
                    )}

                    <FromBefore items={s.fromYesterday} />

                    {done.length > 0 && (
                        <div>
                            <button onClick={() => setShowDone(v => !v)} aria-expanded={showDone} className="flex items-center gap-2 px-4 min-h-11 text-sm font-medium text-text-secondary hover:text-text-primary">
                                <CheckCircle2 size={16} className="text-emerald-400" /> Done ({done.length}) {showDone ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                            </button>
                            {showDone && <div className="px-1">{done.map(i => <TaskRow key={i.task.id} item={i} today={today} variant="today" />)}</div>}
                        </div>
                    )}
                </div>

                {isWide && selected && (
                    <div className="border-l border-border/70 bg-background/25 p-6">
                        <TaskDetail item={selected} today={today} onMove={setMoving} />
                    </div>
                )}
            </div>

            {/* Everything else: counts, expandable in place */}
            <div className="border-t border-border/70 px-4 sm:px-6 py-2 flex flex-wrap items-center gap-x-5">
                {TABS.map(t => (
                    <button key={t.key} onClick={() => setTab(tab === t.key ? null : t.key)} disabled={!lists[t.key].length} aria-expanded={tab === t.key}
                        className={`flex items-center gap-1.5 min-h-10 text-sm font-medium disabled:opacity-40 ${tab === t.key ? 'text-text-primary' : 'text-text-secondary hover:text-text-primary'}`}>
                        <t.icon size={15} className={t.key === 'overdue' && lists.overdue.length ? 'text-rose-300' : ''} /> {t.label} {lists[t.key].length}
                        {lists[t.key].length > 0 && (tab === t.key ? <ChevronUp size={14} /> : <ChevronDown size={14} />)}
                    </button>
                ))}
                <button onClick={() => navigate('/tasks')} className="ml-auto flex items-center gap-1.5 min-h-10 text-sm font-medium text-indigo-300 hover:text-indigo-200">
                    All tasks <ArrowRight size={15} />
                </button>
            </div>
            {tab && lists[tab].length > 0 && (
                <div className="px-2 sm:px-4 pb-3">
                    {lists[tab].slice(0, 6).map(i => <TaskRow key={i.task.id} item={i} today={today} showPath={tab === 'new'} />)}
                    {lists[tab].length > 6 && <button onClick={() => navigate('/tasks')} className="px-3 min-h-10 text-sm text-text-secondary hover:text-text-primary">See all in Tasks</button>}
                </div>
            )}

            <PlanDayPanel open={planning} onClose={() => setPlanning(false)} items={items} today={today} />
            <MoveTaskDialog item={moving} onClose={() => setMoving(null)} />
        </section>
    );
};
