/* Debt and commission-schedule rules, as rules rather than as prose.
   Run:  node tests/debt.test.js

   No framework, no install -- plain node against the two shipped files.

   Every case pins an explicit "as of" date. The debt balance depends on what
   day it is, so a test that let it default to the real clock would quietly
   start failing in January for no reason at all. */
const fs = require('fs'), path = require('path');
const __DIR__ = path.join(__dirname, '..');
global.window = global;
(new Function(fs.readFileSync(path.join(__DIR__, 'hub-schedule.js'), 'utf8')))();
(new Function(fs.readFileSync(path.join(__DIR__, 'hub-debt.js'), 'utf8')))();

const NOW = '2026-12-03';
let fail = 0;
function t(name, got, want) {
  const ok = Math.abs((got || 0) - (want || 0)) < 0.01;
  console.log((ok ? '  ok   ' : '  FAIL ') + name +
    '   got ' + (typeof got === 'number' ? got.toFixed(2) : got) + ' want ' + want);
  if (!ok) fail++;
}
function debt(deals, adj, asOf) { return HubDebt.forDeals(deals, adj || [], asOf || NOW); }

console.log('1. carrier spelled differently on the chargeback than the next deal');
// "MOO" and "Mutual of Omaha" are separate pools, so the debt does NOT clear.
// That is the hazard the form now warns about rather than a thing to fix here.
t('debt survives in its own pool', debt([
  { id: 'a', carrier: 'MOO', status: 'Chargeback', com: 900, issuedDate: '2026-01-01', cbDate: '2026-12-01' },
  { id: 'b', carrier: 'Mutual of Omaha', status: 'Issued', com: 900, issuedDate: '2026-12-02' }
]).totalDebt, 900);

console.log('2. paid-as-earned deal charges back');
// No advance was taken, so nothing is unearned and nothing is clawed back.
const pae = { id: 'a', carrier: 'Americo', status: 'Chargeback', payAs: 'earned',
              com: null, comMonthly: 100, issuedDate: '2026-06-01', cbDate: '2026-12-01' };
t('no debt by default', debt([pae]).totalDebt, 0);
t('but a typed clawback still counts',
  debt([Object.assign({}, pae, { cbAmount: 100 })]).totalDebt, 100);
t('its monthly payments stop at the chargeback', HubSchedule.payments(pae).length, 6);

console.log('3. chargeback amount typed larger than the advance');
t('debt = typed amount', debt([
  { id: 'a', carrier: 'Americo', status: 'Chargeback', com: 500, cbAmount: 800,
    issuedDate: '2026-11-01', cbDate: '2026-12-01' }
]).totalDebt, 800);

console.log('4. a cash payment that overpays the debt');
t('debt floors at 0, no negative balance', debt(
  [{ id: 'a', carrier: 'Americo', status: 'Chargeback', com: 500, issuedDate: '2026-11-01', cbDate: '2026-12-01' }],
  [{ id: 'p1', carrier: 'Americo', kind: 'payment', amount: 800, date: '2026-12-02' }]
).totalDebt, 0);

console.log('5. carrier case/spacing differs between deal and manual adjustment');
t('a payment to "  americo " clears debt on "Americo"', debt(
  [{ id: 'a', carrier: 'Americo', status: 'Chargeback', com: 500, issuedDate: '2026-11-01', cbDate: '2026-12-01' }],
  [{ id: 'p1', carrier: '  americo ', kind: 'payment', amount: 500, date: '2026-12-02' }]
).totalDebt, 0);

console.log('6. floating-point residue');
// 1000 against payments of 1000/3 must land on exactly zero, not 1e-13 owed.
const thirds = [
  { id: 'a', carrier: 'Americo', status: 'Chargeback', com: 1000, issuedDate: '2026-01-01', cbDate: '2026-11-01' },
  { id: 'b', carrier: 'Americo', status: 'Issued', payAs: 'earned', comMonthly: 1000 / 3, issuedDate: '2026-11-01' }
];
t('two payments in, still owed', debt(thirds).totalDebt, 333.33);
t('once covered, exactly zero', debt(thirds, [], '2027-12-01').totalDebt === 0 ? 0 : 1, 0);

