/* All Star OS -> hub mapping, and above all what an import must NOT do.
   Run:  node tests/allstar-map.test.js

   The fixture is the real shape returned by clients.list on 2026-12-16,
   names changed. Jermaine is the case that decided the rule: All Star says
   "sale", the hub says Declined, and an import that trusted All Star would
   have quietly turned a declined deal back into a sale. */

const AS = require('../allstar-map.js');

let fail = 0;
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
  if (!ok) fail++;
}

const rec = (over) => Object.assign({
  id: 'as-1', client_name: 'Ann Lee', annual_premium: 540,
  sale_status: 'sale', date: '2026-12-02', submit_date: '2026-12-02',
  issue_date: '2026-12-16',
  selected_quote: { carrier: 'Americo', policy_type: 'Whole Life' }
}, over);

console.log('1. one record becomes a deal');
let m = AS.mapRecord(rec({
  selected_quote: { carrier: 'Transamerica', policy_type: 'IUL', coverage: '480000', premium: '850' },
  annual_premium: 10200
}));
t('carrier comes out of the quote', m.carrier, 'Transamerica');
t('so does the product', m.type, 'IUL');
t('monthly premium too', m.monthly, 850);
t('and the face amount', m.face, 480000);
t('annual premium is its own field', m.ap, 10200);
t('the id is kept so the next run can match on it', m.allstarId, 'as-1');

console.log('2. three sale states read into five');
t('a sale with an issue date is issued', AS.statusFrom(rec()), 'Issued');
t('a sale without one is still submitted', AS.statusFrom(rec({ issue_date: null })), 'Submitted');
t('missed is declined', AS.statusFrom(rec({ sale_status: 'missed' })), 'Declined');
t('in progress is submitted', AS.statusFrom(rec({ sale_status: 'in_progress' })), 'Submitted');
t('and anything unknown is treated as submitted, not dropped',
  AS.statusFrom(rec({ sale_status: 'something new' })), 'Submitted');

console.log('3. a deal the hub has never seen');
let p = AS.plan({ records: [rec()], deals: [] });
t('is created', p.create.length, 1);
t('nothing to fill', p.fill.length, 0);
t('and nothing to argue about', p.flags.length, 0);

console.log('4. the FIRST import links, it does not duplicate');
/* The book was typed in by hand, so no deal carries an allstarId yet. Matching
   on name and premium is what stops the first run doubling the whole book. */
let deals = [{ id: 'd1', client: 'ANN  LEE', ap: '540', carrier: 'Americo', status: 'Issued' }];
p = AS.plan({ records: [rec()], deals });
t('no duplicate created', p.create.length, 0);
t('it linked instead', p.linked, 1);
t('and wrote the id down for next time', p.fill[0].fields.allstarId, 'as-1');

console.log('5. blanks get filled, values never get overwritten');
deals = [{ id: 'd1', allstarId: 'as-1', client: 'Ann Lee', ap: 540, carrier: '', type: null, status: 'Issued' }];
p = AS.plan({ records: [rec()], deals });
t('the empty carrier is filled', p.fill[0].fields.carrier, 'Americo');
t('and the missing product', p.fill[0].fields.type, 'Whole Life');
t('the premium that already agreed is left alone', 'ap' in p.fill[0].fields, false);
t('nothing was flagged', p.flags.length, 0);

console.log('6. a real disagreement is reported, not applied');
deals = [{ id: 'd1', allstarId: 'as-1', client: 'Ann Lee', ap: 540, status: 'Issued',
           issuedDate: '2027-01-13' }];
p = AS.plan({ records: [rec({ issue_date: '2026-12-16' })], deals });
t('one flag', p.flags.length, 1);
t('on the issue date', p.flags[0].field, 'issuedDate');
t('the hub value is kept', p.flags[0].hub, '2027-01-13');
t('and theirs is shown beside it', p.flags[0].allstar, '2026-12-16');
t('and NOTHING was queued to change the hub value',
  p.fill.length ? ('issuedDate' in p.fill[0].fields) : false, false);

console.log('7. the case that decided the rule');
/* Chargebacks and cancellations are deliberately not kept in All Star, so it
   says "sale" for all of them, forever. Flagging those would bury the real
   conflicts within a month. */
