/* Preference syncing, and specifically what it must never do.
   Run:  node tests/prefs.test.js

   On 2026-12-04 a calendar link created in one browser was deleted minutes
   later by opening the hub in another. Prefs were pushed as a whole object, so
   a device whose copy was behind wrote its copy over the account and every key
   it had never seen went with it. The first test here is that exact sequence. */

let fail = 0;
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
  if (!ok) fail++;
}
const tick = () => new Promise(r => setImmediate(r));
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };

/* A stand-in for the account's row that two "devices" can both reach. */
function makeCloud(initial) {
  const cloud = { data: initial ? JSON.parse(JSON.stringify(initial)) : null, reads: 0, writes: 0, failRead: false };
  cloud.client = {
    from() { return this; },
    select() { return this; },
    eq() { return this; },
    maybeSingle() {
      cloud.reads++;
      if (cloud.failRead) return Promise.resolve({ error: { message: 'relation does not exist' } });
      return Promise.resolve({ data: cloud.data === null ? null : { data: JSON.parse(JSON.stringify(cloud.data)) } });
    },
    upsert(row) {
      cloud.writes++;
      cloud.data = JSON.parse(JSON.stringify(row.data));
      return Promise.resolve({ error: null });
    }
  };
  return cloud;
}

/* A fresh copy of the module with its own localStorage, i.e. its own device. */
function makeDevice(localPrefs, owner) {
  const store = {};
  if (localPrefs) store['agentHub.prefs.v1'] = JSON.stringify(localPrefs);
  if (owner) store['agentHub.prefs.owner.v1'] = owner;
  globalThis.localStorage = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
  delete globalThis.HubPrefs;
  delete require.cache[require.resolve('../hub-prefs.js')];
  require('../hub-prefs.js');
  return globalThis.HubPrefs;
}

