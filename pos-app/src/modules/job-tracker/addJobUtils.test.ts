import { describe, expect, it } from 'vitest';
import { companyFromUrl, guessJobBasics, jobUrlKey, normaliseJobUrl, sourceFromUrl } from './addJobUtils';

describe('normaliseJobUrl', () => {
    it('reduces LinkedIn links to the job id', () => {
        expect(normaliseJobUrl('https://www.linkedin.com/jobs/view/4012345678/?trk=public_jobs&refId=abc')).toBe('https://www.linkedin.com/jobs/view/4012345678/');
        expect(normaliseJobUrl('https://au.linkedin.com/jobs/view/product-manager-at-webjet-4012345678')).toBe('https://www.linkedin.com/jobs/view/4012345678/');
        expect(normaliseJobUrl('https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4012345678')).toBe('https://www.linkedin.com/jobs/view/4012345678/');
    });
    it('reduces Seek links to the job id', () => {
        expect(normaliseJobUrl('https://www.seek.com.au/job/81234567?type=standard&ref=search')).toBe('https://www.seek.com.au/job/81234567');
    });
    it('strips tracking from other links and keeps the rest', () => {
        expect(normaliseJobUrl('careers.example.com/jobs/123?utm_source=x&lang=en#apply')).toBe('https://careers.example.com/jobs/123?lang=en');
    });
    it('rejects things that are not links', () => {
        expect(normaliseJobUrl('')).toBeNull();
        expect(normaliseJobUrl('not a link')).toBeNull();
    });
});

describe('source and company from the link', () => {
    it('names the board', () => {
        expect(sourceFromUrl('https://www.linkedin.com/jobs/view/1/')).toBe('LinkedIn');
        expect(sourceFromUrl('https://www.seek.com.au/job/1')).toBe('Seek');
        expect(sourceFromUrl('https://agl.wd3.myworkdayjobs.com/x')).toBe('Company site');
    });
    it('reads the company from tracking-system links', () => {
        expect(companyFromUrl('https://agl.wd3.myworkdayjobs.com/AGL_Recruitment/job/x')).toBe('Agl');
        expect(companyFromUrl('https://boards.greenhouse.io/canva/jobs/123')).toBe('Canva');
        expect(companyFromUrl('https://jobs.lever.co/employment-hero/abc')).toBe('Employment Hero');
        expect(companyFromUrl('https://www.linkedin.com/jobs/view/1/')).toBe('');
    });
    it('gives a board job key', () => {
        expect(jobUrlKey('https://www.linkedin.com/jobs/view/4012345678/')).toBe('4012345678');
        expect(jobUrlKey('https://example.com/x')).toBeNull();
    });
});

describe('guessJobBasics', () => {
    it('reads a job board paste with a company line', () => {
        const ad = 'Product Manager\nWebjet · Melbourne VIC (Hybrid)\nFull-time\n\nAbout the job\nWe are looking for...';
        expect(guessJobBasics(ad)).toEqual({ company: 'Webjet', role: 'Product Manager' });
    });
    it('uses labelled fields', () => {
        const ad = 'Position: Senior Business Analyst\nCompany: Hays\n\nOur client is a bank.';
        expect(guessJobBasics(ad)).toEqual({ company: 'Hays', role: 'Senior Business Analyst' });
    });
    it('finds the company from an About heading, skipping About the role', () => {
        const ad = 'Product Owner - Payments\n\nAbout the role\nYou will own...\n\nAbout Zeller\nZeller is building...';
        expect(guessJobBasics(ad)).toEqual({ company: 'Zeller', role: 'Product Owner - Payments' });
    });
    it('prefers the company from the link', () => {
        const ad = 'Product Owner\nWe power Australian homes.';
        expect(guessJobBasics(ad, 'https://boards.greenhouse.io/canva/jobs/1').company).toBe('Canva');
    });
    it('leaves blanks when unsure', () => {
        expect(guessJobBasics('We are hiring. Apply now.')).toEqual({ company: '', role: '' });
    });
});
