import { createHash } from 'crypto';
import { readFileSync, statSync } from 'fs';
import path from 'path';
import { supabase, MCP_USER_ID } from './supabase.js';

// Built application documents go to POS storage as well as staying on the Mac,
// so Claude can fetch them from the cloud (hosted connector: get_document).
// Private bucket, PDF and plain text only, 10 MB each. Files live at
// <user id>/<job id>/<kind>.<ext>, so a rebuild replaces the stored file.

export const DOC_BUCKET = 'job-docs';
export const DOC_KINDS = ['cv', 'cover_letter_pdf', 'cover_letter_text'] as const;
export type DocKind = typeof DOC_KINDS[number];
const MAX_BYTES = 10 * 1024 * 1024;
const TRIES = 3;

export interface StoredDoc {
    label: string;
    path: string;
    kind?: DocKind;
    filename?: string;
    size_bytes?: number;
    sha256?: string;
    content_type?: string;
    storage_key?: string;
    uploaded_at?: string;
}

/** The kind of a reported file: given, or worked out from its label and extension. Folders have none. */
export const docKind = (label: string, filePath: string, given?: string): DocKind | undefined => {
    if (given) {
        if (!(DOC_KINDS as readonly string[]).includes(given)) throw new Error(`kind must be one of ${DOC_KINDS.join(', ')}`);
        return given as DocKind;
    }
    const l = label.toLowerCase();
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.txt' && /cover|letter|text|brochure/.test(l)) return 'cover_letter_text';
    if (ext === '.pdf' && /^cv\b|resume|résumé/.test(l)) return 'cv';
    if (ext === '.pdf' && /cover|letter|brochure/.test(l)) return 'cover_letter_pdf';
    return undefined;
};

const contentTypeFor = (kind: DocKind) => (kind === 'cover_letter_text' ? 'text/plain' : 'application/pdf');

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const uploadOne = async (jobId: string, file: StoredDoc & { kind: DocKind }): Promise<StoredDoc> => {
    const stat = statSync(file.path, { throwIfNoEntry: false });
    if (!stat?.isFile()) throw new Error(`${file.label}: no file at ${file.path}`);
    if (stat.size === 0) throw new Error(`${file.label}: the file is empty`);
    if (stat.size > MAX_BYTES) throw new Error(`${file.label}: ${(stat.size / 1048576).toFixed(1)} MB is over the 10 MB limit`);

    const ext = path.extname(file.path).toLowerCase();
    const contentType = contentTypeFor(file.kind);
    const bytes = readFileSync(file.path);
    if (contentType === 'application/pdf' && (ext !== '.pdf' || bytes.subarray(0, 5).toString('latin1') !== '%PDF-')) {
        throw new Error(`${file.label}: not a PDF`);
    }
    if (contentType === 'text/plain' && (ext !== '.txt' || bytes.includes(0))) throw new Error(`${file.label}: not a plain text file`);

    const storageKey = `${MCP_USER_ID}/${jobId}/${file.kind}${ext}`;
    let lastError = '';
    for (let attempt = 1; attempt <= TRIES; attempt++) {
        const { error } = await supabase.storage.from(DOC_BUCKET).upload(storageKey, bytes, {
            contentType: contentType === 'text/plain' ? 'text/plain; charset=utf-8' : contentType,
            upsert: true,
            cacheControl: 'no-store',
        });
        if (!error) {
            return {
                label: file.label,
                path: file.path,
                kind: file.kind,
                filename: path.basename(file.path),
                size_bytes: stat.size,
                sha256: createHash('sha256').update(bytes).digest('hex'),
                content_type: contentType,
                storage_key: storageKey,
                uploaded_at: new Date().toISOString(),
            };
        }
        lastError = error.message;
        if (attempt < TRIES) await sleep(1000 * attempt);
    }
    throw new Error(`${file.label}: upload failed after ${TRIES} tries (${lastError})`);
};

/**
 * Uploads every file that has a kind (one per kind; a CV is required) and returns the
 * file list with storage details added. Throws if any upload fails, so the caller can
 * mark the request failed instead of ready. Stored kinds this build no longer has are removed.
 */
export const uploadDocs = async (jobId: string, files: StoredDoc[], previous: StoredDoc[] | null): Promise<StoredDoc[]> => {
    const seen = new Set<DocKind>();
    for (const f of files) {
        if (!f.kind) continue;
        if (seen.has(f.kind)) throw new Error(`two files have kind ${f.kind}; pass one of each`);
        seen.add(f.kind);
    }
    if (!seen.has('cv')) throw new Error('no CV among the files (a PDF labelled "CV", or kind "cv")');

    const out: StoredDoc[] = [];
    for (const f of files) out.push(f.kind ? await uploadOne(jobId, f as StoredDoc & { kind: DocKind }) : { label: f.label, path: f.path });

    const keep = new Set(out.map(f => f.storage_key).filter(Boolean));
    const stale = (previous ?? []).map(f => f.storage_key).filter((k): k is string => !!k && !keep.has(k));
    if (stale.length) await supabase.storage.from(DOC_BUCKET).remove(stale);
    return out;
};
