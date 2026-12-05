import { FC, useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, HelpCircle, Loader2, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useStoryBankStore } from '@/store/useStoryBankStore';
import { BgStory, COMPETENCIES, StoryGap, StoryStrength, coverageOf } from '../stories';

const STRENGTH: Record<StoryStrength, { label: string; className: string }> = {
    strong: { label: 'Strong', className: 'text-emerald-300 bg-emerald-400/10 border-emerald-400/30' },
    solid: { label: 'Solid', className: 'text-sky-200 bg-sky-400/10 border-sky-400/30' },
    thin: { label: 'Needs you', className: 'text-amber-200 bg-amber-300/10 border-amber-300/30' },
};

const STAR = [
    { key: 'situation', letter: 'S', label: 'Situation', hue: 'text-sky-300 bg-sky-400/10' },
    { key: 'task', letter: 'T', label: 'Task', hue: 'text-violet-300 bg-violet-400/10' },
    { key: 'action', letter: 'A', label: 'Action', hue: 'text-amber-200 bg-amber-300/10' },
    { key: 'result', letter: 'R', label: 'Result', hue: 'text-emerald-300 bg-emerald-400/10' },
] as const;

const field = 'bg-background/60 border-border text-sm text-text-primary';

// ── Coverage: which competencies the bank can prove ──────────────────────────

