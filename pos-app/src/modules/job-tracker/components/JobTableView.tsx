import { useNavigate } from 'react-router-dom';
import { Ban, ExternalLink, MapPin, MoreHorizontal, Star, ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react';
import { useJobTrackerStore } from '@/store/useJobTrackerStore';
import { cn } from '@/lib/utils';
import {
    DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Job, JobStatus } from '../types';
import { nextStep } from '../jobInsights';
import { STATUS_CONFIG } from '../jobStyles';
import { FitBadge } from './FitBadge';
import { StepPill } from './TrackerInsights';

// The Job Tracker list: one calm row per role with its next step.
// Filtering and sorting happen on the page; this only draws the rows.

const COLS = 'grid-cols-[32px_minmax(0,1fr)_56px_128px] md:grid-cols-[32px_minmax(0,2fr)_56px_128px_minmax(0,1.1fr)_36px] lg:grid-cols-[32px_minmax(0,2fr)_56px_128px_minmax(0,1.1fr)_minmax(0,1fr)_36px]';

export const JobTableView = ({ jobs, now }: { jobs: Job[]; now: number }) => {
    const { updateJobStatus, deleteJob, togglePriority } = useJobTrackerStore();
    const navigate = useNavigate();

    if (jobs.length === 0) {
        return (
            <div className="flex h-32 items-center justify-center rounded-2xl border border-dashed border-white/15 text-sm text-slate-300">
                No roles match. Try another status or clear the filters.
            </div>
        );
    }

    return (
        <div className="space-y-2 pb-16">
            <div className={cn('grid gap-4 px-5 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400', COLS)}>
                <div />
                <div>Role</div>
                <div>Fit</div>
                <div>Status</div>
                <div className="hidden md:block">Next step</div>
                <div className="hidden lg:block">Location</div>
                <div className="hidden md:block" />
            </div>

            {jobs.map(job => {
                const step = nextStep(job, now);
                const status = STATUS_CONFIG[job.status];
                return (
                    <div
                        key={job.id}
                        role="link"
                        tabIndex={0}
                        onClick={() => navigate(`/jobs/${job.id}`)}
                        onKeyDown={e => { if (e.key === 'Enter') navigate(`/jobs/${job.id}`); }}
                        className={cn('group grid cursor-pointer items-center gap-4 rounded-2xl border px-5 py-3.5 transition-all duration-200', COLS,
                            job.priority ? 'border-yellow-400/25 bg-white/[0.06]' : 'border-white/[0.08] bg-white/[0.04]',
                            'hover:-translate-y-px hover:border-white/20 hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/50')}
                    >
                        <button
                            onClick={e => { e.stopPropagation(); togglePriority(job.id); }}
                            className="rounded-full p-1 transition-colors hover:bg-white/10"
                            aria-label={job.priority ? 'Remove priority' : 'Mark as priority'}
                        >
                            <Star className={cn('h-4 w-4 transition-all', job.priority ? 'fill-yellow-400 text-yellow-400' : 'text-slate-600 group-hover:text-slate-400')} />
                        </button>

                        <div className="min-w-0">
                            <div className="truncate text-[15px] font-semibold tracking-tight text-white">{job.role}</div>
                            <div className="truncate text-sm text-slate-300">{job.company}</div>
                        </div>

                        <div><FitBadge score={job.fit_score} verdict={job.fit_verdict} /></div>

                        <div onClick={e => e.stopPropagation()}>
                            <DropdownMenu>
                                <DropdownMenuTrigger className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-white/[0.12] focus:outline-none">
                                    <span className={cn('h-1.5 w-1.5 rounded-full', status.dot)} /> {status.label}
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="start" className="w-40">
                                    {(Object.keys(STATUS_CONFIG) as JobStatus[]).map(key => (
                                        <DropdownMenuItem key={key} onClick={() => updateJobStatus(job.id, key)} className="gap-2 text-xs">
                                            <span className={cn('h-2 w-2 rounded-full', STATUS_CONFIG[key].dot)} /> {STATUS_CONFIG[key].label}
                                        </DropdownMenuItem>
                                    ))}
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </div>

                        <div className="hidden min-w-0 md:block">
                            {job.status === 'to_review' ? (
                                <div className="flex items-center gap-1.5" onClick={e => e.stopPropagation()}>
                                    <button type="button" onClick={() => updateJobStatus(job.id, 'wishlist')} className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/15 px-3 py-1 text-xs font-medium text-emerald-100 ring-1 ring-emerald-300/30 transition-colors hover:bg-emerald-400/25">
                                        <ThumbsUp className="h-3.5 w-3.5" /> Qualify
                                    </button>
                                    <button type="button" onClick={() => updateJobStatus(job.id, 'archived')} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-slate-300 ring-1 ring-white/15 transition-colors hover:bg-white/[0.08] hover:text-white">
                                        <ThumbsDown className="h-3.5 w-3.5" /> Pass
                                    </button>
                                </div>
                            ) : step && (
                                <button type="button" onClick={e => { e.stopPropagation(); navigate(`/jobs/${job.id}${step.tab ? `?tab=${step.tab}` : ''}`); }} className="max-w-full">
                                    <StepPill step={step} />
                                </button>
                            )}
                        </div>

                        <div className="hidden min-w-0 items-center gap-1.5 text-sm text-slate-300 lg:flex">
                            {job.location ? <><MapPin className="h-3.5 w-3.5 shrink-0 text-slate-500" /><span className="truncate">{job.location}</span></> : <span className="text-slate-600">–</span>}
                        </div>

                        <div className="hidden justify-end md:flex" onClick={e => e.stopPropagation()}>
                            <DropdownMenu>
                                <DropdownMenuTrigger className="rounded-full p-1.5 text-slate-400 opacity-0 transition-all hover:bg-white/10 hover:text-white focus:opacity-100 group-hover:opacity-100" aria-label="More">
                                    <MoreHorizontal className="h-4 w-4" />
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                    {job.url && (
                                        <DropdownMenuItem asChild>
                                            <a href={job.url} target="_blank" rel="noreferrer" className="gap-2"><ExternalLink className="h-4 w-4" /> Open posting</a>
                                        </DropdownMenuItem>
                                    )}
                                    <DropdownMenuItem onClick={() => updateJobStatus(job.id, job.status === 'unavailable' ? 'wishlist' : 'unavailable')} className="gap-2">
                                        <Ban className="h-4 w-4" /> {job.status === 'unavailable' ? 'Mark available again' : 'Posting closed'}
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem onClick={async () => { if (confirm('Delete this job?')) await deleteJob(job.id); }} className="gap-2 text-red-300 focus:text-red-200">
                                        <Trash2 className="h-4 w-4" /> Delete
                                    </DropdownMenuItem>
                                </DropdownMenuContent>
                            </DropdownMenu>
                        </div>
                    </div>
                );
            })}
        </div>
    );
};
