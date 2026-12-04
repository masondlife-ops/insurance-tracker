/* The whole-book CSV.
   Run:  node tests/export-book.test.js

   This file is how an agent takes their book somewhere else, so the failures
   that matter are the quiet ones: a row that splits because of a comma in a
   name, a client silently missing, a deal whose client link was never made
   exporting with empty columns. */
const EB = require('../export-book.js');

let fail = 0;
function t(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
  if (!ok) fail++;
}

/* A real parser, not a split(','), or the test would miss exactly the bug it
   exists to catch. */
function parseCSV(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\r') { /* skip */ }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const col = (rows, name) => rows[0].indexOf(name);
const get = (rows, r, name) => rows[r][col(rows, name)];

const clients = [
  { id: 'c1', name: 'Smith, Jane', dob: '1960-04-02', phone: '+1 555 0100',
    email: 'jane@example.com', address: '1 High St, Apt 2', ssn: '111-22-3333',
    bank: { name: 'Chase', routing: '021000021', account: '12345678' },
    beneficiaries: [{ name: 'John Smith', rel: 'Spouse', pct: 60, type: 'Primary' },
                    { name: 'Amy Smith', rel: 'Daughter', pct: 40, type: 'Contingent' }],
    notes: 'Prefers calls\nafter 6pm', medicalNotes: 'Type 2 diabetes',
    financialNotes: 'Fixed income', createdAt: '2026-03-01' },
  { id: 'c2', name: "O'Brien", phone: '555-0101', beneficiaries: [], createdAt: '2026-05-05' },
  { id: 'c3', name: 'No Deals Yet', phone: '555-0199', ssn: '999-88-7777',
    bank: {}, beneficiaries: [], createdAt: '2026-11-01' }
];
const deals = [
  { id: 'd1', clientId: 'c1', client: 'Smith, Jane', date: '2026-03-02', issuedDate: '2026-03-10',
    status: 'Issued', carrier: 'Americo', policy: 'Eagle Premier', policyNumber: 'AP-1',
    face: 25000, monthly: 84.2, ap: 1010.4, com: 505, lead: 'Facebook', paid: true, reqs: true,
    notes: 'Said "call Tuesday"' },
  { id: 'd2', client: "O'Brien", date: '2026-05-06', status: 'Submitted',       // no clientId
    carrier: 'Foresters', policy: 'PlanRight', ap: 600 },
  { id: 'd3', client: 'Ghost Client', date: '2026-01-04', status: 'Issued',     // no client record
    carrier: 'AHL', policy: 'FE', ap: 450 }
];

const csv = EB.build({ deals, clients });
const rows = parseCSV(csv);

console.log('1. the file opens as one clean table');
t('a byte-order mark, so Excel reads it as UTF-8', csv.charCodeAt(0), 0xFEFF);
/* Record separators must be CRLF. A newline INSIDE a quoted field is valid
   and stays as it is, so the quoted fields come out before checking. */
const between = csv.replace(/"(?:[^"]|"")*"/g, '""');
t('every row ends CRLF', /[^\r]\n/.test(between), false);
t('and the file does too', csv.endsWith('\r\n'), true);
t('a newline inside a quoted note is left alone', /Prefers calls\nafter 6pm/.test(csv), true);
t('one header plus three deals plus the client with none', rows.length, 5);
const width = rows[0].length;
t('every row is the same width', rows.every(r => r.length === width), true);
t('and that width is deals plus clients', width, EB.DEAL_COLS.length + EB.CLIENT_COLS.length);

console.log('2. the whole book, not one month');
t('January, March and May all present',
  [1, 2, 3].map(r => get(rows, r, 'Date written')), ['2026-01-04', '2026-03-02', '2026-05-06']);
t('oldest first', get(rows, 1, 'Client'), 'Ghost Client');

console.log('3. a comma in a name does not split the row');
const jane = rows.find(r => r[col(rows, 'Client')] === 'Smith, Jane');
t('the name survives whole', jane[col(rows, 'Client')], 'Smith, Jane');
t('and the row is still the right width', jane.length, width);
t('a quote inside a note survives', jane[col(rows, 'Policy notes')], 'Said "call Tuesday"');
t('and a line break inside a note', jane[col(rows, 'Client notes')], 'Prefers calls\nafter 6pm');

console.log('4. the client details are on the policy row');
t('phone', jane[col(rows, 'Phone')], '+1 555 0100');
t('date of birth', jane[col(rows, 'Client date of birth')], '1960-04-02');
t('address with its comma', jane[col(rows, 'Address')], '1 High St, Apt 2');
t('ssn', jane[col(rows, 'SSN')], '111-22-3333');
t('bank account', jane[col(rows, 'Bank account')], '12345678');
t('medical notes', jane[col(rows, 'Medical notes')], 'Type 2 diabetes');
t('beneficiaries, readable in one cell', jane[col(rows, 'Beneficiaries')],
  'John Smith (Spouse, Primary, 60%); Amy Smith (Daughter, Contingent, 40%)');

console.log('5. a deal that was never linked still finds its client');
/* d2 has no clientId -- the app falls back to matching on name, and so must
   this, or every deal written before the Clients tab exported blank. */
const ob = rows.find(r => r[col(rows, 'Client')] === "O'Brien");
t('matched by name', ob[col(rows, 'Phone')], '555-0101');

console.log('6. a deal whose client was deleted still exports');
const ghost = rows.find(r => r[col(rows, 'Client')] === 'Ghost Client');
t('the policy is there', ghost[col(rows, 'Carrier')], 'AHL');
t('with the client columns simply empty', ghost[col(rows, 'Phone')], '');

console.log('7. a client with no policy is not lost');
const lonely = rows.find(r => r[col(rows, 'Client')] === 'No Deals Yet');
t('they get a row', !!lonely, true);
t('saying so', lonely[col(rows, 'Status')], 'No policy recorded');
t('carrying their details', lonely[col(rows, 'SSN')], '999-88-7777');
t('and no invented policy', lonely[col(rows, 'Carrier')], '');

console.log('8. nobody appears twice');
const names = rows.slice(1).map(r => r[col(rows, 'Client')]);
t('three deals and one spare client, no duplicates', names.length, 4);
t('the client with two roles is not double-counted',
  names.filter(n => n === 'No Deals Yet').length, 1);

console.log('9. holding back the sensitive columns');
const safe = parseCSV(EB.build({ deals, clients, sensitive: false }));
const janeSafe = safe.find(r => r[col(safe, 'Client')] === 'Smith, Jane');
t('ssn withheld', janeSafe[col(safe, 'SSN')], '[withheld]');
t('bank account withheld', janeSafe[col(safe, 'Bank account')], '[withheld]');
t('but it says so rather than looking empty',
  safe.find(r => r[col(safe, 'Client')] === "O'Brien")[col(safe, 'SSN')], '');
t('everything else is still there', janeSafe[col(safe, 'Phone')], '+1 555 0100');

console.log('10. nothing to export');
const empty = parseCSV(EB.build({ deals: [], clients: [] }));
t('still a header, so the file is not a mystery', empty.length, 1);
t('with the columns named', empty[0][0], 'Date written');

console.log('11. rubbish in the data does not throw');
const messy = EB.build({ deals: [null, { id: 'x' }], clients: [null, { name: 'Nameless' }] });
t('nulls skipped, the rest exported', parseCSV(messy).length, 3);

console.log('12. the filename says what it is and when');
t('dated', EB.filename(new Date(2026, 11, 4)), 'book-of-business-2026-12-04.csv');

console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
process.exit(fail ? 1 : 0);
