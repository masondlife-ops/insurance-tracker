/* The automatic follow-up RULES on the Requirements page.
   Run:  node tests/followups.test.js

   The rules live in followup-rules.js, which the Requirements page and the
   calendar feed both call, so the date and filtering logic is tested there
   directly. What is still lifted out of dashboard.js is the page's own half:
   where rules come from (prefs), where deals come from (the document), and
   what it chooses to show you. Either way the test exercises the shipped
   source rather than a copy of it. */
const fs = require('fs'), path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'dashboard.js'), 'utf8');

function lift(name) {
  const at = SRC.indexOf('function ' + name + '(');
  if (at < 0) throw new Error('not found in dashboard.js: ' + name);
  let i = SRC.indexOf('{', at), depth = 0;
  for (let j = i; j < SRC.length; j++) {
    if (SRC[j] === '{') depth++;
    else if (SRC[j] === '}' && --depth === 0) return SRC.slice(at, j + 1);
  }
  throw new Error('unbalanced: ' + name);
}

let stored = {};
let deals = [];
const prefsShim = {
  get: (k, d) => (k in stored ? stored[k] : d),
  set: (k, v) => { if (v === undefined) delete stored[k]; else stored[k] = v; }
};
/* The source reads window.HubPrefs and calls PolicyType bare, so the shim has
   to satisfy both spellings the way a browser does. */
function setTypes(pt) { global.PolicyType = pt; global.window.PolicyType = pt; }
global.window = { HubPrefs: prefsShim };
global.HubPrefs = prefsShim;
setTypes(null);

// --- the shared rules, as both the page and the feed get them ---
const FR = require('../followup-rules.js');
global.FollowupRules = FR;
global.window.FollowupRules = FR;
const { BUILTIN, cloneBuiltin, autoId, effectiveDate,
        addDays, addMonths, addYears, applyRule, ruleReach, ruleWhen } = FR;

