// Firecrawl calls (web search and page scraping) for the Market Analyst. No Deno- or Node-specific APIs.
// Used only for public careers pages and job-board pages companies post to themselves; never for
// LinkedIn, Seek or Indeed, whose terms forbid automated collection.

const BASE = 'https://api.firecrawl.dev/v1';
const TIMEOUT_MS = 60_000;
// A 429 means the per-minute quota is spent, so wait most of a minute
const RETRY_DELAYS_MS = [10_000, 30_000, 60_000];

// One key or several: when a key's credits run out (402) the next one takes over, and the spent key is
// skipped for the rest of this run
export type FirecrawlKeys = string | string[];
const spent = new Set<string>();

const post = async <T>(keys: FirecrawlKeys, path: string, body: unknown): Promise<T> => {
  const available = (Array.isArray(keys) ? keys : [keys]).filter(k => k && !spent.has(k));
  if (!available.length) throw new Error(`Firecrawl ${path} error 402: every key is out of credits`);
  const apiKey = available[0];
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return await res.json() as T;
    if (res.status === 402) {
      spent.add(apiKey);
      return post<T>(keys, path, body);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < RETRY_DELAYS_MS.length) {
      await new Promise(r => setTimeout(r, RETRY_DELAYS_MS[attempt]));
      continue;
    }
    throw new Error(`Firecrawl ${path} error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
};

export interface SearchHit { url: string; title: string; description: string }

// tbs: Google time filter, e.g. 'qdr:m' (past month) or 'qdr:y' (past year)
export const firecrawlSearch = async (apiKey: FirecrawlKeys, query: string, limit = 20, tbs?: string): Promise<SearchHit[]> => {
  const r = await post<{ data?: { url: string; title?: string; description?: string }[] }>(apiKey, '/search', {
    query, limit, location: 'Australia', ...(tbs ? { tbs } : {}),
  });
  return (r.data ?? []).map(d => ({ url: d.url, title: d.title ?? '', description: d.description ?? '' }));
};

export const firecrawlScrape = async (apiKey: FirecrawlKeys, url: string): Promise<{ markdown: string; links: string[] }> => {
  const r = await post<{ data?: { markdown?: string; links?: string[] } }>(apiKey, '/scrape', {
    url, formats: ['markdown', 'links'], onlyMainContent: true, waitFor: 2000, timeout: 45_000,
  });
  return { markdown: r.data?.markdown ?? '', links: r.data?.links ?? [] };
};
