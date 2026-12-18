/* carrier-alias.js -- every spelling found across three real books, plus the
   refusals that matter more than the matches. */
global.window = global;
require('../comp-guide.js');
const A = require('../carrier-alias.js');
const C = window.COMP_CARRIERS;

let fail = 0;
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
  if (!ok) fail++;
}

console.log('1. the name already matches');
t('exact', A.canonical('Americo', C), 'Americo');
t('case does not matter', A.canonical('americo', C), 'Americo');
t('nor does padding', A.canonical('  Ethos  ', C), 'Ethos');

console.log('2. normalising gets there');
t('a hyphen', A.canonical('American-Amicable', C), 'American Amicable');
t('a trailing parenthetical', A.canonical('Aetna (FE)', C), 'Aetna');
t('a noise word', A.canonical('Transamerica Insurance', C), 'Transamerica');

console.log('3. the alias table, for what normalising cannot reach');
t('MOO', A.canonical('MOO', C), 'Mutual of Omaha');
t('AMAM', A.canonical('AMAM', C), 'American Amicable');
t('UHL', A.canonical('UHL', C), 'United Home Life');
t('Corebridge Financial', A.canonical('Corebridge Financial', C), 'Corebridge');
t('National Life Group -- the one that duplicated a deal',
  A.canonical('National Life Group', C), 'NLG');
t('and NLG itself still works', A.canonical('NLG', C), 'NLG');

console.log('4. a carrier the guide does not have resolves to NOTHING');
/* This is the point of the file. Guessing here would price a deal off
   another company's table, which is worse than leaving it blank. */
t('American Home Life', A.canonical('American Home Life (AHL)', C), '');
t('AHL', A.canonical('AHL', C), '');
t('Elco Mutual', A.canonical('Elco Mutual', C), '');
t('Banner Life', A.canonical('Banner Life', C), '');
t('Chubb', A.canonical('Chubb', C), '');
t('KCL', A.canonical('KCL', C), '');

console.log('5. nothing in, nothing out');
t('empty', A.canonical('', C), '');
t('null', A.canonical(null, C), '');
t('no guide', A.canonical('Americo', null), '');
t('punctuation only', A.canonical('---', C), '');

console.log('6. every alias points at a carrier the guide really has');
/* An alias to a missing carrier would be a silent lie. */
const keys = Object.keys(C).map(k => k.toLowerCase());
const bad = Object.keys(A.ALIAS).filter(k => keys.indexOf(A.ALIAS[k].toLowerCase()) < 0);
t('no alias points nowhere', bad, []);

console.log('7. resolving is stable');
/* Whatever comes out must itself resolve to the same thing, or two passes
   over the same book would disagree. */
const drift = Object.keys(C).filter(k => A.canonical(A.canonical(k, C), C) !== k);
t('canonical of canonical is canonical', drift, []);

console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
process.exit(fail ? 1 : 0);
