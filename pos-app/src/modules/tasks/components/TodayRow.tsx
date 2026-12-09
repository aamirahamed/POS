import { FC, ReactNode } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Circle, Flag, GripVertical, NotebookPen } from 'lucide-react';
import { dueLabel, TaskItem } from '../taskSelectors';
import { useTaskActions } from '../useTasks';

interface Props {
    item: TaskItem;
    today: string;
    place: number; // 1 = most important
    selected: boolean;
    onSelect: () => void;
    children?: ReactNode; // the detail, opened underneath on small screens
}

// An open task on the Today list: drag by the handle to change its place, click to select
export const TodayRow: FC<Props> = ({ item, today, place, selected, onSelect, children }) => {
    const { task } = item;
    const a = useTaskActions();
    const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });
    const due = task.dueOn ? dueLabel(task.dueOn, today) : null;

    return (
        <li
            ref={setNodeRef}
            style={{ transform: CSS.Translate.toString(transform), transition }}
            className={`rounded-2xl border ${isDragging ? 'relative z-10 bg-surface-hover border-accent shadow-xl' : selected ? 'bg-surface-elevated border-accent/60' : 'border-transparent hover:bg-surface-elevated/60'}`}
        >
            <div className="flex items-center gap-1 pr-3">
                <button ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Move "${task.text}"`} title="Drag to reorder"
                    className="shrink-0 self-stretch px-2 flex items-center touch-none cursor-grab active:cursor-grabbing text-text-secondary/40 hover:text-text-secondary">
                    <GripVertical size={18} />
                </button>
                <button onClick={() => a.toggleDone(task)} aria-label={`Mark "${task.text}" done`} className="shrink-0 p-2 -m-1 text-text-secondary hover:text-emerald-300">
                    <Circle size={24} />
                </button>
                <button onClick={onSelect} aria-pressed={selected} className="flex-1 min-w-0 text-left py-3.5 pl-3 flex items-center gap-3">
                    <span className="flex-1 min-w-0">
                        <span className={`block leading-snug text-white ${place === 1 ? 'text-lg font-bold' : 'text-base font-medium'}`}>{task.text}</span>
                        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[13px] text-text-secondary">
                            <span className="flex items-center gap-1.5 min-w-0">
                                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: `hsl(${item.hue}, 70%, 62%)` }} />
                                <span className="truncate">{item.project}</span>
                            </span>
                            {due && <span className={due.tone === 'overdue' ? 'text-rose-300 font-medium' : due.tone === 'today' ? 'text-amber-200 font-medium' : ''}>{due.tone === 'later' ? `Due ${due.text}` : due.text}</span>}
                            {task.status === 'in_progress' && <span className="text-indigo-300 font-medium">In progress</span>}
                            {task.status === 'blocked' && <span className="text-rose-300 font-medium">Blocked</span>}
                            {task.priority === 'high' && <span className="flex items-center gap-1 text-orange-300 font-medium"><Flag size={12} /> High</span>}
                            {task.notes && <NotebookPen size={14} aria-label="Has notes" />}
                        </span>
                    </span>
                    <span className={`shrink-0 text-xl font-bold tabular-nums ${selected ? 'text-indigo-300' : 'text-text-secondary/40'}`}>{place}</span>
                </button>
            </div>
            {children}
        </li>
    );
};
