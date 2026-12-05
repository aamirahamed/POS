import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLifeMapStore } from '@/store/useLifeMapStore';
import { melbourneToday } from '@/services/tasksService';
import { LifeMapTask } from '@/types/lifemap';
import { addDays, flattenTasks } from './taskSelectors';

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
    const navigate = useNavigate();
    const today = melbourneToday();
    return {
        toggleDone: (t: LifeMapTask) => updateTask(t.id, { status: t.status === 'done' ? 'not_started' : 'done' }),
        addToToday: (t: LifeMapTask) => updateTask(t.id, { todayOn: today }),
        removeFromToday: (t: LifeMapTask) => updateTask(t.id, { todayOn: undefined }),
        // A picked task moves to tomorrow's list; a task due today gets tomorrow as its due date
        pushToTomorrow: (t: LifeMapTask) => updateTask(t.id, t.dueOn === today
            ? { dueOn: addDays(today, 1), todayOn: t.todayOn === today ? addDays(today, 1) : t.todayOn }
            : { todayOn: addDays(today, 1) }),
        setDue: (t: LifeMapTask, dueOn: string | undefined) => updateTask(t.id, { dueOn }),
        setPriority: (t: LifeMapTask, priority: LifeMapTask['priority']) => updateTask(t.id, { priority }),
        drop: (t: LifeMapTask) => updateTask(t.id, { status: 'dropped', todayOn: undefined }),
        move: (t: LifeMapTask, milestoneId: string) => moveTask(t.id, milestoneId),
        openInLifeMap: (milestoneId: string) => {
            setSelectedExecutionNodeId(milestoneId);
            navigate('/life-map');
        },
    };
};