['Declined', 'Cancelled', 'Chargeback'].forEach(function (s) {
  deals = [{ id: 'd1', allstarId: 'as-1', client: 'Ann Lee', ap: 540, status: s }];
  p = AS.plan({ records: [rec()], deals });
  const got = p.fill.length ? p.fill[0].fields : {};
  t(s + ' keeps its status', 'status' in got, false);
  t('and never gains an issue date -- it did not issue', 'issuedDate' in got, false);
  t('nothing is flagged either', p.flags.length, 0);
  t('but the carrier may still be filled in', got.carrier, 'Americo');
});

console.log('8. a status disagreement that IS worth seeing');
deals = [{ id: 'd1', allstarId: 'as-1', client: 'Ann Lee', ap: 540, status: 'Issued' }];
p = AS.plan({ records: [rec({ sale_status: 'missed' })], deals });
t('issued here, missed there, so flag it', p.flags.length, 1);
t('status', p.flags[0].field, 'status');

console.log('8b. the same person, written two ways');
t('a bare first name fits a full one', AS.nameFits('Shelly', 'Shelly Smith'), true);
t('a middle name does not break it',
  AS.nameFits('Franklin Walker Jr', 'Franklin martell walker Jr'), true);
t('two different people never fit', AS.nameFits('Ann Lee', 'Bob Lee'), false);
t('nor do two siblings', AS.nameFits('Sam Lee', 'Sam Carter'), false);
/* Premium alone is not enough: two deals that both fit link NEITHER, because a
   wrong link merges two clients and nobody would notice. */
deals = [{ id: 'd1', client: 'Ann Lee', ap: 540 }, { id: 'd2', client: 'Ann Lee', ap: 540 }];
p = AS.plan({ records: [rec({ client_name: 'Ann Lee' })], deals });
t('an ambiguous match links nothing', p.linked, 0);
t('and is left as a new record for a person to sort out', p.create.length, 1);

console.log('9. the same number written differently is not a conflict');
t('string and number premium', AS.same('540', 540), true);
t('money formatting', AS.same('$1,162.92', 1162.92), true);
t('case and padding in a carrier', AS.same(' americo ', 'Americo'), true);
t('but a real difference still is', AS.same(540, 990), false);

console.log('10. an import never touches what All Star cannot know');
/* Commission is priced by the comp guide from the contract level; carrier
   debt, beneficiaries, SSN and banking are the hub's alone. */
['com', 'comBalance', 'cbAmount', 'beneficiaries', 'ssn', 'bank'].forEach(function (f) {
  t('`' + f + '` is not an importable field', AS.FIELDS.indexOf(f), -1);
});
deals = [{ id: 'd1', allstarId: 'as-1', client: 'Ann Lee', ap: 540, status: 'Issued', com: 123 }];
p = AS.plan({ records: [rec({ annual_premium: 540 })], deals });
t('and a record cannot reach one', p.fill.length ? ('com' in p.fill[0].fields) : false, false);

console.log('11. the five real records against the five real deals');
const real = [
  { id: 'a1', client_name: 'catherine howell', annual_premium: 1162.92, sale_status: 'sale',
    submit_date: '2026-12-11', issue_date: '2026-12-16',
    selected_quote: { carrier: 'Americo', policy_type: 'Whole Life' } },
  { id: 'a2', client_name: 'Shelly', annual_premium: 10200, sale_status: 'sale',
    submit_date: '2026-10-13', issue_date: '2026-10-15',
    selected_quote: { carrier: 'Transamerica', policy_type: 'IUL', coverage: '480000', premium: '850' } },
  { id: 'a3', client_name: 'jermaine cotton', annual_premium: 2400, sale_status: 'sale',
    submit_date: '2026-10-23', issue_date: '2026-10-23',
    selected_quote: { carrier: 'Americo', policy_type: 'Whole Life' } },
  { id: 'a4', client_name: 'Franklin Walker Jr', annual_premium: 540, sale_status: 'sale',
    submit_date: '2026-12-02', issue_date: null,
    selected_quote: { carrier: 'Americo', policy_type: 'Whole Life' } },
  { id: 'a5', client_name: 'Kimberley kelley', annual_premium: 990, sale_status: 'sale',
    submit_date: '2026-12-15', issue_date: null,
    selected_quote: { carrier: 'Ethos', policy_type: 'Whole Life' } }
];
const book = [
  { id: 'h1', client: 'Catherine Howell', ap: 1162.92, carrier: 'Americo', status: 'Issued', issuedDate: '2027-01-13' },
  { id: 'h2', client: 'Shelly Smith',     ap: 10200,   carrier: 'Transamerica', status: 'Issued', issuedDate: '2026-10-15' },
  { id: 'h3', client: 'jermaine cotton',  ap: 2400,    carrier: 'americo', status: 'Declined', issuedDate: '2026-10-23' },
  { id: 'h4', client: 'Franklin martell walker Jr', ap: 540, carrier: 'Americo', status: 'Issued', issuedDate: '2026-12-16' },
  { id: 'h5', client: 'Kimberley Kelley', ap: 990,     carrier: 'Ethos', status: 'Issued', issuedDate: '2026-12-16' }
];
p = AS.plan({ records: real, deals: book });
t('nothing is invented', p.create.map(c => c.client), []);
/* Shelly and Franklin match on name; the other three differ ("Shelly" vs
   "Shelly Smith" matches on nothing but premium, which is why premium is half
   the key). */