console.log('7. chargeback with a date but no carrier typed');
t('no crash, no debt', debt([
  { id: 'a', carrier: '', status: 'Chargeback', com: 500, issuedDate: '2026-11-01', cbDate: '2026-12-01' }
]).totalDebt, 0);

console.log('8. the advance is not double-counted on the day of its own chargeback');
t('debt is the full 500', debt([
  { id: 'a', carrier: 'Americo', status: 'Chargeback', com: 500, issuedDate: '2026-12-01', cbDate: '2026-12-01' }
]).totalDebt, 500);

console.log('9. carrier-name mismatch warning (what the policy form checks)');
function bookHasCarrier(name, deals, editing) {
  if (!name) return true;
  const want = HubDebt.normCarrier(name);
  for (const d of deals) {
    if (!d || !d.carrier) continue;
    if (editing && d.id === editing) continue;
    if (HubDebt.normCarrier(d.carrier) === want) return true;
  }
  return false;
}
const book = [{ id: 'a', carrier: 'MOO' }, { id: 'b', carrier: 'Mutual of Omaha' }, { id: 'c', carrier: 'Americo' }];
t('"MOO" used by nothing else -> warns', bookHasCarrier('MOO', book, 'a') ? 1 : 0, 0);
t('"Mutual of Omaha" is shared -> no warn', bookHasCarrier('Mutual of Omaha', book, 'b') ? 1 : 0, 0);
t('"  americo " matches "Americo"', bookHasCarrier(' americo ', book, 'a') ? 1 : 0, 1);
t('a carrier new to the book -> warns', bookHasCarrier('Foresters', book, '') ? 1 : 0, 0);

/* ---------------------------------------------------------------------------
   The balance is a fact about TODAY.

   Settling the whole timeline, future included, reported a debt of zero as
   soon as the SCHEDULED payments added up to the charge -- however many months
   away they were. A live $876.27 balance read "all clear - settled in full"
   because payments running into the following July had been counted as already
   made. These are the cases that pin it down.
   ------------------------------------------------------------------------- */
console.log('10. a real chargeback, measured on the day');
// Charged back 1 Oct. One as-earned policy paying 46.25 a month since June.
// By 3 Dec exactly three of those payments have actually been withheld.
const real = [
  { id: 'cb', carrier: 'Mutual of Omaha', status: 'Chargeback', com: 876.27,
    issuedDate: '2026-09-19', cbDate: '2026-10-01' },
  { id: 'pe', carrier: 'Mutual of Omaha', status: 'Issued', payAs: 'earned',
    comMonthly: 46.25, issuedDate: '2026-06-01' }
];
const r = debt(real);
t('owed today', r.totalDebt, 737.52);              // 876.27 - 3 x 46.25
t('withheld so far (Oct, Nov, Dec)', r.applied, 138.75);
t('still scheduled to come off', r.appliedLater, 231.25);   // Jan-May, 5 x 46.25
t('charged in full', r.carriers[0].charged, 876.27);

console.log('11. moving the as-of date moves the balance, and nothing else');
t('the day before: nothing owed', debt(real, [], '2026-09-30').totalDebt, 0);
t('the day of: charge lands, that day\'s payment comes off',
  debt(real, [], '2026-10-01').totalDebt, 830.02);
t('a month later: one more payment off', debt(real, [], '2026-11-01').totalDebt, 783.77);
// This book never clears it -- one small as-earned policy can't cover $876.
t('far future: what the schedule cannot reach stays owed',
  debt(real, [], '2030-01-01').totalDebt, 506.27);

console.log('12. owed-now and clearing-later are kept apart');
t('clearing later, measured today', debt(real, [], NOW).carriers[0].debtLater, 231.25);
t('nothing left to clear once the schedule runs out',
  debt(real, [], '2030-01-01').carriers[0].debtLater, 0);
