import { describe, expect, it } from 'vitest';
import { Job } from './types';
import { funnel, inGroup, needsYou, nextStep, waitingOnReplies, weeklyApplications } from './jobInsights';

const NOW = new Date('2026-12-10T12:00:00Z').getTime();
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

const job = (over: Partial<Job>): Job => ({
    id: Math.random().toString(36).slice(2), user_id: 'u', company: 'Co', role: 'PM', status: 'wishlist', priority: false,
    created_at: daysAgo(1), updated_at: daysAgo(1), work_mode: 'unknown', employment_type: 'unknown',
    ...over,
} as Job);

describe('nextStep', () => {
    it('puts plan approval and failures first', () => {
        expect(nextStep(job({ docs_status: 'waiting_on_you' }), NOW)).toMatchObject({ label: 'Approve CV plan', tab: 'application' });
        expect(nextStep(job({ docs_status: 'failed' }), NOW)?.tone).toBe('red');
    });
    it('walks a wishlist role from plan to apply', () => {
        expect(nextStep(job({}), NOW)?.label).toBe('Create plan');
        expect(nextStep(job({ report_path: '/r.md' }), NOW)?.label).toBe('Build CV');
        expect(nextStep(job({ report_path: '/r.md', docs_status: 'ready' }), NOW)?.label).toBe('Apply now');
        expect(nextStep(job({ report_path: '/r.md', fit_verdict: 'SKIP' }), NOW)?.label).toBe('Suggested skip');
    });
    it('asks for a follow-up after a week', () => {
        expect(nextStep(job({ status: 'applied', applied_at: daysAgo(3) }), NOW)?.label).toBe('Applied 3d ago');
        expect(nextStep(job({ status: 'applied', applied_at: daysAgo(9) }), NOW)).toMatchObject({ label: 'Follow up · 9d', tone: 'amber' });
    });
});

describe('needsYou', () => {
    it('lists only urgent items, most urgent first, and skips closed roles', () => {
        const items = needsYou([
            job({ status: 'applied', applied_at: daysAgo(10) }),
            job({ docs_status: 'waiting_on_you' }),
            job({ status: 'applied', applied_at: daysAgo(2) }),
            job({ docs_status: 'failed' }),
            job({ status: 'archived', docs_status: 'waiting_on_you' }),
        ], NOW);
        expect(items.map(i => i.step.tone)).toEqual(['red', 'violet', 'amber']);
    });
});

describe('pipeline numbers', () => {
    const jobs = [
        job({}), job({}),
        job({ status: 'applied', applied_at: daysAgo(1) }),
        job({ status: 'applied', applied_at: daysAgo(20) }),
        job({ status: 'interviewing', applied_at: daysAgo(12) }),
        job({ status: 'rejected', applied_at: daysAgo(30) }),
    ];
    it('counts the funnel and the response rate', () => {
        expect(funnel(jobs)).toEqual({ toApply: 2, applied: 4, interviews: 1, offers: 0, responseRate: 0.25 });
    });
    it('buckets applications by week, this week last', () => {
        expect(weeklyApplications(jobs, NOW, 5)).toEqual([1, 0, 1, 1, 1]);
    });
    it('reports replies being waited on', () => {
        expect(waitingOnReplies(jobs, NOW)).toEqual({ count: 2, oldestDays: 20 });
    });
    it('groups statuses for the quick filter', () => {
        expect(inGroup(job({ status: 'offer' }), 'interviewing')).toBe(true);
        expect(inGroup(job({ status: 'no_reply' }), 'active')).toBe(false);
    });
});
