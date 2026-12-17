/* Naming the product from the comp rate All Star reports.
   Run:  node tests/allstar-product.test.js

   The failure that matters is a confident wrong answer. A blank product gets
   noticed and filled in; a wrong one gets trusted, and it decides what the
   deal is worth. So ambiguity must return nothing, and every lookup that
   cannot be certain must fail closed. */
const P = require('../allstar-product.js');

let fail = 0;
function t(name, got, want) {
  const ok = String(got) === String(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
  if (!ok) fail++;
}

const levels = [145, 140, 135, 130, 125, 120, 115, 110, 105, 100, 95, 90, 85, 80, 75, 70, 65];
const carriers = {
  Americo: { products: {
    'HMS 125':          [145,140,135,130,125,120,115,110,105,100,95,90,85,80,75,70,65],
    'Eagle Premier':    [135,135,130,125,120,115,110,105,100,95,90,85,80,75,70,65,60],
    'Instant Decision': [130,125,120,115,110,105,100,95,90,85,80,75,70,65,60,55,50]
  }},
  Ethos: { products: {
    'TruStage Advantage WL - Age 60-80':      [100,100,95,90,85,80,77.5,75,72.5,70,67.5,65,62.5,72.5,60,57.5,55],
    'TruStage Advantage WL - Age 20-59, 80+': [ 60, 58,56,54,52,50, 48,  46, 44, 42, 41,  40,  39.5,39.5,38,37,36],
    'Twin A': [50,50,50,50,50,50,50,50,50,50,50,50,50,44,44,44,44],
    'Twin B': [50,50,50,50,50,50,50,50,50,50,50,50,50,44,44,44,44]
  }}
};
const at80 = (carrier, pct) => P.nameFor({ levels, carriers, level: 80, carrier, pct });

console.log('1. the real cases, the ones that could be checked against the hub');
t('Americo at 75% is Eagle Premier', at80('Americo', 75), 'Eagle Premier');
t('Ethos at 39.5% picks the right age band', at80('Ethos', 39.5), 'TruStage Advantage WL - Age 20-59, 80+');
t('Americo at 80% is HMS 125', at80('Americo', 80), 'HMS 125');
t('Americo at 65% is Instant Decision', at80('Americo', 65), 'Instant Decision');

console.log('2. ambiguity answers nothing -- a wrong product is worse than none');
t('two products on one rate', at80('Ethos', 44), '');
t('and match() shows both, so a caller could say why', P.match({ levels, carriers, level: 80, carrier: 'Ethos', pct: 44 }).length, 2);

console.log('3. a rate the guide does not contain');
/* This is Shelly: All Star priced her Transamerica IUL at 65%, and no
   Transamerica product in the guide pays 65% at level 80. Returning nothing
   is right -- one of the two tables is out of date and neither this code nor
   the agent should find out by way of a silently mispriced deal. */
t('no product at that rate', at80('Americo', 63), '');
t('a carrier the guide has never heard of', at80('Nowhere Mutual', 75), '');

console.log('4. every way the question can be malformed');
t('no level', P.nameFor({ levels, carriers, carrier: 'Americo', pct: 75 }), '');
t('a level not on the scale', P.nameFor({ levels, carriers, level: 77, carrier: 'Americo', pct: 75 }), '');
t('no rate', P.nameFor({ levels, carriers, level: 80, carrier: 'Americo' }), '');
t('a rate that is not a number', P.nameFor({ levels, carriers, level: 80, carrier: 'Americo', pct: 'lots' }), '');
t('no carrier', P.nameFor({ levels, carriers, level: 80, pct: 75 }), '');
t('no tables at all', P.nameFor({ level: 80, carrier: 'Americo', pct: 75 }), '');
t('nothing whatsoever', P.nameFor(), '');

console.log('5. the carrier name as All Star spells it');
t('lower case', at80('americo', 75), 'Eagle Premier');
t('shouting', at80('AMERICO', 75), 'Eagle Premier');
t('padded', at80('  Americo  ', 75), 'Eagle Premier');

console.log('6. the level as a string, which is how prefs store it');
t('"80" works like 80', P.nameFor({ levels, carriers, level: '80', carrier: 'Americo', pct: 75 }), 'Eagle Premier');
t('and the rate as a string', P.nameFor({ levels, carriers, level: 80, carrier: 'Americo', pct: '75' }), 'Eagle Premier');

console.log('7. reading the guide off the page');
const page = { COMP_LEVELS: levels, COMP_CARRIERS: carriers };
t('finds it', P.fromPage(80, 'Americo', 75, page), 'Eagle Premier');
t('no guide loaded is not a crash', P.fromPage(80, 'Americo', 75, {}), '');

console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
process.exit(fail ? 1 : 0);
