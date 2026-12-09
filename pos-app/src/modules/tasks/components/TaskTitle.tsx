import { FC, useState } from 'react';
import { useLifeMapStore } from '@/store/useLifeMapStore';
import { LifeMapTask } from '@/types/lifemap';

// A task's name; click to rename. Enter or clicking away saves, Escape cancels.
export const TaskTitle: FC<{ task: LifeMapTask; className?: string }> = ({ task, className = '' }) => {
    const updateTask = useLifeMapStore(s => s.updateTask);
    const [draft, setDraft] = useState<string | null>(null);

    const save = () => {
        const text = draft?.trim().replace(/\s*\n\s*/g, ' ');
        if (text && text !== task.text) updateTask(task.id, { text });
        setDraft(null);
    };

    if (draft === null) {
        return (
            <h3>
                <button onClick={() => setDraft(task.text)} title="Click to rename" className={`text-left rounded-lg -mx-1.5 px-1.5 hover:bg-surface-hover/50 ${className}`}>{task.text}</button>
            </h3>
        );
    }
    return (
        <textarea
            autoFocus
            rows={1}
            aria-label="Task name"
            value={draft}
            onFocus={e => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
            onChange={e => setDraft(e.target.value)}
            onBlur={save}
            onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); save(); }
                if (e.key === 'Escape') setDraft(null);
            }}
            className={`w-full resize-none field-sizing-content bg-background/50 rounded-lg -mx-1.5 px-1.5 outline outline-accent ${className}`}
        />
    );
};
