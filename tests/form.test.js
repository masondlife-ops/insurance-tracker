/* Policy-form rules: what AP derives from, and what a deal must have.
   Run:  node tests/form.test.js

   These lift the real function bodies out of clients.js and run them against a
   small DOM stand-in, so the test exercises the shipped source rather than a
   copy of it that can quietly drift. */
const fs = require('fs'), path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'clients.js'), 'utf8');

/* Pull one top-level function out of the file by matching its braces. */
function lift(name) {
  const at = SRC.indexOf('function ' + name + '(');
  if (at < 0) throw new Error('not found in clients.js: ' + name);
  let i = SRC.indexOf('{', at), depth = 0;
  for (let j = i; j < SRC.length; j++) {
    if (SRC[j] === '{') depth++;
    else if (SRC[j] === '}' && --depth === 0) return SRC.slice(at, j + 1);
  }
  throw new Error('unbalanced: ' + name);
}
const CONST = SRC.match(/var ISSUED_STATUSES = \[[^\]]*\];/)[0];

// --- the DOM stand-in -------------------------------------------------------
let els = {}, classes = {};
function el(id, type, value) {
  const e = {
    id, type: type || 'text', value: value == null ? '' : String(value),
    hidden: false, textContent: '',
    focus() { e.focused = true; }, scrollIntoView() {},
    closest() { return { classList: { add() { classes[id] = 1; }, remove() { delete classes[id]; } } }; }
  };
  els[id] = e; return e;
}
global.document = { querySelectorAll: () => [] };
global.$ = id => els[id] || null;
global.num = v => { if (v === '' || v == null) return null; const n = Number(v); return isFinite(n) ? n : null; };
global.money = n => '$' + (Number(n) || 0).toFixed(2);
global.recalcCommission = () => {};

/* A stand-in <select> good enough for the status round-trip: options with
   values, insertBefore, querySelectorAll('option[data-legacy]'), and the real
   rule that setting .value to something with no matching option leaves the
   select on its first option -- which is the whole bug being guarded against. */
function selectEl(id, values) {
  const e = {
    id, type: 'select-one', options: values.map(v => ({ value: v, textContent: v, attrs: {} })),
    _v: values[0],
    get value() { return this._v; },
    set value(v) { this._v = this.options.some(o => o.value === v) ? v : this.options[0].value; },
    // the real DOM sets parentNode on insert; the code relies on that to remove
    insertBefore(node) { node._p = this; this.options.unshift(node); },
    removeChild(node) { this.options = this.options.filter(o => o !== node); },
    querySelectorAll(sel) {
      if (sel !== 'option[data-legacy]') return [];
      return this.options.filter(o => o.attrs && o.attrs['data-legacy']);
    },
    closest() { return { classList: { add() {}, remove() {} } }; },
    focus() {}, scrollIntoView() {}
  };
  els[id] = e; return e;
}
global.document.createElement = () => ({
  attrs: {}, value: '', textContent: '',
  setAttribute(k, v) { this.attrs[k] = v; },
  get parentNode() { return this._p; }
});

eval(CONST);
eval(lift('setStatusValue'));
eval(lift('hasIssued'));
eval(lift('isEarnedPay'));
eval(lift('policyProblems'));
eval(lift('showPolicyProblems'));
eval(lift('syncRequiredMarks'));
eval(lift('syncApFromMonthly'));
global.apAutoFilled = false;

let fail = 0;
function t(name, got, want) {
  const ok = String(got) === String(want);
  console.log((ok ? '  ok   ' : '  FAIL ') + name + '   got ' + got + ' want ' + want);
  if (!ok) fail++;
}
/* A full, valid advanced deal; each case spoils one field. */
function form(over) {
  els = {}; classes = {};
  const f = Object.assign({
    'c-name': 'Jane', 'x-carrier': 'Americo', 'x-type': 'Whole Life',
    'x-monthly': '100', 'x-ap': '1200', 'x-com': '600', 'x-com-monthly': '',
    'x-payday': '', 'x-issued-date': '2026-11-01', 'x-status': 'Issued',
    'x-payas': 'advance'
  }, over || {});
  const numeric = ['x-monthly', 'x-ap', 'x-com', 'x-com-monthly', 'x-payday'];
  Object.keys(f).forEach(k => el(k, numeric.indexOf(k) >= 0 ? 'number' : 'text', f[k]));
  el('formMiss'); el('xIssuedReq'); el('xIssuedOpt'); el('xPayDayReq'); el('xApNote');
  el('xPayDayField');
  return f;
}
const missing = over => { form(over); return policyProblems(true).map(p => p.label).join(','); };

