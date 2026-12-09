import { FC } from 'react';
import { CalendarPlus } from 'lucide-react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { LifeMapTask } from '@/types/lifemap';
import { addDays } from '../taskSelectors';
import { useTaskActions } from '../useTasks';

// The due date and priority choices, shared by the task row's menu and the Today panel

export const DueMenuItems: FC<{ task: LifeMapTask; today: string; onPickDate: () => void }> = ({ task, today, onPickDate }) => {
    const a = useTaskActions();
    return (
        <>
            <DropdownMenuItem onClick={() => a.setDue(task, today)}>Today</DropdownMenuItem>
            <DropdownMenuItem onClick={() => a.setDue(task, addDays(today, 1))}>Tomorrow</DropdownMenuItem>
            <DropdownMenuItem onClick={() => a.setDue(task, addDays(today, 7))}>In a week</DropdownMenuItem>
            <DropdownMenuItem onClick={onPickDate}><CalendarPlus size={14} /> Pick a date…</DropdownMenuItem>
            {task.dueOn && <DropdownMenuItem onClick={() => a.setDue(task, undefined)}>Clear due date</DropdownMenuItem>}
        </>
    );
};

export const PriorityMenuItems: FC<{ task: LifeMapTask }> = ({ task }) => {
    const a = useTaskActions();
    return (
        <>
            {(['high', 'medium', 'low'] as const).map(p => (
                <DropdownMenuItem key={p} onClick={() => a.setPriority(task, p)} className="capitalize">{p}{task.priority === p ? ' ✓' : ''}</DropdownMenuItem>
            ))}
            {task.priority && <DropdownMenuItem onClick={() => a.setPriority(task, undefined)}>None</DropdownMenuItem>}
        </>
    );
};
