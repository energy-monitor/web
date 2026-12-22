// Screenshots of every chart from a running dev server (`npm run dev`), four at
// a time, to compare the site before and after a new gen-vis or a change of many definitions:
//
//   node build/shots.cjs http://localhost:8091 /tmp/shots/before [ids...]
//   ... the change ...
//   node build/shots.cjs http://localhost:8091 /tmp/shots/after [ids...]
//   node build/shots.cjs --compare /tmp/shots/before /tmp/shots/after
//
// The comparison names the charts whose pixels differ (exit code 1). It needs playwright
// (installed globally, not in package.json), Chromium (/usr/bin/chromium) and, to compare,
// `compare` of ImageMagick. log.json of a directory has the messages of the console.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const { spawnSync } = require('child_process');

if (process.argv[2] == '--compare') {
    const [before, after] = process.argv.slice(3);
    const names = dir => fs.readdirSync(dir).filter(f => f.endsWith('.png'));
    const all = [...new Set([...names(before), ...names(after)])].sort();
    const differ = all.map(f => {
        const [a, b] = [before, after].map(d => path.join(d, f));
        if (!fs.existsSync(a) || !fs.existsSync(b))
            return `${f}: only in ${fs.existsSync(a) ? before : after}`;
        if (fs.readFileSync(a).equals(fs.readFileSync(b)))
            return null;
        // the number of different pixels, an error (status 2) of other sizes
        const r = spawnSync('compare', ['-metric', 'AE', a, b, 'null:'], { encoding: 'utf8' });
        if (r.error)
            throw r.error;
        return r.status == 0 ? null : `${f}: ${r.status == 1 ? `${r.stderr.trim()} pixels` : 'another size'}`;
    }).filter(Boolean);
    differ.forEach(d => console.log(d));
    console.log(`${all.length} charts, ${differ.length} differ`);
    process.exit(differ.length || !all.length ? 1 : 0);
}

const [base, out, ...only] = process.argv.slice(2);
const { charts } = require('./charts.js');
const ids = only.length ? only : Object.keys(charts()).sort();
fs.mkdirSync(out, { recursive: true });
(async () => {
    const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
    const log = [];
    try {
        const context = await browser.newContext({ viewport: { width: 1000, height: 900 }, deviceScaleFactor: 1 });
        const shot = async id => {
            const page = await context.newPage();
            const said = [];
            page.on('console', m => ['error', 'warning'].includes(m.type()) && said.push(`${m.type()}: ${m.text().slice(0, 200)}`));
            page.on('pageerror', e => said.push(`pageerror: ${e.message.slice(0, 200)}`));
            const t0 = Date.now();
            try {
                await page.goto(`${base}/single/${id.replaceAll('/', '~')}`, { waitUntil: 'networkidle', timeout: 60000 });
                await page.waitForSelector('.vis svg', { timeout: 30000 });
                await page.waitForTimeout(800);
                const el = await page.$('.genVis, .gen-vis, .vis');
                await (el ?? page).screenshot({ path: path.join(out, id.replaceAll('/', '~') + '.png') });
                log.push({ id, ms: Date.now() - t0, said });
            } catch (e) {
                log.push({ id, error: e.message.slice(0, 200), said });
            }
            await page.close();
        };
        const waiting = [...ids];
        await Promise.all(Array.from({ length: 4 }, async () => {
            while (waiting.length)
                await shot(waiting.shift());
        }));
        log.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    } finally {
        await browser.close();
        fs.writeFileSync(path.join(out, 'log.json'), JSON.stringify(log, null, 1));
    }
    const bad = log.filter(l => l.error || l.said.length);
    console.log(`${log.length} charts, ${log.filter(l => l.error).length} failed, ${bad.length} with messages`);
    bad.slice(0, 15).forEach(l => console.log(l.id, l.error ?? '', l.said.join(' | ').slice(0, 300)));
})().catch(e => { console.error(e); process.exit(1); });