// --- the page's own half, taken from source ---
eval(SRC.match(/var RULES_PREF = "[^"]+";/)[0]);
eval(lift('rules'));
eval(lift('saveRules'));
eval(lift('autoEvents'));
eval(lift('hiddenUntilItsMonth'));

// the two helpers autoEvents leans on that live elsewhere in the file
function dayVal(ds) {
  const p = String(ds || '').slice(0, 10).split('-');
  if (p.length !== 3) return null;
  const d = new Date(+p[0], +p[1] - 1, +p[2]);
  return isNaN(d) ? null : d;
}
function state() { return { deals: deals }; }
const NOW = '2026-12-03';
function todayStr() { return NOW; }

let fail = 0;
function t(name, got, want) {
  const ok = String(got) === String(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + got + ' want ' + want);
  if (!ok) fail++;
}

console.log('1. the built-ins apply until someone says otherwise');
stored = {};
t('two rules out of the box', rules().length, 2);
t('the packet one is first', rules()[0].id, 'packet');
t('and it is 14 days', rules()[0].after, 14);
t('the review one is a year', rules()[1].after + ' ' + rules()[1].unit, '1 years');
t('and indexed only', rules()[1].only, 'IUL');
t('both start on', rules().every(r => r.on !== false), true);

console.log('2. a stored list wins, including an empty one');
stored = { autoRules: [] };
t('deleting them all is respected, not undone', rules().length, 0);
t('so nothing is scheduled', autoEvents().length, 0);
stored = { autoRules: [{ id: 'x', name: 'Call', after: 3, unit: 'days', on: true }] };
t('one custom rule reads back', rules().length, 1);
stored = { autoRules: [{ id: 'x' }, { name: 'no id' }, { id: 'y', name: 'ok', after: 1, unit: 'days' }] };
t('junk rows are dropped', rules().length, 1);

console.log('3. the built-in ids must not change');
t('packet id', BUILTIN[0].id, 'packet');
t('review id', BUILTIN[1].id, 'review');
t('an item keeps its old saved key', autoId('packet', 'd1'), 'auto:packet:d1');

console.log('4. dates');
t('14 days on from the 3rd', applyRule({ after: 14, unit: 'days' }, '2026-12-03'), '2026-12-17');
t('a year on', applyRule({ after: 1, unit: 'years' }, '2026-12-03'), '2027-12-03');
t('one month on', applyRule({ after: 1, unit: 'months' }, '2026-01-15'), '2026-02-15');
t('31 Jan plus a month clamps to the end of Feb', applyRule({ after: 1, unit: 'months' }, '2026-01-31'), '2026-02-28');
t('and in a leap year', applyRule({ after: 1, unit: 'months' }, '2028-01-31'), '2028-02-29');
t('six months crosses the year', applyRule({ after: 6, unit: 'months' }, '2026-10-15'), '2027-04-15');
t('zero schedules nothing', applyRule({ after: 0, unit: 'days' }, '2026-12-03'), null);
t('and so does a blank date', applyRule({ after: 5, unit: 'days' }, ''), null);

console.log('5. what reaches far enough to stay out of sight');
t('14 days is near', ruleReach({ after: 14, unit: 'days' }) >= 180, false);
t('a year is far', ruleReach({ after: 1, unit: 'years' }) >= 180, true);
t('six months is far', ruleReach({ after: 6, unit: 'months' }) >= 180, true);
t('three months is near', ruleReach({ after: 3, unit: 'months' }) >= 180, false);
t('a far item in a later month is hidden', hiddenUntilItsMonth({ auto: true, far: true, date: '2027-12-03' }), true);
t('a far item in this month shows', hiddenUntilItsMonth({ auto: true, far: true, date: '2026-12-20' }), false);
t('a near item always shows', hiddenUntilItsMonth({ auto: true, far: false, date: '2027-12-03' }), false);
t('something you typed yourself always shows', hiddenUntilItsMonth({ auto: false, far: true, date: '2027-12-03' }), false);

console.log('6. what the rules put on the calendar');
setTypes({ TYPES: ['Whole Life', 'Term', 'IUL', 'UL'], forDeal: d => d.type || null });
stored = {};
deals = [
  { id: 'd1', client: 'C1', carrier: 'Foresters', policy: 'Strong Foundation', status: 'Issued', issuedDate: '2026-11-01', type: 'Whole Life' },
  { id: 'd2', client: 'C2', carrier: 'Transamerica', policy: 'FFIUL', status: 'Issued', issuedDate: '2026-11-01', type: 'IUL' }
];
let ev = autoEvents();
t('a packet for each deal, a review only for the indexed one', ev.length, 3);
t('the packet lands 14 days on', ev.filter(e => e.type === 'Policy packet')[0].date, '2026-11-15');
t('the review a year on', ev.filter(e => e.type === 'Yearly review')[0].date, '2027-11-01');
t('the review belongs to the IUL', ev.filter(e => e.type === 'Yearly review')[0].id, 'auto:review:d2');
t('the review is marked far', ev.filter(e => e.type === 'Yearly review')[0].far, true);
t('the packet is not', ev.filter(e => e.type === 'Policy packet')[0].far, false);

console.log('7. a dead deal schedules nothing');
deals = [{ id: 'd3', status: 'Declined', issuedDate: '2026-11-01', type: 'IUL' },
         { id: 'd4', status: 'Cancelled', issuedDate: '2026-11-01', type: 'IUL' }];
t('declined and cancelled are both left alone', autoEvents().length, 0);

console.log('8. switching one off');
deals = [{ id: 'd1', status: 'Issued', issuedDate: '2026-11-01', type: 'IUL' }];
stored = { autoRules: [
  { id: 'packet', name: 'Policy packet', after: 14, unit: 'days', only: '', on: false },
  { id: 'review', name: 'Yearly review', after: 1, unit: 'years', only: 'IUL', on: true }
] };
ev = autoEvents();
t('only the one still on schedules', ev.length, 1);
t('and it is the review', ev[0].type, 'Yearly review');

console.log('9. a rule of your own');
stored = { autoRules: [{ id: 'u1', name: 'Check-up call', after: 90, unit: 'days', only: '', on: true }] };
ev = autoEvents();
t('it schedules off the effective date', ev[0].date, '2027-01-30');
t('under its own id', ev[0].id, 'auto:u1:d1');
t('carrying the name you gave it', ev[0].type, 'Check-up call');
stored = { autoRules: [{ id: 'u2', name: 'Term review', after: 2, unit: 'years', only: 'Term', on: true }] };
t('a type filter that does not match schedules nothing', autoEvents().length, 0);
stored = { autoRules: [{ id: 'u3', name: 'IUL look', after: 2, unit: 'years', only: 'IUL', on: true }] };
t('one that does, does', autoEvents().length, 1);

console.log('10. the effective date is the issue date, falling back to written');
t('issue date wins', effectiveDate({ issuedDate: '2026-11-01', date: '2026-10-01' }), '2026-11-01');
t('written date as a fallback', effectiveDate({ date: '2026-10-01' }), '2026-10-01');
deals = [{ id: 'd9', status: 'Issued', type: 'IUL' }];
t('no date at all schedules nothing', autoEvents().length, 0);

console.log('10b. which date a rule counts from');
/* A packet is paperwork you send once the policy is WRITTEN. Dating it off
   the issue date pushed a policy entered today but issuing in a fortnight a
   fortnight further out, and made two policies written two weeks apart land
   on the same day because they issued together. Found 2026-12-16. */
const written = FR.BUILTIN.filter(r => r.id === 'packet')[0];
const effRule = FR.BUILTIN.filter(r => r.id === 'review')[0];
const bothDates = { date: '2026-12-15', issuedDate: '2026-12-16' };
t('the packet counts from the written date', FR.startFor(written, bothDates), '2026-12-15');
t('the review counts from the effective date', FR.startFor(effRule, bothDates), '2026-12-16');
t('a rule with no `from` is unchanged', FR.startFor({ id: 'x' }, bothDates), '2026-12-16');
t('written falls back when there is no written date',
  FR.startFor(written, { issuedDate: '2026-12-16' }), '2026-12-16');

deals = [{ id: 'dw', status: 'Issued', client: 'C', date: '2026-12-15', issuedDate: '2026-12-30' }];
stored = {};
t('a packet 14 days on is dated off the entry, not the issue',
  autoEvents().filter(e => e.id === 'auto:packet:dw').map(e => e.date), ['2026-12-29']);

console.log('11. how a rule reads back to you');
t('plural', ruleWhen({ after: 14, unit: 'days' }), '14 days after the policy takes effect');
t('and it says so when it counts from the written date',
  ruleWhen({ after: 14, unit: 'days', from: 'written' }), '14 days after the policy is written');
t('singular', ruleWhen({ after: 1, unit: 'years' }), '1 year after the policy takes effect');
t('months', ruleWhen({ after: 6, unit: 'months' }), '6 months after the policy takes effect');

console.log('12. prefs missing entirely');
global.window = {};
global.HubPrefs = null;
setTypes(null);
t('falls back to the built-ins rather than throwing', rules().length, 2);

console.log('13. what the calendar feed carries');
/* The feed and the page have to agree on which follow-up wins, or one you
   already dealt with would come back as a calendar entry. */
const savedSet = [
  { id: 'auto:packet:d1', date: '2026-11-15', type: 'Policy packet', done: true },
  { id: 'mine', date: '2026-12-10', type: 'Ring back' },
  { id: 'dropped', date: '2026-12-11', type: 'Gone', dismissed: true }
];
const dealSet = [
  { id: 'd1', client: 'C1', status: 'Issued', issuedDate: '2026-11-01', type: 'Whole Life' },
  { id: 'd2', client: 'C2', status: 'Issued', issuedDate: '2026-11-01', type: 'IUL' }
];
let ci = FR.calendarItems({ deals: dealSet, saved: savedSet, typeOf: d => d.type || null });
t('a saved record beats its automatic twin', ci.filter(e => e.id === 'auto:packet:d1').length, 1);
t('and it is the saved one, so Done sticks', ci.find(e => e.id === 'auto:packet:d1').done, true);
t('a dismissed one drops out', ci.some(e => e.id === 'dropped'), false);
t('one you typed yourself is carried', ci.some(e => e.id === 'mine'), true);
t('an untouched automatic one is carried', ci.some(e => e.id === 'auto:packet:d2'), true);
t('a review a year out is NOT hidden here, unlike on the page',
  ci.some(e => e.id === 'auto:review:d2'), true);

console.log('14. the back catalogue is left out of the calendar');
/* A book going back to February schedules a packet check-in for every deal in
   it. Without a cutoff, subscribing would bury ten months of the calendar in
   reminders that were dealt with at the time. */
const longBook = [
  { id: 'feb', client: 'Feb',  status: 'Issued', issuedDate: '2026-02-10' },
  { id: 'nov', client: 'Nov',  status: 'Issued', issuedDate: '2026-11-20' },
  { id: 'dec', client: 'Dec',  status: 'Issued', issuedDate: '2026-12-03' }
];
const oldByHand = [{ id: 'march', date: '2026-03-01', type: 'Call' }];
t('without a cutoff, every one of them is carried',
  FR.calendarItems({ deals: longBook, saved: oldByHand }).length, 4);
let win = FR.calendarItems({ deals: longBook, saved: oldByHand, from: '2026-11-04' });
t('with one, February is gone', win.some(e => e.id === 'auto:packet:feb'), false);
t('and so is a stale one you typed yourself', win.some(e => e.id === 'march'), false);
t('November is kept', win.some(e => e.id === 'auto:packet:nov'), true);
t('and so is what is still ahead', win.some(e => e.id === 'auto:packet:dec'), true);
t('a follow-up with no date is never carried',
  FR.calendarItems({ deals: [], saved: [{ id: 'x', type: 'No date' }], from: '2026-11-04' }).length, 0);

console.log('15. working out the cutoff');
t('30 days back', FR.daysBefore(30, '2026-12-04'), '2026-11-04');
t('across a year boundary', FR.daysBefore(30, '2026-01-15'), '2025-12-16');
t('and a leap day', FR.daysBefore(1, '2028-03-01'), '2028-02-29');
t('zero is today itself', FR.daysBefore(0, '2026-12-04'), '2026-12-04');

console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
process.exit(fail ? 1 : 0);
