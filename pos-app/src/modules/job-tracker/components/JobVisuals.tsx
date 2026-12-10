import { CheckCircle2 } from 'lucide-react';
import { cn } from '@/lib/utils';

// Visual pieces shared by the Add a job dialog and the job page.

/** Circular fit score, coloured by how strong the match is. */
export const ScoreRing = ({ score, size = 'md' }: { score: number | null | undefined; size?: 'md' | 'lg' }) => {
    const value = score != null ? Number(score) : null;
    const pct = value != null ? Math.max(0, Math.min(1, value / 5)) : 0;
    const r = 34;
    const c = 2 * Math.PI * r;
    const tone = value == null ? '#52525b' : value >= 4 ? '#34d399' : value >= 3 ? '#fbbf24' : '#f87171';
    return (
        <div className={cn('relative shrink-0', size === 'lg' ? 'h-28 w-28' : 'h-24 w-24')}>
            <svg viewBox="0 0 80 80" className="h-full w-full -rotate-90">
                <circle cx="40" cy="40" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="6" />
                <circle cx="40" cy="40" r={r} fill="none" stroke={tone} strokeWidth="6" strokeLinecap="round"
                    strokeDasharray={c} strokeDashoffset={c * (1 - pct)} style={{ transition: 'stroke-dashoffset 900ms ease-out', filter: `drop-shadow(0 0 6px ${tone}80)` }} />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className={cn('font-semibold text-white leading-none', size === 'lg' ? 'text-3xl' : 'text-2xl')}>{value != null ? value.toFixed(1) : '–'}</span>
                <span className="text-[11px] uppercase tracking-wider text-slate-300 mt-1">of 5</span>
            </div>
        </div>
    );
};

export const InsightCard = ({ title, items, tone, icon: Icon }: { title: string; items?: string[]; tone: 'emerald' | 'amber' | 'red'; icon: typeof CheckCircle2 }) => {
    if (!items || items.length === 0) return null;
    const styles = {
        emerald: 'border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-300',
        amber: 'border-amber-400/25 bg-amber-400/[0.08] text-amber-300',
        red: 'border-red-400/20 bg-red-400/[0.06] text-red-300',
    }[tone];
    return (
        <div className={cn('rounded-2xl border p-4 space-y-2.5', styles)}>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.1em]"><Icon className="h-3.5 w-3.5" /> {title}</div>
            <ul className="space-y-2">
                {items.slice(0, 4).map(i => (
                    <li key={i} className="flex gap-2 text-sm leading-snug text-slate-100"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-current opacity-70" /><span>{i}</span></li>
                ))}
            </ul>
        </div>
    );
};