console.log('1. AP is twelve times the monthly premium');
form({ 'x-monthly': '', 'x-ap': '' });
global.apAutoFilled = false;
els['x-monthly'].value = '85.50';
syncApFromMonthly();
t('AP filled from the monthly', els['x-ap'].value, '1026.00');
t('and it says where it came from', els['xApNote'].textContent, 'auto · 12 × $85.50');
els['x-monthly'].value = '100';
syncApFromMonthly();
t('changing the monthly moves AP with it', els['x-ap'].value, '1200.00');

console.log('2. a typed AP is not overwritten');
form({ 'x-monthly': '', 'x-ap': '999' });
global.apAutoFilled = false;          // AP came from the user, not from us
els['x-monthly'].value = '100';
syncApFromMonthly();
t('the typed AP stands', els['x-ap'].value, '999');
t('and no auto note is claimed', els['xApNote'].textContent, '');

console.log('3. a zero or blank monthly fills nothing');
form({ 'x-monthly': '', 'x-ap': '' });
global.apAutoFilled = false;
els['x-monthly'].value = '0';
syncApFromMonthly();
t('AP stays empty', els['x-ap'].value, '');

console.log('4. a complete advanced deal has nothing missing');
t('no complaints', missing({}), '');

console.log('5. each required field is actually required');
t('name', (form({}), policyProblems(false).map(p => p.label).join(',')), 'Name');
t('carrier', missing({ 'x-carrier': '' }), 'Carrier');
t('policy type', missing({ 'x-type': '' }), 'Policy type');
t('monthly premium', missing({ 'x-monthly': '' }), 'Monthly premium');
t('AP', missing({ 'x-ap': '' }), 'AP');
t('commission', missing({ 'x-com': '' }), 'Commission');
t('issued date', missing({ 'x-issued-date': '' }), 'Issued date');
t('several at once, in form order',
  missing({ 'x-carrier': '', 'x-ap': '', 'x-issued-date': '' }), 'Carrier,AP,Issued date');

console.log('6. zero is not an answer for money fields');
t('a zero AP still counts as missing', missing({ 'x-ap': '0' }), 'AP');
t('a zero monthly too', missing({ 'x-monthly': '0' }), 'Monthly premium');

console.log('7. the issued date is only required once it has issued');
/* Approved, Active and Pending were retired from the dropdown 2026-12-03, but
   deals saved under them still open, so the rules still have to hold. */
['Submitted', 'Declined', 'Cancelled', 'Pending', 'Approved'].forEach(st => {
  t(st + ' can be saved without one', missing({ 'x-status': st, 'x-issued-date': '' }), '');
});
['Issued', 'Chargeback', 'Active'].forEach(st => {
  t(st + ' requires one', missing({ 'x-status': st, 'x-issued-date': '' }), 'Issued date');
});

console.log('8. paid as earned wants the monthly commission and the pay day');
t('both missing are named',
  missing({ 'x-payas': 'earned', 'x-com': '', 'x-com-monthly': '', 'x-payday': '' }),
  'Monthly commission,Pays on the');
t('filled in, nothing missing',
  missing({ 'x-payas': 'earned', 'x-com': '', 'x-com-monthly': '46.25', 'x-payday': '7' }), '');
t('an advanced deal does NOT need a pay day',
  missing({ 'x-payas': 'advance', 'x-payday': '' }), '');
t('and does not need a monthly commission',
  missing({ 'x-payas': 'earned', 'x-com': '', 'x-com-monthly': '46.25', 'x-payday': '7' }), '');
