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

console.log('\n' + (fail ? fail + ' FAILING' : 'all pass'));
process.exit(fail ? 1 : 0);
