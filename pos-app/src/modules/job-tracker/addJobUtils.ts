// Pure helpers for the Add a job flow (no Supabase import, so they can be unit tested).

const TRACKING_PARAMS = /^(utm_.*|trk|trkInfo|refId|trackingId|ref|src|source|lipi|originalSubdomain|eBP|tracking|cid|gh_src)$/i;

/** Cleans a posting link so the same job always has the same URL (used for duplicate checks). */
export const normaliseJobUrl = (raw: string): string | null => {
    const input = raw.trim();
    if (!input) return null;
    let url: URL;
    try {
        url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    } catch {
        return null;
    }
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) return null;
    const host = url.hostname.toLowerCase();

    if (host.endsWith('linkedin.com')) {
        const id = url.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/)?.[1] ?? url.searchParams.get('currentJobId');
        if (id) return `https://www.linkedin.com/jobs/view/${id}/`;
    }
    if (host.includes('seek.com')) {
        const id = url.pathname.match(/\/job\/(\d+)/)?.[1] ?? url.searchParams.get('jobId');
        if (id) return `https://www.seek.com.au/job/${id}`;
    }

    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
        if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
    }
    return url.toString();
};

/** A stable piece of the link (the board's job id) for finding the same posting saved under another URL. */
export const jobUrlKey = (url: string): string | null => {
    const m = url.match(/linkedin\.com\/jobs\/view\/(\d+)/) ?? url.match(/seek\.com\.au\/job\/(\d+)/);
    return m ? m[1] : null;
};

/** Where the posting came from, for the job's Source field. */
export const sourceFromUrl = (url: string): string => {
    let host = '';
    try { host = new URL(url).hostname.toLowerCase(); } catch { return 'Other'; }
    if (host.endsWith('linkedin.com')) return 'LinkedIn';
    if (host.includes('seek.com')) return 'Seek';
    if (host.includes('indeed.')) return 'Indeed';
    if (host.includes('jora.')) return 'Jora';
    if (host.includes('glassdoor.')) return 'Glassdoor';
    if (host.includes('ethicaljobs.')) return 'EthicalJobs';
    return 'Company site';
};

const titleCase = (s: string) => s.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\b([a-z])([a-z]*)/g, (_, a: string, b: string) => a.toUpperCase() + b);

/** Company name from an applicant-tracking-system link (Workday, Greenhouse, Lever and similar). */
export const companyFromUrl = (url: string): string => {
    let u: URL;
    try { u = new URL(url); } catch { return ''; }
    const host = u.hostname.toLowerCase();
    const first = u.pathname.split('/').filter(Boolean)[0] ?? '';
    if (/(^|\.)greenhouse\.io$|^jobs\.lever\.co$|^jobs\.ashbyhq\.com$|^jobs\.smartrecruiters\.com$|^apply\.workable\.com$|^jobs\.jobvite\.com$/.test(host)) {
        return first && first !== 'embed' ? titleCase(first) : '';
    }
    const sub = host.match(/^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/)?.[1]
        ?? host.match(/^([a-z0-9-]+)\.(?:bamboohr|recruitee|teamtailor|breezy|applytojob|pinpointhq)\.(?:com|hr|co)$/)?.[1]
        ?? host.match(/^(?:careers|jobs)\.([a-z0-9-]+)\.(?:com|com\.au|net|org|io|co)$/)?.[1];
    if (sub && !['www', 'jobs', 'careers'].includes(sub)) return titleCase(sub);
    return '';
};

const ROLE_WORDS = /\b(product|manager|owner|analyst|engineer|developer|designer|lead|head|director|specialist|consultant|coordinator|officer|architect|scientist|strategist|associate|executive|researcher|administrator|advisor|adviser)\b/i;
const NOT_COMPANY = /^(the (job|role|team|position|opportunity|company|business)|this (role|job|opportunity|position)|you|us|our (team|company|client)|the client|your (role|team))$/i;

/** Best guess at company and role from a pasted ad (editable in the form, and checked by the evaluation). */
export const guessJobBasics = (text: string, url = ''): { company: string; role: string } => {
    const lines = text.split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const head = lines.slice(0, 12);

    let role = text.match(/^\s*(?:job title|position title|position|role title|role|title)\s*[:\-–]\s*(.{3,80})$/im)?.[1]?.trim() ?? '';
    let roleIndex = -1;
    if (!role) {
        roleIndex = head.findIndex(l => l.length >= 4 && l.length <= 80 && ROLE_WORDS.test(l) && !/^about\b/i.test(l) && !/[.!?]$/.test(l) && !l.includes('·'));
        if (roleIndex >= 0) role = head[roleIndex];
    }

    let company = text.match(/^\s*(?:company|employer|organisation|organization|hiring company)\s*[:\-–]\s*(.{2,60})$/im)?.[1]?.trim() ?? '';
    if (!company) company = companyFromUrl(url);
    if (!company) {
        // "Webjet · Melbourne VIC (Hybrid)" style lines from job boards.
        const dotLine = head.find(l => l.includes('·'));
        const part = dotLine?.split('·')[0].trim();
        if (part && part.length <= 50 && !ROLE_WORDS.test(part) && !/\d/.test(part)) company = part;
    }
    if (!company) {
        for (const l of lines.slice(0, 60)) {
            const m = l.match(/^about\s+(.{2,40}?)[:.]?$/i);
            if (m && !NOT_COMPANY.test(m[1])) { company = m[1]; break; }
        }
    }
    if (!company) {
        const m = text.match(/\bAt ([A-Z][\w&.'-]*(?: [A-Z][\w&.'-]*){0,3}),/);
        if (m) company = m[1];
    }
    if (!company && roleIndex > 0) {
        // Boards that put the company on the line above the title.
        const prev = head[roleIndex - 1];
        if (prev.length <= 50 && !ROLE_WORDS.test(prev) && !/[.!?:]$/.test(prev)) company = prev;
    }
    return { company: company.trim(), role: role.trim() };
};
