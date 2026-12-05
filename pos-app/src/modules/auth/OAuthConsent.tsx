import { FC, useEffect, useState } from 'react';
import { Loader2, ShieldCheck, ListChecks, Map as MapIcon } from 'lucide-react';
import { OAuthAuthorizationDetails } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';

// Supabase Auth's OAuth 2.1 server sends an app asking to connect (Claude's POS connector) here, with an
// authorization_id. AuthWrapper has already made sure Aamir is signed in. He approves or denies once;
// Supabase then sends the browser back to the app with a code (or an error).
const OAuthConsent: FC = () => {
    const authorizationId = new URLSearchParams(window.location.search).get('authorization_id');
    const [details, setDetails] = useState<OAuthAuthorizationDetails | null>(null);
    const [error, setError] = useState<string | null>(authorizationId ? null : 'This link is missing its authorization request.');
    const [busy, setBusy] = useState<'approve' | 'deny' | null>(null);

    useEffect(() => {
        if (!authorizationId) return;
        supabase.auth.oauth.getAuthorizationDetails(authorizationId).then(({ data, error: e }) => {
            if (e || !data) return setError(e?.message ?? 'This request has expired. Start again from Claude.');
            // Already approved before: go straight back to the app
            if (!('authorization_id' in data)) {
                window.location.href = data.redirect_url;
                return;
            }
            setDetails(data);
        });
    }, [authorizationId]);

    const decide = async (approve: boolean) => {
        if (!authorizationId) return;
        setBusy(approve ? 'approve' : 'deny');
        const { data, error: e } = approve
            ? await supabase.auth.oauth.approveAuthorization(authorizationId)
            : await supabase.auth.oauth.denyAuthorization(authorizationId);
        if (e || !data) {
            setError(e?.message ?? 'Something went wrong. Start again from Claude.');
            setBusy(null);
            return;
        }
        window.location.href = data.redirect_url;
    };

    return (
        <div className="min-h-screen bg-background flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-surface border border-border rounded-3xl p-6 sm:p-8 flex flex-col gap-6 shadow-xl">
                <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-2xl bg-accent/15 text-accent flex items-center justify-center"><ShieldCheck size={22} /></div>
                    <div>
                        <h1 className="text-lg font-bold text-white leading-tight">Connect to POS</h1>
                        <p className="text-xs text-text-secondary">An app is asking to use your POS</p>
                    </div>
                </div>

                {error ? (
                    <p className="text-sm text-rose-300">{error}</p>
                ) : !details ? (
                    <div className="flex justify-center py-6"><Loader2 className="animate-spin text-accent" /></div>
                ) : (
                    <>
                        <p className="text-sm text-text-primary leading-relaxed">
                            <span className="font-semibold">{details.client.name || 'An app'}</span> wants to access POS as <span className="font-semibold">{details.user.email}</span>.
                        </p>
                        <div className="flex flex-col gap-2.5 rounded-2xl border border-border bg-background/40 p-4">
                            <div className="text-[11px] font-bold uppercase tracking-widest text-text-secondary/70">It will be able to</div>
                            <div className="flex gap-2.5 text-sm text-text-secondary"><ListChecks size={16} className="text-accent shrink-0 mt-0.5" /> Read your tasks, add new ones, and update them (complete, Today, due dates)</div>
                            <div className="flex gap-2.5 text-sm text-text-secondary"><MapIcon size={16} className="text-accent shrink-0 mt-0.5" /> Read your Life Map, and create projects and milestones to hold new tasks</div>
                        </div>
                        <p className="text-xs text-text-secondary/80">Only approve this if you just added the POS connector in Claude. It can't delete projects or reach other parts of POS.</p>
                        <div className="flex gap-3">
                            <Button variant="ghost" className="flex-1" disabled={!!busy} onClick={() => decide(false)}>
                                {busy === 'deny' ? <Loader2 className="animate-spin" /> : 'Deny'}
                            </Button>
                            <Button className="flex-1" disabled={!!busy} onClick={() => decide(true)}>
                                {busy === 'approve' ? <Loader2 className="animate-spin" /> : 'Allow'}
                            </Button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};

export default OAuthConsent;