// A balance genuinely paid off reads clear with nothing pending.
const cleared = [
  { id: 'cb', carrier: 'Americo', status: 'Chargeback', com: 300, issuedDate: '2026-08-01', cbDate: '2026-09-01' },
  { id: 'd', carrier: 'Americo', status: 'Issued', com: 900, issuedDate: '2026-10-01' }
];
t('paid off by a deal already written: owed 0', debt(cleared).totalDebt, 0);
t('and nothing pending', debt(cleared).carriers[0].debtLater, 0);
t('the deal that paid it netted the rest', debt(cleared).byId['pa:d'].net, 600);

console.log('13. a statement balance sets the figure, it does not nudge it');
// Mason's real case: app worked out 737.52, the MoO statement says 829.99.
const stmt = [{ id: 's1', carrier: 'Mutual of Omaha', kind: 'balance',
                amount: 829.99, date: '2026-12-03' }];
t('balance becomes what the statement says', debt(real, stmt).totalDebt, 829.99);
t('the pool agrees', debt(real, stmt).carriers[0].debt, 829.99);
// It must work in both directions from one entry type.
t('a lower statement figure also sets it',
  debt(real, [{ id: 's2', carrier: 'Mutual of Omaha', kind: 'balance',
                amount: 100, date: '2026-12-03' }]).totalDebt, 100);
t('a statement of zero means clear',
  debt(real, [{ id: 's3', carrier: 'Mutual of Omaha', kind: 'balance',
                amount: 0, date: '2026-12-03' }]).totalDebt, 0);

console.log('14. a statement is dated, so it only governs from that date on');
// Set it in October, then let the November and December payments work off it.
const octStmt = [{ id: 's4', carrier: 'Mutual of Omaha', kind: 'balance',
                   amount: 830.02, date: '2026-10-01' }];
t('two later payments come off the stated figure',
  debt(real, octStmt).totalDebt, 737.52);
t('and on the day itself it is the stated figure',
  debt(real, octStmt, '2026-10-01').totalDebt, 830.02);

console.log('15. a statement does not rewrite past commission');
// The months keep what they actually paid -- a reconciliation is not a revision.
const before = debt(real).settled.filter(e => e.type === 'commission' && e.ym === '2026-11');
const after = debt(real, stmt).settled.filter(e => e.type === 'commission' && e.ym === '2026-11');
t('November commission is untouched',
  after.reduce((t2, e) => t2 + e.net, 0), before.reduce((t2, e) => t2 + e.net, 0));
t('a balance entry is not counted as commission',
  debt(real, stmt).settled.filter(e => e.type === 'commission' && e.id === 'adj:s1').length, 0);

console.log('16. a statement on a carrier with no chargeback still shows up');
const fresh = debt([{ id: 'd', carrier: 'Foresters', status: 'Issued', com: 400, issuedDate: '2026-11-01' }],
  [{ id: 's5', carrier: 'Foresters', kind: 'balance', amount: 250, date: '2026-12-01' }]);
t('the pool is listed', fresh.carriers.length, 1);
t('and owes what the statement said', fresh.totalDebt, 250);

console.log('17. a statement settles last on its own day');
// The carrier wrote the figure knowing about that day's payment, so the
// payment must not come off it a second time.
t('the statement figure stands', HubDebt.forDeals(
  [{ id: 'cb', carrier: 'A', status: 'Chargeback', com: 1000, issuedDate: '2026-09-01', cbDate: '2026-10-01' },
   { id: 'p', carrier: 'A', status: 'Issued', com: 300, issuedDate: '2026-11-01' }],
  [{ id: 's', carrier: 'A', kind: 'balance', amount: 500, date: '2026-11-01' }], NOW
).totalDebt, 500);

console.log('18. a deal pays on its own day of the month, not the issue day');
const pd = { id: 'pe', carrier: 'Mutual of Omaha', status: 'Issued', payAs: 'earned',
             comMonthly: 46.28, issuedDate: '2026-06-01', payDay: 7 };
