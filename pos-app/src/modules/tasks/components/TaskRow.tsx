import { FC, useRef } from 'react';
import { ArrowRightCircle, CalendarClock, CalendarPlus, CheckCircle2, Circle, Flag, FolderInput, Map as MapIcon, MoreHorizontal, Sparkles, Sun, SunDim, Trash2 } from 'lucide-react';
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { addDays, dueLabel, isDone, TaskItem } from '../taskSelectors';
import { useTaskActions } from '../useTasks';

const TONE: Record<ReturnType<typeof dueLabel>['tone'], string> = {
    overdue: 'text-rose-300 bg-rose-400/10',
    today: 'text-amber-200 bg-amber-300/10',
    soon: 'text-sky-200 bg-sky-400/10',
    later: 'text-text-secondary bg-surface-hover',
};

interface Props {
    item: TaskItem;
    today: string;
    // today: rows on the Today list; list: everywhere else (shows a quick "+ Today")
    variant?: 'today' | 'list';
    showPath?: boolean;
    onMove?: (item: TaskItem) => void;
}

export const TaskRow: FC<Props> = ({ item, today, variant = 'list', showPath = false, onMove }) => {
    const { task } = item;
    const a = useTaskActions();
    const dateInput = useRef<HTMLInputElement>(null);
    const done = isDone(task);
    const onToday = task.todayOn === today || task.dueOn === today;
    const due = task.dueOn ? dueLabel(task.dueOn, today) : null;
    const byAgent = task.createdBy === 'sam' || task.createdBy === 'claude';

    return (
        <div className={`group flex items-start gap-3 rounded-xl px-2.5 py-2 hover:bg-surface-hover/60 transition-colors ${done ? 'opacity-60' : ''}`}>
            <button
                onClick={() => a.toggleDone(task)}
                className={`mt-0.5 shrink-0 ${done ? 'text-emerald-400' : 'text-text-secondary hover:text-emerald-300'}`}
                aria-label={done ? 'Mark not done' : 'Mark done'}
            >
                {done ? <CheckCircle2 size={19} /> : <Circle size={19} />}
            </button>

            <div className="flex-1 min-w-0">
                <div className={`text-sm leading-snug ${done ? 'line-through text-text-secondary' : 'text-text-primary'}`}>{task.text}</div>
                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                    <span title={item.path} className="flex items-center gap-1.5 text-[11px] text-text-secondary max-w-full">
                        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: `hsl(${item.hue}, 70%, 62%)` }} />
                        <span className="truncate">{showPath ? item.path : `${item.project} › ${item.milestone}`}</span>
                    </span>
                    {due && !done && <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${TONE[due.tone]}`}>{due.text}</span>}
                    {task.priority === 'high' && !done && <span className="flex items-center gap-0.5 text-[10px] font-semibold text-orange-300"><Flag size={10} /> High</span>}
                    {byAgent && variant === 'list' && <span className="flex items-center gap-0.5 text-[10px] text-violet-300"><Sparkles size={10} /> {task.createdBy === 'sam' ? 'Sam' : 'Claude'}</span>}
                </div>
            </div>

            {variant === 'list' && !done && (
                <button
                    onClick={() => (onToday ? a.removeFromToday(task) : a.addToToday(task))}
                    disabled={task.dueOn === today}
                    title={task.dueOn === today ? 'Due today, so it is on Today' : onToday ? 'Remove from Today' : 'Add to Today'}
                    className={`shrink-0 flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-lg border transition-colors ${onToday ? 'border-accent/40 bg-accent/10 text-accent' : 'border-border text-text-secondary hover:text-text-primary hover:border-accent/40'}`}
                >
                    <Sun size={12} /> {onToday ? 'Today' : '+ Today'}
                </button>
            )}

            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <button className="shrink-0 p-1 rounded-md text-text-secondary hover:text-text-primary hover:bg-surface-hover md:opacity-0 md:group-hover:opacity-100 md:focus:opacity-100 data-[state=open]:opacity-100" aria-label="Task actions">
                        <MoreHorizontal size={16} />
                    </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                    {!done && (task.todayOn === today
                        ? <DropdownMenuItem onClick={() => a.removeFromToday(task)}><SunDim size={14} /> Remove from Today</DropdownMenuItem>
                        : task.dueOn !== today && <DropdownMenuItem onClick={() => a.addToToday(task)}><Sun size={14} /> Add to Today</DropdownMenuItem>)}
                    {!done && onToday && (
                        <DropdownMenuItem onClick={() => a.pushToTomorrow(task)}>
                            <ArrowRightCircle size={14} /> {task.dueOn === today ? 'Move due date to tomorrow' : 'Push to tomorrow'}
                        </DropdownMenuItem>
                    )}
                    <DropdownMenuSub>
                        <DropdownMenuSubTrigger><CalendarClock size={14} /> Due date</DropdownMenuSubTrigger>
                        <DropdownMenuSubContent>
                            <DropdownMenuItem onClick={() => a.setDue(task, today)}>Today</DropdownMenuItem>
                            <DropdownMenuItem onClick={() => a.setDue(task, addDays(today, 1))}>Tomorrow</DropdownMenuItem>
                            <DropdownMenuItem onClick={() => a.setDue(task, addDays(today, 7))}>In a week</DropdownMenuItem>
                            <DropdownMenuItem onClick={() => { dateInput.current?.showPicker?.(); dateInput.current?.focus(); }}>
                                <CalendarPlus size={14} /> Pick a date…
                            </DropdownMenuItem>
                            {task.dueOn && <DropdownMenuItem onClick={() => a.setDue(task, undefined)}>Clear due date</DropdownMenuItem>}
                        </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    <DropdownMenuSub>
                        <DropdownMenuSubTrigger><Flag size={14} /> Priority</DropdownMenuSubTrigger>
                        <DropdownMenuSubContent>
                            {(['high', 'medium', 'low'] as const).map(p => (
                                <DropdownMenuItem key={p} onClick={() => a.setPriority(task, p)} className="capitalize">{p}{task.priority === p ? ' ✓' : ''}</DropdownMenuItem>
                            ))}
                            {task.priority && <DropdownMenuItem onClick={() => a.setPriority(task, undefined)}>None</DropdownMenuItem>}
                        </DropdownMenuSubContent>
                    </DropdownMenuSub>
                    {onMove && <DropdownMenuItem onClick={() => onMove(item)}><FolderInput size={14} /> Move to…</DropdownMenuItem>}
                    <DropdownMenuItem onClick={() => a.openInLifeMap(item.milestoneId)}><MapIcon size={14} /> Open in Life Map</DropdownMenuItem>
                    {!done && (
                        <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => a.drop(task)} className="text-rose-300 focus:text-rose-200"><Trash2 size={14} /> Drop (no longer needed)</DropdownMenuItem>
                        </>
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
            {/* The native date picker behind "Pick a date…" */}
            <input
                ref={dateInput}
                type="date"
                className="sr-only"
                tabIndex={-1}
                defaultValue={task.dueOn ?? ''}
                onChange={e => e.target.value && a.setDue(task, e.target.value)}
            />
        </div>
    );
};
