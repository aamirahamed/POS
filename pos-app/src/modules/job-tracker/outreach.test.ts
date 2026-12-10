import { describe, it, expect } from 'vitest';
import { companyKey, currentDraft, normaliseLinkedIn, parseLinkedInConnections, weekStart, ContactMessage } from './outreachUtils';

const msg = (fields: Partial<ContactMessage>): ContactMessage => ({
    id: 'm', contact_id: 'c', channel: 'linkedin_message', purpose: 'intro', subject: null, draft: 'Hi',
    final_text: null, status: 'draft', sent_at: null, replied_at: null, created_at: '2026-12-10', ...fields,
});

describe('companyKey', () => {
    it('drops legal suffixes and punctuation so names match across sources', () => {
        expect(companyKey('Zeller Pty. Ltd.')).toBe('zeller');
        expect(companyKey('REA Group')).toBe('rea');
        expect(companyKey('Kolmeo Pty Ltd')).toBe(companyKey('Kolmeo'));
        expect(companyKey('Amazon Web Services Australia Pty Ltd')).toBe('amazon web services');
    });
    it('keeps words that only contain a suffix', () => {
        expect(companyKey('Cogent')).toBe('cogent');
        expect(companyKey('Groupon')).toBe('groupon');
    });
    it('handles empty input', () => {
        expect(companyKey(null)).toBe('');
        expect(companyKey('  ')).toBe('');
    });
});

describe('normaliseLinkedIn', () => {
    it('stores one form of a profile URL', () => {
        expect(normaliseLinkedIn('https://au.linkedin.com/in/Jane-Doe-123/?trk=x')).toBe('https://www.linkedin.com/in/jane-doe-123');
        expect(normaliseLinkedIn('linkedin.com/in/jane-doe-123')).toBe('https://www.linkedin.com/in/jane-doe-123');
        expect(normaliseLinkedIn(null)).toBeNull();
    });
});

describe('parseLinkedInConnections', () => {
    const csv = [
        'Notes:',
        '"When exporting your connection data, you may notice that some of the email addresses are missing."',
        '',
        'First Name,Last Name,URL,Email Address,Company,Position,Connected On',
        'Jane,Doe,https://www.linkedin.com/in/janedoe,,"Zeller Pty Ltd","Head of Product, Payments",05 Mar 2024',
        'Raj,"O""Neil",https://www.linkedin.com/in/raj,raj@example.com,REA Group,Product Manager,1 Dec 2025',
        '',
    ].join('\r\n');

    it('skips the notes, reads quoted fields and normalises companies and dates', () => {
        const rows = parseLinkedInConnections(csv);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toMatchObject({ first_name: 'Jane', last_name: 'Doe', company: 'Zeller Pty Ltd', company_key: 'zeller', position: 'Head of Product, Payments', connected_on: '2024-03-05', email: null });
        expect(rows[1]).toMatchObject({ last_name: 'O"Neil', company_key: 'rea', connected_on: '2025-12-01', email: 'raj@example.com' });
    });

    it('rejects a file that is not the connections export', () => {
        expect(() => parseLinkedInConnections('a,b,c\n1,2,3')).toThrow(/Connections\.csv/);
    });
});

describe('weekStart', () => {
    it('returns the Monday of the week', () => {
        expect(weekStart(new Date(2026, 11, 10, 15)).getDate()).toBe(7); // Thu 10 Dec 2026 → Mon 7 Dec
        expect(weekStart(new Date(2026, 11, 13, 9)).getDate()).toBe(7);  // Sunday stays in the same week
        expect(weekStart(new Date(2026, 11, 7, 0)).getDate()).toBe(7);
    });
});

describe('currentDraft', () => {
    it('holds a LinkedIn message until the connection is accepted, but not an email', () => {
        const linkedin = msg({ id: 'li' });
        expect(currentDraft({ status: 'connect_sent', email: null, contact_messages: [linkedin] })?.id).toBe('li');
        const email = msg({ id: 'em', channel: 'email' });
        expect(currentDraft({ status: 'confirmed', email: 'x@y.com', contact_messages: [linkedin, email] })?.id).toBe('em');
    });
    it('shows the intro before follow-ups and skips sent messages', () => {
        const sent = msg({ id: 'intro', status: 'sent' });
        const f1 = msg({ id: 'f1', purpose: 'follow_up_1' });
        expect(currentDraft({ status: 'messaged', email: null, contact_messages: [f1, sent] })?.id).toBe('f1');
        expect(currentDraft({ status: 'messaged', email: null, contact_messages: [sent] })).toBeNull();
    });
});