const Coverage: FC<{ stories: BgStory[]; selected: string | null; onSelect: (c: string | null) => void }> = ({ stories, selected, onSelect }) => {
    const coverage = useMemo(() => coverageOf(stories), [stories]);
    return (
        <div className="grid grid-cols-4 gap-2">
            {coverage.map(c => {
                const n = c.stories.length;
                const tone = n === 0 ? 'border-rose-400/30 bg-rose-400/5' : c.strong === 0 ? 'border-amber-300/30 bg-amber-300/5' : 'border-emerald-400/30 bg-emerald-400/5';
                const active = selected === c.competency;
                return (
                    <button
                        key={c.competency}
                        onClick={() => onSelect(active ? null : c.competency)}
                        className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${tone} ${active ? 'ring-2 ring-accent/60' : 'hover:bg-surface-hover'}`}
                    >
                        <div className="text-xs font-semibold text-text-primary leading-snug">{c.competency}</div>
                        <div className="flex items-center gap-1 mt-2">
                            {c.stories.map(s => (
                                <span key={s.id} className={`w-2 h-2 rounded-full ${s.strength === 'strong' ? 'bg-emerald-400' : s.strength === 'solid' ? 'bg-sky-300' : 'bg-amber-300'}`} title={s.title} />
                            ))}
                            <span className="text-[10px] text-text-secondary ml-auto">{n === 0 ? 'no story' : `${n} stor${n === 1 ? 'y' : 'ies'}`}</span>
                        </div>
                    </button>
                );
            })}
        </div>
    );
};

// ── A follow-up question the Story Builder wants answered ────────────────────

const GapCard: FC<{ story: BgStory; gap: StoryGap }> = ({ story, gap }) => {
    const { answer, skipGap, answering } = useStoryBankStore();
    const [text, setText] = useState('');
    const [error, setError] = useState<string | null>(null);
    const busy = !!answering[gap.id];

    const submit = async () => {
        setError(null);
        try {
            await answer(story.id, gap.id, text.trim());
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed');
        }
    };

    return (
        <div className="rounded-xl border border-amber-300/25 bg-amber-300/5 p-4 flex flex-col gap-2.5">
            <div className="flex gap-2">
                <HelpCircle size={15} className="text-amber-200 shrink-0 mt-0.5" />
                <div className="flex flex-col gap-0.5">
                    <div className="text-sm text-text-primary leading-relaxed">{gap.question}</div>
                    <div className="text-[11px] text-text-secondary">{gap.why}</div>
                </div>
            </div>
            <Textarea value={text} onChange={e => setText(e.target.value)} rows={2} placeholder="Answer in your own words. Rough is fine." className={`${field} min-h-[64px]`} disabled={busy} />
            <div className="flex items-center gap-3">
                <Button size="sm" onClick={submit} disabled={busy || text.trim().length < 3}>
                    {busy ? <><Loader2 className="animate-spin" /> Rewriting the story…</> : 'Add to story'}
                </Button>
                {!busy && <button onClick={() => skipGap(story.id, gap.id)} className="text-xs text-text-secondary hover:text-text-primary">Skip this question</button>}
                {error && <span className="text-xs text-rose-300">{error}</span>}
            </div>
        </div>
    );
};

// ── One story, readable or editable ──────────────────────────────────────────

const StoryDetail: FC<{ story: BgStory; onDeleted: () => void }> = ({ story, onDeleted }) => {
    const { save, remove } = useStoryBankStore();
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(story);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [showSource, setShowSource] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { setDraft(story); setEditing(false); setConfirmDelete(false); }, [story]);

    const saveEdit = async () => {
        setError(null);
        try {
            await save(story.id, {
                title: draft.title, context: draft.context, situation: draft.situation, task: draft.task,
                action: draft.action, result: draft.result, competencies: draft.competencies,
            });
            setEditing(false);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to save');
        }
    };

    const toggleCompetency = (c: string) =>
        setDraft(d => ({ ...d, competencies: d.competencies.includes(c) ? d.competencies.filter(x => x !== c) : [...d.competencies, c] }));

    return (
        <div className="bg-surface border border-border rounded-3xl p-7 flex flex-col gap-6">
            <div className="flex items-start gap-4">
                <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                    {editing ? (
                        <>
                            <input value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} className="bg-background/60 border border-border rounded-lg px-3 py-2 text-lg font-bold text-text-primary" />
                            <input value={draft.context ?? ''} onChange={e => setDraft({ ...draft, context: e.target.value })} className="bg-background/60 border border-border rounded-lg px-3 py-1.5 text-xs text-text-secondary" />
                        </>
                    ) : (
                        <>
                            <h2 className="text-xl font-bold text-text-primary leading-snug">{story.title}</h2>
                            {story.context && <div className="text-xs text-text-secondary">{story.context}</div>}
                        </>
                    )}
                </div>
                <span className={`shrink-0 text-[11px] font-bold px-2.5 py-1 rounded-full border ${STRENGTH[story.strength].className}`}>{STRENGTH[story.strength].label}</span>
            </div>

            <div className="flex flex-col gap-4">
                {STAR.map(s => (
                    <div key={s.key} className="grid grid-cols-[36px_1fr] gap-3">
                        <div className={`w-9 h-9 rounded-xl flex items-center justify-center text-sm font-black ${s.hue}`} title={s.label}>{s.letter}</div>
                        <div className="flex flex-col gap-1">
                            <div className="text-[11px] font-bold uppercase tracking-widest text-text-secondary/70">{s.label}</div>
                            {editing ? (
                                <Textarea value={draft[s.key]} onChange={e => setDraft({ ...draft, [s.key]: e.target.value })} rows={s.key === 'action' ? 5 : 2} className={field} />
                            ) : (
                                <p className="text-sm text-text-primary leading-relaxed whitespace-pre-wrap">{story[s.key] || <span className="text-text-secondary/60 italic">Not written yet</span>}</p>
                            )}
                        </div>
                    </div>
                ))}
            </div>

            <div className="flex flex-col gap-2">
                <div className="text-[11px] font-bold uppercase tracking-widest text-text-secondary/70">Proves</div>
                <div className="flex flex-wrap gap-1.5">
                    {(editing ? COMPETENCIES : story.competencies).map(c => {
                        const on = (editing ? draft.competencies : story.competencies).includes(c);
                        return (
                            <button
                                key={c}
                                disabled={!editing}
                                onClick={() => toggleCompetency(c)}
                                className={`text-xs px-2.5 py-1 rounded-full border ${on ? 'border-accent/40 bg-accent/10 text-accent' : 'border-border text-text-secondary/60'} ${editing ? 'hover:border-accent/60' : 'cursor-default'}`}
                            >
                                {c}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="flex items-center gap-3 border-t border-border pt-4">
                {editing ? (
                    <>
                        <Button size="sm" onClick={saveEdit}>Save</Button>
                        <button onClick={() => { setDraft(story); setEditing(false); }} className="text-xs text-text-secondary hover:text-text-primary">Cancel</button>
                    </>
                ) : (
                    <button onClick={() => setEditing(true)} className="flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary"><Pencil size={13} /> Edit</button>
                )}
                {!editing && (confirmDelete ? (
                    <span className="flex items-center gap-2 text-xs text-text-secondary">
                        Delete this story?
                        <button onClick={async () => { await remove(story.id); onDeleted(); }} className="text-rose-300 hover:text-rose-200 font-semibold">Delete</button>
                        <button onClick={() => setConfirmDelete(false)} className="hover:text-text-primary">Keep</button>
                    </span>
                ) : (
                    <button onClick={() => setConfirmDelete(true)} className="flex items-center gap-1.5 text-xs text-text-secondary hover:text-rose-300"><Trash2 size={13} /> Delete</button>
                ))}
                {error && <span className="text-xs text-rose-300">{error}</span>}
            </div>

            {story.gaps.length > 0 && !editing && (
                <div className="flex flex-col gap-3">
                    <div className="flex items-center gap-2">
                        <Sparkles size={14} className="text-amber-200" />
                        <div className="text-[11px] font-bold uppercase tracking-widest text-amber-200/90">Questions that would make it stronger</div>
                    </div>
                    {story.gaps.map(g => <GapCard key={g.id} story={story} gap={g} />)}
                </div>
            )}

            {story.answered.length > 0 && (
                <div className="border-t border-border pt-3">
                    <button onClick={() => setShowSource(s => !s)} className="flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary">
                        {showSource ? <ChevronDown size={13} /> : <ChevronRight size={13} />} What you've told the Story Builder ({story.answered.length})
                    </button>
                    {showSource && (
                        <div className="mt-3 flex flex-col gap-3">
                            {story.answered.map(a => (
                                <div key={a.at} className="text-xs leading-relaxed">
                                    <div className="text-text-secondary">{a.question}</div>
                                    <div className="text-text-primary mt-0.5 whitespace-pre-wrap">{a.answer}</div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

// ── A new story from rough notes ─────────────────────────────────────────────

const AddStory: FC<{ onAdded: (id: string) => void; onCancel: () => void }> = ({ onAdded, onCancel }) => {
    const { addFromNotes, adding } = useStoryBankStore();
    const [notes, setNotes] = useState('');
    const [error, setError] = useState<string | null>(null);

    const submit = async () => {
        setError(null);
        try {
            onAdded((await addFromNotes(notes.trim())).id);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed');
        }
    };

    return (
        <div className="bg-surface border border-border rounded-3xl p-7 flex flex-col gap-4">
            <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-text-primary">Add a story</h2>
                <button onClick={onCancel} className="p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-hover"><X size={16} /></button>
            </div>
            <p className="text-sm text-text-secondary leading-relaxed">
                Write what happened in rough notes: where you were, what the problem was, what you did, and what came of it.
                The Story Builder turns it into a STAR story and asks about anything that's missing. It won't invent details.
            </p>
            <Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={9} className={field} disabled={adding}
                placeholder="e.g. At Mygate in 2024 the lending partner wanted to drop the KYC step, and I disagreed because…" />
            <div className="flex items-center gap-3">
                <Button onClick={submit} disabled={adding || notes.trim().length < 40}>
                    {adding ? <><Loader2 className="animate-spin" /> Writing the story…</> : 'Build the story'}
                </Button>
                {error && <span className="text-xs text-rose-300">{error}</span>}
            </div>
        </div>
    );
};

// ── The tab ──────────────────────────────────────────────────────────────────

export const StoryBank: FC = () => {
    const { stories, loaded, error, load } = useStoryBankStore();
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [filter, setFilter] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);

    useEffect(() => { if (!loaded) load(); }, [loaded, load]);

    const visible = filter ? stories.filter(s => s.competencies.includes(filter)) : stories;
    const selected = stories.find(s => s.id === selectedId) ?? visible[0];
    const openQuestions = stories.reduce((n, s) => n + s.gaps.length, 0);
    const strong = stories.filter(s => s.strength === 'strong').length;

    if (!loaded) return <div className="flex justify-center p-12"><Loader2 className="animate-spin text-accent" /></div>;
    if (error) return <div className="text-sm text-rose-300">{error}</div>;

    return (
        <div className="flex flex-col gap-6">
            <div className="bg-surface border border-border rounded-3xl p-6 flex flex-col gap-4">
                <div className="flex items-end justify-between gap-4">
                    <div>
                        <div className="text-[11px] font-bold uppercase tracking-widest text-text-secondary/70">What your stories can prove</div>
                        <div className="text-sm text-text-secondary mt-1">
                            {stories.length} stor{stories.length === 1 ? 'y' : 'ies'} · {strong} strong · {openQuestions} question{openQuestions === 1 ? '' : 's'} waiting for you
                        </div>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-text-secondary">
                        <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-emerald-400" /> strong</span>
                        <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-sky-300" /> solid</span>
                        <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-amber-300" /> needs you</span>
                    </div>
                </div>
                <Coverage stories={stories} selected={filter} onSelect={setFilter} />
            </div>

            <div className="grid grid-cols-[340px_1fr] gap-6 items-start">
                <div className="flex flex-col gap-2">
                    <button onClick={() => setAdding(true)} className="flex items-center gap-2 px-4 py-3 rounded-2xl border border-dashed border-border text-sm text-text-secondary hover:text-text-primary hover:border-accent/50">
                        <Plus size={16} /> Add a story
                    </button>
                    {filter && (
                        <div className="flex items-center justify-between text-xs text-text-secondary px-1">
                            <span>Showing stories for <span className="text-text-primary">{filter}</span></span>
                            <button onClick={() => setFilter(null)} className="hover:text-text-primary">Show all</button>
                        </div>
                    )}
                    {visible.length === 0 && (
                        <div className="text-sm text-text-secondary px-1 py-4">
                            {stories.length === 0 ? 'No stories yet.' : 'No story proves this yet. Add one from your experience.'}
                        </div>
                    )}
                    {visible.map(s => {
                        const active = !adding && selected?.id === s.id;
                        return (
                            <button
                                key={s.id}
                                onClick={() => { setSelectedId(s.id); setAdding(false); }}
                                className={`rounded-2xl border px-4 py-3 text-left flex flex-col gap-1.5 transition-colors ${active ? 'border-accent/50 bg-accent/10' : 'border-border bg-surface hover:bg-surface-hover'}`}
                            >
                                <div className="flex items-start gap-2">
                                    <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${s.strength === 'strong' ? 'bg-emerald-400' : s.strength === 'solid' ? 'bg-sky-300' : 'bg-amber-300'}`} />
                                    <span className="text-sm font-semibold text-text-primary leading-snug flex-1">{s.title}</span>
                                    {s.gaps.length > 0 && <span className="shrink-0 text-[10px] font-bold text-amber-200 bg-amber-300/10 rounded-full px-1.5 py-0.5">{s.gaps.length}?</span>}
                                </div>
                                {s.context && <div className="text-[11px] text-text-secondary pl-4">{s.context}</div>}
                            </button>
                        );
                    })}
                </div>

                {adding ? (
                    <AddStory onAdded={id => { setAdding(false); setFilter(null); setSelectedId(id); }} onCancel={() => setAdding(false)} />
                ) : selected ? (
                    <StoryDetail story={selected} onDeleted={() => setSelectedId(null)} />
                ) : (
                    <div className="bg-surface border border-border rounded-3xl p-12 flex flex-col items-center gap-3 text-center">
                        <BookOpen size={28} className="text-text-secondary" />
                        <div className="text-sm text-text-secondary">Your story bank is empty. Add a story to start.</div>
                    </div>
                )}
            </div>
        </div>
    );
};
