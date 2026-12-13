// Usage tracking and insights: what gets recorded, and what the check-ins show.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const script = fs.readFileSync(path.join(__dirname, '..', 'x-focus.user.js'), 'utf8');
const mock = fs.readFileSync(path.join(__dirname, 'mock.html'), 'utf8');
let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const R = "document.querySelector('div[data-xfocus]').shadowRoot";
const key = n => { const d = new Date(); const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() - n); const p = v => String(v).padStart(2, '0'); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`; };
const ovText = page => page.evaluate(`(() => { const o = ${R}.querySelector('.ov'); return o.hidden ? null : o.innerText; })()`);
const clickBtn = (page, label) => page.evaluate(`(() => { const b = [...${R}.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) return 'nobtn'; if (b.disabled) return 'disabled'; b.click(); return 'ok'; })()`);
const stats = page => page.evaluate(() => JSON.parse(localStorage.getItem('xfocus.stats.v1') || 'null'));

// Three weeks of plausible use: mornings, a heavy evening, For you dominant, extra time on some nights.
function richStats() {
  const days = {}, hist = {};
  for (let n = 1; n <= 21; n++) {
    const h = Array(24).fill(0);
    h[7] = 300; h[13] = 240; h[21] = 900 + (n % 3) * 300; h[22] = 600; if (n % 2) h[23] = 240;
    const total = h.reduce((a, b) => a + b, 0);
    const s = [[450, 300, 40], [790, 240, 30], [1270, 1500, 220], [1340, 300, 50], [1390, 240, 30], [1430, 200, 25]];
    days[key(n)] = { h, tab: { f: total * 0.6, g: total * 0.2, l: total * 0.1, n: total * 0.06, u: total * 0.04 }, s, opens: s.length,
      notNow: n % 4 === 0 ? 1 : 0, ci: { done: n % 3 === 0 ? 1 : 0, go: 4 }, seen: 395, act: { like: 3, post: n % 5 === 0 ? 1 : 0 },
      ext: n % 3 === 1 ? [1350] : [], lock: n % 3 === 1 ? 1340 : -1, first: 445 + (n % 4) * 10, last: 1435, peek: 1 };
    if (n <= 14) hist[key(n)] = { u: total, x: days[key(n)].ext.length, c: 60 };
  }
  return { stats: { v: 1, days, shown: {} }, hist };
}

(async () => {
  const browser = await chromium.launch();
  async function open(seed, statsSeed) {
    const ctx = await browser.newContext({ ...devices['Pixel 7'] });
    const page = await ctx.newPage();
    page.on('pageerror', e => { fails++; console.log('PAGEERROR', e.message); });
    await page.route('https://x.com/**', r => r.fulfill({ contentType: 'text/html', body: mock }));
    await page.clock.install({ time: new Date() });
    await page.addInitScript(([s, st]) => {
      if (!sessionStorage.getItem('seeded')) {
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('xfocus.v1', JSON.stringify(s));
        if (st !== null) localStorage.setItem('xfocus.stats.v1', typeof st === 'string' ? st : JSON.stringify(st));
      }
    }, [seed, statsSeed === undefined ? null : statsSeed]);
    await page.addInitScript(script);
    await page.goto('https://x.com/home');
    await page.clock.runFor(5000); // past the 3-second opening screen
    return { ctx, page };
  }

  // 1. What gets recorded
  let { ctx, page } = await open({ limitMin: 60, day: key(0), usedSec: 0, weekSeen: key(0), ts: Date.now() });
  await page.clock.runFor(20000);
  let st = await stats(page), d = st && st.days[key(0)];
  const hr = new Date().getHours();
  ok(d && d.h[hr] >= 15 && d.tab.f >= 15 && d.opens === 1 && d.s.length === 1 && d.first >= 0, 'time is recorded by hour, by feed, and as one visit ' + JSON.stringify(d && { h: d.h[hr], tab: d.tab, opens: d.opens, s: d.s }));
  ok(d.seen >= 2, 'posts on screen are counted as seen: ' + d.seen);
  await page.evaluate(() => window.scrollTo(0, 2500)); await page.clock.runFor(2000);
  st = await stats(page); d = st.days[key(0)];
  ok(d.seen >= 6 && d.s[0][2] === d.seen, 'scrolling adds more posts seen, also on the visit: ' + d.seen);
  await page.evaluate(`[...${R}.querySelectorAll('.nav button')][1].click()`); await page.clock.runFor(12000);
  await page.evaluate(() => document.querySelector('#c3 [data-testid=like]').click()); await page.clock.runFor(500);
  st = await stats(page); d = st.days[key(0)];
  ok((d.tab.g || 0) >= 8 && d.act.like === 1, 'time on Following and a like are recorded ' + JSON.stringify({ g: d.tab.g, act: d.act }));
  const hide = () => page.evaluate(() => { window.__vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); });
  const showAgain = () => page.evaluate(() => { window.__vis = 'visible'; document.dispatchEvent(new Event('visibilitychange')); });
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { get: () => window.__vis || 'visible', configurable: true }));
  // back after 20 s and staying: a second visit
  await hide(); await page.clock.runFor(20000); await showAgain(); await page.clock.runFor(10000); await hide();
  st = await stats(page); d = st.days[key(0)];
  ok(d.opens === 2 && d.s.length === 2 && d.s[1][1] >= 5, 'coming back after 20 s and staying is a second visit ' + JSON.stringify(d.s));
  // back after 20 s, but turned away at the opening screen: no new visit
  await hide(); await page.clock.runFor(20000); await showAgain(); await page.clock.runFor(1200);
  ok((await clickBtn(page, 'Not now')) === 'ok', 'opening screen is up when coming back');
  await page.clock.runFor(300);
  st = await stats(page); d = st.days[key(0)];
  ok(d.opens === 2 && d.notNow === 1, '"Not now" is counted and is not a visit ' + JSON.stringify({ opens: d.opens, notNow: d.notNow }));
  await ctx.close();

  // 2. Check-ins: an insight every time, a different one each time, answers counted
  const rich = richStats();
  rich.stats.exp = { v: 1, start: key(0), queue: ['mirror', 'wins', 'cost', 'plain'], trials: [], pending: -1, seq: 0 };
  ({ ctx, page } = await open({ limitMin: 90, day: key(0), usedSec: 280, ackCp: 0, weekSeen: key(0), hist: rich.hist, ts: Date.now() }, rich.stats));
  await page.clock.runFor(25000);
  let t1 = await ovText(page);
  const card1 = await page.evaluate(`${R}.querySelector('.ov .card .hd') && ${R}.querySelector('.ov .card .hd').textContent`);
  ok(/MINUTES GONE/i.test(t1 || '') && card1 && card1.length > 20, 'check-in shows an insight: ' + card1);
  ok(/Opened \d+× today · \d+ posts? seen · \d+ likes? · \d+ (post or reply|posts or replies) sent/.test(t1 || ''), 'check-in shows today in one line');
  await page.screenshot({ path: path.join(require('os').tmpdir(), 'xf-insight.png') });
  await page.clock.runFor(61000);
  await clickBtn(page, 'Keep going');
  await page.clock.runFor(301000);
  const card2 = await page.evaluate(`${R}.querySelector('.ov .card .hd') && ${R}.querySelector('.ov .card .hd').textContent`);
  ok(card2 && card2 !== card1, 'the next check-in shows a different insight: ' + card2);
  await page.clock.runFor(61000);
  await clickBtn(page, 'Keep going');
  await page.clock.runFor(301000);
  const card3 = await page.evaluate(`${R}.querySelector('.ov .card .hd') && ${R}.querySelector('.ov .card .hd').textContent`);
  ok(card3 && card3 !== card2 && card3 !== card1, 'and the one after that is new again: ' + card3);
  await clickBtn(page, 'I’m done'); await page.clock.runFor(500);
  st = await stats(page); d = st.days[key(0)];
  ok(d.ci.go === 2 && d.ci.done === 1 && st.shown[key(0)].length === 3, 'check-in answers are counted ' + JSON.stringify(d.ci));
  const tr = st.exp.trials;
  ok(tr.length === 3 && tr.map(t => t.arm).join() === 'mirror,wins,cost' && tr.every(t => t.id), 'each check-in is a trial with its arm and card ' + JSON.stringify(tr.map(t => [t.arm, t.id, t.ans, t.stop])));
  ok(tr[0].ans === 'go' && tr[0].stop === false && tr[0].after >= 290 && tr[1].stop === false && tr[2].ans === 'done' && tr[2].stop === true,
    'Keep going then reaching the next check-in = did not work; I\'m done = worked');
  const tones = { mirror: 'mirror', wins: 'win', cost: 'cost' };
  console.log('  cards by arm: ' + tr.map(t => t.arm + ' → ' + t.id).join(', '));
  await ctx.close();

  // 2b. Keep going, then leaving X before the next check-in counts as worked; the plain arm shows no card;
  //     reloading on the same check-in does not count it twice.
  const s2 = richStats();
  s2.stats.exp = { v: 1, start: key(0), queue: ['plain', 'wins', 'mirror', 'cost'], trials: [], pending: -1, seq: 0 };
  ({ ctx, page } = await open({ limitMin: 90, day: key(0), usedSec: 290, ackCp: 0, weekSeen: key(0), hist: s2.hist, ts: Date.now() }, s2.stats));
  await page.clock.runFor(15000);
  ok(/MINUTES GONE/i.test(await ovText(page) || '') && !(await page.evaluate(`${R}.querySelector('.ov .card')`)), 'the "No card" arm shows the check-in without a card');
  await page.reload(); await page.clock.runFor(5000);
  st = await stats(page);
  ok(st.exp.trials.length === 1, 'reopening the same check-in does not add a trial');
  await page.clock.runFor(61000);
  await clickBtn(page, 'Keep going'); await page.clock.runFor(30000);
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { get: () => window.__vis || 'visible', configurable: true }));
  await page.evaluate(() => { window.__vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); });
  await page.clock.runFor(60000);
  await page.evaluate(() => { window.__vis = 'visible'; document.dispatchEvent(new Event('visibilitychange')); });
  await page.clock.runFor(10000);
  await page.evaluate(() => { window.__vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); });
  st = await stats(page);
  const t0 = st.exp.trials[0];
  ok(t0.arm === 'plain' && t0.ans === 'go' && t0.stop === true && t0.after >= 25 && t0.after < 40 && st.exp.pending === -1,
    'Keep going, then leaving before the next check-in = worked ' + JSON.stringify(t0));
  await ctx.close();

  // 2c. After the test period, the winner is shown most of the time; the results screen explains it.
  const s3 = richStats();
  const trials = []; let n = 0;
  const rates = { plain: 0.1, mirror: 0.15, wins: 0.45, cost: 0.2 };
  for (const arm of Object.keys(rates)) for (let i = 0; i < 70; i++) {
    trials.push({ n: ++n, d: key(22 - Math.floor(i / 4)), m: 600, arm, id: arm === 'plain' ? '' : ['feeds', 'peak', 'streak', 'year'][i % 4], s: 0, ans: i % 3 ? 'go' : 'done', stop: i < 70 * rates[arm], after: 120 });
  }
  s3.stats.exp = { v: 1, start: key(25), queue: [], trials, pending: -1, seq: n };
  ({ ctx, page } = await open({ limitMin: 90, day: key(0), usedSec: 100, ackCp: 0, weekSeen: key(0), hist: s3.hist, ts: Date.now() }, s3.stats));
  await page.evaluate(`${R}.querySelector('.main').click()`);
  await clickBtn(page, 'Experiment: what works best'); await page.clock.runFor(300);
  const ex = await page.evaluate(`${R}.querySelector('.ov').innerText`);
  ok(/Doubling down: Progress is shown most often/.test(ex) && /PROGRESS · LEADING/i.test(ex) && /Worked 46% of the time \(32 of 70\)/.test(ex) && /Cards that worked best/i.test(ex) && !/NaN|undefined/.test(ex),
    'results screen: phase, leader, rates and best cards');
  await page.screenshot({ path: path.join(require('os').tmpdir(), 'xf-experiment.png') });
  await clickBtn(page, 'Back');
  await clickBtn(page, 'Copy my data for Claude'); await page.clock.runFor(300);
  const dump = await page.evaluate(`[...${R}.querySelectorAll('.dump')].map(x => x.value).find(v => v.startsWith('X Focus data'))`);
  const exportFile = path.join(require('os').tmpdir(), 'xf-export.txt');
  fs.writeFileSync(exportFile, dump || '');
  let analysis = '';
  try { analysis = require('child_process').execFileSync('python3', [path.join(__dirname, '..', 'tools', 'analyze.py'), exportFile], { encoding: 'utf8' }); } catch (e) { analysis = 'ERROR ' + e.message; }
  ok(dump && /"kind":"x-focus-data"/.test(dump) && dump.length > 5000, 'Copy my data puts the whole data set in the box (' + (dump || '').length + ' chars)');
  ok(/EXPERIMENT/.test(analysis) && /\nProgress\s+70\s+32\s+46%/.test(analysis) && /USAGE/.test(analysis) && !/ERROR|Traceback/.test(analysis), 'the analysis script reads the export and ranks Progress first');
  await clickBtn(page, 'Done'); await page.clock.runFor(1500);
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('xfocus.v1')); }); // keep state as is
    await page.clock.runFor(300000 + 2000);
    await page.clock.runFor(61000);
    await clickBtn(page, 'Keep going'); await page.clock.runFor(1000);
  }
  st = await stats(page);
  const newArms = st.exp.trials.slice(-3).map(t => t.arm);
  ok(newArms.filter(a => a === 'wins').length >= 2, 'the leader is picked most of the time now: ' + newArms.join(', '));
  await ctx.close();

  // 3. The patterns screen, on three weeks of data
  ({ ctx, page } = await open({ limitMin: 90, day: key(0), usedSec: 1500, ackCp: 5, weekSeen: key(0), hist: rich.hist, ts: Date.now() }, rich.stats));
  await page.clock.runFor(3000);
  await page.evaluate(`${R}.querySelector('.main').click()`);
  await clickBtn(page, 'Your stats and patterns');
  await page.clock.runFor(300);
  const pat = await page.evaluate(`(() => { const cards = [...${R}.querySelectorAll('.ov .card')]; return { n: cards.length, heads: cards.map(c => c.querySelector('.hd').textContent), text: ${R}.querySelector('.ov').innerText, vis: ${R}.querySelectorAll('.ov .hrs, .ov .split, .ov .week').length }; })()`);
  ok(pat.n >= 12, 'patterns screen lists many insights: ' + pat.n);
  ok(/TODAY[\s\S]*times? opened[\s\S]*LAST 7 DAYS[\s\S]*days within your limit[\s\S]*WINS[\s\S]*\u201cI\u2019m done\u201d taps this week/i.test(pat.text), 'headline numbers: today, last 7 days, wins');
  ok(!/NaN|undefined|Infinity|null|\[object/.test(pat.text), 'no broken numbers in any insight');
  ok(pat.vis >= 3, 'insights with charts draw them: ' + pat.vis);
  const want = ['heaviest hour', 'For you', 'after 11 pm', 'hit your limit', 'extra time', 'a year', 'Last 7 days', 'within your limit', 'I’m done'];
  const missing = want.filter(w => !pat.heads.some(hd => hd.includes(w)));
  if (!pat.heads.some(hd => /still unused|you’ve used only/.test(hd))) missing.push('unused');
  ok(!missing.length, 'expected patterns found (missing: ' + missing.join(', ') + ')');
  console.log('  sample: ' + pat.heads.slice(0, 6).join('\n          '));
  await page.screenshot({ path: path.join(require('os').tmpdir(), 'xf-patterns.png'), fullPage: false });
  await clickBtn(page, 'Back');
  ok(/DAILY LIMIT/i.test(await ovText(page) || ''), 'Back returns to settings');
  await ctx.close();

  // 4. Damaged or missing saved data does not break anything
  for (const bad of ['{not json', JSON.stringify({ days: { [key(1)]: 'x', [key(2)]: { h: [1, 2], s: 'no', ci: null } }, shown: 5 }), JSON.stringify({ v: 1 })]) {
    ({ ctx, page } = await open({ limitMin: 30, day: key(0), usedSec: 295, ackCp: 0, weekSeen: key(0), ts: Date.now() }, bad));
    await page.clock.runFor(8000);
    const c = await page.evaluate(`${R}.querySelector('.ov .card .hd') && ${R}.querySelector('.ov .card .hd').textContent`);
    const arm = ((await stats(page)).exp.trials.slice(-1)[0] || {}).arm;
    ok(/MINUTES GONE/i.test(await ovText(page) || '') && ((c && c.length > 5) || arm === 'plain'), 'damaged saved data: check-in still works (' + bad.slice(0, 20) + '…, ' + arm + ')');
    await ctx.close();
  }

  await browser.close();
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