const dates = HubSchedule.payments(pd).map(p => p.date);
t('first payment moves to the 7th', dates[0] === '2026-06-07' ? 1 : 0, 1);
t('and so does every one after', dates[5] === '2026-11-07' ? 1 : 0, 1);
t('still twelve of them', dates.length, 12);
t('blank payDay keeps the old behaviour',
  HubSchedule.payments(Object.assign({}, pd, { payDay: null }))[0].date === '2026-06-01' ? 1 : 0, 1);
t('a nonsense payDay is ignored',
  HubSchedule.payments(Object.assign({}, pd, { payDay: 99 }))[0].date === '2026-06-01' ? 1 : 0, 1);

console.log('19. the 31st in a short month lands on the last day');
const long = HubSchedule.payments({ id: 'x', status: 'Issued', payAs: 'earned',
  comMonthly: 10, issuedDate: '2026-12-31', payDay: 31 }).map(p => p.date);
t('February 2027 clamps to the 28th', long[2] === '2027-02-28' ? 1 : 0, 1);
t('April clamps to the 30th', long[4] === '2027-04-30' ? 1 : 0, 1);

console.log('20. the pay day changes what has been withheld today');
// Mason's real case. Charged back 1 Oct; the policy pays on the 7th.
const onSeventh = [
  { id: 'cb', carrier: 'Mutual of Omaha', status: 'Chargeback', com: 876.27,
    issuedDate: '2026-09-19', cbDate: '2026-10-01' },
  Object.assign({}, pd)
];
t('by 3 Dec, two payments have been withheld (Oct 7, Nov 7)',
  debt(onSeventh).applied, 92.56);
t('so the balance today is higher than the 1st-of-month guess',
  debt(onSeventh).totalDebt, 783.71);
// The statement figure of 829.99 is one payment in -- i.e. dated before Nov 7.
t('one payment in matches the statement',
  debt(onSeventh, [], '2026-11-06').totalDebt, 829.99);

/* ---------------------------------------------------------------------------
   The real one, reconciled against Mutual of Omaha's own statements.

   Carrier figures: the debt first appears on the 27 October statement at its
   full 876.24, so nothing had been withheld by then -- the 7 October payment
   went out before the carrier posted the chargeback. The next statement reads
   829.99, which is one monthly payment (46.25) off it.

   The lesson is in the date: the policy lapsed in early October but the debt
   starts on the 27th, when the carrier posted it. Dating it to the lapse would
   wrongly eat the 7 October payment.
   ------------------------------------------------------------------------- */
console.log('21. the real MoO pool, against the carrier statements');
const moo = [
  { id: 'cb', carrier: 'Mutual of Omaha', status: 'Chargeback', com: 876.27,
    cbAmount: 876.24, cbDate: '2026-10-27', issuedDate: '2026-09-19' },
  { id: 'pe', carrier: 'Mutual of Omaha', status: 'Issued', payAs: 'earned',
    comMonthly: 46.25, issuedDate: '2026-06-01', payDay: 7 }
];
t('27 Oct statement: the full amount, nothing withheld', debt(moo, [], '2026-10-27').totalDebt, 876.24);
t('still full the day before the Nov payment', debt(moo, [], '2026-11-06').totalDebt, 876.24);
t('after Nov 7: matches the current statement', debt(moo, [], '2026-12-03').totalDebt, 829.99);
t('exactly one payment withheld so far', debt(moo, [], '2026-12-03').applied, 46.25);
t('the typed carrier amount wins over the deal commission',
  HubDebt.chargebackAmount(moo[0]), 876.24);
// Dating it to the lapse instead would have eaten the 7 October payment.
t('dating it to the lapse wrongly withholds an extra payment',
  debt([Object.assign({}, moo[0], { cbDate: '2026-10-01' }), moo[1]], [], '2026-12-03').applied, 92.50);

