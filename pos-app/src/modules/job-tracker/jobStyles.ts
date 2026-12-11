import type { JobStatus } from './types';

// Shared class names for the Job Tracker's glass look (Add a job dialog, job page).
// Readability first: light slate text on lifted glass, never dim grey on near-black.

export const GLASS_CARD = 'rounded-2xl border border-white/[0.12] bg-white/[0.06] backdrop-blur-xl shadow-[inset_0_1px_0_0_rgba(255,255,255,0.08)]';
export const FIELD = 'rounded-xl border-white/15 bg-white/[0.07] text-[15px] text-white placeholder:text-slate-400 transition-all hover:border-white/25 focus-visible:border-indigo-400/60 focus-visible:ring-4 focus-visible:ring-indigo-500/15 focus-visible:ring-offset-0';
export const LABEL = 'text-xs font-semibold uppercase tracking-[0.1em] text-slate-200';
export const PRIMARY = 'h-11 rounded-full px-6 gap-2 bg-gradient-to-r from-indigo-500 via-indigo-500 to-sky-500 text-white font-medium shadow-lg shadow-indigo-500/25 hover:shadow-indigo-500/40 hover:brightness-110 hover:-translate-y-px transition-all disabled:opacity-40 disabled:shadow-none disabled:translate-y-0';
export const SECONDARY = 'h-10 rounded-full px-5 gap-1.5 border border-white/15 bg-white/[0.08] text-white hover:bg-white/[0.12] hover:text-white';
export const SUCCESS = 'h-11 gap-2 rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 px-6 font-medium text-white shadow-lg shadow-emerald-500/25 transition-all hover:-translate-y-px hover:brightness-110';


export const STATUS_CONFIG: Record<JobStatus, { label: string; dot: string }> = {
    to_review: { label: 'To review', dot: 'bg-fuchsia-300' },
    wishlist: { label: 'Wishlist', dot: 'bg-slate-300' },
    applied: { label: 'Applied', dot: 'bg-sky-400' },
    interviewing: { label: 'Interviewing', dot: 'bg-amber-400' },
    offer: { label: 'Offer', dot: 'bg-emerald-400' },
    rejected: { label: 'Rejected', dot: 'bg-red-400' },
    no_reply: { label: 'No reply', dot: 'bg-slate-500' },
    archived: { label: 'Archived', dot: 'bg-slate-600' },
    unavailable: { label: 'Unavailable', dot: 'bg-slate-700' },
};
