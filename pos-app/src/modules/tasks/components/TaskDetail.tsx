import { FC, useRef } from 'react';
import { ArrowRightCircle, CalendarClock, Check, Flag, FolderInput, Map as MapIcon, MoreHorizontal, SunDim, Target, Trash2 } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { dueLabel, TaskItem } from '../taskSelectors';
import { useTaskActions } from '../useTasks';
import { DueMenuItems, PriorityMenuItems } from './TaskMenuItems';
import { TaskNotes } from './TaskNotes';
import { TaskTitle } from './TaskTitle';

const CHIP = 'flex items-center gap-1.5 min-h-10 px-3 rounded-xl border border-border text-sm text-text-secondary hover:text-text-primary hover:border-text-secondary/50 data-[state=open]:text-text-primary data-[state=open]:border-accent';

interface Props {
    item: TaskItem;
    today: string;
    onMove: (item: TaskItem) => void;
    showTitle?: boolean; // off when the row it opens under already shows the name
}

// Everything about the selected Today task: lock in, finish, reschedule, notes
export const TaskDetail: FC<Props> = ({ item, today, onMove, showTitle = true }) => {
    const { task } = item;
    const a = useTaskActions();
    const dateInput = useRef<HTMLInputElement>(null);
    const due = task.dueOn ? dueLabel(task.dueOn, today) : null;

    return (
        <div className="flex flex-col gap-5 h-full">
            {showTitle && (
                <div className="flex flex-col gap-1.5">
                    <TaskTitle key={task.id} task={task} className="text-xl font-bold leading-snug text-white" />
                    <button onClick={() => a.openInLifeMap(item.milestoneId)} title="Open in Life Map" className="self-start flex items-center gap-2 text-left text-sm text-text-secondary hover:text-text-primary">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: `hsl(${item.hue}, 70%, 62%)` }} />
                        {item.path}
                    </button>
                </div>
            )}

            <div className="flex flex-col gap-2.5">
                <div className="flex gap-2.5">
                    <button onClick={() => a.lockIn(item)} className="flex-1 min-h-12 flex items-center justify-center gap-2 rounded-xl bg-accent hover:bg-accent-hover text-white font-semibold">
                        <Target size={18} /> Lock in
                    </button>
                    <button onClick={() => a.toggleDone(task)} className="flex-1 min-h-12 flex items-center justify-center gap-2 rounded-xl bg-emerald-400/10 hover:bg-emerald-400/20 border border-emerald-400/30 text-emerald-200 font-semibold">
                        <Check size={18} /> Done
                    </button>
                    <DropdownMenu>
                        <DropdownMenuTrigger className={`${CHIP} shrink-0`} aria-label="More actions"><MoreHorizontal size={16} /></DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                            {task.todayOn === today && task.dueOn !== today && <DropdownMenuItem onClick={() => a.removeFromToday(task)}><SunDim size={14} /> Remove from Today</DropdownMenuItem>}
                            <DropdownMenuItem onClick={() => onMove(item)}><FolderInput size={14} /> Move to…</DropdownMenuItem>
                            <DropdownMenuItem onClick={() => a.openInLifeMap(item.milestoneId)}><MapIcon size={14} /> Open in Life Map</DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => a.drop(task)} className="text-rose-300 focus:text-rose-200"><Trash2 size={14} /> Drop (no longer needed)</DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button onClick={() => a.pushToTomorrow(task)} className={CHIP}><ArrowRightCircle size={15} /> Tomorrow</button>
                    <DropdownMenu>
                        <DropdownMenuTrigger className={CHIP}><CalendarClock size={15} /> {due ? due.text : 'Due date'}</DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                            <DueMenuItems task={task} today={today} onPickDate={() => dateInput.current?.showPicker?.()} />
                        </DropdownMenuContent>
                    </DropdownMenu>
                    <DropdownMenu>
                        <DropdownMenuTrigger className={CHIP}>
                            <Flag size={15} className={task.priority === 'high' ? 'text-orange-300' : ''} /> <span className="capitalize">{task.priority ?? 'Priority'}</span>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start"><PriorityMenuItems task={task} /></DropdownMenuContent>
                    </DropdownMenu>
                    {/* The native date picker behind "Pick a date…" */}
                    <input ref={dateInput} key={task.id} type="date" className="sr-only" tabIndex={-1} aria-hidden defaultValue={task.dueOn ?? ''}
                        onChange={e => e.target.value && a.setDue(task, e.target.value)} />
                </div>
            </div>

            <TaskNotes key={task.id} task={task} className="min-h-32" />
        </div>
    );
};
