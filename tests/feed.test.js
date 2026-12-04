/* The calendar feed endpoint.
   Run:  node tests/feed.test.js

   This endpoint has no session and no cookie. The token in the URL is the only
   thing between a request and one agent's follow-ups, so the token check is
   the whole of the security and is tested as such: every way of getting it
   wrong has to end in the same 404, and no request that fails the check may
   read anything at all. */
globalThis.window = globalThis;
const FR = require('../followup-rules.js');
require('../policy-type.js');
const ICS = require('../ics.js');
const Feed = require('../feed.js');
const PT = globalThis.PolicyType;

const deps = { rules: FR, ics: ICS, types: PT };
const NOW = '2026-12-04';
const GOOD = 'x'.repeat(43);          // the shape a real token has

let fail = 0;
function t(name, got, want) {
  const ok = String(got) === String(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
  if (!ok) fail++;
}

/* A stand-in database that records every call, so a test can assert that a
   refused request never got as far as reading anything. */
function makeDb(opts) {
  opts = opts || {};
  const calls = { lookups: [], reads: [] };
  return {
    calls,
    findUserByToken(token) {
      calls.lookups.push(token);
      if (opts.throwOnLookup) return Promise.reject(new Error('connection reset'));
      return Promise.resolve(token === (opts.token || GOOD)
        ? { userId: 'u1', prefs: opts.prefs || {} } : null);
    },
    readState(userId) {
      calls.reads.push(userId);
      if (opts.throwOnRead) return Promise.reject(new Error('read timed out'));
      return Promise.resolve(opts.state || {});
    }
  };
}
const run = (url, extra) => Feed.handle(Object.assign({ url, method: 'GET', deps, now: NOW }, extra));

(async () => {
  console.log('1. no token, no calendar -- and nothing is read');
  for (const [label, url] of [
    ['no query string at all', 'https://x/calendar'],
    ['an empty token', 'https://x/calendar?t='],
    ['a token that is only spaces', 'https://x/calendar?t=%20%20%20'],
    ['a short guess', 'https://x/calendar?t=abc'],
    ['one character short of the minimum', 'https://x/calendar?t=' + 'y'.repeat(Feed.MIN_TOKEN - 1)],
    ['the wrong parameter', 'https://x/calendar?token=' + GOOD],
    ['a right-looking token that is not anyones', 'https://x/calendar?t=' + 'z'.repeat(43)]
  ]) {
    const db = makeDb();
    const r = await run(url, { db });
    t(label + ' -> 404', r.status, 404);
    t('  ...and reads no agents data', db.calls.reads.length, 0);
  }

  console.log('2. the 404 gives nothing away');
  const a = await run('https://x/calendar?t=abc', { db: makeDb() });
  const b = await run('https://x/calendar?t=' + 'z'.repeat(43), { db: makeDb() });
  t('too short and simply wrong read identically', a.body, b.body);
  t('and carry the same status', a.status, b.status);
  t('it is not cached anywhere', a.headers['cache-control'], 'no-store');
  t('a short token is not even looked up', (await (async () => {
    const db = makeDb(); await run('https://x/calendar?t=abc', { db }); return db.calls.lookups.length;
  })()), 0);

  console.log('3. only reading, and only by GET');
  for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const db = makeDb();
    const r = await Feed.handle({ url: 'https://x/calendar?t=' + GOOD, method: m, db, deps, now: NOW });
    t(m + ' is refused', r.status, 405);
    t('  ...without touching the database', db.calls.lookups.length, 0);
  }
  const head = await Feed.handle({ url: 'https://x/calendar?t=' + GOOD, method: 'HEAD', db: makeDb(), deps, now: NOW });
  t('HEAD answers, with no body', head.status + ' ' + head.body.length, '200 0');

  console.log('4. the right token gets the calendar');
  const state = {
    deals: [
      { id: 'd1', client: 'Jane Smith', carrier: 'Foresters', policy: 'Planright', status: 'Issued', issuedDate: '2026-11-25' },
      { id: 'd2', client: 'Sam Reed', carrier: 'Transamerica', policy: 'Accumulator IUL', status: 'Issued', issuedDate: '2026-11-26' }
    ],
    events: [{ id: 'mine', date: '2026-12-09', type: 'Ring back', client: 'Jane Smith' }]
  };
  let r = await run('https://x/calendar?t=' + GOOD, { db: makeDb({ state }) });
  t('200', r.status, 200);
  t('served as a calendar', r.headers['content-type'], 'text/calendar; charset=utf-8');
  t('kept out of search indexes', r.headers['x-robots-tag'], 'noindex, nofollow');
  t('and out of referrers, since the url is the password', r.headers['referrer-policy'], 'no-referrer');
  t('not cached publicly', r.headers['cache-control'], 'private, max-age=600');
  t('it is a calendar file', r.body.startsWith('BEGIN:VCALENDAR'), true);
  t('with the two packets and the review and the one typed by hand',
    r.body.split('\r\n').filter(l => l === 'BEGIN:VEVENT').length, 4);
  t('the indexed deal got its review', r.body.includes('auto:review:d2'), true);
  t('the whole life one did not', r.body.includes('auto:review:d1'), false);
  t('the hand-typed one is there', r.body.includes('UID:mine@'), true);
  t('named so it is recognisable once subscribed', r.body.includes('X-WR-CALNAME:' + Feed.CAL_NAME), true);

  console.log('5. the back catalogue stays out');
  r = await run('https://x/calendar?t=' + GOOD, { db: makeDb({ state: { deals: [
    { id: 'feb', client: 'Long gone', status: 'Issued', issuedDate: '2026-02-10' },
    { id: 'nov', client: 'Recent', status: 'Issued', issuedDate: '2026-11-25' }
  ] } }) });
  t('February is not in the calendar', r.body.includes('Long gone'), false);
  t('but last week is', r.body.includes('Recent'), true);

  console.log('6. the agents own rules are used, not the defaults');
  r = await run('https://x/calendar?t=' + GOOD, {
    db: makeDb({
      prefs: { autoRules: [{ id: 'u1', name: 'Ring the client', after: 3, unit: 'days', on: true }] },
      state: { deals: [{ id: 'd1', client: 'Jane', status: 'Issued', issuedDate: '2026-12-01' }] }
    })
  });
  t('their rule is what schedules', r.body.includes('Ring the client'), true);
  t('and the built-in packet does not', r.body.includes('Policy packet'), false);
  t('three days on', r.body.includes('DTSTART;VALUE=DATE:20261204'), true);

  console.log('7. deleting every rule is respected, not undone');
  r = await run('https://x/calendar?t=' + GOOD, {
    db: makeDb({ prefs: { autoRules: [] },
      state: { deals: [{ id: 'd1', status: 'Issued', issuedDate: '2026-12-01' }] } })
  });
  t('an empty calendar, not a default one', r.body.includes('BEGIN:VEVENT'), false);
  t('which is still a valid file', r.body.trimEnd().endsWith('END:VCALENDAR'), true);

  console.log('8. a reminder, if they asked for one');
  const noAlarm = await run('https://x/calendar?t=' + GOOD, {
    db: makeDb({ state: { deals: [{ id: 'd1', status: 'Issued', issuedDate: '2026-11-25' }] } }) });
  t('none by default', noAlarm.body.includes('BEGIN:VALARM'), false);
  const alarmed = await run('https://x/calendar?t=' + GOOD, {
    db: makeDb({ prefs: { calendarAlarm: 540 },
      state: { deals: [{ id: 'd1', status: 'Issued', issuedDate: '2026-11-25' }] } }) });
  t('asked for, there is one', alarmed.body.includes('BEGIN:VALARM'), true);
  for (const bad of ['', 'yes', -5, 0, null]) {
    const res = await run('https://x/calendar?t=' + GOOD, {
      db: makeDb({ prefs: { calendarAlarm: bad },
        state: { deals: [{ id: 'd1', status: 'Issued', issuedDate: '2026-11-25' }] } }) });
    t('a nonsense reminder setting (' + JSON.stringify(bad) + ') is ignored, not crashed on',
      res.body.includes('BEGIN:VALARM'), false);
  }

  console.log('9. a database that is down is not a bad token');
  r = await run('https://x/calendar?t=' + GOOD, { db: makeDb({ throwOnLookup: true }) });
  t('503, so the calendar retries instead of dropping the subscription', r.status, 503);
  r = await run('https://x/calendar?t=' + GOOD, { db: makeDb({ throwOnRead: true }) });
  t('and the same if it fails on the second read', r.status, 503);

  console.log('10. an agent with nothing in the hub yet');
  r = await run('https://x/calendar?t=' + GOOD, { db: makeDb({ state: null }) });
  t('still a valid, empty calendar', r.status + ' ' + r.body.includes('BEGIN:VEVENT'), '200 false');

  console.log('11. reading the token out of the url');
  t('plain', Feed.tokenFrom('https://x/c?t=abc'), 'abc');
  t('among others, before', Feed.tokenFrom('https://x/c?a=1&t=abc'), 'abc');
  t('among others, after', Feed.tokenFrom('https://x/c?t=abc&a=1'), 'abc');
  t('percent-encoded', Feed.tokenFrom('https://x/c?t=a%2Db'), 'a-b');
  t('a name that merely starts with t is not it', Feed.tokenFrom('https://x/c?token=abc'), '');
  t('and neither is one that ends with it', Feed.tokenFrom('https://x/c?at=abc'), '');
  t('no query string', Feed.tokenFrom('https://x/c'), '');
  t('broken encoding does not throw', Feed.tokenFrom('https://x/c?t=%zz'), '');

  console.log('12. called the way the function calls it, with no modules passed in');
  /* This is the one the unit tests could not catch on their own. Every test
     above hands handle() its modules; the Deno function did not, and relied on
     the globals the files set when they load. It went out broken and the only
     thing that found it was pulling the feed for real. */
  let bare = await Feed.handle({
    url: 'https://x/calendar?t=' + GOOD,
    method: 'GET',
    db: makeDb({ state: { deals: [{ id: 'd1', client: 'Jane', status: 'Issued', issuedDate: '2026-11-25' }] } })
  });
  t('it falls back to the loaded modules', bare.status, 200);
  t('and builds a real calendar', bare.body.includes('BEGIN:VEVENT'), true);
  t('with the follow-up in it', bare.body.includes('Jane'), true);

  /* And if they genuinely are not there, say so rather than crashing. */
  const savedFR = globalThis.FollowupRules, savedICS = globalThis.HubIcs;
  delete globalThis.FollowupRules; delete globalThis.HubIcs;
  let broken = await Feed.handle({ url: 'https://x/calendar?t=' + GOOD, method: 'GET', db: makeDb() });
  t('missing modules give a 503, not a stack trace', broken.status, 503);
  globalThis.FollowupRules = savedFR; globalThis.HubIcs = savedICS;

  console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
  process.exit(fail ? 1 : 0);
})();
