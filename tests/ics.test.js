/* The calendar file the feed serves.
   Run:  node tests/ics.test.js

   Worth testing properly: a malformed .ics does not complain, it just quietly
   fails to subscribe, and you find out days later when nothing shows up. */
const FR = require('../followup-rules.js');
const ICS = require('../ics.js');

const B = String.fromCharCode(92);   // a literal backslash, spelled out
let fail = 0;
function t(name, got, want) {
  const ok = String(got) === String(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
  if (!ok) fail++;
}
const NOW = new Date(Date.UTC(2026, 11, 4, 17, 30, 0));   // 4 Dec 2026, 17:30 UTC

console.log('1. the shape every calendar file has to have');
let out = ICS.build({ events: [], now: NOW });
t('begins', out.split('\r\n')[0], 'BEGIN:VCALENDAR');
t('ends', out.trimEnd().split('\r\n').pop(), 'END:VCALENDAR');
t('every line ends CRLF', /[^\r]\n/.test(out), false);
t('a version', out.includes('\r\nVERSION:2.0\r\n'), true);
t('an empty calendar is still valid, not empty', out.includes('BEGIN:VEVENT'), false);
t('and carries the name', out.includes('X-WR-CALNAME:Agent Hub follow-ups'), true);
t('a name of your own wins', ICS.build({ events: [], name: 'My follow-ups', now: NOW }).includes('X-WR-CALNAME:My follow-ups'), true);

console.log('2. one follow-up');
out = ICS.build({ now: NOW, events: [
  { id: 'auto:packet:d1', date: '2026-12-15', type: 'Policy packet', client: 'Jane Smith', note: 'Foresters · PlanRight', auto: true }
] });
const lines = out.split('\r\n');
t('one event', lines.filter(l => l === 'BEGIN:VEVENT').length, 1);
t('as an all-day date, no time', lines.includes('DTSTART;VALUE=DATE:20261215'), true);
t('ending the next day, since the end is exclusive', lines.includes('DTEND;VALUE=DATE:20261216'), true);
t('titled so you know it in a month view', lines.find(l => l.startsWith('SUMMARY:')), 'SUMMARY:Policy packet — Jane Smith');
t('the policy is in the description', out.includes('Foresters · PlanRight'), true);
t('and it says it was automatic', out.includes('Scheduled automatically'), true);
/* ICS folds at 75 octets, so these phrases are split across lines with a
   CRLF and a leading space. Unfold before looking for them. */
const unfold = s => s.replace(/\r\n /g, '');
t('an effective-dated one says so',
  unfold(out).includes("from the policy's effective date"), true);
t('a written-dated one says THAT instead',
  unfold(ICS.build({ now: NOW, events: [{ id: 'w1', date: '2026-12-29', type: 'Policy packet',
                                         client: 'C', auto: true, from: 'written' }] }))
    .includes('from the day the policy was written'), true);
t('it does not make you look busy', lines.includes('TRANSP:TRANSPARENT'), true);
t('stamped with the read time', lines.includes('DTSTAMP:20261204T173000Z'), true);

console.log('3. the uid has to be stable, or every refresh duplicates it');
const a = ICS.build({ now: NOW, events: [{ id: 'auto:packet:d1', date: '2026-12-15', type: 'Policy packet' }] });
const b = ICS.build({ now: new Date(Date.UTC(2027, 0, 1)), events: [{ id: 'auto:packet:d1', date: '2026-12-15', type: 'Policy packet' }] });
const uidOf = s => s.split('\r\n').find(l => l.startsWith('UID:'));
t('same follow-up, same uid a month later', uidOf(a), uidOf(b));
t('it is built from the follow-up id', uidOf(a), 'UID:auto:packet:d1@insuranceportal.pages.dev');
t('a moved date keeps the uid, so it updates rather than doubles',
  uidOf(ICS.build({ now: NOW, events: [{ id: 'auto:packet:d1', date: '2027-03-01', type: 'Policy packet' }] })), uidOf(a));
t('two deals, two uids',
  ICS.build({ now: NOW, events: [
    { id: 'auto:packet:d1', date: '2026-12-15', type: 'P' },
    { id: 'auto:packet:d2', date: '2026-12-15', type: 'P' }] })
    .split('\r\n').filter(l => l.startsWith('UID:')).length, 2);
t('the same one twice is carried once',
  ICS.build({ now: NOW, events: [
    { id: 'auto:packet:d1', date: '2026-12-15', type: 'Mine' },
    { id: 'auto:packet:d1', date: '2026-12-15', type: 'Automatic' }] })
    .split('\r\n').filter(l => l.startsWith('UID:')).length, 1);

console.log('4. what is left out');
t('no date, no entry', ICS.build({ now: NOW, events: [{ id: 'x', type: 'P' }] }).includes('BEGIN:VEVENT'), false);
t('a rubbish date, no entry', ICS.build({ now: NOW, events: [{ id: 'x', date: 'soon', type: 'P' }] }).includes('BEGIN:VEVENT'), false);
t('already done, no entry', ICS.build({ now: NOW, events: [{ id: 'x', date: '2026-12-15', type: 'P', done: true }] }).includes('BEGIN:VEVENT'), false);
t('dismissed, no entry', ICS.build({ now: NOW, events: [{ id: 'x', date: '2026-12-15', type: 'P', dismissed: true }] }).includes('BEGIN:VEVENT'), false);

console.log('5. text that would break the file');
t('a comma is escaped', ICS.esc('Smith, Jane'), 'Smith\\, Jane');
t('a semicolon is escaped', ICS.esc('a;b'), 'a'+B+';b');
t('a backslash first, not last', ICS.esc('a\\b'), 'a\\\\b');
t('a newline becomes \\n', ICS.esc('a\nb'), 'a\\nb');
out = ICS.build({ now: NOW, events: [{ id: 'x', date: '2026-12-15', type: 'Call', client: "O'Brien, Sean; Jr" }] });
t('a comma in a name does not split the title',
  out.split('\r\n').find(l => l.startsWith('SUMMARY:')), "SUMMARY:Call — O'Brien"+B+", Sean"+B+"; Jr");
t('and the file still closes properly', out.trimEnd().endsWith('END:VCALENDAR'), true);

console.log('6. long lines are folded, because a reader may reject a long one');
const long = 'Quarterly review and policy audit for the household including every rider'.repeat(3);
out = ICS.build({ now: NOW, events: [{ id: 'x', date: '2026-12-15', type: long, client: 'Jane' }] });
t('no line is over 75 octets', out.split('\r\n').every(l => Buffer.byteLength(l, 'utf8') <= 75), true);
t('a continuation starts with one space', out.split('\r\n').some(l => l.startsWith(' ')), true);
t('and unfolding puts it back together',
  out.replace(/\r\n /g, '').split('\r\n').find(l => l.startsWith('SUMMARY:')), 'SUMMARY:' + long + ' — Jane');
const accented = 'Renée Ångström'.repeat(12);
out = ICS.build({ now: NOW, events: [{ id: 'x', date: '2026-12-15', type: 'Call', client: accented }] });
t('counted in bytes, so accents cannot push a line over',
  out.split('\r\n').every(l => Buffer.byteLength(l, 'utf8') <= 75), true);
t('and the accents survive the fold',
  out.replace(/\r\n /g, '').includes(accented), true);

console.log('7. a reminder, when one is asked for');
t('none by default', ICS.build({ now: NOW, events: [{ id: 'x', date: '2026-12-15', type: 'P' }] }).includes('BEGIN:VALARM'), false);
out = ICS.build({ now: NOW, alarm: 540, events: [{ id: 'x', date: '2026-12-15', type: 'P' }] });
t('asked for, there is one', out.includes('BEGIN:VALARM'), true);
t('and it closes', out.split('\r\n').filter(l => l === 'END:VALARM').length, 1);

console.log('8. real follow-ups, straight from the rules');
const deals = [
  { id: 'd1', client: 'Jane Smith', carrier: 'Foresters', policy: 'PlanRight', status: 'Issued', issuedDate: '2026-11-01', type: 'Whole Life' },
  { id: 'd2', client: 'Sam Reed', carrier: 'Transamerica', policy: 'FFIUL', status: 'Issued', issuedDate: '2026-11-01', type: 'IUL' },
  { id: 'd3', client: 'Gone', status: 'Cancelled', issuedDate: '2026-11-01', type: 'IUL' }
];
const ev = FR.events({ deals: deals, typeOf: d => d.type || null });
out = ICS.build({ events: ev, now: NOW });
t('three follow-ups off two live deals', ev.length, 3);
t('all three reach the calendar', out.split('\r\n').filter(l => l === 'BEGIN:VEVENT').length, 3);
t('the yearly review is a year out', out.includes('DTSTART;VALUE=DATE:20271101'), true);
t('the packet is 14 days out', out.includes('DTSTART;VALUE=DATE:20261115'), true);
t('the cancelled deal is not in there', out.includes('Gone'), false);
t('events are balanced',
  out.split('\r\n').filter(l => l === 'BEGIN:VEVENT').length,
  out.split('\r\n').filter(l => l === 'END:VEVENT').length);

console.log(fail ? '\n' + fail + ' FAILED' : '\nall passed');
process.exit(fail ? 1 : 0);
