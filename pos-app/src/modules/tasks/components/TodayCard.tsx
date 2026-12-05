import { FC, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CalendarDays, ChevronDown, ChevronUp, History, Plus, Sparkles, Sun } from 'lucide-react';
import { isDone, recentlyAddedByAgents, suggestions, todayList, upcoming } from '../taskSelectors';
import { useTaskItems, useToday } from '../useTasks';
import { TaskRow } from './TaskRow';
import { PlanDayPanel } from './PlanDayPanel';

const Ring: FC<{ done: number; total: number }> = ({ done, total }) => {
    const r = 15;
    const c = 2 * Math.PI * r;
    const pct = total ? done / total : 0;
    return (
        <svg width="38" height="38" viewBox="0 0 38 38" className="-rotate-90 shrink-0" aria-hidden>
            <circle cx="19" cy="19" r={r} stroke="rgba(255,255,255,0.08)" strokeWidth="4" fill="none" />
            <circle cx="19" cy="19" r={r} stroke={pct === 1 ? '#34d399' : '#818cf8'} strokeWidth="4" fill="none" strokeLinecap="round"
                strokeDasharray={c} strokeDashoffset={c * (1 - pct)} style={{ transition: 'stroke-dashoffset 300ms' }} />
        </svg>
    );
};

// The dashboard's to-do section: a short list for today, and everything else one click away
export const TodayCard: FC = () => {
    const navigate = useNavigate();
    const items = useTaskItems();
    const today = useToday();
    const [planning, setPlanning] = useState(false);
    const [open, setOpen] = useState<'upcoming' | 'new' | null>(null);

    const list = useMemo(() => todayList(items, today), [items, today]);
    const s = useMemo(() => suggestions(items, today), [items, today]);
    const soon = useMemo(() => upcoming(items, today), [items, today]);
    // New tasks already land on Today, so this only lists the ones he has since moved off it
    const fresh = useMemo(() => {
        const onToday = new Set(list.map(i => i.task.id));
        return recentlyAddedByAgents(items, today).filter(i => !onToday.has(i.task.id));
    }, [items, today, list]);
    const done = list.filter(i => isDone(i.task)).length;
    const dateText = new Intl.DateTimeFormat('en-AU', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${today}T00:00:00Z`));
    const waiting = [
        s.overdue.length && `${s.overdue.length} overdue`,
        s.dueSoon.length && `${s.dueSoon.length} due soon`,
        s.recentlyAdded.length && `${s.recentlyAdded.length} new from agents`,
    ].filter(Boolean).join(' · ');

    return (
        <section className="bg-surface border border-border rounded-3xl shadow-sm overflow-hidden">
            {/* Header */}
            <div className="flex items-center gap-3 px-4 sm:px-6 pt-5 pb-3">
                {list.length > 0 ? <Ring done={done} total={list.length} /> : <Sun size={22} className="text-amber-300 shrink-0" />}
                <div className="flex-1 min-w-0">
                    <h2 className="text-base font-bold text-white leading-tight">Today</h2>
                    <div className="text-xs text-text-secondary">{dateText}{list.length > 0 && ` · ${done} of ${list.length} done`}</div>
                </div>
                {list.length > 0 && (
                    <button onClick={() => setPlanning(true)} className="text-xs font-medium text-accent hover:text-accent-hover flex items-center gap-1 bg-accent/10 px-2.5 py-1.5 rounded-lg shrink-0">
                        <Plus size={13} /> Pick more
                    </button>
                )}
            </div>

            {/* Unfinished picks from an earlier day: decide, don't let them pile up */}
            {s.fromYesterday.length > 0 && (
                <button onClick={() => setPlanning(true)} className="mx-4 sm:mx-6 mb-2 w-[calc(100%-2rem)] sm:w-[calc(100%-3rem)] flex items-center gap-2 text-left text-xs text-amber-100 bg-amber-300/10 border border-amber-300/25 rounded-xl px-3 py-2 hover:bg-amber-300/15">
                    <History size={14} className="text-amber-300 shrink-0" />
                    <span className="flex-1">{s.fromYesterday.length} unfinished from before. Keep or let go?</span>
                    <ArrowRight size={13} />
                </button>
            )}

            {/* The list */}
            <div className="px-2 sm:px-4 pb-3">
                {list.length === 0 ? (
                    <div className="mx-2 my-2 py-7 px-4 border border-dashed border-border rounded-2xl text-center flex flex-col items-center gap-3 bg-surface-elevated/30">
                        <div className="text-sm text-text-primary font-medium">Nothing planned yet</div>
                        <div className="text-xs text-text-secondary max-w-xs">Pick a few tasks to focus on today. {waiting && <span className="block mt-1 text-text-secondary/80">{waiting}</span>}</div>
                        <button onClick={() => setPlanning(true)} className="flex items-center gap-1.5 text-sm font-semibold text-white bg-accent hover:bg-accent-hover px-4 py-2 rounded-xl">
                            <Sun size={15} /> Plan your day
                        </button>
                    </div>
                ) : (
                    <div className="flex flex-col">
                        {list.map(i => <TaskRow key={i.task.id} item={i} today={today} variant="today" />)}
                    </div>
                )}
            </div>

            {/* Everything else: counts, expandable in place */}
            <div className="border-t border-border/70 px-4 sm:px-6 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <button onClick={() => setOpen(open === 'upcoming' ? null : 'upcoming')} disabled={!soon.length}
                    className={`flex items-center gap-1.5 text-xs font-medium disabled:opacity-40 ${open === 'upcoming' ? 'text-text-primary' : 'text-text-secondary hover:text-text-primary'}`}>
                    <CalendarDays size={13} /> Upcoming <span className="text-text-secondary/70">{soon.length}</span>
                    {soon.length > 0 && (open === 'upcoming' ? <ChevronUp size={12} /> : <ChevronDown size={12} />)}
                </button>
                <button onClick={() => setOpen(open === 'new' ? null : 'new')} disabled={!fresh.length}
                    className={`flex items-center gap-1.5 text-xs font-medium disabled:opacity-40 ${open === 'new' ? 'text-text-primary' : 'text-text-secondary hover:text-text-primary'}`}>
                    <Sparkles size={13} /> New from agents <span className="text-text-secondary/70">{fresh.length}</span>
                    {fresh.length > 0 && (open === 'new' ? <ChevronUp size={12} /> : <ChevronDown size={12} />)}
                </button>
                <button onClick={() => navigate('/tasks')} className="ml-auto flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover">
                    All tasks <ArrowRight size={13} />
                </button>
            </div>
            {open && (
                <div className="px-2 sm:px-4 pb-3 -mt-1">
                    {(open === 'upcoming' ? soon : fresh).slice(0, 6).map(i => <TaskRow key={i.task.id} item={i} today={today} showPath={open === 'new'} />)}
                    {(open === 'upcoming' ? soon : fresh).length > 6 && (
                        <button onClick={() => navigate('/tasks')} className="px-3 py-1.5 text-xs text-text-secondary hover:text-text-primary">See all in Tasks</button>
                    )}
                </div>
            )}

            <PlanDayPanel open={planning} onClose={() => setPlanning(false)} items={items} today={today} />
        </section>
    );
};
