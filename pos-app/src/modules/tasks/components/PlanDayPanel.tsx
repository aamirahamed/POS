import { FC, useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Circle, Search, Sun, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useLifeMapStore } from '@/store/useLifeMapStore';
import { dueLabel, isOpen, suggestions, TaskItem, todayList } from '../taskSelectors';

const SOFT_LIMIT = 5;

const GROUPS: { key: keyof ReturnType<typeof suggestions>; title: string; hint: string }[] = [
    { key: 'fromYesterday', title: 'Unfinished from before', hint: "You picked these on an earlier day. Keep them, or let them go back to the list." },
    { key: 'overdue', title: 'Overdue', hint: 'Past their due date.' },
    { key: 'dueSoon', title: 'Due in the next 3 days', hint: '' },
    { key: 'highPriority', title: 'High priority', hint: '' },
    { key: 'recentlyAdded', title: 'New from Sam and Claude', hint: 'Added in the last week and not yet planned.' },
];

const PickRow: FC<{ item: TaskItem; today: string; picked: boolean; onToggle: () => void; onLetGo?: () => void }> = ({ item, today, picked, onToggle, onLetGo }) => {
    const due = item.task.dueOn ? dueLabel(item.task.dueOn, today) : null;
    return (
        <div className={`flex items-start gap-3 rounded-xl px-2.5 py-2 cursor-pointer transition-colors ${picked ? 'bg-accent/10' : 'hover:bg-surface-hover/60'}`} onClick={onToggle}>
            <span className={`mt-0.5 shrink-0 ${picked ? 'text-accent' : 'text-text-secondary'}`}>{picked ? <CheckCircle2 size={18} /> : <Circle size={18} />}</span>
            <div className="flex-1 min-w-0">
                <div className="text-sm text-text-primary leading-snug">{item.task.text}</div>
                <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-text-secondary">
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: `hsl(${item.hue}, 70%, 62%)` }} />
                    <span className="truncate" title={item.path}>{item.project} › {item.milestone}</span>
                    {due && <span className="font-semibold text-amber-200/90">{due.text}</span>}
                </div>
            </div>
            {onLetGo && (
                <button onClick={e => { e.stopPropagation(); onLetGo(); }} className="shrink-0 p-1 rounded-md text-text-secondary hover:text-text-primary hover:bg-surface-hover" title="Let it go back to the list">
                    <X size={14} />
                </button>
            )}
        </div>
    );
};

