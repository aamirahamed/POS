import { FC, useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLifeMapStore } from '@/store/useLifeMapStore';
import { useShoppingStore } from '@/store/useShoppingStore';
import { CalendarSection } from './components/CalendarSection';
import { BrainGymCard } from './components/BrainGymCard';
import { TodayCard } from '@/modules/tasks/components/TodayCard';
import { useTaskItems, useToday } from '@/modules/tasks/useTasks';
import { isDone, suggestions, todayList, upcoming } from '@/modules/tasks/taskSelectors';
import { Sparkles, Bot, Map, ShoppingCart, Zap, ListChecks, Calendar, Sun, AlertCircle, CalendarDays } from 'lucide-react';
import { format } from 'date-fns';
import { useProfileStore } from '@/store/useProfileStore';

const DashboardPage: FC = () => {
    const navigate = useNavigate();
    
    // Stores
    const { setCommandCenterOpen, loadFromDB } = useLifeMapStore();
    const { items: shoppingItems } = useShoppingStore();
    const tasks = useTaskItems();
    const today = useToday();

    // Load life map and profile facts from DB on mount
    useEffect(() => {
        loadFromDB();
        useProfileStore.getState().loadFacts();
    }, [loadFromDB]);

    // Live Time State
    const [now, setNow] = useState(new Date());
    useEffect(() => {
        const interval = setInterval(() => setNow(new Date()), 1000);
        return () => clearInterval(interval);
    }, []);

    // Derived Stats
    const todays = useMemo(() => todayList(tasks, today), [tasks, today]);
    const todayDone = todays.filter(i => isDone(i.task)).length;
    const overdue = useMemo(() => suggestions(tasks, today).overdue.length, [tasks, today]);
    const dueThisWeek = useMemo(() => upcoming(tasks, today).length, [tasks, today]);

    const hour = now.getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

    // Generate lightweight suggestions
    const tips: string[] = [];
    if (todays.length === 0) tips.push('Nothing planned for today yet. Pick a few tasks in the Today section.');
    if (overdue > 0) tips.push(`${overdue} task${overdue === 1 ? ' is' : 's are'} overdue. Pick one for today or move its date.`);
    if (shoppingItems.filter(i => !i.completed).length > 5) tips.push(`Your shopping list has over 5 items pending.`);
    if (tips.length === 0) tips.push(`Everything is on track. Have a great day!`);

    return (
        <div className="min-h-screen bg-background text-text-primary pb-24 md:pb-12">
            <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 pt-8 sm:pt-12 animate-in fade-in slide-in-from-bottom-4 duration-700 space-y-8 lg:space-y-10">

                {/* ── GREETING ─────────────────────────────────────────── */}
                <section>
                    <div className="flex items-start justify-between gap-4">
                        {/* Left: date + greeting */}
                        <div className="flex flex-col gap-1.5">
                            <div className="text-xs font-bold text-text-secondary flex items-center gap-2 uppercase tracking-widest">
                                <Calendar size={13} className="text-accent" />
                                {format(now, 'EEEE, MMMM d')}
                            </div>
                            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
                                {greeting}, Aamir
                            </h1>
                        </div>

                        {/* Right: large clock */}
                        <div className="flex flex-col items-end shrink-0">
                            <span className="text-4xl sm:text-5xl lg:text-6xl font-black text-white tracking-tight tabular-nums leading-none">
                                {format(now, 'h:mm')}
                            </span>
                            <span className="text-xs font-bold uppercase tracking-widest text-text-secondary/60 mt-1">
                                {format(now, 'a')}
                            </span>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 pt-4">
                        <div className="flex items-center gap-2 bg-surface px-3.5 py-2 rounded-xl border border-border text-sm">
                            <Sun size={14} className="text-amber-300" />
                            <span className="font-medium text-white">{todayDone}/{todays.length}</span>
                            <span className="text-text-secondary">done today</span>
                        </div>
                        <div className="flex items-center gap-2 bg-surface px-3.5 py-2 rounded-xl border border-border text-sm">
                            <AlertCircle size={14} className={overdue ? 'text-rose-300' : 'text-text-secondary'} />
                            <span className="font-medium text-white">{overdue}</span>
                            <span className="text-text-secondary">overdue</span>
                        </div>
                        <div className="flex items-center gap-2 bg-surface px-3.5 py-2 rounded-xl border border-border text-sm">
                            <CalendarDays size={14} className="text-sky-300" />
                            <span className="font-medium text-white">{dueThisWeek}</span>
                            <span className="text-text-secondary">due this week</span>
                        </div>
                    </div>
                </section>

                {/* ── TWO-ZONE GRID ─────────────────────────────────────── */}
                <div className="flex flex-col gap-6 lg:gap-8">

                    <BrainGymCard />

                    {/* ══ ZONE 1: TODAY ══════════════════════════════════════
                        The day's short list; everything else is one click away */}
                    <TodayCard />


                    {/* ══ ZONE 2: OPERATIONAL AWARENESS ══════════════════════
                        A single unified surface for all roster/calendar widgets. */}
                    <div className="bg-surface border border-border rounded-3xl shadow-sm overflow-hidden flex flex-col gap-0">
                        {/* Zone label */}
                        <div className="px-6 pt-5 pb-2">
                            <p className="text-[10px] font-black uppercase tracking-widest text-text-secondary/50">Operational Awareness Zone</p>
                        </div>

                        {/* CalendarSection handles its own embedded styling via the embedded prop */}
                        <CalendarSection embedded />
                    </div>
                </div>

                {/* ── BOTTOM ROW: SUGGESTIONS + QUICK ACTIONS ──────────── */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

                    {/* Assistant Suggestions */}
                    <section className="bg-surface border border-border rounded-3xl p-5 shadow-sm space-y-4">
                        <h2 className="text-base font-bold text-white flex items-center gap-2.5">
                            <Sparkles size={17} className="text-amber-400" />
                            Assistant Suggestions
                        </h2>
                        <div className="space-y-2.5">
                            {tips.map((suggestion, idx) => (
                                <div key={idx} className="p-4 bg-amber-500/5 border border-amber-500/10 rounded-2xl flex items-start gap-3">
                                    <Sparkles size={15} className="text-amber-400 shrink-0 mt-0.5" />
                                    <p className="text-sm font-medium text-text-secondary leading-relaxed">{suggestion}</p>
                                </div>
                            ))}
                        </div>
                    </section>

                    {/* Quick Actions */}
                    <section className="bg-surface border border-border rounded-3xl p-5 shadow-sm space-y-4">
                        <h2 className="text-base font-bold text-white flex items-center gap-2.5">
                            <Zap size={17} className="text-teal-400" />
                            Quick Actions
                        </h2>
                        <div className="grid grid-cols-4 gap-3">
                            <button onClick={() => navigate('/life-map')} className="p-4 bg-surface-elevated hover:bg-surface-hover border border-border rounded-2xl flex flex-col items-center justify-center gap-2.5 transition-all group shadow-sm">
                                <Map size={22} className="text-text-secondary group-hover:text-blue-400 transition-colors" />
                                <span className="text-xs font-medium text-text-primary">Life Map</span>
                            </button>
                            <button onClick={() => navigate('/shopping')} className="p-4 bg-surface-elevated hover:bg-surface-hover border border-border rounded-2xl flex flex-col items-center justify-center gap-2.5 transition-all group shadow-sm">
                                <ShoppingCart size={22} className="text-text-secondary group-hover:text-pink-400 transition-colors" />
                                <span className="text-xs font-medium text-text-primary">Shopping</span>
                            </button>
                            <button onClick={() => setCommandCenterOpen(true)} className="p-4 bg-surface-elevated hover:bg-surface-hover border border-border rounded-2xl flex flex-col items-center justify-center gap-2.5 transition-all group shadow-sm">
                                <Bot size={22} className="text-text-secondary group-hover:text-accent transition-colors" />
                                <span className="text-xs font-medium text-text-primary">Assistant</span>
                            </button>
                            <button onClick={() => navigate('/tasks')} className="p-4 bg-surface-elevated hover:bg-surface-hover border border-border rounded-2xl flex flex-col items-center justify-center gap-2.5 transition-all group shadow-sm">
                                <ListChecks size={22} className="text-text-secondary group-hover:text-amber-400 transition-colors" />
                                <span className="text-xs font-medium text-text-primary">Tasks</span>
                            </button>
                        </div>
                    </section>
                </div>

            </div>
        </div>
    );
};

export default DashboardPage;