t('as-earned ignores the advance commission box',
  missing({ 'x-payas': 'earned', 'x-com': '', 'x-com-monthly': '46.25', 'x-payday': '7' }), '');

console.log('9. the markers follow the form');
form({ 'x-status': 'Submitted', 'x-payas': 'advance' }); syncRequiredMarks();
t('issued-date star hidden before it issues', els['xIssuedReq'].hidden, true);
t('"(optional)" shown instead', els['xIssuedOpt'].hidden, false);
t('pay-day star hidden on an advanced deal', els['xPayDayReq'].hidden, true);
t('and the whole pay-day box is hidden', els['xPayDayField'].hidden, true);
form({ 'x-status': 'Issued', 'x-payas': 'earned' }); syncRequiredMarks();
t('issued-date star shown once it issues', els['xIssuedReq'].hidden, false);
t('"(optional)" hidden', els['xIssuedOpt'].hidden, true);
t('pay-day star shown for as-earned', els['xPayDayReq'].hidden, false);
t('and the box is shown', els['xPayDayField'].hidden, false);

console.log('10. the banner names the gaps and moves the cursor');
form({ 'x-carrier': '', 'x-ap': '' });
const blocked = showPolicyProblems(policyProblems(true));
t('save is blocked', blocked, true);
t('banner is shown', els['formMiss'].hidden, false);
t('and lists them', els['formMiss'].textContent, 'Still needed: Carrier, AP.');
t('the first gap takes focus', els['x-carrier'].focused, true);
t('both fields are flagged', Object.keys(classes).sort().join(','), 'x-ap,x-carrier');
form({});
t('a complete form is not blocked', showPolicyProblems(policyProblems(true)), false);
t('and the banner is hidden', els['formMiss'].hidden, true);

console.log('11. an older deal with a monthly but no AP fills on open');
form({ 'x-monthly': '71', 'x-ap': '' });
global.apAutoFilled = false;
syncApFromMonthly();
t('AP derived so the save is not blocked', els['x-ap'].value, '852.00');
t('nothing missing now', policyProblems(true).map(p => p.label).join(','), '');
// A real AP that is not twelve times the monthly must survive being opened.
form({ 'x-monthly': '100', 'x-ap': '1150' });
global.apAutoFilled = false;
syncApFromMonthly();
t('an annual-pay discount is left alone', els['x-ap'].value, '1150');

console.log('12. a retired status still round-trips');
/* Approved, Active and Pending left the dropdown on 2026-12-03, but 16 deals
   across the agency were already saved under Approved or Pending. Opening one
   must not quietly restatus it. */
const LIVE = ['Submitted', 'Issued', 'Declined', 'Cancelled', 'Chargeback'];
els = {};
let sel = selectEl('x-status', LIVE);
setStatusValue('Pending');
t('the stored status survives being opened', sel.value, 'Pending');
t('it is marked as a leftover', sel.options[0].textContent, 'Pending (retired)');
t('and it is the only one added', sel.options.length, LIVE.length + 1);
// Without the guard this is what used to happen:
sel = selectEl('x-status', LIVE);
sel.value = 'Pending';
t('(for contrast, a plain assignment loses it)', sel.value, 'Submitted');
// Opening a second deal must not carry the first one's leftover along.
sel = selectEl('x-status', LIVE);
setStatusValue('Approved');
setStatusValue('Issued');
t('the leftover is cleared on the next deal', sel.options.length, LIVE.length);
t('and the new status is set', sel.value, 'Issued');
setStatusValue('Pending');
setStatusValue('Approved');
t('one leftover at a time, not a pile', sel.options.length, LIVE.length + 1);
t('and it is the current one', sel.value, 'Approved');
t('a live status adds nothing',
  (setStatusValue('Chargeback'), sel.options.length), LIVE.length);
t('blank falls back to Submitted', (setStatusValue(''), sel.value), 'Submitted');

console.log('\n' + (fail ? fail + ' FAILING' : 'all pass'));
process.exit(fail ? 1 : 0);