export const PlanDayPanel: FC<{ open: boolean; onClose: () => void; items: TaskItem[]; today: string }> = ({ open, onClose, items, today }) => {
    const updateTask = useLifeMapStore(s => s.updateTask);
    const [picked, setPicked] = useState<Set<string>>(new Set());
    const [browse, setBrowse] = useState(false);
    const [query, setQuery] = useState('');

    const onTodayCount = todayList(items, today).filter(i => isOpen(i.task)).length;
    const s = useMemo(() => suggestions(items, today), [items, today]);
    const suggestedIds = useMemo(() => new Set(Object.values(s).flat().map(i => i.task.id)), [s]);
    const toggle = (id: string) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

    // Everything else that's open and not on Today, grouped by domain › project, for browsing
    const browseGroups = useMemo(() => {
        const q = query.trim().toLowerCase();
        const rest = items.filter(i => isOpen(i.task) && i.task.todayOn !== today && i.task.dueOn !== today && !suggestedIds.has(i.task.id)
            && (!q || i.task.text.toLowerCase().includes(q) || i.path.toLowerCase().includes(q)));
        const groups = new Map<string, TaskItem[]>();
        for (const i of rest) groups.set(`${i.domain} › ${i.project}`, [...(groups.get(`${i.domain} › ${i.project}`) ?? []), i]);
        return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
    }, [items, today, query, suggestedIds]);

    const total = onTodayCount + picked.size;
    const confirm = () => {
        for (const id of picked) updateTask(id, { todayOn: today });
        setPicked(new Set());
        onClose();
    };

    const hasSuggestions = GROUPS.some(g => s[g.key].length);
    const dateText = new Intl.DateTimeFormat('en-AU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${today}T00:00:00Z`));

    return (
        <Dialog open={open} onOpenChange={o => { if (!o) { setPicked(new Set()); onClose(); } }}>
            <DialogContent className="p-0 gap-0 flex flex-col max-w-2xl w-full h-[100dvh] sm:h-auto sm:max-h-[85vh] rounded-none sm:rounded-2xl">
                <DialogHeader className="px-5 pt-5 pb-3 border-b border-border text-left">
                    <DialogTitle className="flex items-center gap-2"><Sun size={18} className="text-amber-300" /> Plan your day</DialogTitle>
                    <DialogDescription>{dateText}. Pick a few things to focus on; everything else stays on the list.</DialogDescription>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-3 flex flex-col gap-4">
                    {!hasSuggestions && (
                        <div className="text-sm text-text-secondary px-2 py-3">Nothing urgent, overdue or new. Browse your tasks below and pick what matters today.</div>
                    )}
                    {GROUPS.map(g => s[g.key].length > 0 && (
                        <section key={g.key} className="flex flex-col gap-1">
                            <div className="flex items-center justify-between px-2">
                                <div>
                                    <div className="text-[11px] font-bold uppercase tracking-widest text-text-secondary/80">{g.title} <span className="text-text-secondary/50">{s[g.key].length}</span></div>
                                    {g.hint && <div className="text-[11px] text-text-secondary/70 mt-0.5">{g.hint}</div>}
                                </div>
                                {g.key === 'fromYesterday' && (
                                    <button onClick={() => setPicked(p => new Set([...p, ...s.fromYesterday.map(i => i.task.id)]))} className="text-xs font-semibold text-accent hover:text-accent-hover shrink-0">Keep all</button>
                                )}
                            </div>
                            {s[g.key].slice(0, 8).map(i => (
                                <PickRow
                                    key={i.task.id} item={i} today={today} picked={picked.has(i.task.id)} onToggle={() => toggle(i.task.id)}
                                    onLetGo={g.key === 'fromYesterday' ? () => updateTask(i.task.id, { todayOn: undefined }) : undefined}
                                />
                            ))}
                        </section>
                    ))}

                    <section className="flex flex-col gap-1 border-t border-border pt-3">
                        <button onClick={() => setBrowse(b => !b)} className="flex items-center gap-1.5 px-2 text-[11px] font-bold uppercase tracking-widest text-text-secondary/80 hover:text-text-primary">
                            {browse ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Browse all tasks
                        </button>
                        {browse && (
                            <>
                                <div className="relative mx-2 my-1">
                                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary" />
                                    <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search tasks or projects"
                                        className="w-full bg-background/60 border border-border rounded-lg pl-8 pr-3 py-2 text-sm text-text-primary placeholder:text-text-secondary focus:outline-none focus:border-accent" />
                                </div>
                                {browseGroups.length === 0 && <div className="text-sm text-text-secondary px-2 py-2">No other open tasks{query ? ' match' : ''}.</div>}
                                {browseGroups.map(([group, list]) => (
                                    <div key={group} className="flex flex-col gap-0.5">
                                        <div className="px-2 pt-2 text-[11px] font-semibold text-text-secondary">{group}</div>
                                        {list.map(i => <PickRow key={i.task.id} item={i} today={today} picked={picked.has(i.task.id)} onToggle={() => toggle(i.task.id)} />)}
                                    </div>
                                ))}
                            </>
                        )}
                    </section>
                </div>

                <div className="border-t border-border px-5 py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 bg-surface pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                    <div className={`text-xs flex-1 ${total > SOFT_LIMIT ? 'text-amber-200' : 'text-text-secondary'}`}>
                        {total > SOFT_LIMIT
                            ? `That's ${total} for today. ${SOFT_LIMIT} is plenty; consider leaving some for tomorrow.`
                            : `${onTodayCount} already on Today${picked.size ? `, ${picked.size} picked` : ''}.`}
                    </div>
                    <div className="flex gap-2 justify-end">
                        <Button variant="ghost" onClick={() => { setPicked(new Set()); onClose(); }}>Cancel</Button>
                        <Button onClick={confirm} disabled={!picked.size}>Add {picked.size || ''} to Today</Button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
};
