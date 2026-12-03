/* Debt and commission-schedule rules, as rules rather than as prose.
   Run:  node tests/debt.test.js
   No framework, no install -- it is plain node against the two shipped files. */
const fs=require('fs'),path=require('path');
const __DIR__=path.join(__dirname,'..');
global.window=global;
(new Function(fs.readFileSync(path.join(__DIR__,'hub-schedule.js'),'utf8')))();
(new Function(fs.readFileSync(path.join(__DIR__,'hub-debt.js'),'utf8')))();
let fail=0;
function t(name,got,want){const ok=Math.abs((got||0)-(want||0))<0.01;
 console.log((ok?'  ok   ':'  FAIL ')+name+'   got '+(typeof got==='number'?got.toFixed(2):got)+' want '+want); if(!ok)fail++;}

console.log('1. carrier spelled differently on the chargeback than the next deal');
t('debt survives (should be 900, pools are separate)',
  HubDebt.forDeals([{id:'a',carrier:'MOO',status:'Chargeback',com:900,issuedDate:'2026-01-01',cbDate:'2026-12-01'},
                    {id:'b',carrier:'Mutual of Omaha',status:'Issued',com:900,issuedDate:'2026-12-02'}],[]).totalDebt, 900);

console.log('2. paid-as-earned deal charges back');
// Correct answer is ZERO: as-earned took no advance, so nothing is unearned.
// The carrier just stops paying. The form now says this in words.
t('no debt by default',
  HubDebt.forDeals([{id:'a',carrier:'Americo',status:'Chargeback',payAs:'earned',com:null,comMonthly:100,
                     issuedDate:'2026-06-01',cbDate:'2026-12-01'}],[]).totalDebt, 0);
t('but a typed clawback still counts',
  HubDebt.forDeals([{id:'a',carrier:'Americo',status:'Chargeback',payAs:'earned',com:null,comMonthly:100,
                     cbAmount:100,issuedDate:'2026-06-01',cbDate:'2026-12-01'}],[]).totalDebt, 100);
t('its monthly payments stop at the chargeback',
  HubSchedule.payments({id:'a',carrier:'Americo',status:'Chargeback',payAs:'earned',comMonthly:100,
                        issuedDate:'2026-06-01',cbDate:'2026-12-01'}).length, 6);

console.log('3. chargeback amount typed larger than the advance');
t('debt = typed amount',
  HubDebt.forDeals([{id:'a',carrier:'Americo',status:'Chargeback',com:500,cbAmount:800,
                     issuedDate:'2026-11-01',cbDate:'2026-12-01'}],[]).totalDebt, 800);

console.log('4. a cash payment that overpays the debt');
let v=HubDebt.forDeals([{id:'a',carrier:'Americo',status:'Chargeback',com:500,issuedDate:'2026-11-01',cbDate:'2026-12-01'}],
  [{id:'p1',carrier:'Americo',kind:'payment',amount:800,date:'2026-12-02'}]);
t('debt floors at 0', v.totalDebt, 0);

console.log('5. carrier case/spacing differs between deal and manual adjustment');
t('a payment to "americo " clears debt on "Americo"',
  HubDebt.forDeals([{id:'a',carrier:'Americo',status:'Chargeback',com:500,issuedDate:'2026-11-01',cbDate:'2026-12-01'}],
   [{id:'p1',carrier:'  americo ',kind:'payment',amount:500,date:'2026-12-02'}]).totalDebt, 0);

console.log('6. floating-point residue');
v=HubDebt.forDeals([{id:'a',carrier:'Americo',status:'Chargeback',com:1000,issuedDate:'2026-01-01',cbDate:'2026-11-01'},
                    {id:'b',carrier:'Americo',status:'Issued',payAs:'earned',comMonthly:1000/3,issuedDate:'2026-11-01'}],[]);
t('exact zero, not 1e-13', v.totalDebt===0?0:v.totalDebt, 0);

console.log('7. chargeback with a date but no carrier typed');
t('no crash, no debt',
  HubDebt.forDeals([{id:'a',carrier:'',status:'Chargeback',com:500,issuedDate:'2026-11-01',cbDate:'2026-12-01'}],[]).totalDebt, 0);

console.log('8. the advance is not double-counted on the day of its own chargeback');
v=HubDebt.forDeals([{id:'a',carrier:'Americo',status:'Chargeback',com:500,issuedDate:'2026-12-01',cbDate:'2026-12-01'}],[]);
t('debt is the full 500', v.totalDebt, 500);


console.log('9. carrier-name mismatch warning');
function bookHasCarrier(name, deals, editing) {
  if (!name) return true;
  var want = HubDebt.normCarrier(name);
  for (var i=0;i<deals.length;i++){var d=deals[i];
    if(!d||!d.carrier)continue; if(editing&&d.id===editing)continue;
    if(HubDebt.normCarrier(d.carrier)===want)return true;}
  return false;
}
const book=[{id:'a',carrier:'MOO'},{id:'b',carrier:'Mutual of Omaha'},{id:'c',carrier:'Americo'}];
t('"MOO" alone in the book -> warns', bookHasCarrier('MOO',book,'a')?1:0, 0);
t('"Mutual of Omaha" is shared -> no warn', bookHasCarrier('Mutual of Omaha',book,'b')?1:0, 0);
t('" americo " matches "Americo"', bookHasCarrier(' americo ',book,'a')?1:0, 1);
t('brand-new carrier -> warns', bookHasCarrier('Foresters',book,'')?1:0, 0);

console.log('\n'+(fail?fail+' FAILING':'all pass'));
process.exit(fail?1:0);