t('all five link', p.linked, 5);
t('Jermaine is silent, as agreed',
  p.flags.filter(f => f.client.toLowerCase().includes('jermaine')).length, 0);
t("Catherine's issue date is the real conflict",
  p.flags.filter(f => f.field === 'issuedDate').map(f => [f.hub, f.allstar]),
  [['2027-01-13', '2026-12-16']]);
t('and the two All Star has not issued yet are flagged on status',
  p.flags.filter(f => f.field === 'status').length, 2);

console.log('12. the client name is never news');
/* nameFits links "Shelly" to "Shelly Smith" on purpose. Flagging that same
   difference afterwards contradicts the match that was just made, and buries
   the real disagreements under one row per differently-typed name. */
{
  const deals = [{ id: 'd1', client: 'Shelly Smith', ap: 1200, carrier: 'Americo', status: 'Issued', date: '2026-10-15' }];
  const recs = [{ id: 'r1', client_name: 'Shelly', annual_premium: 1200, sale_status: 'sale',
                  submit_date: '2026-10-15', issue_date: '', selected_quote: { carrier: 'Americo' } }];
  const got = AS.plan({ records: recs, deals: deals });
  t('it still links them', got.linked, 1);
  t('nothing is created', got.create.length, 0);
  t('and the name is not flagged', got.flags.filter(f => f.field === 'client').length, 0);
  t('nor quietly overwritten', 'client' in ((got.fill[0] || {}).fields || {}), false);
  t('client is not a field this can touch at all', AS.FIELDS.indexOf('client'), -1);
}

console.log('13. the product name, whatever All Star ends up calling it');
/* Their quote screen has a product picker ("Choose a product (optional)"),
   but it was unset on every record available when this was written, so the
   key it uses is not known. Accept the plausible spellings rather than ship
   twice; an unknown key leaves the field blank, which is where it was. */
{
  const base = { carrier: 'Americo', policy_type: 'Whole Life' };
  t('unset stays blank', AS.mapRecord({ id: 'a', client_name: 'x', selected_quote: base }).policy, '');
  ['product', 'product_name', 'plan', 'plan_name', 'policy_name'].forEach(k => {
    const q = Object.assign({}, base); q[k] = 'Eagle Select 3';
    t('picked up from ' + k, AS.mapRecord({ id: 'a', client_name: 'x', selected_quote: q }).policy, 'Eagle Select 3');
  });
  const q2 = Object.assign({}, base, { product: '   ' });
  t('whitespace is not a product', AS.mapRecord({ id: 'a', client_name: 'x', selected_quote: q2 }).policy, '');

  /* And it obeys the same rule as every other field: fills a blank, never
     overwrites what the hub already says. */
  const deals = [{ id: 'd1', client: 'Pat Reed', ap: 500, carrier: 'Americo', policy: 'Eagle Premier', status: 'Issued' }];
  const recs = [{ id: 'r1', client_name: 'Pat Reed', annual_premium: 500, sale_status: 'sale',
                  selected_quote: { carrier: 'Americo', product: 'Eagle Select 3' } }];
  const got = AS.plan({ records: recs, deals: deals });
  t('a product the hub already has is not overwritten',
    'policy' in ((got.fill[0] || {}).fields || {}), false);
  t('it is reported instead', got.flags.filter(f => f.field === 'policy').length, 1);
}



