import { useCallback, useEffect, useRef, useState } from 'react';
import { format } from 'date-fns';
import { ChevronDown, ChevronRight, ExternalLink, RefreshCw, Target, Upload, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/lib/supabase';
import { PeoplePanel } from './PeoplePanel';
import {
    Company, WEEKLY_GOAL, connectionsSummary, countConnections, importConnections, loadConnectionCounts,
    loadTargetCompanies, parseLinkedInConnections, sentThisWeek, updateCompany,
} from '../outreach';

// Companies to approach without an open role (career-ops "gambit"), ranked
// from the Melbourne target list, plus the LinkedIn connections import.

const STATUS_OPTIONS: { value: Company['target_status']; label: string }[] = [
    { value: 'not_started', label: 'Not started' },
    { value: 'researching', label: 'Researching' },
    { value: 'outreach', label: 'In outreach' },
    { value: 'paused', label: 'Paused' },
];

export const WeeklyOutreach = ({ sent }: { sent: number | null }) => (
    <span className={`px-2 py-1 rounded-md border font-medium flex gap-1.5 items-center ${sent !== null && sent >= WEEKLY_GOAL
        ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
        : 'bg-sky-500/10 border-sky-500/20 text-sky-400'}`} title="Messages marked sent since Monday">
        Outreach this week <span className="tabular-nums">{sent ?? '–'} / {WEEKLY_GOAL}</span>
    </span>
);

export const TargetsView = ({ searchQuery }: { searchQuery: string }) => {
    const [companies, setCompanies] = useState<Company[]>([]);
    const [peopleCounts, setPeopleCounts] = useState<Map<string, number>>(new Map());
    const [connCounts, setConnCounts] = useState<Map<string, number>>(new Map());
    const [summary, setSummary] = useState<{ count: number; importedAt?: string }>({ count: 0 });
    const [sent, setSent] = useState<number | null>(null);
    const [open, setOpen] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [importing, setImporting] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const [targets, conn, sum, week, people] = await Promise.all([
                loadTargetCompanies(),
                loadConnectionCounts(),
                connectionsSummary(),
                sentThisWeek(),
                supabase.from('job_contacts').select('company_id').neq('status', 'dismissed'),
            ]);
            setCompanies(targets);
            setConnCounts(conn);
            setSummary(sum);
            setSent(week);
            const counts = new Map<string, number>();
            for (const row of people.data ?? []) counts.set(row.company_id, (counts.get(row.company_id) ?? 0) + 1);
            setPeopleCounts(counts);
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const handleFile = async (file: File) => {
        setImporting(true);
        setNotice(null);
        setError(null);
        try {
            const rows = parseLinkedInConnections(await file.text());
            const n = await importConnections(rows);
            setNotice(`Imported ${n} connections.`);
            await load();
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setImporting(false);
            if (fileRef.current) fileRef.current.value = '';
        }
    };

    const changeStatus = async (id: string, target_status: Company['target_status']) => {
        await updateCompany(id, { target_status });
        setCompanies(list => list.map(c => (c.id === id ? { ...c, target_status } : c)));
    };

    const q = searchQuery.trim().toLowerCase();
    const visible = companies.filter(c => !q || c.name.toLowerCase().includes(q) || c.aliases.some(a => a.toLowerCase().includes(q)));

    return (
        <div className="space-y-5 pb-8">
            <div className="flex flex-wrap items-center gap-3 text-sm">
                <WeeklyOutreach sent={sent} />
                <span className="text-muted-foreground">
                    {summary.count > 0
                        ? <>{summary.count} LinkedIn connections{summary.importedAt ? `, imported ${format(new Date(summary.importedAt), 'd MMM yyyy')}` : ''}</>
                        : 'No LinkedIn connections imported yet'}
                </span>
                <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={e => e.target.files?.[0] && handleFile(e.target.files[0])} />
                <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()} disabled={importing} className="gap-1.5">
                    <Upload className="h-3.5 w-3.5" /> {importing ? 'Importing…' : summary.count > 0 ? 'Re-import connections' : 'Import connections'}
                </Button>
                <Button variant="ghost" size="icon" className="ml-auto h-8 w-8" onClick={load} title="Refresh" disabled={loading}>
                    <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                </Button>
            </div>
            {summary.count === 0 && (
                <p className="text-xs text-muted-foreground">
                    In LinkedIn: Settings, Data privacy, Get a copy of your data, Connections. Import the Connections.csv from the email LinkedIn sends. It stays private to you, and refreshing it monthly keeps matches current.
                </p>
            )}
            {notice && <p className="text-sm text-emerald-300">{notice}</p>}
            {error && <p className="text-sm text-red-300">{error}</p>}

            {!loading && companies.length === 0 && (
                <div className="rounded-2xl border border-dashed border-border p-8 text-sm text-muted-foreground text-center">
                    No target companies yet. In Claude Code, ask Claude to load your Melbourne target list.
                </div>
            )}

            <div className="space-y-2">
                {visible.map(c => {
                    const known = countConnections(connCounts, c);
                    const people = peopleCounts.get(c.id) ?? 0;
                    const expanded = open === c.id;
                    return (
                        <div key={c.id} className="rounded-2xl border border-white/5 bg-surface-elevated">
                            <div className="flex items-center gap-3 p-4">
                                <button onClick={() => setOpen(expanded ? null : c.id)} className="flex items-center gap-3 flex-1 min-w-0 text-left">
                                    {expanded ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                                    <span className="w-8 text-xs tabular-nums text-muted-foreground">#{c.target_rank}</span>
                                    <div className="min-w-0">
                                        <div className="font-medium text-foreground">{c.name}</div>
                                        {c.notes && <div className="text-xs text-zinc-500 truncate">{c.notes}</div>}
                                    </div>
                                </button>
                                {known > 0 && <span className="text-xs text-emerald-300 flex items-center gap-1" title="LinkedIn connections who work here"><Users className="h-3.5 w-3.5" /> You know {known}</span>}
                                {people > 0 && <span className="text-xs text-sky-300 flex items-center gap-1"><Target className="h-3.5 w-3.5" /> {people} to reach</span>}
                                {c.careers_url && (
                                    <a href={c.careers_url} target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-foreground" title="Careers page"><ExternalLink className="h-4 w-4" /></a>
                                )}
                                <select value={c.target_status} onChange={e => changeStatus(c.id, e.target.value as Company['target_status'])} className="h-8 rounded-md border border-border bg-background px-2 text-xs">
                                    {STATUS_OPTIONS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                                </select>
                            </div>
                            {expanded && (
                                <div className="px-4 pb-4">
                                    <PeoplePanel companyId={c.id} companyName={c.name} />
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
};
