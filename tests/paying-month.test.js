/* The "Getting paid" card: which deals make up a month's commission.
   Run:  node tests/paying-month.test.js

   No framework -- plain node against the shipped files.

   payingRows is lifted out of pnl.html BY TEXT rather than retyped, so this
   exercises the function the page actually runs. A copy would pass happily
   while the page did something else. */
const fs = require('fs'), path = require('path');
const __DIR__ = path.join(__dirname, '..');
global.window = global;
(new Function(fs.readFileSync(path.join(__DIR__, 'hub-schedule.js'), 'utf8')))();
(new Function(fs.readFileSync(path.join(__DIR__, 'hub-debt.js'), 'utf8')))();

const src = fs.readFileSync(path.join(__DIR__, 'pnl.html'), 'utf8');
const start = src.indexOf('  var PAY_KIND_LABEL = {');
const end = src.indexOf('  function renderPaying()');
if (start < 0 || end < 0 || end <= start) {
  console.error('Could not lift payingRows out of pnl.html -- the anchors moved.');
  process.exit(1);
}
const payingRows = (new Function(src.slice(start, end) + '\n return payingRows;'))();

let fail = 0;
function t(name, got, want) {
  const ok = (typeof got === 'number' && typeof want === 'number')
    ? Math.abs(got - want) < 0.01 : got === want;
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + got + ' want ' + want);
  if (!ok) fail++;
}

/* The same helpers pnl.html uses, so "what the card shows" and "what the hero
   shows" are computed the same way here as on the page. */
const view = deals => HubDebt.forDeals(deals, [], '2027-06-01');
const monthPayments = (ym, v) => v.settled.filter(e => e.type === 'commission' && e.ym === ym);
const byId = deals => { const m = {}; deals.forEach(d => m[d.id] = d); return m; };

console.log('1. the card and the hero can never disagree');
/* This is the property that matters. The card is a breakdown of one number;
   if the rows ever sum to something else, the page contradicts itself. */
const book = [
  { id: 'a', client: 'Ann Diaz',  carrier: 'Foresters', status: 'Issued',
    ap: 1200, com: 900, issuedDate: '2026-09-15' },
  { id: 'b', client: 'Ben Okoro', carrier: 'Americo',   status: 'Issued',
    ap: 2400, com: 1500, issuedDate: '2027-06-03' },
  { id: 'c', client: 'Cara Lin',  carrier: 'Transamerica', status: 'Issued',
    ap: 10200, monthly: 850, com: 2500, comBalance: 2090, issuedDate: '2026-10-15' }
];
['2026-10', '2026-12', '2027-06', '2027-07'].forEach(ym => {
  const v = view(book);
  const pays = monthPayments(ym, v);
  const hero = pays.reduce((s, e) => s + e.net, 0);
  const card = payingRows(pays, byId(book)).reduce((s, r) => s + r.net, 0);
  t('rows sum to the hero figure in ' + ym, card, hero);
});

console.log('2. one row per deal, not per payment');
/* A premium big enough that one payment squares the advance releases the
   held-back part starting in the issue month itself -- so this deal really
   does pay twice in one month. Two rows for one client would read like being
   paid twice over, which is the thing grouping prevents. */
const twice = [{ id: 'z', client: 'Zoe Park', carrier: 'NLG', status: 'Issued',
  ap: 30000, monthly: 2600, com: 2500, comBalance: 1400, issuedDate: '2027-01-10' }];
const vz = view(twice);
const jan = monthPayments('2027-01', vz);
const rowsJan = payingRows(jan, byId(twice));
t('two payments that month', jan.length, 2);
t('but one row', rowsJan.length, 1);
t('Zoe appears once', rowsJan.filter(r => r.who === 'Zoe Park').length, 1);
t('naming both reasons', rowsJan[0].kinds.join(' + '), 'Advance + Cap release');
t('and adding them up', rowsJan[0].net, jan.reduce((s, e) => s + e.net, 0));

