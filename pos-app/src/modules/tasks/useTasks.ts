import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useLifeMapStore } from '@/store/useLifeMapStore';
import { melbourneToday } from '@/services/tasksService';
import { LifeMapTask } from '@/types/lifemap';
import { addDays, flattenTasks, isDone, TaskItem } from './taskSelectors';

// Today's date in Melbourne, kept current past midnight
export const useToday = () => {
    const [today, setToday] = useState(melbourneToday);
    useEffect(() => {
        const timer = setInterval(() => setToday(melbourneToday()), 60_000);
        return () => clearInterval(timer);
    }, []);
    return today;
};

// Every task with its home, from the Life Map store (which follows agent changes live)
export const useTaskItems = () => {
    const nodes = useLifeMapStore(s => s.nodes);
    const loadFromDB = useLifeMapStore(s => s.loadFromDB);
    useEffect(() => { loadFromDB(); }, [loadFromDB]);
    return useMemo(() => flattenTasks(nodes), [nodes]);
};

// The actions every task row offers
export const useTaskActions = () => {
    const updateTask = useLifeMapStore(s => s.updateTask);
    const moveTask = useLifeMapStore(s => s.moveTask);
    const setSelectedExecutionNodeId = useLifeMapStore(s => s.setSelectedExecutionNodeId);
    const setFocusedProject = useLifeMapStore(s => s.setFocusedProject);
    const navigate = useNavigate();
    const today = melbourneToday();

    // For changes that take a task off the list: makes the change and offers to undo it
    const withUndo = (t: LifeMapTask, message: string, patch: Partial<LifeMapTask>) => {
        const before: Partial<LifeMapTask> = {};
        if ('status' in patch) before.status = t.status ?? 'not_started';
        if ('dueOn' in patch) before.dueOn = t.dueOn;
        if ('todayOn' in patch) { before.todayOn = t.todayOn; before.todayOrder = t.todayOrder; }
        updateTask(t.id, patch);
        toast(message, { description: t.text, action: { label: 'Undo', onClick: () => updateTask(t.id, before) } });
    };

    return {
        toggleDone: (t: LifeMapTask) => (isDone(t) ? updateTask(t.id, { status: 'not_started' }) : withUndo(t, 'Done', { status: 'done' })),
        addToToday: (t: LifeMapTask) => updateTask(t.id, { todayOn: today }),
        removeFromToday: (t: LifeMapTask) => withUndo(t, 'Removed from Today', { todayOn: undefined }),
        // An unfinished pick from an earlier day goes back to the full list
        letGo: (t: LifeMapTask) => withUndo(t, 'Back on your task list', { todayOn: undefined }),
        // A picked task moves to tomorrow's list; a task due today gets tomorrow as its due date
        pushToTomorrow: (t: LifeMapTask) => withUndo(t, 'Moved to tomorrow', t.dueOn === today
            ? { dueOn: addDays(today, 1), todayOn: t.todayOn === today ? addDays(today, 1) : t.todayOn }
            : { todayOn: addDays(today, 1) }),
        setDue: (t: LifeMapTask, dueOn: string | undefined) => updateTask(t.id, { dueOn }),
        setPriority: (t: LifeMapTask, priority: LifeMapTask['priority']) => updateTask(t.id, { priority }),
        drop: (t: LifeMapTask) => withUndo(t, 'Dropped', { status: 'dropped', todayOn: undefined }),
        move: (t: LifeMapTask, milestoneId: string) => moveTask(t.id, milestoneId),
        // Opens the focus screen on this task, and marks it started
        lockIn: ({ task, projectId }: TaskItem) => {
            if (task.status !== 'in_progress') updateTask(task.id, { status: 'in_progress' });
            setFocusedProject(projectId, task.id);
            navigate('/life-map');
        },
        openInLifeMap: (milestoneId: string) => {
            setFocusedProject(null);
            setSelectedExecutionNodeId(milestoneId);
            navigate('/life-map');
        },
    };
};