/* 14. The two duplicates Danny's first import created, 2026-12-17.
   Each failed a different half of the old rule: David's premium matched to
   the penny and his name did not, Rhonda's name matched exactly and her
   premium was $12 a year out. Both are one real policy. */
(function () {
  var deals = [
    { id: "a", client: "David M Pruitt", carrier: "NLG", ap: 600, date: "2026-11-01" },
    { id: "b", client: "Rhonda Forrest", carrier: "Ethos", ap: 1342.8, date: "2026-10-09" }
  ];

  t("14a a middle initial and a parenthetical note still link",
    AS.findDeal(deals, { allstarId: "x", client: "David Pruitt (Annamarie, grandson)",
                         ap: 600, carrier: "National Life Group", date: "2026-11-05" }),
    deals[0]);

  t("14b a revised premium links when carrier and date agree",
    AS.findDeal(deals, { allstarId: "y", client: "Rhonda Forrest",
                         ap: 1354.8, carrier: "Ethos", date: "2026-10-09" }),
    deals[1]);

  /* The corroboration is load-bearing: same name, near premium, but nothing
     else in common is NOT enough. */
  t("14c a near premium alone does not link",
    AS.findDeal([{ id: "c", client: "Rhonda Forrest", carrier: "Americo", ap: 1342.8,
                   date: "2026-03-02" }],
                { allstarId: "z", client: "Rhonda Forrest", ap: 1354.8,
                  carrier: "Ethos", date: "2026-10-09" }),
    null);

  /* Two people who share a surname must never merge, however close. */
  t("14d a shared surname never merges two people",
    AS.findDeal([{ id: "d", client: "Mark Pritchett", carrier: "Americo", ap: 692.28,
                   date: "2026-10-14" }],
                { allstarId: "w", client: "Shirley Pritchett", ap: 692.28,
                  carrier: "Americo", date: "2026-10-14" }),
    null);

  /* Husband and wife, same carrier, same day, premiums a few dollars apart --
     the case the tolerance could plausibly ruin. Different first names, so
     the name test refuses it before premium is consulted. */
  t("14e spouses on the same day do not merge",
    AS.findDeal([{ id: "e", client: "Ronald Nagdeman", carrier: "Americo", ap: 5619.24,
                   date: "2026-12-02" }],
                { allstarId: "v", client: "Linda K Nagdeman", ap: 5619.24,
                   carrier: "Americo", date: "2026-12-02" }),
    null);
})();


/* 15. The policy number. It rides along in the list payload at no cost, so
   it is mapped even though this agent leaves it empty over there -- the day
   somebody starts filling it in, it arrives without another deploy. */
(function () {
  const withNum = AS.mapRecord(rec({ policy_number: 'ABC-12345' }));
  t('15a the carrier policy number comes across', withNum.policyNumber, 'ABC-12345');
  t('15b absent means blank, not undefined', AS.mapRecord(rec({})).policyNumber, '');
  t('15c and it is a field an import may fill', AS.FIELDS.indexOf('policyNumber') >= 0, true);

  /* Blank-only, like everything else: a number already in the hub stands. */
  const got = AS.plan({
    records: [rec({ id: 'as-9', policy_number: 'FROM-ALLSTAR' })],
    deals: [{ id: 'd9', allstarId: 'as-9', client: 'Ann Lee', ap: 540,
              policyNumber: 'TYPED-BY-HAND' }]
  });
  t('15d a number already in the hub is never overwritten',
    got.fill.some(f => f.fields && 'policyNumber' in f.fields), false);

  const blankHub = AS.plan({
    records: [rec({ id: 'as-10', policy_number: 'FROM-ALLSTAR' })],
    deals: [{ id: 'd10', allstarId: 'as-10', client: 'Ann Lee', ap: 540, policyNumber: '' }]
  });
  t('15e but a blank one is filled',
    blankHub.fill[0].fields.policyNumber, 'FROM-ALLSTAR');
})();

console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
process.exit(fail ? 1 : 0);
