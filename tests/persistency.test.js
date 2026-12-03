/* Persistency: what counts as in force, what counts as a lapse, and what is
   not measurable yet.  Run:  node tests/persistency.test.js

   Every case pins an explicit as-of date so the suite does not drift with the
   real clock. */
const fs = require('fs'), path = require('path');
global.window = {};
new Function(fs.readFileSync(path.join(__dirname, '..', 'hub-persistency.js'), 'utf8'))
  .call(global);
const P = global.window.HubPersistency;

const NOW = '2026-12-03';
let fail = 0;
function t(name, got, want) {
  const ok = String(got) === String(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + got + ' want ' + want);
  if (!ok) fail++;
}
const pct = v => v == null ? 'null' : (v * 100).toFixed(1) + '%';
const deal = (o) => Object.assign({ id: 'd' + Math.random().toString(36).slice(2, 7) }, o);

console.log('1. only business that went in force is measured');
let r = P.build([
  deal({ status: 'Issued', issuedDate: '2026-06-01', ap: 1200 }),
  deal({ status: 'Submitted', date: '2026-11-01', ap: 1200 }),
  deal({ status: 'Approved', date: '2026-11-01', ap: 1200 }),
  deal({ status: 'Pending', date: '2026-11-01', ap: 1200 }),
  deal({ status: 'Declined', issuedDate: '2026-10-23', ap: 2400 }),
  /* Mason's book, settled 2026-12-03: a cancellation never took effect, so it
     never went on the books and cannot be a lapse. */
  deal({ status: 'Cancelled', issuedDate: '2026-08-21', ap: 2149.08 })
], NOW);
t('one policy in the denominator', r.count, 1);
t('a declined app is not a lapse', r.lapsedCount, 0);
t('nor is a cancellation', r.lapsedCount, 0);
t('and neither touches the premium measured', r.ap, 1200);
t('persistency is 100%', pct(r.byCount), '100.0%');

console.log('2. a chargeback is the lapse; a cancellation leaves the measure');
r = P.build([
  deal({ status: 'Issued', issuedDate: '2026-06-01', ap: 1000 }),
  deal({ status: 'Active', issuedDate: '2026-06-01', ap: 1000 }),
  deal({ status: 'Chargeback', issuedDate: '2026-07-01', cbDate: '2026-08-01', ap: 1000 }),
  deal({ status: 'Cancelled', issuedDate: '2026-07-01', ap: 1000 })
], NOW);
t('the cancellation is not in the denominator', r.inForceCount + '/' + r.count, '2/3');
t('by count', pct(r.byCount), '66.7%');
t('by AP', pct(r.byAp), '66.7%');
t('only the chargeback is lapsed premium', r.lapsedAp, 1000);
t('and the cancelled premium is nowhere in the total', r.ap, 3000);
t('a cancellation cannot lower persistency',
  pct(P.build([deal({ status: 'Issued', issuedDate: '2026-06-01', ap: 1 }),
               deal({ status: 'Cancelled', issuedDate: '2026-06-01', ap: 1 })], NOW).byCount), '100.0%');
/* The form does not offer this status yet, but the measure is ready for it:
   a policy that falls off after the chargeback window is a real lapse. */
t('an explicit Lapsed status IS a lapse',
  pct(P.build([deal({ status: 'Issued', issuedDate: '2026-06-01', ap: 1 }),
               deal({ status: 'Lapsed', issuedDate: '2026-06-01', ap: 1 })], NOW).byCount), '50.0%');
t('status case does not matter',
  pct(P.build([deal({ status: 'ISSUED', issuedDate: '2026-06-01', ap: 1 }),
               deal({ status: 'chargeback', issuedDate: '2026-06-01', ap: 1 })], NOW).byCount), '50.0%');

console.log('3. premium and count are different answers');
r = P.build([
  deal({ status: 'Issued', issuedDate: '2026-06-01', ap: 300 }),
  deal({ status: 'Issued', issuedDate: '2026-06-01', ap: 300 }),
  deal({ status: 'Issued', issuedDate: '2026-06-01', ap: 300 }),
  deal({ status: 'Chargeback', issuedDate: '2026-06-01', cbDate: '2026-07-01', ap: 10200 })
], NOW);
t('three of four clients stayed', pct(r.byCount), '75.0%');
t('but most of the premium left', pct(r.byAp), '8.1%');

