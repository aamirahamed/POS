import { FC, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { BgDay, BgModule, Track, trackOfModule } from '../quest';
import { MODULE_META, hsl } from '../moduleMeta';

const TRACK_LABEL: Record<Track, string> = { ba: 'Senior BA', pm: 'Product Manager' };

const Option: FC<{ tracks: Track[]; title: string; modules: BgModule[]; recommended?: boolean; isMock: boolean; busy: string | null; onChoose: (tracks: Track[]) => void }> = ({ tracks, title, modules, recommended, isMock, busy, onChoose }) => {
    const minutes = modules.reduce((n, m) => n + (m.minutes ?? 0), 0);
    const key = tracks.join('+');
    return (
        <button
            onClick={() => onChoose(tracks)}
            disabled={!!busy}
            className={`relative text-left rounded-2xl border p-5 flex flex-col gap-3 transition-colors disabled:opacity-60 ${recommended ? 'border-accent/50 bg-accent/5 hover:bg-accent/10' : 'border-border bg-background/40 hover:bg-surface-hover'}`}
        >
            {recommended && <span className="absolute top-3 right-3 text-[10px] font-bold uppercase tracking-wider text-accent bg-accent/10 rounded-full px-2 py-0.5">Main track</span>}
            <div className="flex items-center gap-2">
                {modules.map(m => {
                    const meta = MODULE_META[m.moduleKey];
                    const Icon = meta.icon;
                    return (
                        <div key={m.id} className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: hsl(meta.hue, 70, 55, 0.15), color: hsl(meta.hue, 80, 72) }}>
                            <Icon size={17} />
                        </div>
                    );
                })}
            </div>
            <div>
                <div className="text-base font-bold text-text-primary">{title}</div>
                <div className="text-xs text-text-secondary mt-0.5">{minutes} min{isMock ? ' of mock interview' : ''}</div>
            </div>
            <div className="flex flex-col gap-1">
                {modules.map(m => (
                    <div key={m.id} className="text-xs text-text-secondary leading-relaxed">
                        <span className="text-text-primary font-medium">{MODULE_META[m.moduleKey].label}:</span> {String(m.content.intro ?? '')}
                    </div>
                ))}
            </div>
            {busy === key && <Loader2 size={16} className="animate-spin text-accent absolute bottom-4 right-4" />}
        </button>
    );
};

// The morning choice: keep the BA interview, the PM one, or both. Shown until he picks.
export const TrackPicker: FC<{ day: BgDay; onChoose: (tracks: Track[]) => Promise<void> }> = ({ day, onChoose }) => {
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const moduleFor = (t: Track) => day.modules.find(m => trackOfModule(m.moduleKey) === t);
    const ba = moduleFor('ba');
    const pm = moduleFor('pm');
    const isMock = day.kind === 'saturday';

    const choose = async (tracks: Track[]) => {
        setBusy(tracks.join('+'));
        setError(null);
        try {
            await onChoose(tracks);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed');
            setBusy(null);
        }
    };

    if (!ba || !pm) return null;
    return (
        <div className="bg-surface border border-border rounded-3xl p-7 flex flex-col gap-5">
            <div className="flex items-start gap-3">
                <Sparkles size={18} className="text-accent mt-0.5" />
                <div>
                    <div className="text-lg font-bold text-text-primary">{isMock ? "Today's mock interview" : "Today's interview practice"}</div>
                    <div className="text-sm text-text-secondary mt-0.5">Pick a track for today, or do both. The rest of the session is the same either way.</div>
                </div>
            </div>
            <div className="grid grid-cols-3 gap-4">
                <Option tracks={['ba']} title={TRACK_LABEL.ba} modules={[ba]} recommended isMock={isMock} busy={busy} onChoose={choose} />
                <Option tracks={['pm']} title={TRACK_LABEL.pm} modules={[pm]} isMock={isMock} busy={busy} onChoose={choose} />
                <Option tracks={['ba', 'pm']} title="Both" modules={[ba, pm]} isMock={isMock} busy={busy} onChoose={choose} />
            </div>
            {error && <div className="text-xs text-rose-300">{error}</div>}
        </div>
    );
};