console.log('22. a capped advance releases the rest once it has earned back');
/* Mason's Transamerica case: $10,200 AP at 60%, so a 9-month advance of
   $4,590 that the $2,500 cap cut down. Per Mason: the premium works the
   advance down, and the held-back $2,090 starts being released once the
   premium paid adds up to the advance -- 3 payments of $850 crosses $2,500 --
   then spreads over what is left of the advance period, finishing as the back
   ends begin. */
const capped = { id: 'cap', status: 'Issued', carrier: 'Transamerica',
  monthly: 850, ap: 10200, com: 2500, comBalance: 2090, issuedDate: '2026-10-15' };
const capPays = HubSchedule.payments(capped);
const bal = capPays.filter(p => p.kind === 'balance').sort((a, b) => a.date < b.date ? -1 : 1);
t('nothing is released before the advance is square',
  capPays.filter(p => p.ym === '2026-11').length, 0);
t('the release starts on the third premium', bal[0].date === '2026-12-15' ? 1 : 0, 1);
t('and runs to the last advance month', bal[bal.length - 1].date === '2027-06-15' ? 1 : 0, 1);
t('seven payments, not one lump and not nine', bal.length, 7);
t('evenly split', bal[0].amount, 2090 / 7);
t('adding up to the whole held-back part',
  bal.reduce((n, p) => n + p.amount, 0), 2090);
/* It must be finished before the back ends, never overlapping them. */
const be = capPays.filter(p => p.kind === 'backend').sort((a, b) => a.date < b.date ? -1 : 1);
t('three back ends follow it', be.length, 3);
t('the first one is the month after the last release',
  be[0].date === '2027-07-15' ? 1 : 0, 1);
t('and they are the plain monthly figure', be[0].amount, 510);
/* The cap moves money later; it must never lose any. */
t('the first year still totals the full commission',
  capPays.reduce((n, p) => n + p.amount, 0), 6120);
t('which is what firstYear says too', HubSchedule.firstYear(capped), 6120);
t('the advance itself is still paid at issue',
  capPays.filter(p => p.kind === 'advance')[0].date === '2026-10-15' ? 1 : 0, 1);
/* A cheaper policy earns the advance back more slowly, so the release starts
   later and is squeezed into fewer, bigger payments. */
const slow = HubSchedule.payments(Object.assign({}, capped, { monthly: 500 }))
  .filter(p => p.kind === 'balance').sort((a, b) => a.date < b.date ? -1 : 1);
t('a smaller premium starts the release later', slow[0].date === '2027-02-15' ? 1 : 0, 1);
t('over fewer months', slow.length, 5);
t('each one bigger', slow[0].amount, 2090 / 5);
t('still ending with the advance period', slow[4].date === '2027-06-15' ? 1 : 0, 1);
t('and still the same money', slow.reduce((n, p) => n + p.amount, 0), 2090);
t('an uncapped deal has no balance payment at all',
  HubSchedule.payments({ id: 'u', status: 'Issued', monthly: 100, ap: 1200,
    com: 540, issuedDate: '2026-10-15' }).filter(p => p.kind === 'balance').length, 0);
/* With no premium recorded there is nothing to earn the advance back against,
   so it falls back to the even spread rather than inventing a date. */
const noPrem = HubSchedule.payments(Object.assign({}, capped, { monthly: 0 }));
t('no premium recorded falls back to the even spread',
  noPrem.filter(p => p.kind === 'balance').length, 9);
t('and still totals the same', noPrem.reduce((n, p) => n + p.amount, 0), 6120);
/* A chargeback still stops everything from its date, the release included. */
t('a chargeback before the release keeps the money away',
  HubSchedule.payments(Object.assign({}, capped,
    { status: 'Chargeback', cbDate: '2026-11-20' })).filter(p => p.kind === 'balance').length, 0);
t('a chargeback part way through stops the rest of it',
  HubSchedule.payments(Object.assign({}, capped,
    { status: 'Chargeback', cbDate: '2027-02-01' })).filter(p => p.kind === 'balance').length, 2);

console.log('\n' + (fail ? fail + ' FAILING' : 'all pass'));
process.exit(fail ? 1 : 0);