console.log('4. AP falls back to twelve times the monthly');
t('a deal with only a premium still carries weight',
  P.build([deal({ status: 'Issued', issuedDate: '2026-06-01', monthly: 77.09 })], NOW).inForceAp,
  925.08);
t('a real AP is not overridden',
  P.build([deal({ status: 'Issued', issuedDate: '2026-06-01', monthly: 100, ap: 1150 })], NOW).inForceAp,
  1150);
t('a zero AP does not break the rate',
  pct(P.build([deal({ status: 'Issued', issuedDate: '2026-06-01' }),
               deal({ status: 'Chargeback', issuedDate: '2026-06-01' })], NOW).byAp), 'null');

console.log('5. an empty book has no persistency, not nought per cent');
r = P.build([], NOW);
t('by count', pct(r.byCount), 'null');
t('by AP', pct(r.byAp), 'null');
t('nothing counted', r.count, 0);
t('a book of nothing but pending apps is the same',
  pct(P.build([deal({ status: 'Submitted', date: '2026-11-01', ap: 900 })], NOW).byCount), 'null');
t('a deal with no status at all is not counted',
  P.build([deal({ issuedDate: '2026-06-01', ap: 900 })], NOW).count, 0);

console.log('6. months on book');
t('issued the 15th is one month old on the 15th', P.monthsBetween('2026-06-15', '2026-07-15'), 1);
t('and not on the 14th', P.monthsBetween('2026-06-15', '2026-07-14'), 0);
t('six months', P.monthsBetween('2026-06-01', '2026-12-01'), 6);
t('across a year end', P.monthsBetween('2026-11-01', '2027-02-01'), 3);
r = P.build([deal({ status: 'Chargeback', issuedDate: '2026-09-19', cbDate: '2026-10-27', ap: 1797.48 })], NOW);
t('a lapse is measured to the day it came off, not to today', r.lapsed[0].months, 1);
r = P.build([deal({ status: 'Chargeback', issuedDate: '2026-08-21', ap: 2149.08 })], NOW);
t('with no lapse date the age is unknown, not guessed', r.lapsed[0].months, null);
r = P.build([deal({ status: 'Issued', issuedDate: '2026-06-01', ap: 900 })], NOW);
t('a live policy is measured to today', r.inForce[0].months, 6);

console.log('7. the lapsed list leads with the biggest loss');
r = P.build([
  deal({ status: 'Chargeback', issuedDate: '2026-08-01', cbDate: '2026-09-01', ap: 500 }),
  deal({ status: 'Chargeback', issuedDate: '2026-08-01', cbDate: '2026-09-01', ap: 2149 }),
  deal({ status: 'Lapsed', issuedDate: '2026-08-01', ap: 1016 })
], NOW);
t('ordered by premium lost', r.lapsed.map(x => x.ap).join(','), '2149,1016,500');

console.log('8. thirteen-month persistency waits until it means something');
r = P.build([
  deal({ status: 'Issued', issuedDate: '2026-06-01', ap: 900 }),
  deal({ status: 'Issued', issuedDate: '2026-10-15', ap: 900 })
], NOW);
t('nothing is old enough yet', r.thirteen.eligible, 0);
t('so there is no rate', pct(r.thirteen.rate), 'null');
t('and it says when the first one gets there', r.thirteen.firstDue, '2027-07-01');
r = P.build([
  deal({ status: 'Issued', issuedDate: '2025-01-01', ap: 900 }),
  deal({ status: 'Chargeback', issuedDate: '2025-01-01', cbDate: '2025-03-01', ap: 900 }),
  deal({ status: 'Issued', issuedDate: '2026-11-01', ap: 900 })
], NOW);
t('two policies are old enough', r.thirteen.eligible, 2);
t('one of them lasted past thirteen months', r.thirteen.stayed, 1);
t('the rate counts only those two', pct(r.thirteen.rate), '50.0%');
r = P.build([
  deal({ status: 'Chargeback', issuedDate: '2025-01-01', cbDate: '2026-06-01', ap: 900 })
], NOW);
t('a policy that came off AFTER thirteen months still passed it', r.thirteen.stayed, 1);

