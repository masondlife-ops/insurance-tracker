/* Preparing an agency logo.
   Run:  node tests/logo-prep.test.js

   The canvas part needs a browser; what is tested here is everything that
   decides whether a file is accepted and how big it ends up -- the parts that
   would otherwise only be found out by an agency owner with an odd logo. */
const LP = require('../logo-prep.js');

let fail = 0;
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
  if (!ok) fail++;
}
const file = (type, size) => ({ type, size });

console.log('1. scaling to fit the space it is shown in');
t('a tall logo is capped by height', LP.fit(100, 200), { w: 30, h: 60 });
t('a wide one by width', LP.fit(1200, 100), { w: 360, h: 30 });
t('a square one by height', LP.fit(500, 500), { w: 60, h: 60 });
t('one that already fits is left alone', LP.fit(200, 40), { w: 200, h: 40 });
t('a small one is NOT blown up and blurred', LP.fit(32, 32), { w: 32, h: 32 });
t('exactly the box stays exactly the box', LP.fit(360, 60), { w: 360, h: 60 });

console.log('2. aspect ratio survives');
const wide = LP.fit(1000, 250);
t('3000x750 keeps 4:1', Math.round((wide.w / wide.h) * 100) / 100, 4);
const tall = LP.fit(250, 1000);
t('and 1:4 stays 1:4', Math.round((tall.h / tall.w) * 100) / 100, 4);

console.log('3. nonsense dimensions do not produce nonsense');
t('zero width', LP.fit(0, 100), { w: 0, h: 0 });
t('zero height', LP.fit(100, 0), { w: 0, h: 0 });
t('negative', LP.fit(-50, -50), { w: 0, h: 0 });
t('not numbers at all', LP.fit('abc', null), { w: 0, h: 0 });
t('a sliver never rounds away to nothing', LP.fit(4000, 3).h, 1);

console.log('4. what is accepted');
t('png', LP.check(file('image/png', 1000)), null);
t('jpeg', LP.check(file('image/jpeg', 1000)), null);
t('webp', LP.check(file('image/webp', 1000)), null);
t('gif', LP.check(file('image/gif', 1000)), null);
t('svg', LP.check(file('image/svg+xml', 1000)), null);
t('uppercase type still matches', LP.check(file('IMAGE/PNG', 1000)), null);

console.log('5. what is refused, in words somebody can act on');
t('a pdf', /PNG, JPEG/.test(LP.check(file('application/pdf', 1000))), true);
t('a spreadsheet', /PNG, JPEG/.test(LP.check(file('text/csv', 1000))), true);
t('nothing picked', LP.check(null), 'Pick an image file first.');
t('a file with no type at all', /PNG, JPEG/.test(LP.check(file('', 1000))), true);
t('too big says how big', LP.check(file('image/png', 9 * 1024 * 1024)), "That file is 9MB. Pick one under 6MB.");
t('just under the limit is fine', LP.check(file('image/png', LP.MAX_FILE - 1)), null);
t('exactly the limit is fine', LP.check(file('image/png', LP.MAX_FILE)), null);

console.log('6. measuring what it would cost in the database');
/* Checked against Node's own base64 decoder rather than worked out by hand --
   which is how this line got the wrong number the first time. */
const realBytes = b64 => Buffer.from(b64, 'base64').length;
['R0lGODlhAQABAAAAACw=', 'QQ==', 'QUJD', 'QUJDRA==', 'AAAA'].forEach(b64 => {
  t('agrees with a real decoder on ' + b64,
    LP.bytesOf('data:image/png;base64,' + b64), realBytes(b64));
});
t('padding is not counted', LP.bytesOf('data:image/png;base64,QQ=='), 1);
t('no padding', LP.bytesOf('data:image/png;base64,QUJD'), 3);
t('not a data url', LP.bytesOf('https://example.com/logo.png'), 0);
t('empty', LP.bytesOf(''), 0);
t('the cap is small enough to load on every page', LP.MAX_OUT <= 128 * 1024, true);

console.log('7. the box matches what the page actually renders');
/* hub-branding.js draws .brand-logo at height 30px. Preparing at 60 covers a
   retina screen; if that CSS changes, this should too. */
t('twice the rendered height', LP.MAX_H, 60);

console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
process.exit(fail ? 1 : 0);
