import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {groupFamilyFeeRows,allocateFamilyPayment} from '../src/family-billing.mjs';
const row=(invoice_id,student_id,guardian_id,period,amount,paid,other={})=>({
 invoice_id,student_id,guardian_id,period,amount_pence:amount,paid_pence:paid,
 first_name:student_id,last_name:'Example',student_no:'MATT-2026-0001',
 guardian_name:guardian_id||'No guardian',guardian_email:'parent@example.test',...other
});
test('group family invoices by guardian identity and period, not surname or email',()=>{
 const groups=groupFamilyFeeRows([
  row('a','Mary','parent-1','2026-11',3000,1000),
  row('b','Ali','parent-1','2026-11',3000,2000),
  row('c','Ali','parent-2','2026-11',3000,0),
  row('d','Mary','parent-1','2026-12',3000,0)
 ]);
 assert.equal(groups.length,3);
 const siblings=groups.find(g=>g.guardian_id==='parent-1'&&g.period==='2026-11');
 assert.equal(siblings.lines.length,2);
 assert.equal(siblings.total_pence,6000);
 assert.equal(siblings.paid_pence,3000);
 assert.equal(siblings.balance_pence,3000);
});
test('legacy invoices remain visible as a grouped statement without generating charges',()=>{
 const groups=groupFamilyFeeRows([
  row('x','One','parent-1','2025-10',3000,3000),
  row('y','Two','parent-1','2025-10',3000,0)
 ]);
 assert.equal(groups[0].formal,false);
 assert.equal(groups[0].invoice_number,null);
 assert.equal(groups[0].balance_pence,3000);
});
test('formal family invoice retains its issued reference',()=>{
 const groups=groupFamilyFeeRows([row('x','Child','parent-1','2026-11',3000,0,{
  family_invoice_id:'family-a',family_guardian_id:'parent-1',invoice_number:'MAT-FAM-202611-123'
 })]);
 assert.equal(groups[0].formal,true);
 assert.equal(groups[0].invoice_number,'MAT-FAM-202611-123');
 assert.equal(groups[0].requires_review,false);
});
test('mismatched linked guardian requires review',()=>{
 const groups=groupFamilyFeeRows([row('x','Child','parent-new','2026-11',3000,0,{
  family_invoice_id:'family-old',family_guardian_id:'parent-old',invoice_number:'FAM-OLD'
 })]);
 assert.equal(groups[0].requires_review,true);
 assert.equal(groups[0].formal,false);
});
test('unlinked pupils are not silently grouped under a guessed parent',()=>{
 const groups=groupFamilyFeeRows([row('x','One',null,'2026-11',3000,0),row('y','Two',null,'2026-11',3000,0)]);
 assert.equal(groups.length,2);
 assert.ok(groups.every(g=>g.requires_review));
});
test('family payment allocation draws from oldest outstanding student charges',()=>{
 const lines=[
  {invoice_id:'newer',student_id:'s2',due_date:'2026-12-01',balance_pence:3000},
  {invoice_id:'older',student_id:'s1',due_date:'2026-11-01',balance_pence:3000}
 ];
 assert.deepEqual(allocateFamilyPayment(lines,4500),[
  {invoice_id:'older',student_id:'s1',amount_pence:3000},
  {invoice_id:'newer',student_id:'s2',amount_pence:1500}
 ]);
 assert.equal(lines[0].balance_pence,3000,'Pure allocation does not mutate ledger');
});
test('payment cannot exceed outstanding balance',()=>{
 assert.throws(()=>allocateFamilyPayment([{invoice_id:'x',student_id:'s',balance_pence:500}],600),/exceeds/);
 assert.throws(()=>allocateFamilyPayment([{invoice_id:'x',student_id:'s',balance_pence:500}],0),/valid payment/);
});
test('family invoice UI and secure endpoints are registered',()=>{
 const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const pdf=readFileSync(new URL('../public/family-invoice.js',import.meta.url),'utf8');
 assert.match(app,/fees\/families\/eligible/);
 assert.match(app,/MadrasahFamilyBilling\?\.mount/);
 assert.match(worker,/if\(path==='\/api\/fees\/families\/issue'/);
 assert.match(worker,/if\(path==='\/api\/fees\/families\/payments'/);
 assert.match(worker,/if\(path==='\/api\/fees\/families\/notify'/);
 assert.match(worker,/requireRole\(user,'admin','staff'\)/);
 assert.match(html,/family-billing\.js/);
 assert.match(html,/family-invoice\.js/);
 assert.match(pdf,/new Blob\(parts,\{type:'application\/pdf'\}\)/);
});

test('fees page renders one unified family-and-student invoice section',()=>{
 const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const family=readFileSync(new URL('../public/family-billing.js',import.meta.url),'utf8');
 const feesPage=app.slice(app.indexOf('function feesPage(){'),app.indexOf('const compliancePolicyCategories='));
 assert.match(feesPage,/MadrasahFamilyBilling\?\.html/);
 assert.doesNotMatch(feesPage,/Detailed student invoice ledger/);
 assert.match(family,/Invoices &amp; payments/);
 assert.match(family,/data-family-row/);
 assert.match(family,/data-action="cash-settle"/);
 assert.match(family,/data-action="finance-notify"/);
 assert.match(family,/data-action="modal" data-value="payment"/);
 assert.match(family,/group\.formal/);
});

test('billing month and year filter controls every Fees and Payments overview and family action',()=>{
 const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const family=readFileSync(new URL('../public/family-billing.js',import.meta.url),'utf8');
 const feesPage=app.slice(app.indexOf('function feesPage(){'),app.indexOf('const compliancePolicyCategories='));
 assert.match(app,/feePeriod:schoolToday\(\)\.slice\(0,7\)/);
 assert.match(feesPage,/id="fees-billing-month"/);
 assert.match(feesPage,/id="fees-billing-year"/);
 assert.match(feesPage,/const f=allFees\.filter\(x=>x\.period===period\)/);
 assert.match(feesPage,/const groups=get\('fees\/families'\)\.filter\(g=>g\.period===period\)/);
 assert.match(feesPage,/const paid=f\.reduce\(\(a,x\)=>a\+Number\(x\.paid_pence\|\|0\),0\)/);
 assert.match(feesPage,/MadrasahFamilyBilling\?\.html\(\{groups,selectedPeriod:period/);
 assert.match(app,/groups:get\('fees\/families'\)\.filter\(g=>g\.period===S\.feePeriod\)/);
 assert.match(app,/S\.feePeriod=year\+'-'\+month/);
 assert.match(family,/selectedPeriod=''/);
 assert.match(family,/value="\$\{safe\(selectedPeriod\|\|/);
});

test('admin can reverse recorded payments with mandatory audit and family batch protection',()=>{
 const worker=readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
 assert.match(worker,/if\(path==='\/api\/payments\/reverse'&&method==='POST'\)/);
 assert.match(worker,/async function reverseRecordedPayment/);
 assert.match(worker,/REVERSE RECORDED PAYMENT/);
 assert.match(worker,/reverse_recorded_payment/);
 assert.match(worker,/DELETE FROM family_payment_allocations WHERE batch_id=/);
 assert.match(worker,/DELETE FROM family_payment_batches WHERE id=/);
 assert.match(worker,/Reverse the complete family payment/);
 assert.match(worker,/reason.length<12/);
});
test('cash settles historical student charges in one batch and sends at most one family receipt',()=>{
 const worker=readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
 const family=readFileSync(new URL('../public/family-billing.js',import.meta.url),'utf8');
 assert.match(worker,/if\(path==='\/api\/fees\/families\/historical-cash'&&method==='POST'\)/);
 const fn=worker.slice(worker.indexOf('async function settleHistoricalFamilyCash('),worker.indexOf('async function reassignExistingGuardian('));
 assert.match(fn,/groupFamilyFeeRows\(await familyLedgerRows/);
 assert.match(fn,/await db.batch\(ops\)/);
 assert.match(fn,/familyFinanceEmailHtml\(fresh,'receipt'/);
 assert.doesNotMatch(fn,/financeEmailForInvoice/);
 assert.match(family,/data-family-action="historical-cash"/);
 assert.match(family,/data-family-action="reverse-payment"/);
 assert.match(family,/askReversalReason/);
 assert.match(family,/canCorrect/);
});
test('guardian correction checks identity, prevents formal invoice leakage and keeps an audit trail',()=>{
 const worker=readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
 const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 assert.match(worker,/if\(path==='\/api\/guardians\/reassign'&&method==='POST'\)/);
 assert.match(worker,/async function reassignExistingGuardian/);
 assert.match(worker,/VERIFY AND REASSIGN GUARDIAN/);
 assert.match(worker,/family_invoice_lines fil/);
 assert.match(worker,/legacy_parent_onboarding WHERE status IN/);
 assert.match(worker,/reassign_student_guardian/);
 assert.match(app,/data-action="guardian-reassign"/);
 assert.match(app,/guardian-reassign-form/);
 assert.match(worker,/Use Parents & guardians/);
});

test('family invoice correction is admin-only, audited and recalculates charges without recording a payment',()=>{
 const worker=readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
 const start=worker.indexOf('async function correctFamilyInvoiceCharges(');
 const end=worker.indexOf('async function issueFamilyInvoices(',start);
 assert.ok(start>0&&end>start);
 const correction=worker.slice(start,end);
 assert.match(worker,/if\(path==='\/api\/fees\/families\/correct'&&method==='POST'\)\s*\{\s*requireRole\(user,'admin'\)/);
 assert.match(correction,/CORRECT_FAMILY_INVOICE/);
 assert.match(correction,/reason\.length<12/);
 assert.match(correction,/requested\.length!==group\.lines\.length/);
 assert.match(correction,/current!==line\.amount_pence/);
 assert.match(correction,/newAmount<line\.paid_pence/);
 assert.match(correction,/Number\.isSafeInteger\(newAmount\)/);
 assert.match(correction,/UPDATE fee_invoices SET amount_pence=/);
 assert.match(correction,/correct_family_invoice/);
 assert.match(correction,/await db\.batch\(ops\)/);
 assert.match(correction,/await familyIssuedStatement\(db,invoiceId\)/);
 assert.doesNotMatch(correction,/INSERT INTO payments/);
});
test('one compact inline editor permits per-child changes and optional single family email',()=>{
 const ui=readFileSync(new URL('../public/family-billing.js',import.meta.url),'utf8');
 const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
 const css=readFileSync(new URL('../public/family-billing.css',import.meta.url),'utf8');
 const start=worker.indexOf('async function correctFamilyInvoiceCharges(');
 const end=worker.indexOf('async function issueFamilyInvoices(',start);
 const correction=worker.slice(start,end);
 assert.match(ui,/data-family-action="edit-charges"/);
 assert.match(ui,/family-charge-edit-form/);
 assert.match(ui,/data-original-pence/);
 assert.match(ui,/name="reason"/);
 assert.match(ui,/name="send_email"/);
 assert.match(ui,/\/fees\/families\/correct/);
 assert.match(ui,/state\.canCorrect/);
 assert.match(app,/canCorrect:userCan\('admin'\)/);
 assert.match(correction,/if\(b\.send_email===true\)/);
 assert.match(correction,/await sendFamilyFinanceEmail\(db,env,invoiceId,'issued',actor\)/);
 assert.match(correction,/UPDATE family_invoice_email_queue SET status='sent'/);
 assert.match(css,/\.family-charge-edit-panel\[hidden\]\{display:none!important\}/);
});

test('single current-month billing action includes all enrolled pupils and skips existing charges',()=>{
 const ui=readFileSync(new URL('../public/family-billing.js',import.meta.url),'utf8');
 const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
 assert.match(ui,/Generate this month’s bills/);
 assert.match(ui,/id="family-current-bills-form"/);
 assert.match(ui,/currentPeriod=''/);
 assert.match(ui,/alreadyBilled=new Set\(allFees\.filter\(f=>f\.period===currentPeriod\)/);
 assert.match(ui,/students\.filter\(s=>s\.status==='active'\)/);
 assert.match(ui,/missingGuardian=enrolled\.filter\(s=>!s\.parent_id\)/);
 assert.match(ui,/mode:'all',period:state\.currentPeriod,amount_pence,confirm:'ISSUE_BULK_INVOICES'/);
 assert.match(ui,/count<1/);
 assert.match(ui,/No emails will be sent automatically/);
 assert.match(app,/currentPeriod:schoolToday\(\)\.slice\(0,7\)/);
 assert.match(app,/students:get\('students'\),allFees:get\('fees'\)/);
 assert.match(worker,/if\(path==='\/api\/fees\/bulk' && method==='POST'\)/);
 assert.match(worker,/requireRole\(user,'admin','staff'\)/);
 assert.match(worker,/const roster=await all\(db,"SELECT id FROM students WHERE status='active'/);
 assert.match(worker,/INSERT OR IGNORE INTO fee_invoices/);
 assert.match(worker,/selected:targets\.length,created,skipped:targets\.length-created/);
});

test('fee page has only one set of four financial tiles with accessible record drilldowns',()=>{
 const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const family=readFileSync(new URL('../public/family-billing.js',import.meta.url),'utf8');
 const css=readFileSync(new URL('../public/styles.css',import.meta.url),'utf8');
 const page=app.slice(app.indexOf('function feesPage(){'),app.indexOf('const compliancePolicyCategories='));
 assert.doesNotMatch(family,/class="family-billing-metrics"/);
 assert.match(page,/feeKey:'invoiced'/);
 assert.match(page,/feeKey:'paid'/);
 assert.match(page,/feeKey:'outstanding'/);
 assert.match(page,/feeKey:'overdue'/);
 assert.match(page,/feeMetricDetails\(S\.feeMetric,f,get\('payments'\),get\('students'\),caption,overdue\)/);
 assert.match(app,/data-action="fee-metric"/);
 assert.match(app,/aria-expanded=/);
 assert.match(app,/aria-controls="fees-drilldown"/);
 assert.match(app,/if\(a==='fee-metric'\)/);
 assert.match(app,/S\.feeMetric=''/);
 assert.match(css,/\.fees-drilldown-scroll/);
});
test('fee detail panel includes all current period invoice lines and payment allocations, not only linked families',()=>{
 const app=readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 const detail=app.slice(app.indexOf('function feeMetricDetails('),app.indexOf('function feesPage(){'));
 assert.match(detail,/invoiceById=new Map\(fees\.map/);
 assert.match(detail,/payments\.filter\(p=>invoiceById\.has\(p\.invoice_id\)\)/);
 assert.match(detail,/kind==='invoiced'\?fees:kind==='overdue'\?overdue/);
 assert.match(detail,/Number\(f\.amount_pence\|\|0\)>Number\(f\.paid_pence\|\|0\)/);
 assert.match(detail,/rows\.length/);
 assert.match(detail,/thead/);
 assert.doesNotMatch(detail,/guardian_id===/);
});

test('Edit charges submits every child invoice and displays API failures instead of silently stopping',async()=>{
 const {runInNewContext}=await import('node:vm');
 const ui=readFileSync(new URL('../public/family-billing.js',import.meta.url),'utf8');
 let submitHandler,request,wasNavigated=false,failRequest=false;
 const notices=[];
 const inputs=[
  {dataset:{invoiceId:'inv-1',originalPence:'9000'},value:'30.00',min:'0.00'},
  {dataset:{invoiceId:'inv-2',originalPence:'9000'},value:'30.00',min:'0.00'}
 ];
 const submit={disabled:false,isConnected:true};
 const form={
  dataset:{familyEdit:'0'},
  elements:{reason:{value:'Correcting the original fee amount'},send_email:{checked:false}},
  querySelector:s=>s==='button[type="submit"]'?submit:null,
  querySelectorAll:s=>s==='input[name="corrected_charge"]'?inputs:[],
  matches:s=>s==='.family-charge-edit-form'
 };
 const root={
  addEventListener:(name,callback)=>{if(name==='submit')submitHandler=callback;}
 };
 const document={querySelector:s=>s==='#family-billing'?root:null};
 const window={};
 runInNewContext(ui,{document,window,console,setTimeout,crypto:{randomUUID:()=>String(1)}});
 assert.equal(typeof window.MadrasahFamilyBilling.mount,'function');
 const context={
  groups:[{formal:true,requires_review:false,period:'2026-12',guardian_name:'Example Parent',
   family_invoice_id:'family-1',lines:[{invoice_id:'inv-1'},{invoice_id:'inv-2'}]}],
  canCorrect:true,
  post:async(url,data)=>{if(failRequest)throw Error('Server could not save changes');request={url,data};return {ok:true,amount_pence:6000,balance_pence:6000,notification_status:'not_sent'};},
  confirmDialog:async()=>true,
  toast:(message,bad)=>notices.push({message,bad}),
  navigate:async()=>{wasNavigated=true;}
 };
 window.MadrasahFamilyBilling.mount(context);
 let prevented=false;
 await submitHandler({target:form,preventDefault:()=>{prevented=true;}});
 assert.equal(prevented,true);
 assert.equal(request.url,'/fees/families/correct');
 assert.deepEqual(JSON.parse(JSON.stringify(request.data.charges)),[
  {invoice_id:'inv-1',previous_amount_pence:9000,amount_pence:3000},
  {invoice_id:'inv-2',previous_amount_pence:9000,amount_pence:3000}
 ]);
 assert.equal(request.data.reason,'Correcting the original fee amount');
 assert.equal(wasNavigated,true);
 assert.match(notices.at(-1).message,/Family invoice corrected/);
 assert.equal(submit.disabled,false);
 failRequest=true;
 notices.length=0;wasNavigated=false;
 await submitHandler({target:form,preventDefault:()=>{}});
 assert.equal(wasNavigated,false);
 assert.match(notices.at(-1).message,/Server could not save changes/);
 assert.equal(notices.at(-1).bad,true);
 assert.equal(submit.disabled,false);
});
