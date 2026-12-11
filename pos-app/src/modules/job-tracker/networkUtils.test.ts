import { describe, it, expect } from 'vitest';
import { networkNumbers, networkState, initials } from './networkUtils';
import { Contact, ContactMessage } from './outreachUtils';

const TODAY = '2026-12-11';
const msg = (fields: Partial<ContactMessage> = {}): ContactMessage => ({
    id: 'm', contact_id: 'c', channel: 'linkedin_message', purpose: 'intro', subject: null, draft: 'Hi',
    final_text: null, status: 'draft', sent_at: null, replied_at: null, created_at: TODAY, ...fields,
});
const person = (status: Contact['status'], fields: Partial<Pick<Contact, 'next_action_on' | 'email' | 'contact_messages'>> = {}) =>
    ({ status, next_action_on: null, email: null, contact_messages: [], ...fields });

describe('networkState', () => {
    it('asks him to decide on suggestions', () => {
        expect(networkState(person('suggested'), TODAY)).toMatchObject({ stage: 'act', hint: 'Reach out?' });
    });
    it('waits while Claude drafts, then shows the next move', () => {
        expect(networkState(person('confirmed'), TODAY)).toMatchObject({ stage: 'waiting', hint: 'Claude is drafting' });
        expect(networkState(person('confirmed', { contact_messages: [msg()] }), TODAY).hint).toBe('Send connection request');
        expect(networkState(person('connected', { contact_messages: [msg()] }), TODAY).hint).toBe('Message ready');
        expect(networkState(person('confirmed', { email: 'a@b.com', contact_messages: [msg({ channel: 'email' })] }), TODAY).hint).toBe('Message ready');
    });
    it('flags follow-ups only once they are due', () => {
        expect(networkState(person('messaged', { next_action_on: '2026-12-15' }), TODAY).stage).toBe('waiting');
        expect(networkState(person('messaged', { next_action_on: TODAY }), TODAY)).toMatchObject({ stage: 'act', hint: 'Follow up due' });
        expect(networkState(person('connect_sent', { next_action_on: '2026-12-01' }), TODAY).hint).toBe('Check if they accepted');
    });
    it('puts finished conversations aside', () => {
        expect(networkState(person('replied'), TODAY).stage).toBe('replied');
        expect(networkState(person('no_reply'), TODAY).stage).toBe('closed');
        expect(networkState(person('dismissed'), TODAY).stage).toBe('closed');
    });
});

describe('networkNumbers', () => {
    it('counts people, actions and the reply rate', () => {
        const sent = msg({ status: 'sent' });
        const n = networkNumbers([
            person('suggested'),
            person('messaged', { contact_messages: [sent], next_action_on: '2026-12-20' }),
            person('replied', { contact_messages: [sent] }),
            person('dismissed'),
        ], TODAY);
        expect(n).toEqual({ people: 3, toAct: 1, waiting: 1, messaged: 2, replyRate: 0.5 });
    });
});

it('initials', () => {
    expect(initials('Eva Lewis')).toBe('EL');
    expect(initials('  priya ')).toBe('P');
});