console.log('9. the issue date is the truth, the written date a fallback');
t('no issue date falls back to when it was written',
  P.build([deal({ status: 'Issued', date: '2026-07-17', ap: 852 })], NOW).inForce[0].months, 4);
t('the issue date wins when both are there',
  P.build([deal({ status: 'Issued', date: '2026-06-29', issuedDate: '2026-07-01', ap: 269 })], NOW)
    .inForce[0].months, 5);
t('a deal with no date at all has no age',
  P.build([deal({ status: 'Issued', ap: 540 })], NOW).inForce[0].months, null);
t('but it still counts toward persistency',
  P.build([deal({ status: 'Issued', ap: 540 })], NOW).inForceCount, 1);

console.log("10. Mason's real book as at 2026-12-03");
/* The 23 deals as they stand, premiums only -- 16 in force, 2 charged back,
   2 cancelled, 3 declined. */
const BOOK = [
  ['Declined', '', '2026-08-18', null, 96.22, 1154.64],
  ['Issued', '', '2026-12-02', null, 45, 540],
  ['Issued', '2026-06-01', '2026-06-01', null, 77.09, null],
  ['Issued', '2026-07-01', '2026-06-29', null, 22, 269],
  ['Issued', '2026-08-01', '2026-07-31', null, 82.47, 989.64],
  ['Issued', '2026-08-03', '2026-07-18', null, 61.47, 737.64],
  ['Chargeback', '2026-08-05', '2026-08-05', null, 84.68, 1016.16],
  ['Issued', '2026-08-17', '2026-08-17', null, 166.08, 1992.96],
  ['Issued', '2026-08-17', '2026-08-17', null, 109.9, 1318.8],
  ['Cancelled', '2026-08-21', '2026-08-13', null, 179.09, 2149.08],
  ['Issued', '2026-08-27', '2026-08-27', null, 62.04, 744.48],
  ['Issued', '2026-08-30', '2026-08-30', null, 28.79, 345.48],
  ['Issued', '2026-09-05', '2026-09-05', null, 55.59, 667.08],
  ['Issued', '2026-09-05', '2026-09-05', null, 22.06, 264.72],
  ['Cancelled', '2026-09-11', '2026-09-11', null, 43.68, 524.16],
  ['Issued', '2026-09-15', '2026-09-15', null, 83.81, 1005.72],
  ['Chargeback', '2026-09-19', '2026-09-19', '2026-10-27', 149.79, 1797.48],
  ['Issued', '2026-09-28', '2026-09-28', null, 51.01, 612.12],
  ['Issued', '2026-10-15', '2026-10-15', null, 850, 10200],
  ['Declined', '2026-10-23', '2026-10-23', null, 200, 2400],
  ['Declined', '', '2026-07-10', null, 34.63, null],
  ['Issued', '', '2026-07-17', null, 71.01, 852.12],
  ['Issued', '', '2026-07-06', null, 65, 780]
].map(([status, issuedDate, date, cbDate, monthly, ap]) =>
  deal({ status, issuedDate, date, cbDate, monthly, ap }));

r = P.build(BOOK, NOW);
/* Three declined and two cancelled never went on the books, so 18 of the 23
   deals are measurable and the two chargebacks are the only lapses. */
t('eighteen policies went in force', r.count, 18);
t('sixteen are still on', r.inForceCount, 16);
t('two came off', r.lapsedCount, 2);
t('persistency by count', pct(r.byCount), '88.9%');
t('AP on the books', r.inForceAp, 22244.84);
t('AP that came off', r.lapsedAp, 2813.64);
t('persistency by premium', pct(r.byAp), '88.8%');
t('the cancelled premium is out of the total entirely', r.ap, 25058.48);
t('the biggest loss leads the list', r.lapsed[0].ap, 1797.48);
t('nothing is thirteen months old yet', r.thirteen.eligible, 0);
t('the first reaches it in July 2027', r.thirteen.firstDue, '2027-07-01');
/* Every lapse he has had was early -- none of them reached two months. */
t('every known lapse was inside two months',
  r.lapsed.filter(x => x.months != null && x.months >= 2).length, 0);

console.log('\n' + (fail ? fail + ' FAILING' : 'all pass'));
process.exit(fail ? 1 : 0);
