import { Contact, currentDraft } from './outreachUtils';

// Where each person in the network stands, and what to do next (tested in networkUtils.test.ts).

export type NetworkStage = 'act' | 'waiting' | 'replied' | 'closed';
export type HintTone = 'violet' | 'emerald' | 'amber' | 'sky' | 'slate';

export const NETWORK_STAGES: { id: NetworkStage | 'all'; label: string }[] = [
    { id: 'all', label: 'Everyone' },
    { id: 'act', label: 'To act on' },
    { id: 'waiting', label: 'Waiting' },
    { id: 'replied', label: 'Replied' },
    { id: 'closed', label: 'Closed' },
];

export interface NetworkState { stage: NetworkStage; hint: string; tone: HintTone }

type StateInput = Pick<Contact, 'status' | 'next_action_on' | 'email' | 'contact_messages'>;

/** today is YYYY-MM-DD (Melbourne). */
export const networkState = (c: StateInput, today: string): NetworkState => {
    const due = !!c.next_action_on && c.next_action_on <= today;
    const draft = currentDraft(c);
    switch (c.status) {
        case 'suggested': return { stage: 'act', hint: 'Reach out?', tone: 'violet' };
        case 'confirmed':
        case 'connected':
            if (!draft) return { stage: 'waiting', hint: 'Claude is drafting', tone: 'sky' };
            if (c.status === 'confirmed' && draft.channel === 'linkedin_message') return { stage: 'act', hint: 'Send connection request', tone: 'violet' };
            return { stage: 'act', hint: 'Message ready', tone: 'emerald' };
        case 'connect_sent':
            return due ? { stage: 'act', hint: 'Check if they accepted', tone: 'amber' } : { stage: 'waiting', hint: 'Request sent', tone: 'slate' };
        case 'messaged':
            if (draft) return { stage: 'act', hint: 'Follow-up ready', tone: 'emerald' };
            return due ? { stage: 'act', hint: 'Follow up due', tone: 'amber' } : { stage: 'waiting', hint: 'Waiting for a reply', tone: 'slate' };
        case 'replied': return { stage: 'replied', hint: 'They replied', tone: 'emerald' };
        default: return { stage: 'closed', hint: c.status === 'no_reply' ? 'No reply' : 'Dismissed', tone: 'slate' };
    }
};

export const melbourneToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Melbourne' }).format(new Date());

export const networkNumbers = (contacts: StateInput[], today: string) => {
    const states = contacts.map(c => networkState(c, today));
    const messaged = contacts.filter(c => c.contact_messages.some(m => m.status === 'sent')).length;
    const replied = contacts.filter(c => c.status === 'replied').length;
    return {
        people: contacts.filter(c => c.status !== 'dismissed').length,
        toAct: states.filter(s => s.stage === 'act').length,
        waiting: states.filter(s => s.stage === 'waiting').length,
        messaged,
        replyRate: messaged > 0 ? replied / messaged : null,
    };
};

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('');
