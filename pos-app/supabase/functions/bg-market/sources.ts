// Where the Market Analyst finds PM postings. Two routes:
//   1. Discovery: Firecrawl web search over the job-board domains companies post to themselves (Lever,
//      Greenhouse, Ashby, Workday, SmartRecruiters). Finds companies we don't know about.
//   2. Curated: public job feeds of known companies (free JSON APIs), with full descriptions.
// LinkedIn, Seek and Indeed are never collected (their terms forbid it); postings Aamir saves from them
// with the Chrome extension come in through the jobs table instead.
// No Deno- or Node-specific APIs.

import { FirecrawlKeys, firecrawlSearch } from '../_shared/firecrawl.ts';
import { Track } from '../_shared/level.ts';

export type CompanyGroup = 'big_tech' | 'scaleup' | 'enterprise' | 'other';

export interface Found {
  url: string;
  title: string;
  track: Track;
  source: string;
  company?: string;
  group?: CompanyGroup;
  location?: string;
  description?: string; // plain text when the source provides it; otherwise fetched later
}

// Titles worth fetching, by track. Lead+ roles (Principal, Group, Head, Director) and unrelated roles are
// dropped here so they never cost a scrape; Senior PM stays as the PM track's stretch level.
// PM includes enterprise naming ("Senior Manager, Product", "Manager - Digital Products")
const PM_TITLE = /\b(product (manager|owner|lead|analyst)|associate product|\bapm\b|manager[,\s-]+(digital )?products?\b|product management)/i;
const BA_TITLE = /\b(business analyst|business systems analyst|systems analyst|process analyst|requirements analyst)\b/i;
const NOT_IN_SCOPE = /\b(marketing|designer|design manager|engineer|engineering|director|vice president|\bvp\b|head of|chief|principal|staff|group product|intern|graduate program|consultant|sales)\b/i;
export const trackOfTitle = (title: string): Track | null =>
  NOT_IN_SCOPE.test(title) ? null : BA_TITLE.test(title) ? 'ba' : PM_TITLE.test(title) ? 'pm' : null;

const AU_PLACE = /australia|melbourne|sydney|\bnsw\b|\bvic(toria)?\b|\bAUS\b|\bAU\b/i;
export const isAustralian = (location: string) => AU_PLACE.test(location);

const stripHtml = (html: string) =>
  html
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();

export const MAX_DESCRIPTION = 7000;
const trim = (s: string) => s.slice(0, MAX_DESCRIPTION);

const getJson = async <T>(url: string, init?: RequestInit): Promise<T | null> => {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(25_000) });
    return res.ok ? await res.json() as T : null;
  } catch {
    return null;
  }
};

// Runs tasks with limited concurrency
export const pool = async <T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> => {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
};

// ── 1. Discovery ──────────────────────────────────────────────────────────────
// Search finds postings on company job boards; each board found is then read in full through its free
// feed (route 2), which gives reliable locations and full descriptions without scraping.

const DISCOVERY_TITLES = ['"business analyst"', '"senior business analyst"', '"product manager"', '"associate product manager"', '"product owner"', '"AI product manager"'];
const DISCOVERY_PLACES = ['Melbourne', 'Sydney', 'remote Australia'];
// Job boards with a free feed: a hit tells us the company, and the feed gives all its postings
const BOARD_DOMAINS = ['jobs.lever.co', 'job-boards.greenhouse.io', 'jobs.ashbyhq.com', 'myworkdayjobs.com', 'jobs.smartrecruiters.com'];
// Where Australian enterprises post (no feed): each hit is one posting, read later with Firecrawl
const POSTING_DOMAINS = ['pageuppeople.com', 'livehire.com', 'careers.anz.com', 'careers.nab.com.au'];
const POSTING_URL = /pageuppeople\.com\/.+\/job\/\d+|livehire\.com\/careers\/[^/]+\/job\/|careers\.anz\.com\/job\/|careers\.nab\.com\.au\/jobs\//i;

