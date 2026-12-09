import { FC } from 'react';
import { ArrowRight, Check, CheckCircle2, RotateCcw } from 'lucide-react';
import { isDone, isOpen, TaskItem, todayList } from '@/modules/tasks/taskSelectors';
import { useTaskActions, useToday } from '@/modules/tasks/useTasks';
import { TaskNotes } from '@/modules/tasks/components/TaskNotes';
import { TaskTitle } from '@/modules/tasks/components/TaskTitle';

// The top of the Lock In screen when it was started from a task: that task, its notes, and what's next
export const FocusTask: FC<{ item: TaskItem; items: TaskItem[]; onStop: () => void }> = ({ item, items, onStop }) => {
    const a = useTaskActions();
    const today = useToday();
    const { task } = item;

    if (isDone(task)) {
        const next = todayList(items, today).find(i => isOpen(i.task) && i.task.id !== task.id);
        return (
            <div className="rounded-2xl border border-emerald-400/30 bg-emerald-400/5 p-5 sm:p-7 flex flex-col gap-5">
                <div className="flex items-start gap-3">
                    <CheckCircle2 size={28} className="text-emerald-400 shrink-0" />
                    <div className="flex-1 min-w-0">
                        <div className="text-xl font-bold text-white">Done</div>
                        <div className="text-text-secondary">{task.text}</div>
                    </div>
                    <button onClick={() => a.lockIn(item)} className="shrink-0 flex items-center gap-1.5 min-h-10 px-3 rounded-xl text-sm text-text-secondary hover:text-text-primary hover:bg-surface-hover"><RotateCcw size={15} /> Reopen</button>
                </div>
                {next ? (
                    <div className="flex flex-col gap-3">
                        <div className="text-sm text-text-secondary">Next on Today</div>
                        <div className="text-lg font-semibold text-white">{next.task.text} <span className="block text-sm font-normal text-text-secondary">{next.project}</span></div>
                        <div className="flex flex-wrap gap-2.5">
                            <button onClick={() => a.lockIn(next)} className="min-h-12 px-5 flex items-center gap-2 rounded-xl bg-accent hover:bg-accent-hover text-white font-semibold">Start next <ArrowRight size={18} /></button>
                            <button onClick={onStop} className="min-h-12 px-5 rounded-xl border border-border text-text-secondary hover:text-text-primary">Back to dashboard</button>
                        </div>
                    </div>
                ) : (
                    <div className="flex flex-wrap items-center gap-4">
                        <div className="text-text-primary">That's everything on Today.</div>
                        <button onClick={onStop} className="min-h-12 px-5 rounded-xl bg-accent hover:bg-accent-hover text-white font-semibold">Back to dashboard</button>
                    </div>
                )}
            </div>
        );
    }

    return (
        <div className="rounded-2xl border border-border bg-surface p-5 sm:p-7 grid gap-6 md:grid-cols-2">
            <div className="flex flex-col gap-6 justify-between">
                <TaskTitle key={task.id} task={task} className="text-2xl sm:text-4xl font-extrabold leading-tight tracking-tight text-white" />
                <button onClick={() => a.toggleDone(task)} className="self-start min-h-12 px-6 flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-emerald-950 font-bold">
                    <Check size={20} /> Done
                </button>
            </div>
            <TaskNotes key={task.id} task={task} className="min-h-40 max-h-80" />
        </div>
    );
};
