import { useState } from 'react';
import { format } from 'date-fns';
import { Check, Copy, ExternalLink, Linkedin, Mail, RotateCcw, Send, UserCheck, UserX, MessageCircleReply, Clock, Search, Loader2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
    Contact, ContactMessage, KIND_LABEL, STATUS_LABEL, currentDraft, daysFromNow, markMessageSent, markReplied,
    messageText, normaliseLinkedIn, saveMessageEdit, updateContact,
} from '../outreach';

// One person to reach. The card shows the next step for where they are:
// suggested → confirm; LinkedIn → send a connection request without a note,
// then the drafted message once accepted; email → the drafted email.

const PURPOSE_LABEL: Record<ContactMessage['purpose'], string> = { intro: 'First message', follow_up_1: 'Follow-up', follow_up_2: 'Second follow-up' };
const shortDate = (d?: string | null) => (d ? format(new Date(d), 'd MMM') : '');

interface ContactCardProps {
    contact: Contact;
    onChanged: () => void;
}

export const ContactCard = ({ contact, onChanged }: ContactCardProps) => {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [copied, setCopied] = useState<string | null>(null);
    const draft = currentDraft(contact);
    const [text, setText] = useState(draft ? messageText(draft) : '');
    const [profileUrl, setProfileUrl] = useState('');
    const status = STATUS_LABEL[contact.status];
    const sent = contact.contact_messages.filter(m => m.status === 'sent');

    const run = async (fn: () => Promise<void>) => {
        setBusy(true);
        setError(null);
        try {
            await fn();
            onChanged();
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setBusy(false);
        }
    };

    const copy = async (value: string, key: string) => {
        await navigator.clipboard.writeText(value);
        setCopied(key);
        setTimeout(() => setCopied(c => (c === key ? null : c)), 1500);
    };

    const saveEdit = async () => {
        if (!draft) return;
        const value = text.trim() === draft.draft.trim() ? null : text;
        if (value === draft.final_text) return;
        await saveMessageEdit(draft.id, value);
    };

    const setStatus = (s: Contact['status'], nextActionOn: string | null = null) => run(() => updateContact(contact.id, { status: s, next_action_on: nextActionOn }));
    const awaitingConnection = contact.status === 'confirmed' || contact.status === 'connect_sent';
    const searchUrl = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(contact.name + (contact.title ? ` ${contact.title.split(',').pop()?.trim() ?? ''}` : ''))}`;
    // A LinkedIn message normally goes after they accept the connection request. He may already be
    // connected or send it another way, so Mark sent stays available with a note instead of locking.
    const beforeConnection = draft?.channel === 'linkedin_message' && awaitingConnection;
    const mailto = draft?.channel === 'email' && contact.email
        ? `mailto:${contact.email}?subject=${encodeURIComponent(draft.subject ?? '')}&body=${encodeURIComponent(text)}`
        : null;

    return (
        <div className={`rounded-xl border p-4 space-y-3 ${contact.status === 'suggested' ? 'border-amber-500/20 bg-amber-500/[0.03]' : 'border-white/5 bg-background/40'}`}>
            {/* Who */}
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-foreground">{contact.name}</span>
                        <span className="text-[11px] uppercase tracking-wider text-muted-foreground">{KIND_LABEL[contact.kind]}</span>
                    </div>
                    {contact.title && <div className="text-sm text-zinc-400">{contact.title}</div>}
                    {contact.why && <div className="text-xs text-zinc-500">{contact.why}</div>}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                    {contact.evidence_url && (
                        <a href={contact.evidence_url} target="_blank" rel="noopener noreferrer" title="Where Claude found them" className="h-7 w-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground">
                            <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                    )}
                    {contact.linkedin_url && (
                        <a href={contact.linkedin_url} target="_blank" rel="noopener noreferrer" title="Open LinkedIn profile" className="h-7 w-7 inline-flex items-center justify-center rounded-md text-sky-400 hover:text-sky-300">
                            <Linkedin className="h-3.5 w-3.5" />
                        </a>
                    )}
                    <span className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide rounded border ${status.tone}`}>{status.label}</span>
                </div>
            </div>

            {/* Next step */}
            {contact.status === 'suggested' && (
                <div className="flex gap-2">
                    <Button size="sm" onClick={() => setStatus('confirmed')} disabled={busy} className="gap-1.5"><UserCheck className="h-3.5 w-3.5" /> Reach out</Button>
                    <Button size="sm" variant="ghost" onClick={() => setStatus('dismissed')} disabled={busy} className="gap-1.5 text-muted-foreground"><UserX className="h-3.5 w-3.5" /> Not this person</Button>
                </div>
            )}

            {awaitingConnection && !contact.linkedin_url && !(draft?.channel === 'email') && contact.status === 'confirmed' && (
                <form
                    className="flex items-center gap-2 flex-wrap text-sm"
                    onSubmit={e => {
                        e.preventDefault();
                        const url = normaliseLinkedIn(profileUrl);
                        if (url) run(() => updateContact(contact.id, { linkedin_url: url }));
                    }}
                >
                    <a href={searchUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sky-400 hover:text-sky-300">
                        <Search className="h-3.5 w-3.5" /> Find on LinkedIn
                    </a>
                    <Input value={profileUrl} onChange={e => setProfileUrl(e.target.value)} placeholder="Paste their profile URL" className="h-8 flex-1 min-w-[180px] text-sm" />
                    <Button type="submit" size="sm" variant="outline" disabled={busy || !profileUrl.trim()}>Save</Button>
                </form>
            )}

            {awaitingConnection && !(draft?.channel === 'email') && (contact.linkedin_url || contact.status === 'connect_sent') && (
                <div className="flex items-center gap-2 flex-wrap text-sm">
                    {contact.status === 'confirmed' ? (
                        <>
                            <span className="text-zinc-400">Send a connection request without a note, then:</span>
                            <Button size="sm" variant="outline" onClick={() => setStatus('connect_sent', daysFromNow(5))} disabled={busy} className="gap-1.5"><Send className="h-3.5 w-3.5" /> Request sent</Button>
                        </>
                    ) : (
                        <>
                            <span className="text-zinc-400 flex items-center gap-1.5"><Clock className="h-3.5 w-3.5" /> Request sent{contact.next_action_on ? `, check ${shortDate(contact.next_action_on)}` : ''}</span>
                            <Button size="sm" variant="outline" onClick={() => setStatus('connected')} disabled={busy} className="gap-1.5"><UserCheck className="h-3.5 w-3.5" /> They accepted</Button>
                        </>
                    )}
                </div>
            )}

            {contact.status !== 'suggested' && contact.status !== 'dismissed' && !draft && ['confirmed', 'connected'].includes(contact.status) && (
                <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Loader2 className="h-3 w-3 animate-spin" /> Claude is drafting the message. It appears here in a few minutes while your Mac is on.</p>
            )}

            {/* Draft */}
            {draft && contact.status !== 'suggested' && contact.status !== 'dismissed' && (
                <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-muted-foreground">
                        <span className="flex items-center gap-1.5">
                            {draft.channel === 'email' ? <Mail className="h-3 w-3" /> : <Linkedin className="h-3 w-3" />}
                            {PURPOSE_LABEL[draft.purpose]} · {draft.channel === 'email' ? `email to ${contact.email}` : 'LinkedIn message'}
                        </span>
                        {beforeConnection && <span className="normal-case tracking-normal">Send once they accept</span>}
                    </div>
                    {draft.subject && (
                        <div className="flex items-center gap-2 text-sm">
                            <span className="text-muted-foreground">Subject:</span>
                            <span className="text-foreground flex-1 min-w-0 truncate">{draft.subject}</span>
                            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => copy(draft.subject ?? '', 'subject')} title="Copy subject">
                                {copied === 'subject' ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
                            </Button>
                        </div>
                    )}
                    <Textarea value={text} onChange={e => setText(e.target.value)} onBlur={saveEdit} rows={Math.min(10, Math.max(4, Math.ceil(text.length / 70)))} className="text-sm" />
                    <div className="flex items-center gap-2 flex-wrap">
                        <Button size="sm" variant="outline" onClick={() => copy(text, 'body')} className="gap-1.5">
                            {copied === 'body' ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />} Copy
                        </Button>
                        {mailto && <Button size="sm" variant="outline" asChild className="gap-1.5"><a href={mailto}><Mail className="h-3.5 w-3.5" /> Open in email</a></Button>}
                        <Button size="sm" onClick={() => run(async () => { await saveEdit(); await markMessageSent(draft, contact); })} disabled={busy || !text.trim()} className="gap-1.5">
                            <Send className="h-3.5 w-3.5" /> Mark sent
                        </Button>
                        {beforeConnection && <span className="text-xs text-muted-foreground">Usually sent once they accept your connection request. Already connected? Mark it sent.</span>}
                        {text !== draft.draft && <span className="text-xs text-muted-foreground">Your edit is kept</span>}
                    </div>
                </div>
            )}

            {/* After sending */}
            {contact.status === 'messaged' && (
                <div className="flex items-center gap-2 flex-wrap text-sm">
                    <span className="text-zinc-400">
                        Sent {shortDate(sent[sent.length - 1]?.sent_at)}{contact.next_action_on ? ` · follow up ${shortDate(contact.next_action_on)}` : ''}
                    </span>
                    <Button size="sm" variant="outline" onClick={() => run(() => markReplied(contact))} disabled={busy} className="gap-1.5"><MessageCircleReply className="h-3.5 w-3.5" /> They replied</Button>
                    <Button size="sm" variant="ghost" onClick={() => setStatus('no_reply')} disabled={busy} className="text-muted-foreground">No reply</Button>
                </div>
            )}

            {['replied', 'no_reply', 'dismissed'].includes(contact.status) && (
                <Button size="sm" variant="ghost" onClick={() => setStatus(sent.length ? 'messaged' : 'confirmed')} disabled={busy} className="gap-1.5 text-muted-foreground">
                    <RotateCcw className="h-3.5 w-3.5" /> Reopen
                </Button>
            )}

            {error && <p className="text-xs text-red-300">{error}</p>}
        </div>
    );
};
