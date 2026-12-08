/* The comp guide's shape, and the InstaBrain rates added 2026-12-08.
   Run:  node tests/comp-guide.test.js

   No framework -- plain node against the two shipped files.

   The shape checks cover every carrier, not just the new one. A rate array
   one short is invisible by eye and silently shifts every level below the
   gap onto the wrong number, which is a wrong cheque rather than a crash.
   That is the whole reason this file exists. */
const fs = require('fs'), path = require('path');
const __DIR__ = path.join(__dirname, '..');
global.window = global;
(new Function(fs.readFileSync(path.join(__DIR__, 'comp-guide.js'), 'utf8')))();
(new Function(fs.readFileSync(path.join(__DIR__, 'comp-calc.js'), 'utf8')))();

let fail = 0;
function t(name, got, want) {
  const ok = (typeof got === 'number' && typeof want === 'number')
    ? Math.abs(got - want) < 0.01 : got === want;
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + got + ' want ' + want);
  if (!ok) fail++;
}

const N = COMP_LEVELS.length;

console.log('1. every rate array lines up with the levels');
let bad = [];
Object.keys(COMP_CARRIERS).forEach(c => {
  const ps = COMP_CARRIERS[c].products;
  Object.keys(ps).forEach(p => {
    const r = Array.isArray(ps[p]) ? ps[p] : ps[p].r;
    if (!Array.isArray(r) || r.length !== N) bad.push(c + ' / ' + p + ' = ' + (r && r.length));
    r.forEach(v => { if (v !== null && typeof v !== 'number') bad.push(c + ' / ' + p + ' has ' + JSON.stringify(v)); });
  });
});
t('no array the wrong length or holding junk', bad.join('; ') || 'none', 'none');
t('levels are the 17 the file documents', N, 17);

console.log('2. InstaBrain, read off the comp guide image');
/* Spot-checked at the top, the bottom and his own level rather than
   re-listing all six arrays -- a test that restates the data it is testing
   proves only that copy-paste works. The bottom row matters most: the guide
   prints one row for "65-70", so both levels must carry it. */
const ib = COMP_CARRIERS['InstaBrain'].products;
t('FE 50-69 at 145', ib['Final Expense Whole Life - Ages 50-69'][0], 127.5);
t('FE 50-69 at 90',  ib['Final Expense Whole Life - Ages 50-69'][COMP_LEVELS.indexOf(90)], 100);
t('FE 70-79 at 100', ib['Final Expense Whole Life - Ages 70-79'][COMP_LEVELS.indexOf(100)], 80);
t('FE 80+ at 125',   ib['Final Expense Whole Life - Ages 80+'][COMP_LEVELS.indexOf(125)], 77.5);
t('GI 50-69 at 145', ib['Guaranteed Issue GDB Whole Life - Ages 50-69'][0], 72.5);
t('GI 70-79 at 90',  ib['Guaranteed Issue GDB Whole Life - Ages 70-79'][COMP_LEVELS.indexOf(90)], 25);
t('GI 80+ at 145',   ib['Guaranteed Issue GDB Whole Life - Ages 80+'][0], 42.5);
t('GI 80+ bottom row', ib['Guaranteed Issue GDB Whole Life - Ages 80+'][COMP_LEVELS.indexOf(70)], 5);
t('65 repeats the 65-70 row', ib['Guaranteed Issue GDB Whole Life - Ages 80+'][COMP_LEVELS.indexOf(65)], 5);

console.log('3. every InstaBrain column steps by 2.5 per level');
/* The guide is perfectly arithmetic down each column. That is the one check
   the image itself can confirm, so a mistyped digit shows up here. */
let steps = [];
Object.keys(ib).forEach(p => {
  const r = ib[p];
  for (let i = 1; i < COMP_LEVELS.indexOf(70); i++) {
    if (Math.abs((r[i - 1] - r[i]) - 2.5) > 0.001) steps.push(p + ' between ' + COMP_LEVELS[i-1] + ' and ' + COMP_LEVELS[i]);
  }
});
t('no column breaks the pattern', steps.join('; ') || 'none', 'none');

console.log('4. pricing a real deal through the calculator');
/* $1,200 AP final expense on a 68-year-old at level 110: 110% of AP, nine
   twelfths of it advanced. */
const q = CompCalc.quote({ carrier: 'instabrain', product: 'final expense whole life - ages 50-69', level: 110, ap: 1200 });
t('rate found, spelling and case ignored', q.rate, 110);
t('advance = 1200 x 110% x 9/12', q.amount, 990);
t('not treated as a UL', q.isIul, false);

/* A big guaranteed-issue case still meets the $2,500 cap like any other. */
const big = CompCalc.quote({ carrier: 'InstaBrain', product: 'Guaranteed Issue GDB Whole Life - Ages 50-69', level: 145, ap: 9000 });
t('capped at the advance limit', big.amount, 2500);
t('and says what it would have been', Math.round(big.full), 4894);

console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
process.exit(fail ? 1 : 0);