console.log('3. what each row says');
const oct = payingRows(monthPayments('2026-10', view(book)), byId(book));
const cara = oct.find(r => r.who === 'Cara Lin');
t('the advance is labelled as one', cara.kinds.join('+'), 'Advance');
t('capped at 2500, not the full figure', cara.net, 2500);
t('carrier comes off the deal', cara.carrier, 'Transamerica');

console.log('4. biggest money first');
const jun = payingRows(monthPayments('2027-06', view(book)), byId(book));
t('sorted descending', jun.every((r, i) => i === 0 || jun[i - 1].net >= r.net), true);

console.log('5. a payment whose deal is gone still shows');
/* The debt module copies the client name onto the payment, which is all that
   is left if the deal was removed. Better a named row than a blank one. */
const orphan = payingRows(
  [{ id: 'x', dealId: 'deleted', carrier: 'NLG', label: 'Dee Vance',
     net: 400, amount: 400, applied: 0, payKind: 'backend' }], {});
t('falls back to the payment label', orphan[0].who, 'Dee Vance');
t('and keeps its carrier', orphan[0].carrier, 'NLG');

console.log('6. money held back by a carrier balance');
const held = payingRows(
  [{ id: 'y', dealId: 'd1', carrier: 'Aetna', label: 'Eve Shaw',
     net: 0, amount: 600, applied: 600, payKind: 'advance' }], {});
t('nets to nothing', held[0].net, 0);
t('but the row knows why', held[0].applied, 600);

console.log('7. the View link needs a deal to point at');
/* The row carries the deal id so the card can link to it on the Clients
   page. A payment whose deal is gone must NOT get a link -- it would open
   an empty policy sheet, which looks like a bug rather than a missing deal. */
const linked = payingRows(monthPayments('2026-10', view(book)), byId(book));
t('a real deal carries its id', (linked.find(r => r.who === 'Cara Lin') || {}).dealId, 'c');
t('an orphaned payment carries none',
  payingRows([{ id: 'x', carrier: 'NLG', label: 'Dee Vance', net: 400, amount: 400,
                applied: 0, payKind: 'backend' }], {})[0].dealId, null);

console.log('8. the page wires the collapse and the link');
/* Lifted logic cannot see the markup, so check the page itself: the pieces
   the card needs in order to collapse and to link out. */
const has = (needle, name) => t(name, src.indexOf(needle) > -1, true);
has('id="payingToggle"', 'a toggle button exists');
has('id="payingWrap" hidden', 'the body starts hidden in the markup');
has('cardCollapse("agentHub.pnl.payingOpen.v1"', 'the toggle is wired at boot');

console.log('9. all three detail cards fold, and the order is right');
['debt', 'coming'].forEach(n => {
  has('id="' + n + 'Wrap" hidden', n + ' starts hidden too');
  has('id="' + n + 'Toggle"', n + ' has a toggle');
});
/* Closed is the default because localStorage holds nothing on a new device
   and cardCollapse only opens on an explicit "1". */
has("localStorage.getItem(key) === \"1\"", 'open only when explicitly stored');
/* "+ Adjust" lives inside the folded body, so it has to unfold first or it
   focuses a field nobody can see. */
has('if (debtFold) debtFold.open();', 'the adjust form unfolds the card');
/* The three headline figures go in as markup now, so the colour classes
   have to survive any rewrite of those lines. */
has('class="amt-in"', 'money coming in is marked up');
has('class="amt-out"', 'money owed is marked up');
has('.hint .amt-in', 'and the classes are styled');

const order = ['payingCard', 'debtCard', 'comingCard'].map(id => src.indexOf('id="' + id + '"'));
t('Getting paid sits above Carrier debt', order[0] < order[1], true);
t('and Carrier debt above Coming up', order[1] < order[2], true);
has("clients.html?deal=", 'rows link to the Clients page');
has('encodeURIComponent(r.dealId)', 'the id is escaped into the URL');

console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
process.exit(fail ? 1 : 0);
