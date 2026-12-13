import { useEffect, useState } from 'react';
import { Settings2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';

// Job Tracker settings (job_settings). For now one: whether CV and cover letter
// plans that Claude starts through MCP (Claude Duet) build without waiting for
// approval. Plans started here in the app always wait for Aamir.

export const TrackerSettings = () => {
    const [open, setOpen] = useState(false);
    const [auto, setAuto] = useState<boolean | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open || auto !== null) return;
        supabase.from('job_settings').select('auto_approve_claude_plans').maybeSingle()
            .then(({ data, error: e }) => { if (e) setError(e.message); else setAuto(Boolean(data?.auto_approve_claude_plans)); });
    }, [open, auto]);

    const change = async (value: boolean) => {
        const before = auto;
        setAuto(value);
        setError(null);
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { setAuto(before); setError('Not signed in'); return; }
        const { error: e } = await supabase.from('job_settings')
            .upsert({ user_id: user.id, auto_approve_claude_plans: value, updated_at: new Date().toISOString() });
        if (e) { setAuto(before); setError(e.message); }
    };

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/[0.06] text-slate-200 transition-colors hover:bg-white/[0.1]"
                aria-label="Job Tracker settings"
            >
                <Settings2 className="h-4 w-4" />
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={10} className="w-[min(92vw,360px)] rounded-2xl border-white/15 bg-[#243044]/95 p-4 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)] backdrop-blur-xl">
                <div className="flex items-start justify-between gap-4">
                    <label htmlFor="auto-approve" className="space-y-1 cursor-pointer">
                        <div className="text-sm font-semibold text-white">Auto-approve plans started by Claude</div>
                        <p className="text-xs leading-relaxed text-slate-300">
                            When Claude (for example in Claude Duet) presses Create plan, the CV and cover letter are built without waiting for you. Plans you start here still wait for your approval. Nothing is ever submitted.
                        </p>
                    </label>
                    <Switch id="auto-approve" checked={auto ?? false} disabled={auto === null} onCheckedChange={change} />
                </div>
                {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
            </PopoverContent>
        </Popover>
    );
};
