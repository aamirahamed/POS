import { FC, useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useLifeMapStore } from '@/store/useLifeMapStore';
import { LifeMapTask } from '@/types/lifemap';

const SAVE_AFTER_MS = 700;
const linksIn = (text: string) => [...new Set(text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [])];

// A task's notes: the same ones Sam and Claude read and write. Saves by itself shortly after typing stops,
// and on leaving. Render with key={task.id} so switching task saves the old one and starts fresh.
export const TaskNotes: FC<{ task: LifeMapTask; className?: string }> = ({ task, className = '' }) => {
    const updateTask = useLifeMapStore(s => s.updateTask);
    const [draft, setDraft] = useState<string | null>(null); // what's being typed; null = showing what's saved
    const [justSaved, setJustSaved] = useState(false);
    const unsaved = useRef<string | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const save = useCallback(() => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        if (unsaved.current === null) return;
        updateTask(task.id, { notes: unsaved.current.trim() ? unsaved.current : undefined });
        unsaved.current = null;
        setDraft(null);
        setJustSaved(true);
    }, [task.id, updateTask]);

    useEffect(() => save, [save]);

    const type = (value: string) => {
        unsaved.current = value;
        setDraft(value);
        setJustSaved(false);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(save, SAVE_AFTER_MS);
    };

    const value = draft ?? task.notes ?? '';
    const links = linksIn(value);

    return (
        <div className="flex flex-col gap-2 min-h-0 flex-1">
            <div className="flex items-center justify-between">
                <label htmlFor={`notes-${task.id}`} className="text-xs font-semibold text-text-secondary">Notes</label>
                <span className="text-xs text-text-secondary/70" aria-live="polite">{draft !== null ? 'Saving…' : justSaved ? 'Saved' : ''}</span>
            </div>
            <textarea
                id={`notes-${task.id}`}
                value={value}
                onChange={e => type(e.target.value)}
                onBlur={save}
                placeholder="Add notes, links, or the next small step"
                className={`w-full flex-1 resize-none field-sizing-content bg-background/50 border border-border rounded-xl px-3.5 py-3 text-base sm:text-sm leading-relaxed text-text-primary placeholder:text-text-secondary/60 focus:outline-none focus:border-accent ${className}`}
            />
            {links.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                    {links.slice(0, 5).map(url => (
                        <a key={url} href={url} target="_blank" rel="noreferrer" className="flex items-center gap-1 max-w-full text-xs text-indigo-300 hover:text-indigo-200 bg-accent/10 rounded-lg px-2 py-1">
                            <ExternalLink size={12} className="shrink-0" /><span className="truncate">{url.replace(/^https?:\/\/(www\.)?/, '')}</span>
                        </a>
                    ))}
                </div>
            )}
        </div>
    );
};