export const normaliseUrl = (url: string) => url.split('#')[0].split('?')[0].replace(/\/(apply|application)\/?$/i, '').replace(/\/$/, '');

// A Workday posting page renders in the browser; its public JSON endpoint has the text
export const fetchWorkdayPosting = async (url: string): Promise<{ title: string; location: string; description: string } | null> => {
  const m = url.match(/^https:\/\/([^.]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/]+)(\/.*)$/);
  if (!m || !m[4].includes('/job/')) return null;
  const [, tenant, wd, site, path] = m;
  const d = await getJson<{ jobPostingInfo?: { title?: string; jobDescription?: string; location?: string; additionalLocations?: string[] } }>(
    `https://${tenant}.${wd}.myworkdayjobs.com/wday/cxs/${tenant}/${site}${path.slice(path.indexOf('/job/'))}`,
  );
  const info = d?.jobPostingInfo;
  if (!info?.jobDescription) return null;
  return { title: info.title ?? '', location: [info.location, ...(info.additionalLocations ?? [])].filter(Boolean).join('; '), description: trim(stripHtml(info.jobDescription)) };
};

// The company board a posting URL belongs to
export const boardOf = (url: string): Board | null => {
  let m = url.match(/^https:\/\/jobs\.lever\.co\/([^/]+)\//i);
  if (m) return { kind: 'lever', token: m[1].toLowerCase() };
  m = url.match(/^https:\/\/(?:job-boards|boards)\.greenhouse\.io\/([^/]+)\/jobs\//i);
  if (m) return { kind: 'greenhouse', token: m[1].toLowerCase() };
  m = url.match(/^https:\/\/jobs\.ashbyhq\.com\/([^/]+)\//i);
  if (m) return { kind: 'ashby', token: decodeURIComponent(m[1]) };
  m = url.match(/^https:\/\/([^.]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([^/]+)\/(?:.*\/)?job\//);
  if (m) return { kind: 'workday', host: `${m[1]}.${m[2]}.myworkdayjobs.com`, tenant: m[1], site: m[3] };
  m = url.match(/^https:\/\/jobs\.smartrecruiters\.com\/([^/]+)\/\d+/i);
  if (m) return { kind: 'smartrecruiters', token: m[1] };
  return null;
};

export const boardKey = (b: Board) => (b.kind === 'workday' ? `workday:${b.host}/${b.site}` : 'token' in b ? `${b.kind}:${b.token}` : b.kind);

export const DISCOVERY_QUERIES = [
  ...DISCOVERY_TITLES.flatMap(t => DISCOVERY_PLACES.flatMap(p => BOARD_DOMAINS.map(d => `${t} ${p} site:${d}`))),
  ...['"business analyst"', '"product manager"', '"product owner"'].flatMap(t => ['Melbourne', 'Sydney'].flatMap(p => POSTING_DOMAINS.map(d => `${t} ${p} site:${d}`))),
];

// Firecrawl's plan allows 20 searches a minute, so searches start at least 3.2s apart
const SEARCH_SPACING_MS = 3_200;

// Search titles look like "Myer- Junior Product Manager - Dotti - PageUp People"
const cleanTitle = (t: string) => t.replace(/\s*[-|–]\s*(pageup people|livehire|humanforce talent.*|careers?)\s*$/i, '').trim();

// Runs the given queries (a slice of DISCOVERY_QUERIES, so a run can spread them over several calls).
// Returns the job boards found, plus single postings from sites without a feed.
export const discover = async (firecrawlKey: FirecrawlKeys, log: string[], queries = DISCOVERY_QUERIES): Promise<{ boards: Board[]; postings: Found[]; outOfCredits: boolean }> => {
  const boards = new Map<string, Board>();
  const postings = new Map<string, Found>();
  let failures = 0;
  let firstError = '';
  let nextStart = Date.now();
  let outOfCredits = false;
  // One at a time: concurrent searches plus their retries burst past the per-minute limit
  await pool(queries, 1, async q => {
    if (outOfCredits) return;
    const wait = nextStart - Date.now();
    nextStart = Math.max(nextStart, Date.now()) + SEARCH_SPACING_MS;
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    try {
      const hits = await firecrawlSearch(firecrawlKey, q, 20, 'qdr:y');
      for (const h of hits) {
        const url = normaliseUrl(h.url);
        const b = boardOf(url);
        if (b) boards.set(boardKey(b), b);
        else if (POSTING_URL.test(url)) {
          const track = trackOfTitle(h.title);
          if (track) postings.set(url, { url, title: cleanTitle(h.title), track, source: 'search' });
        }
      }
    } catch (e) {
      failures++;
      firstError ||= e instanceof Error ? e.message : String(e);
      // 402: the plan's credits are spent; every further search would fail the same way
      if (/ 402[: ]/.test(String(e instanceof Error ? e.message : e))) outOfCredits = true;
    }
  });
  log.push(`discovery: ${queries.length} searches, ${failures} failed, ${boards.size} boards, ${postings.size} single postings${firstError ? ` (first error: ${firstError.slice(0, 120)})` : ''}`);
  return { boards: [...boards.values()], postings: [...postings.values()], outOfCredits };
};

// ── 2. Curated company feeds ──────────────────────────────────────────────────

export type Board =
  | { kind: 'greenhouse' | 'lever' | 'ashby' | 'smartrecruiters'; token: string }
  | { kind: 'amazon' | 'atlassian' }
  | { kind: 'workday'; host: string; tenant: string; site: string };
type Curated = Board & { company?: string; group?: CompanyGroup };

export const CURATED: Curated[] = [
  { company: 'Amazon', group: 'big_tech', kind: 'amazon' },
  { company: 'Atlassian', group: 'big_tech', kind: 'atlassian' },
  { company: 'Canva', group: 'big_tech', kind: 'smartrecruiters', token: 'Canva' },
  { company: 'Airwallex', group: 'scaleup', kind: 'ashby', token: 'airwallex' },
  { company: 'Xero', group: 'scaleup', kind: 'ashby', token: 'xero' },
  { company: 'Zip', group: 'scaleup', kind: 'ashby', token: 'zip' },
  { company: 'SiteMinder', group: 'scaleup', kind: 'ashby', token: 'siteminder' },
  { company: 'Deputy', group: 'scaleup', kind: 'lever', token: 'deputy' },
  { company: 'Kogan', group: 'scaleup', kind: 'lever', token: 'kogan' },
  { company: 'Culture Amp', group: 'scaleup', kind: 'greenhouse', token: 'cultureamp' },
  { company: 'Eucalyptus', group: 'scaleup', kind: 'greenhouse', token: 'eucalyptus' },
  { company: 'Easygo', group: 'scaleup', kind: 'greenhouse', token: 'easygo' },
  { company: 'Carsales', group: 'scaleup', kind: 'smartrecruiters', token: 'Carsales' },
  { company: 'NAB', group: 'enterprise', kind: 'workday', host: 'nab.wd3.myworkdayjobs.com', tenant: 'nab', site: 'nab_careers' },
  { company: 'Commonwealth Bank', group: 'enterprise', kind: 'workday', host: 'cba.wd3.myworkdayjobs.com', tenant: 'cba', site: 'CommBank_Careers' },
  { company: 'Telstra', group: 'enterprise', kind: 'workday', host: 'telstra.wd3.myworkdayjobs.com', tenant: 'telstra', site: 'Telstra_Careers' },
  { company: 'AIA', group: 'enterprise', kind: 'workday', host: 'aia.wd3.myworkdayjobs.com', tenant: 'aia', site: 'External' },
];

const fromBoard = async (c: Curated): Promise<Found[]> => {
  const base = { company: c.company, group: c.group };
  switch (c.kind) {
    case 'greenhouse': {
      const r = await getJson<{ jobs: { title: string; absolute_url: string; location?: { name?: string }; content?: string }[] }>(`https://boards-api.greenhouse.io/v1/boards/${c.token}/jobs?content=true`);
      return (r?.jobs ?? []).filter(j => trackOfTitle(j.title) && isAustralian(j.location?.name ?? ''))
        .map(j => ({ ...base, url: normaliseUrl(j.absolute_url), title: j.title, track: trackOfTitle(j.title)!, source: 'greenhouse', location: j.location?.name, description: trim(stripHtml(j.content ?? '')) }));
    }
    case 'lever': {
      const r = await getJson<{ text: string; hostedUrl: string; categories?: { location?: string }; descriptionPlain?: string; lists?: { text: string; content: string }[]; additionalPlain?: string }[]>(`https://api.lever.co/v0/postings/${c.token}?mode=json`);
      return (r ?? []).filter(j => trackOfTitle(j.text) && isAustralian(j.categories?.location ?? ''))
        .map(j => ({
          ...base, url: normaliseUrl(j.hostedUrl), title: j.text, track: trackOfTitle(j.text)!, source: 'lever', location: j.categories?.location,
          description: trim([j.descriptionPlain ?? '', ...(j.lists ?? []).map(l => `${l.text}\n${stripHtml(l.content)}`), j.additionalPlain ?? ''].join('\n\n')),
        }));
    }
    case 'ashby': {
      const r = await getJson<{ jobs: { title: string; jobUrl: string; location?: string; secondaryLocations?: { location: string }[]; descriptionPlain?: string; isListed?: boolean }[] }>(`https://api.ashbyhq.com/posting-api/job-board/${c.token}`);
      return (r?.jobs ?? []).filter(j => j.isListed !== false && trackOfTitle(j.title) && isAustralian([j.location, ...(j.secondaryLocations ?? []).map(s => s.location)].join(' ')))
        .map(j => ({ ...base, url: normaliseUrl(j.jobUrl), title: j.title, track: trackOfTitle(j.title)!, source: 'ashby', location: j.location, description: trim(j.descriptionPlain ?? '') }));
    }
    case 'smartrecruiters': {
      type SrJob = { name: string; ref: string; location?: { country?: string; fullLocation?: string } };
      const results = await Promise.all(['product', 'business analyst'].map(q => getJson<{ content: SrJob[] }>(`https://api.smartrecruiters.com/v1/companies/${c.token}/postings?q=${encodeURIComponent(q)}&limit=100`)));
      const list = [...new Map(results.flatMap(r => r?.content ?? []).map(j => [j.ref, j])).values()].filter(j => trackOfTitle(j.name) && j.location?.country === 'au');
      return (await pool(list, 4, async j => {
        const d = await getJson<{ postingUrl: string; jobAd?: { sections?: Record<string, { text?: string }> } }>(j.ref);
        if (!d) return null;
        const sections = Object.values(d.jobAd?.sections ?? {}).map(s => stripHtml(s.text ?? ''));
        return { ...base, url: normaliseUrl(d.postingUrl), title: j.name, track: trackOfTitle(j.name)!, source: 'smartrecruiters', location: j.location?.fullLocation, description: trim(sections.join('\n\n')) };
      })).filter((x): x is NonNullable<typeof x> => !!x);
    }
    case 'amazon': {
      type AmazonJob = { title: string; job_path: string; normalized_location?: string; location?: string; description?: string; basic_qualifications?: string; preferred_qualifications?: string };
      const search = (q: string) => getJson<{ jobs: AmazonJob[] }>(`https://www.amazon.jobs/en/search.json?base_query=${encodeURIComponent(q)}&normalized_country_code%5B%5D=AUS&result_limit=100`);
      const results = await Promise.all([search('product manager'), search('business analyst')]);
      const jobs = [...new Map(results.flatMap(r => r?.jobs ?? []).map(j => [j.job_path, j])).values()];
      return jobs.filter(j => trackOfTitle(j.title) && isAustralian(j.normalized_location ?? j.location ?? ''))
        .map(j => ({
          ...base, url: `https://www.amazon.jobs${j.job_path}`, title: j.title, track: trackOfTitle(j.title)!, source: 'amazon', location: j.normalized_location ?? j.location,
          description: trim(stripHtml([j.description, `Basic qualifications:\n${j.basic_qualifications ?? ''}`, `Preferred qualifications:\n${j.preferred_qualifications ?? ''}`].join('\n\n'))),
        }));
    }
    case 'atlassian': {
      const r = await getJson<{ title: string; locations?: string[]; portalJobPost?: { portalUrl?: string }; overview?: string; responsibilities?: string; qualifications?: string }[]>('https://www.atlassian.com/endpoint/careers/listings');
      return (r ?? []).filter(j => trackOfTitle(j.title) && isAustralian((j.locations ?? []).join(' ')) && j.portalJobPost?.portalUrl)
        .map(j => ({
          ...base, url: normaliseUrl(j.portalJobPost!.portalUrl!), title: j.title, track: trackOfTitle(j.title)!, source: 'atlassian', location: (j.locations ?? []).join('; '),
          description: trim(stripHtml([j.responsibilities ?? '', j.qualifications ?? ''].join('\n\n'))),
        }));
    }
    case 'workday': {
      const api = `https://${c.host}/wday/cxs/${c.tenant}/${c.site}`;
      const list: { title: string; externalPath: string; locationsText?: string }[] = [];
      for (const searchText of ['product', 'business analyst']) for (let offset = 0; offset < 200; offset += 20) {
        const r = await getJson<{ total: number; jobPostings: typeof list }>(`${api}/jobs`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText }),
        });
        list.push(...(r?.jobPostings ?? []));
        if (!r || offset + 20 >= r.total) break;
      }
      // "2 Locations" hides the cities, so those are checked on the detail page
      const unique = [...new Map(list.map(j => [j.externalPath, j])).values()];
      const candidates = unique.filter(j => trackOfTitle(j.title) && (isAustralian(j.locationsText ?? '') || /locations/i.test(j.locationsText ?? '')));
      return (await pool(candidates, 4, async j => {
        const d = await getJson<{ jobPostingInfo?: { jobDescription?: string; location?: string; additionalLocations?: string[]; externalUrl?: string } }>(`${api}${j.externalPath}`);
        const info = d?.jobPostingInfo;
        const where = [info?.location, ...(info?.additionalLocations ?? [])].join('; ');
        if (!info?.externalUrl || !isAustralian(where)) return null;
        return { ...base, url: normaliseUrl(info.externalUrl), title: j.title, track: trackOfTitle(j.title)!, source: 'workday', location: where, description: trim(stripHtml(info.jobDescription ?? '')) };
      })).filter((x): x is NonNullable<typeof x> => !!x);
    }
  }
};

// Every board to read: curated first, so their company name and group win
export const boardQueue = (discovered: Board[]): Curated[] => {
  const all = new Map<string, Curated>();
  for (const b of [...CURATED, ...discovered]) if (!all.has(boardKey(b))) all.set(boardKey(b), b);
  return [...all.values()];
};

// Reads the given boards and returns their Australian BA and PM postings
export const readBoards = async (boards: Curated[]): Promise<{ found: Found[]; failed: number; withPostings: number }> => {
  let failed = 0;
  const results = await pool(boards, 6, async b => {
    try {
      return await fromBoard(b);
    } catch {
      failed++;
      return [] as Found[];
    }
  });
  return { found: results.flat(), failed, withPostings: results.filter(r => r.length).length };
};

// Reads every board in one go (scripts; the edge function reads them in slices)
export const collectBoards = async (discovered: Board[], log: string[]): Promise<Found[]> => {
  const queue = boardQueue(discovered);
  const { found, failed, withPostings } = await readBoards(queue);
  log.push(`boards: ${queue.length} read (${CURATED.length} curated), ${failed} failed, ${withPostings} with postings, ${found.length} postings`);
  return found;
};
