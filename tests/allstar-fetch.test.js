/* Reading the book out of All Star OS -- the envelope, not the mapping.
   Run:  node tests/allstar-fetch.test.js

   The failures worth catching here are the quiet ones. An unwrap that reads
   past an in-band error returns an empty book, and an empty book is
   indistinguishable from a clean import: no deals created, no flags, nothing
   to look at. A cursor that never terminates burns the function's whole time
   budget and returns a timeout the agent cannot interpret. Neither announces
   itself, so both get a test. */
const F = require('../allstar-fetch.js');

let fail = 0;
function t(name, got, want) {
  const ok = String(got) === String(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
  if (!ok) fail++;
}
function threw(name, fn, match) {
  let msg = null;
  try { fn(); } catch (e) { msg = e.message; }
  const ok = msg !== null && (!match || msg.indexOf(match) >= 0);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + JSON.stringify(msg));
  if (!ok) fail++;
}

/* The real envelope, as their server actually returned it. */
function wrap(payload, extra) {
  const outer = Object.assign({ operationId: 'x', status: 'completed', result: payload }, extra || {});
  return { jsonrpc: '2.0', id: 2, result: { content: [{ type: 'text', text: JSON.stringify(outer) }] } };
}
function rec(id, name) {
  return { id: id, client_name: name, annual_premium: 1000, sale_status: 'sale', selected_quote: {} };
}

console.log('1. the request envelope');
let r = F.rpc('tools/call', { name: 'clients.list' }, 7);
t('is JSON-RPC 2.0', r.jsonrpc, '2.0');
t('carries the id given', r.id, 7);
t('and the method', r.method, 'tools/call');
t('params default to an object, not undefined', JSON.stringify(F.rpc('m', null, 1).params), '{}');

console.log('2. unwrapping a good answer');
const page = F.unwrap(wrap({ items: [rec('a', 'jane smith')], next_cursor: null }));
t('reaches the items', page.items.length, 1);
t('with the record intact', page.items[0].client_name, 'jane smith');
t('and the cursor', page.next_cursor, null);
t('a result with no payload is an object, not a throw', JSON.stringify(F.unwrap(wrap(undefined))), '{}');

console.log('3. every way an answer can be bad');
threw('nothing at all', () => F.unwrap(null), 'empty response');
threw('a JSON-RPC error', () => F.unwrap({ error: { message: 'bad token' } }), 'bad token');
threw('an error with no message still says something', () => F.unwrap({ error: {} }), 'call failed');
threw('no result', () => F.unwrap({ jsonrpc: '2.0', id: 1 }), 'no result');
threw('no content', () => F.unwrap({ result: {} }), 'no content');
threw('empty content', () => F.unwrap({ result: { content: [] } }), 'no content');
threw('content with no text part', () => F.unwrap({ result: { content: [{ type: 'image' }] } }), 'no text part');
threw('text that is not JSON', () => F.unwrap({ result: { content: [{ type: 'text', text: 'nope' }] } }), 'not JSON');

console.log('4. the in-band failures -- the ones that would import an empty book');
threw('isError on the result', () => F.unwrap({ result: { content: [], isError: true } }), 'reported an error');
threw('isError beside a readable payload', () => {
  const b = wrap({ items: [] }); b.result.isError = true; return F.unwrap(b);
}, 'reported an error');
threw('status failed, with their message', () => F.unwrap(wrap({ items: [] }, { status: 'failed', message: 'rate limited' })), 'rate limited');
threw('still running is not an empty book', () => F.unwrap(wrap({ items: [] }, { status: 'running' })), 'still running');
t('completed is the only status that passes', F.unwrap(wrap({ items: [] }, { status: 'completed' })).items.length, 0);

console.log('5. paging through the book');
function server(pages) {
  const calls = [];
  return {
    calls: calls,
    post: function (body) {
      if (body.method === 'initialize') return Promise.resolve({ result: {} });
      calls.push(body.params.arguments);
      const p = pages.shift();
      if (!p) return Promise.reject(new Error('asked for a page that was never offered'));
      return Promise.resolve(wrap(p));
    }
  };
}

const one = server([{ items: [rec('a', 'a'), rec('b', 'b')], next_cursor: null }]);
F.listAll(one.post).then(items => {
  t('a single page comes back whole', items.length, 2);
  t('asks for their maximum page size', one.calls[0].limit, 100);
  t('and sends no cursor on the first call', 'after_id' in one.calls[0], false);

  const three = server([
    { items: [rec('a', 'a')], next_cursor: 'c1' },
    { items: [rec('b', 'b')], next_cursor: 'c2' },
    { items: [rec('c', 'c')], next_cursor: null }
  ]);
  return F.listAll(three.post).then(all => {
    t('three pages are joined in order', all.map(x => x.id).join(','), 'a,b,c');
    t('each page after the first follows the cursor', three.calls[1].after_id, 'c1');
    t('including the last', three.calls[2].after_id, 'c2');
  });
}).then(() => {
  console.log('6. a server that will not stop');
  /* A cursor that repeats forever. Without the guard this never resolves and
     the agent gets a timeout instead of an import. */
  let n = 0;
  const stuck = {
    post: function (body) {
      if (body.method === 'initialize') return Promise.resolve({ result: {} });
      n++;
      return Promise.resolve(wrap({ items: [rec('a' + n, 'x')], next_cursor: 'same' }));
    }
  };
  return F.listAll(stuck.post).then(items => {
    t('a repeated cursor stops the walk', items.length, 2);
    t('after reading the page once more, not forever', n, 2);
  });
}).then(() => {
  /* A page that reports more to come but hands back nothing is the other
     shape of the same bug. */
  const empty = {
    post: function (body) {
      if (body.method === 'initialize') return Promise.resolve({ result: {} });
      return Promise.resolve(wrap({ items: [], next_cursor: 'onward' }));
    }
  };
  return F.listAll(empty.post).then(items => {
    t('an empty page ends it too, cursor or no cursor', items.length, 0);
  });
}).then(() => {
  console.log('7. a failure mid-book is a failure, not a short book');
  const breaks = {
    post: function (body) {
      if (body.method === 'initialize') return Promise.resolve({ result: {} });
      if (!breaks.hit) { breaks.hit = true; return Promise.resolve(wrap({ items: [rec('a', 'a')], next_cursor: 'c1' })); }
      return Promise.resolve(wrap({ items: [] }, { status: 'failed', message: 'gone' }));
    }
  };
  return F.listAll(breaks.post).then(
    () => { console.log('  FAIL a broken second page resolved anyway'); fail++; },
    e => { t('it rejects, so nothing imports', e.message.indexOf('gone') >= 0, true); }
  );
}).then(() => {
  console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
  process.exit(fail ? 1 : 0);
});
