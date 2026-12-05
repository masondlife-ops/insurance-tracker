/* Lifts confirmFullPush out of pnl.html by text, so the test runs the real
   source rather than a retyped copy of it. */
const fs = require('fs');
const src = fs.readFileSync('pnl.html', 'utf8');
const start = src.indexOf('function confirmFullPush()');
const end = src.indexOf('\n  function cloudPush(full)');
if (start < 0 || end < 0 || end < start) { console.log('COULD NOT LIFT'); process.exit(1); }
const body = src.slice(start, end);

let fail = 0;
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
}

// Minimal stand-ins for the page's surroundings.
function run(cloudDeals, localDeals, answer) {
  const asked = [];
  var sandbox = {
    CLOUD_TABLE: 'pnl_state',
    cloudUser: { id: 'u1' },
    state: { deals: localDeals.slice() },
    /* `state` is a closure variable in the page but a parameter here, so its
       reassignment can't be observed directly. Watch what the code hands to
       migrate() and whether it re-renders instead. */
    migrate: x => { sandbox._restored = (x && x.deals || []).length; return x; },
    render: () => { sandbox._rendered = true; },
    setSyncPill: () => {},
    localStorage: { setItem: () => {} },
    STORE_KEY: 'k', PENDING_KEY: 'p',
    confirm: msg => { asked.push(msg); return answer; },
    sb: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () =>
      Promise.resolve({ error: null, data: { data: { deals: cloudDeals.slice() } } }) }) }) }) }
  };
  const keys = Object.keys(sandbox);
  const fn = new Function(...keys, body + '; return confirmFullPush();');
  return fn(...keys.map(k => sandbox[k])).then(ok => ({ ok: ok, asked: asked, restored: sandbox._restored || 0, rendered: !!sandbox._rendered }));
}
const d = n => Array.from({length: n}, (_, i) => ({ id: i }));

(async () => {
  console.log('1. the restore that cost Jordan his book');
  let r = await run(d(58), d(1), true);
  t('asks before replacing 58 with 1', r.asked.length, 1);
  t('names what goes', /58/.test(r.asked[0]) && /57 deals would be removed/.test(r.asked[0]), true);
  t('proceeds when approved', r.ok, true);

  console.log('2. declining leaves nothing half done');
  r = await run(d(58), d(1), false);
  t('does not proceed', r.ok, false);
  t('takes the account copy back', r.restored, 58);
  t('and redraws the page', r.rendered, true);

  console.log('3. the cases that must NOT nag');
  r = await run([], d(12), false);
  t('first device seeding an empty account', r.asked.length, 0);
  t('and it proceeds', r.ok, true);
  r = await run(d(12), d(12), false);
  t('same count either side', r.asked.length, 0);
  r = await run(d(12), d(20), false);
  t('an import that only adds', r.asked.length, 0);

  console.log('4. a single deal reads correctly');
  r = await run(d(2), d(1), true);
  t('singular wording', /1 deal would be removed/.test(r.asked[0]), true);

  console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
  process.exit(fail ? 1 : 0);
})();