(async () => {
  console.log('1. the sequence that lost the calendar link');
  /* The account has a token, created on another device. This browser's copy is
     older and has never seen it. Opening the hub here must not delete it. */
  let cloud = makeCloud({ theme: 'dark', contractLevel: '120', calendarToken: 'SECRET' });
  let laptop = makeDevice({ theme: 'dark', contractLevel: '120' });     // no token
  await laptop.attachCloud(cloud.client, 'u1');
  laptop.set('contractLevel', '125');                                   // any ordinary write
  laptop.flush();
  await settle();
  t('the token the account had is still there', cloud.data.calendarToken, 'SECRET');
  t('and this device\'s own change went through', cloud.data.contractLevel, '125');
  t('nothing else was dropped', Object.keys(cloud.data).sort(), ['calendarToken', 'contractLevel', 'theme']);

  console.log('2. a write before the account has answered');
  /* The window the bug lived in: sb and userId are set the moment attachCloud
     is called, but the read has not come back yet. */
  cloud = makeCloud({ theme: 'dark', calendarToken: 'SECRET' });
  laptop = makeDevice({ theme: 'light' });
  const pending = laptop.attachCloud(cloud.client, 'u1');
  laptop.set('accent', '#ff0000');          // lands mid-flight
  laptop.flush();                           // and tries to push immediately
  await settle();
  t('nothing was written before the read came back', cloud.data.calendarToken, 'SECRET');
  await pending; laptop.flush(); await settle();
  t('the token still survives afterwards', cloud.data.calendarToken, 'SECRET');
  t('and the mid-flight change was not lost', cloud.data.accent, '#ff0000');

  console.log('3. two devices at once');
  cloud = makeCloud({ theme: 'dark' });
  const a = makeDevice({});
  await a.attachCloud(cloud.client, 'u1');
  const aStore = globalThis.localStorage;             // keep A's device alive
  const b = makeDevice({});
  await b.attachCloud(cloud.client, 'u1');
  b.set('calendarToken', 'MADE-ON-PHONE');
  b.flush(); await settle();
  t('the phone writes its token', cloud.data.calendarToken, 'MADE-ON-PHONE');
  globalThis.localStorage = aStore;
  a.set('accent', '#00ff00');                          // A never saw the token
  a.flush(); await settle();
  t('the laptop writing later does not wipe it', cloud.data.calendarToken, 'MADE-ON-PHONE');
  t('and the laptop\'s own change lands', cloud.data.accent, '#00ff00');

  console.log('4. turning something off is still a deletion');
  cloud = makeCloud({ theme: 'dark', calendarToken: 'SECRET' });
  laptop = makeDevice({ theme: 'dark', calendarToken: 'SECRET' });
  await laptop.attachCloud(cloud.client, 'u1');
  laptop.set('calendarToken', undefined);
  laptop.flush(); await settle();
  t('the key is gone from the account, not merged back', 'calendarToken' in cloud.data, false);
  t('and the rest is untouched', cloud.data.theme, 'dark');

  console.log('5. an account with nothing stored yet');
  cloud = makeCloud(null);
  laptop = makeDevice({ theme: 'light', accent: '#123456' });
  await laptop.attachCloud(cloud.client, 'u1');
  laptop.set('contractLevel', '110');
  laptop.flush(); await settle();
  t('this device seeds the row', cloud.data.contractLevel, '110');
  t('carrying what it already had', cloud.data.theme, 'light');

  console.log('6. a read that fails must not become a write');
  cloud = makeCloud({ theme: 'dark', calendarToken: 'SECRET' });
  cloud.failRead = true;
  laptop = makeDevice({ theme: 'light' });
  await laptop.attachCloud(cloud.client, 'u1');
  laptop.set('accent', '#ff0000');
  laptop.flush(); await settle();
  t('nothing was written at all', cloud.writes, 0);
  t('so the account is untouched', cloud.data.calendarToken, 'SECRET');
  t('and the page is told it is not synced', laptop.isSynced(), false);
  t('while still working locally', laptop.get('accent'), '#ff0000');

  console.log('7. no account at all -- signed out, offline');
  laptop = makeDevice({ theme: 'dark' });
  laptop.set('accent', '#abcdef');
  laptop.flush(); await settle();
  t('it still reads back', laptop.get('accent'), '#abcdef');
  t('and nothing throws', true, true);

  console.log('8. a push with nothing of ours to say writes nothing');
  cloud = makeCloud({ theme: 'dark' });
  laptop = makeDevice({ theme: 'dark' });
  await laptop.attachCloud(cloud.client, 'u1');
  const before = cloud.writes;
  laptop.flush(); await settle();
  t('no pointless write', cloud.writes, before);

  console.log('9. a second account on the same browser');
  /* The real one, found on 2026-12-15. localStorage is per-browser, so signing
     into another account inherits the first account's prefs -- token included.
     Both accounts then matched one token and the feed, which refuses to guess
     between two, served 404 to BOTH. */
  cloud = makeCloud(null);                                   // account B, brand new
  laptop = makeDevice({ theme: 'dark', calendarToken: 'A-TOKEN' }, 'userA');
  await laptop.attachCloud(cloud.client, 'userB');
  laptop.set('contractLevel', '80');                          // something ordinary
  laptop.flush(); await settle();
  t('B does not inherit A\'s token', cloud.data && cloud.data.calendarToken, undefined);
  t('and B is not shown it either', laptop.get('calendarToken'), undefined);
  t('ordinary prefs still carry over', cloud.data.theme, 'dark');
  t('and what B set is saved', cloud.data.contractLevel, '80');

  console.log('10. ...even when B already has a token of its own');
  cloud = makeCloud({ calendarToken: 'B-TOKEN' });
  laptop = makeDevice({ theme: 'dark', calendarToken: 'A-TOKEN' }, 'userA');
  await laptop.attachCloud(cloud.client, 'userB');
  laptop.set('accent', '#123456');
  laptop.flush(); await settle();
  t('B keeps its own', cloud.data.calendarToken, 'B-TOKEN');
  t('and that is what B sees', laptop.get('calendarToken'), 'B-TOKEN');

  console.log('11. the same account on the same browser is untouched');
  /* The guard keys off a DIFFERENT owner, so none of this may change. */
  cloud = makeCloud(null);
  laptop = makeDevice({ theme: 'dark', calendarToken: 'MINE' }, 'userA');
  await laptop.attachCloud(cloud.client, 'userA');
  laptop.set('accent', '#abc');
  laptop.flush(); await settle();
  t('an offline-minted token still reaches its own account', cloud.data.calendarToken, 'MINE');

  console.log('12. minting a link on a fresh account still works');
  cloud = makeCloud({ theme: 'dark' });
  laptop = makeDevice({ theme: 'dark' }, 'userB');
  await laptop.attachCloud(cloud.client, 'userB');
  laptop.set('calendarToken', 'NEWLY-MINTED');
  laptop.flush(); await settle();
  t('an explicit set always goes up', cloud.data.calendarToken, 'NEWLY-MINTED');

  console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
  process.exit(fail ? 1 : 0);
})();
