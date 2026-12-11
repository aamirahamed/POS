// Notifications for the POS job worker: a Mac banner and a phone push (ntfy)
// whenever a run leaves something for Aamir (a plan to approve, files built,
// a draft ready, or a run that stopped).
//
// Settings in ~/.config/pos-worker/notify (all optional):
//   APP_URL      POS web address, so a click opens the job (default: the Vercel app)
//   NTFY_TOPIC   private topic name for phone pushes; leave out to skip them
//   NTFY_SERVER  default https://ntfy.sh
//   MAC_NOTIFY   set to 0 to turn Mac banners off
//
// Phone pushes go through a public server, so they carry only the company,
// the role and what's needed: never CV content, messages or file paths.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const NOTIFIERS = ['/opt/homebrew/bin/terminal-notifier', '/usr/local/bin/terminal-notifier'];

const run = (cmd, args) => new Promise(resolve => {
    const child = spawn(cmd, args, { stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('close', code => resolve(code === 0));
});

// AppleScript string literal.
const as = s => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

export const makeNotifier = (settings, log) => {
    const appUrl = (settings.APP_URL || 'https://pos-nine-snowy.vercel.app').replace(/\/$/, '');
    const server = (settings.NTFY_SERVER || 'https://ntfy.sh').replace(/\/$/, '');
    const topic = settings.NTFY_TOPIC;
    const mac = settings.MAC_NOTIFY !== '0';

    /**
     * title: short headline ("CV plan ready to approve")
     * subject: "Product Owner at AGL Energy"
     * detail: optional extra line for the Mac only (may hold local details)
     * jobId: opens /jobs/<id> on click (tab: that tab of the job page); path: opens that page instead; urgent: louder on the phone
     */
    return async ({ title, subject, detail, jobId, tab, path, urgent = false, tag = 'briefcase' }) => {
        const url = path ? `${appUrl}${path}` : jobId ? `${appUrl}/jobs/${jobId}${tab ? `?tab=${tab}` : ''}` : `${appUrl}/jobs`;
        const sent = [];

        if (mac) {
            const body = [subject, detail].filter(Boolean).join('. ').slice(0, 220);
            const notifier = NOTIFIERS.find(p => existsSync(p));
            const ok = notifier
                ? await run(notifier, ['-title', 'POS', '-subtitle', title, '-message', body || title, '-open', url, '-group', `pos-${jobId ?? 'jobs'}`, '-sound', 'Glass'])
                : await run('/usr/bin/osascript', ['-e', `display notification ${as(body || title)} with title "POS" subtitle ${as(title)} sound name "Glass"`]);
            if (ok) sent.push('mac');
        }

        if (topic) {
            try {
                const res = await fetch(server, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ topic, title, message: subject || title, click: url, tags: [tag], priority: urgent ? 4 : 3 }),
                });
                if (res.ok) sent.push('phone');
                else log(`notify: ntfy answered ${res.status}`);
            } catch (e) {
                log(`notify: ntfy failed (${e instanceof Error ? e.message : e})`);
            }
        }

        log(`notify "${title}" ${subject ?? ''} -> ${sent.join(', ') || 'nothing sent'}`);
    };
};
