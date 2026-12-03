/* The automatic follow-ups switch on the Requirements page.
   Run:  node tests/followups.test.js

   Lifts the real functions out of dashboard.js so the test exercises the
   shipped source rather than a copy of it. */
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
const AUTO_PREF_SRC = SRC.match(/var AUTO_PREF = "[^"]+";/)[0];

let stored = {};
global.window = {};
global.HubPrefs = {
  get: (k, d) => (k in stored ? stored[k] : d),
  set: (k, v) => { if (v === undefined) delete stored[k]; else stored[k] = v; }
};

eval(AUTO_PREF_SRC);
eval(lift('autoOn'));

let fail = 0;
function t(name, got, want) {
  const ok = String(got) === String(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + got + ' want ' + want);
  if (!ok) fail++;
}

console.log('1. on unless you turn it off');
stored = {};
t('a fresh account gets the follow-ups', autoOn(), true);
global.window.HubPrefs = global.HubPrefs;
stored = { autoFollowUps: false };
t('off when switched off', autoOn(), false);
stored = { autoFollowUps: true };
t('on when switched back on', autoOn(), true);

console.log('2. turning it back on clears the preference rather than storing true');
stored = { autoFollowUps: false };
HubPrefs.set('autoFollowUps', undefined);
t('the key is gone', 'autoFollowUps' in stored, false);
t('so it reads as on again', autoOn(), true);

console.log('3. nothing stored but a junk value still behaves');
stored = { autoFollowUps: 'nope' };
t('only an explicit false switches it off', autoOn(), true);
stored = { autoFollowUps: 0 };
t('and zero is not false enough either', autoOn(), true);

console.log('4. with no prefs module at all it stays on');
const keep = global.window.HubPrefs;
global.window.HubPrefs = undefined;
t('never hides the follow-ups because prefs failed to load', autoOn(), true);
global.window.HubPrefs = keep;

console.log('\n' + (fail ? fail + ' FAILING' : 'all pass'));
process.exit(fail ? 1 : 0);
