/* Family billing UI. Access is controlled by server endpoints; this only
   presents the already-scoped fee records returned for the signed-in user. */
(()=>{
 'use strict';
 const safe=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','"':'&quot;',"'":'&#39;'}[c]));
 const money=p=>'£'+(Number(p||0)/100).toFixed(2);
 const date=x=>x?new Date(x+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}):'—';
 const month=x=>/^[0-9]{4}-[0-9]{2}$/.test(x)?new Date(x+'-01T12:00:00').toLocaleDateString('en-GB',{month:'long',year:'numeric'}):safe(x);
 let state=null;
 const $=(sel,root=document)=>root.querySelector(sel);
 const $$=(sel,root=document)=>[...root.querySelectorAll(sel)];
 const sum=(groups,key)=>groups.reduce((a,g)=>a+Number(g[key]||0),0);
 function familyCard(group,index,payments,familyPayments,canManage,canCorrect){
  const balance=Number(group.balance_pence||0),paid=Number(group.paid_pence||0);
  const invoiceIds=new Set(group.lines.map(x=>x.invoice_id));
  const history=[...familyPayments.filter(x=>group.formal&&x.family_invoice_id===group.family_invoice_id).map(x=>({...x,first_name:'Family payment',last_name:'',reversalBatchId:x.id})),...payments.filter(x=>invoiceIds.has(x.invoice_id)&&!x.family_batch_id)].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
  const status=!balance?'Paid':paid?'Part paid':'Outstanding';
  // Student invoice actions live inside the family statement, not in a duplicate ledger.
  // Formal family invoices are paid through the consolidated family-payment workflow.
  const lines=group.lines.map(x=>{
   const due=Number(x.balance_pence||0)>0,invoiceId=safe(x.invoice_id);
   const actions=canManage&&!group.formal&&due?
    `<div class="fee-actions"><button type="button" class="btn smol outline" data-action="modal" data-value="payment" data-id="${invoiceId}">Record payment</button>
     <button type="button" class="btn smol primary" data-action="cash-settle" data-id="${invoiceId}">Mark paid (cash)</button>
     <button type="button" class="btn smol white" data-action="finance-notify" data-id="${invoiceId}">Send statement</button></div>`:
    canManage&&group.formal&&due?'<span class="small muted">Use family payment above</span>':
    !due?'<span class="small muted">Paid</span>':'';
   return `<tr><td><strong>${safe(x.student_name)}</strong><small>${safe(x.student_no)}</small></td>
    <td>${money(x.amount_pence)}</td><td>${money(x.paid_pence)}</td>
    <td><strong>${money(x.balance_pence)}</strong></td>
    ${canManage?'<td>'+actions+'</td>':''}</tr>`;
  }).join('');
  return `<details class="family-bill" data-family-row data-family-index="${index}" data-search="${safe([group.guardian_name,group.guardian_email,group.period,group.invoice_number,group.lines.map(x=>x.student_name+' '+x.student_no).join(' ')].join(' ').toLowerCase())}">
   <summary class="family-bill-head">
     <div><strong>${safe(group.guardian_name)}</strong><small>${safe(group.guardian_email||'No linked guardian address')} · ${safe(month(group.period))} · ${group.lines.length} student${group.lines.length===1?'':'s'}</small></div>
     <div class="family-bill-total"><strong>${money(balance)}</strong><span class="family-bill-status ${balance?'outstanding':'paid'}">${status}</span></div>
   </summary>
   <div class="family-bill-body">
     <p class="family-bill-ref">${group.formal?'Family invoice '+safe(group.invoice_number):'Historical family statement (student invoices retained)'}
      ${group.requires_review?'<span class="family-review">Guardian review required</span>':''}</p>
     <div class="table-scroll"><table class="table"><thead><tr><th>Student</th><th>Charge</th><th>Paid</th><th>Outstanding</th>${canManage?'<th>Actions</th>':''}</tr></thead><tbody>${lines}</tbody></table></div>
     <div class="family-bill-foot"><span>Family charges <b>${money(group.total_pence)}</b></span><span>Paid <b>${money(group.paid_pence)}</b></span><span>Balance <b>${money(group.balance_pence)}</b></span><span>Due ${date(group.due_date)}</span></div>
     <div class="family-bill-actions">
       <button type="button" class="btn smol outline" data-family-action="pdf" data-index="${index}">Download PDF</button>
       ${canCorrect&&group.formal&&!group.requires_review?'<button type="button" class="btn smol white" data-family-action="edit-charges" data-index="'+index+'">Edit charges</button>':''}
       ${canManage&&group.formal&&!group.requires_review&&balance?`<button type="button" class="btn smol primary" data-family-action="pay" data-index="${index}">Record family payment</button>
        <button type="button" class="btn smol white" data-family-action="cash-settle" data-index="${index}">Mark fully paid (cash)</button>
        <button type="button" class="btn smol white" data-family-action="remind" data-index="${index}">Email family statement</button>`:''}
       ${canCorrect&&!group.formal&&balance&&!group.requires_review&&group.guardian_id?
      '<button type="button" class="btn smol primary" data-family-action="historical-cash" data-index="'+index+'">Mark all children paid (cash)</button>':''}
     ${canManage&&!group.formal?'<span class="small muted">Historical student invoices are retained. A family cash settlement records separate student ledger entries but sends only one consolidated receipt.</span>':''}
     </div>
     ${canCorrect&&group.formal&&!group.requires_review?`<div class="family-charge-edit-panel" data-family-edit-panel="${index}" hidden>
       <form class="family-charge-edit-form" data-family-edit="${index}">
        <h4>Correct family invoice charges</h4>
        <p class="small muted">Edit each child's fee. Payments already recorded are preserved. The family balance updates automatically.</p>
        <div class="table-scroll"><table class="table"><thead><tr><th>Student</th><th>Already paid</th><th>Correct charge (£)</th></tr></thead><tbody>
        ${group.lines.map(line=>`<tr><td><strong>${safe(line.student_name)}</strong><small>${safe(line.student_no)}</small></td>
         <td>${money(line.paid_pence)}</td><td><input type="number" data-invoice-id="${safe(line.invoice_id)}" data-original-pence="${Number(line.amount_pence)}"
           name="corrected_charge" min="${(Number(line.paid_pence)/100).toFixed(2)}" max="100000.00" step="0.01"
           value="${(Number(line.amount_pence)/100).toFixed(2)}" required aria-label="Correct charge for ${safe(line.student_name)}"></td></tr>`).join('')}
        </tbody></table></div>
        <div class="field"><label>Reason for correction</label><textarea name="reason" rows="2" maxlength="350" minlength="12" required
          placeholder="e.g. Invoice was generated for three months instead of one"></textarea></div>
        <label class="family-charge-email"><input type="checkbox" name="send_email"> Email one revised family invoice to the guardian</label>
        <div class="fee-actions"><button class="btn smol primary" type="submit">Save corrected charges</button>
         <button class="btn smol white" type="button" data-family-action="edit-charges" data-index="${index}">Cancel</button></div>
       </form>
      </div>`:''}
     <div class="family-pay-panel" data-family-pay-panel="${index}" hidden>
       <form class="family-payment-form" data-family-payment="${index}">
       <div class="form-grid">
        <div class="field"><label>Amount received (£)</label><input name="amount" required type="number" step="0.01" min="0.01" max="${(balance/100).toFixed(2)}" value="${(balance/100).toFixed(2)}"></div>
        <div class="field"><label>Payment method</label><select name="method"><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="card_external">Card (externally processed)</option><option value="other">Other</option></select></div>
        <div class="field wide"><label>Receipt / transaction reference</label><input name="reference" maxlength="120" placeholder="Optional payment reference"></div>
       </div>
       <p class="small muted">The payment is allocated to this family's oldest unpaid student charges first. It will not exceed the combined outstanding amount.</p>
       <button class="btn primary" type="submit">Confirm family payment</button>
       </form>
     </div>
     ${history.length?`<details class="family-pay-history"><summary>Payment history (${history.length} entries)</summary><div class="table-scroll"><table class="table"><thead><tr><th>Date</th><th>Student</th><th>Method</th><th>Amount</th>${canCorrect?'<th>Correction</th>':''}</tr></thead><tbody>${history.map(x=>`<tr><td>${date(String(x.created_at||'').slice(0,10))}</td><td>${safe(x.first_name)} ${safe(x.last_name)}</td><td>${safe(x.method)}</td><td>${money(x.amount_pence)}</td>${canCorrect?'<td><button type="button" class="btn smol outline" data-family-action="reverse-payment" data-index="'+index+'" data-payment-id="'+safe(x.reversalBatchId?'':x.id)+'" data-batch-id="'+safe(x.reversalBatchId||'')+'">Reverse</button></td>':''}</tr>`).join('')}</tbody></table></div></details>`:''}
   </div>
  </details>`;
 }
 async function askReversalReason(){
  return new Promise(resolve=>{
   const dialog=document.createElement('dialog');
   dialog.setAttribute('aria-label','Correct a recorded payment');
   dialog.style.cssText='border:1px solid #ccd6e5;border-radius:12px;padding:24px;max-width:480px;width:calc(100% - 36px);color:#213a61;background:white;box-shadow:0 20px 70px #07152d40';
   dialog.innerHTML='<form method="dialog"><h3 style="margin:0 0 12px">Payment correction reason</h3><p style="margin-bottom:12px">Describe why this payment was wrongly recorded. The reason and original payment details will be kept in the audit log.</p><textarea name="reason" required minlength="12" maxlength="350" rows="4" style="width:100%;border:1px solid #bbc8d7;border-radius:8px;padding:10px;box-sizing:border-box"></textarea><div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px"><button value="cancel" class="btn white" type="submit" formnovalidate>Cancel</button><button value="save" class="btn primary" type="submit">Continue</button></div></form>';
   document.body.append(dialog);
   dialog.addEventListener('close',()=>{const result=dialog.returnValue==='save'?dialog.querySelector('textarea').value.trim():null;dialog.remove();resolve(result);},{once:true});
   dialog.showModal();dialog.querySelector('textarea').focus();
  });
 }
 function html({groups=[],eligible=[],payments=[],familyPayments=[],queue=[],canManage=false,canCorrect=false,selectedPeriod='',currentPeriod='',students=[],allFees=[]}){
  const enrolled=students.filter(s=>s.status==='active');
  const alreadyBilled=new Set(allFees.filter(f=>f.period===currentPeriod).map(f=>f.student_id));
  const missingGuardian=enrolled.filter(s=>!s.parent_id).length;
  const unbilled=enrolled.filter(s=>!alreadyBilled.has(s.id)).length;
  const displayMonth=month(currentPeriod);
  const queued=queue.reduce((n,x)=>['pending','failed'].includes(x.status)?n+Number(x.total||0):n,0);
  const sorted=[...groups].sort((a,b)=>String(b.period).localeCompare(String(a.period))||String(a.guardian_name).localeCompare(String(b.guardian_name)));
  const verified=eligible.filter(x=>x.eligible);
  const oneOptions=verified.map(g=>`<option value="${safe(g.guardian_id)}">${safe(g.guardian_name)} · ${g.children.length} child${g.children.length===1?'':'ren'}</option>`).join('');
  const choices=verified.map(g=>`<label class="family-choice"><input type="checkbox" name="guardian_ids" value="${safe(g.guardian_id)}"><span><strong>${safe(g.guardian_name)}</strong><small>${safe(g.children.map(c=>c.name).join(', '))}</small></span></label>`).join('');
  const selected=verified[0]||null;
  const perChild=selected?selected.children.map(c=>`<label class="family-child-price"><span>${safe(c.name)}<small>${safe(c.student_no)}</small></span><input name="student_fee" data-student-id="${safe(c.id)}" type="number" min="0" max="100000" step="0.01" value="30.00" aria-label="Fee for ${safe(c.name)}"></label>`).join(''):'';
  return `<section class="surface family-billing" id="family-billing">
   <div class="surface-head"><div><h3>Invoices &amp; payments</h3><p class="small muted" style="margin-top:6px">Invoices for the selected month, grouped by guardian. Expand a family to record payments, mark cash received, or download a statement.</p></div>
    ${canManage?`<div class="family-billing-header-actions">${canCorrect?'<button class="btn primary" type="button" data-family-action="generate-current">Generate this month’s bills</button>':''}<button class="btn white" type="button" data-family-action="toggle-issue">Family invoice options</button></div>`:''}
   </div>
   ${canCorrect?`<div class="family-current-bills-panel" id="family-current-bills-panel" hidden>
    <form id="family-current-bills-form">
     <h4>Generate bills for ${safe(displayMonth)}</h4>
     <p class="small muted">All active pupils are included, even if a guardian is not yet linked. Existing bills for this month will be kept unchanged. No emails will be sent automatically.</p>
     <div class="family-current-bills-preview">
      <span><strong>${enrolled.length}</strong> active pupils</span>
      <span><strong>${unbilled}</strong> still to bill</span>
      <span><strong>${alreadyBilled.size}</strong> already billed</span>
      <span><strong>${missingGuardian}</strong> without linked guardian</span>
     </div>
     <div class="form-grid">
      <div class="field"><label for="family-current-month-fee">Fee per pupil (£)</label>
       <input id="family-current-month-fee" name="amount" type="number" value="30.00" min="0.01" max="100000" step="0.01" required></div>
     </div>
     <p class="small muted">Review any individual discounts separately using Edit charges. An unlinked pupil’s bill remains in the school ledger until their guardian is verified.</p>
     <div class="fee-actions"><button type="submit" class="btn primary" ${unbilled?'':'disabled'}>Generate ${unbilled} outstanding bill${unbilled===1?'':'s'}</button>
      <button type="button" class="btn white" data-family-action="generate-current">Cancel</button></div>
    </form>
   </div>`:''}

   ${canManage?`<div class="family-billing-actions"><button class="btn smol white" type="button" data-family-action="send">Send pending family invoice emails${queued?' ('+queued+')':''}</button><span class="small muted">${verified.length} verified billing families available · Unverified and unlinked guardians need review</span></div>
    <div class="family-issue-panel" id="family-issue-panel" hidden>
     <h3>Issue monthly family invoices</h3><p class="small muted">Existing invoices for the selected month are reused. A family receives one consolidated email once issued. New families must have an activated guardian account.</p>
     ${verified.length?`<form id="family-issue-form"><div class="form-grid">
       <div class="field"><label>Who to invoice</label><select name="mode"><option value="one">One family</option><option value="selected">Selected families</option><option value="all">All verified families</option></select></div>
       <div class="field"><label>Billing month</label><input name="period" type="month" required value="${safe(selectedPeriod||new Date().toLocaleDateString('en-CA',{timeZone:'Europe/London'}).slice(0,7))}"></div>
       <div class="field"><label>Default amount per child (£)</label><input name="amount" type="number" min="0.01" step="0.01" value="30.00" required></div>
       <div class="field"><label>Payment due</label><input name="due_date" type="date" required value="${new Date(Date.now()+14*86400000).toISOString().slice(0,10)}"></div>
       <div class="field wide" data-family-mode="one"><label>Billing guardian</label><select name="guardian_id">${oneOptions}</select></div>
       <div class="field wide" data-family-mode="selected" hidden><label>Choose families</label><div class="family-choice-list">${choices}</div></div>
       <div class="field wide" data-family-mode="all" hidden><div class="notice">All ${verified.length} verified families will be considered. Existing student charges for the month will not be duplicated.</div></div>
       <div class="field wide" data-family-mode="one"><label>Adjust individual student fees (optional)</label><div id="family-child-fees">${perChild}</div></div>
      </div><div class="family-form-actions"><button class="btn primary" type="submit">Issue family invoices</button></div></form>`:'<p class="muted">No activated, linked guardian accounts are available for family billing.</p>'}
    </div>`:''}
   ${sorted.length?`<div class="family-filter"><input id="family-billing-search" type="search" autocomplete="off" placeholder="Search guardian, student, registration or invoice" aria-label="Search family fee statements"><span id="family-billing-count">${sorted.length} families shown</span></div>
     <div class="family-bill-list">${sorted.map((g,i)=>familyCard(g,i,payments,familyPayments,canManage,canCorrect)).join('')}</div>`:'<p class="muted" style="padding:20px 0">No invoices for the selected billing month. Choose a different month or year to view other charges.</p>'}
   </section>`;
 }
 function updateMode(root){
  const form=$('#family-issue-form',root);if(!form)return;
  const mode=form.elements.mode.value;
  for(const el of $$('[data-family-mode]',form))el.hidden=el.dataset.familyMode!==mode;
  updateChildren(root);
 }
 function updateChildren(root){
  const form=$('#family-issue-form',root);if(!form||form.elements.mode.value!=='one')return;
  const parent=state.eligible.find(x=>x.guardian_id===form.elements.guardian_id.value);
  const base=Number(form.elements.amount.value||30).toFixed(2);
  const box=$('#family-child-fees',root);
  box.innerHTML=(parent?.children||[]).map(c=>`<label class="family-child-price"><span>${safe(c.name)}<small>${safe(c.student_no)}</small></span>
   <input name="student_fee" data-student-id="${safe(c.id)}" type="number" min="0" max="100000" step="0.01" value="${base}" aria-label="Fee for ${safe(c.name)}"></label>`).join('');
 }
 async function mount(context){
  const root=$('#family-billing');if(!root)return;
  state={...context,groups:[...context.groups].sort((a,b)=>String(b.period).localeCompare(String(a.period))||String(a.guardian_name).localeCompare(String(b.guardian_name))),root};
  root.addEventListener('change',e=>{
   if(e.target.name==='mode'||e.target.name==='guardian_id')updateMode(root);
   if(e.target.name==='amount'&&e.target.closest('#family-issue-form'))updateChildren(root);
  });
  root.addEventListener('input',e=>{
   if(e.target.id!=='family-billing-search')return;
   const query=e.target.value.trim().toLocaleLowerCase();let visible=0;
   for(const row of $$('[data-family-row]',root)){
    const found=(row.dataset.search||'').includes(query);
    row.hidden=!found;if(found)visible++;
   }
   const count=$('#family-billing-count',root);if(count)count.textContent=visible+' of '+state.groups.length+' families shown';
  });
  root.addEventListener('click',async e=>{
   const button=e.target.closest('[data-family-action]');if(!button)return;
   const action=button.dataset.familyAction;
   const group=state.groups[Number(button.dataset.index)];
   try{
    if(action==='toggle-issue'){const panel=$('#family-issue-panel',root);panel.hidden=!panel.hidden;return;}
    if(action==='generate-current'){
     if(!state.canCorrect)return;
     const panel=$('#family-current-bills-panel',root);
     if(panel){panel.hidden=!panel.hidden;if(!panel.hidden)$('#family-current-month-fee',panel)?.focus();}
     return;
    }
    if(action==='pdf'){await window.MadrasahFamilyInvoicePdf.download(group);return;}
    if(action==='edit-charges'){
     if(!state.canCorrect||!group?.formal||group.requires_review)return;
     const panel=$('[data-family-edit-panel="'+button.dataset.index+'"]',root);
     if(panel){panel.hidden=!panel.hidden;if(!panel.hidden)panel.querySelector('input[name="corrected_charge"]')?.focus();}
     return;
    }
    if(action==='historical-cash'){
     if(!group?.guardian_id||group.formal||group.requires_review||!group.balance_pence)return;
     const yes=await state.confirmDialog({title:'Settle all children in cash?',message:'Confirm receipt of '+money(group.balance_pence)+' for '+group.guardian_name+' ('+month(group.period)+')?',details:'This will settle the outstanding charges for all children in this family statement. One consolidated receipt email will be attempted; no individual student receipt emails will be sent.',actionLabel:'Confirm family cash received',tone:'warning'});
     if(!yes)return;
     button.disabled=true;
     const result=await state.post('/fees/families/historical-cash',{guardian_id:group.guardian_id,period:group.period,confirm:'CONFIRM FAMILY CASH RECEIVED'});
     state.toast(result.students+' children settled · '+(result.notification_status==='sent'?'one family receipt email accepted':'email not sent; review guardian activation'));
     await state.navigate('fees');return;
    }
    if(action==='reverse-payment'){
     const paymentId=button.dataset.paymentId,batchId=button.dataset.batchId;
     const reason=await askReversalReason();
     if(reason===null)return;
     if(reason.trim().length<12){state.toast('Please provide a reason of at least 12 characters',true);return;}
     const yes=await state.confirmDialog({title:'Reverse recorded payment?',message:'Reopen the balance for '+group.guardian_name+'?',details:'This removes the payment from active balances and preserves the correction in the audit log. A consolidated family payment is reversed as a whole. No automatic email is sent.',actionLabel:'Reverse recorded payment',tone:'danger',requiredText:'REVERSE'});
     if(!yes)return;
     button.disabled=true;
     const result=await state.post('/payments/reverse',{payment_id:paymentId,family_batch_id:batchId,reason:reason.trim(),confirm:'REVERSE RECORDED PAYMENT'});
     state.toast('Reversed '+money(result.amount_pence)+' · payment balance restored');
     await state.navigate('fees');return;
    }
    if(action==='cash-settle'){
     if(!group?.formal||group.requires_review||!group.balance_pence)return;
     const amount=Number(group.balance_pence);
     const confirmed=await state.confirmDialog({title:'Mark family invoice paid in cash?',
      message:'Confirm receipt of '+money(amount)+' cash from '+group.guardian_name+' for '+month(group.period)+'?',
      details:'The outstanding balance will be allocated across the family’s student charges and recorded as Cash. Only confirm after receiving the money.',
      actionLabel:'Confirm cash received',tone:'warning'});
     if(!confirmed)return;
     button.disabled=true;
     try{
      const result=await state.post('/fees/families/payments',{
       family_invoice_id:group.family_invoice_id,amount_pence:amount,method:'cash',
       reference:'Cash received by school office',request_key:crypto.randomUUID()
      });
      state.toast(result.already_recorded?'Cash payment was already recorded':
       'Family invoice fully paid in cash'+(result.notification_status==='sent'?' · receipt email accepted':' · receipt email requires review'));
      await state.navigate('fees');
     }catch(err){state.toast(err.message,true);button.disabled=false;}
     return;
    }
    if(action==='pay'){
     const panel=$('[data-family-pay-panel="'+button.dataset.index+'"]',root);
     if(panel)panel.hidden=!panel.hidden;return;
    }
    if(action==='remind'){
     if(!group?.formal||group.requires_review||!group.balance_pence)return;
     const confirmed=await state.confirmDialog({title:'Send consolidated family statement?',message:'Email '+group.guardian_name+' about the '+month(group.period)+' family balance?',details:'One email will list the children and their individual charges. It does not initiate a payment.',actionLabel:'Email family statement'});
     if(!confirmed)return;
     button.disabled=true;
     const result=await state.post('/fees/families/notify',{family_invoice_id:group.family_invoice_id,confirm:'SEND_FAMILY_STATEMENT'});
     state.toast(result.notification_status==='sent'?'Family statement accepted by email provider':result.notification_status==='already_paid'?'Family balance has been settled':'Email not accepted. Review the email log.',result.notification_status!=='sent');
     return;
    }
    if(action==='send'){
     const ok=await state.confirmDialog({title:'Send pending family invoice emails?',message:'Send up to six queued or eligible failed family invoice emails now?',details:'Already accepted emails are excluded and delivery is rate limited. More queued emails are processed by the scheduled job.',actionLabel:'Send family invoices'});
     if(!ok)return;
     button.disabled=true;
     const result=await state.post('/fees/families/send',{confirm:'SEND_FAMILY_INVOICES'});
     state.toast(result.accepted+' family invoice emails accepted. Remaining queue can be sent later.');
     await state.navigate('fees');return;
    }
   }catch(err){state.toast(err.message,true);}
   finally{button.disabled=false;}
  });
  root.addEventListener('submit',async e=>{
   if(e.target.id==='family-current-bills-form'){
    e.preventDefault();
    if(!state.canCorrect)return;
    const form=e.target;
    const feeValue=Number(form.elements.amount.value);
    const amount_pence=Math.round(feeValue*100);
    if(!Number.isFinite(feeValue)||!Number.isSafeInteger(amount_pence)||amount_pence<1||amount_pence>10000000){
     state.toast('Enter a valid monthly fee amount',true);return;
    }
    const active=state.students.filter(s=>s.status==='active');
    const already=new Set(state.allFees.filter(f=>f.period===state.currentPeriod).map(f=>f.student_id));
    const count=active.filter(s=>!already.has(s.id)).length;
    if(count<1){state.toast('All active pupils already have bills for this month');return;}
    const confirmed=await state.confirmDialog({title:'Generate this month’s student bills?',
     message:'Create '+count+' new bill'+(count===1?'':'s')+' at '+money(amount_pence)+' each for '+month(state.currentPeriod)+'?',
     details:'Includes all active pupils. Bills already issued for the month will not be duplicated or changed. No emails will be sent automatically.',
     actionLabel:'Generate monthly bills',tone:'warning'});
    if(!confirmed)return;
    const submit=$('button[type="submit"]',form);submit.disabled=true;
    try{
     const result=await state.post('/fees/bulk',{mode:'all',period:state.currentPeriod,amount_pence,confirm:'ISSUE_BULK_INVOICES'});
     state.toast(result.created+' new pupil bill'+(result.created===1?'':'s')+' generated. '+result.skipped+' existing bill'+(result.skipped===1?'':'s')+' kept unchanged.');
     await state.navigate('fees');
    }catch(err){state.toast(err.message,true);submit.disabled=false;}
    return;
   }
   if(e.target.matches('.family-charge-edit-form')){
    e.preventDefault();
    const form=e.target;
    const submit=$('button[type="submit"]',form);
    if(submit?.disabled)return;
    try{
     const index=Number(form.dataset.familyEdit),group=state.groups[index];
     if(!state.canCorrect||!group?.formal||group.requires_review)
      throw Error('This invoice is no longer available to edit. Refresh the page and try again.');
     // $$ returns ALL fee inputs. Using $ here returns one element, causing
     // an uncaught inputs.map TypeError and a completely silent save failure.
     const inputs=$$('input[name="corrected_charge"]',form);
     if(inputs.length!==group.lines.length||!inputs.length)
      throw Error('The student invoice list has changed. Refresh the page before saving.');
     const charges=inputs.map(el=>({
      invoice_id:el.dataset.invoiceId,
      previous_amount_pence:Number(el.dataset.originalPence),
      amount_pence:Math.round(Number(el.value)*100)
     }));
     if(charges.some((x,i)=>!Number.isFinite(Number(inputs[i].value))||!Number.isSafeInteger(x.amount_pence)||
      !Number.isSafeInteger(x.previous_amount_pence)||
      x.amount_pence<Math.round(Number(inputs[i].min)*100)||x.amount_pence>10000000))
      throw Error('Enter valid charges that are not lower than payments already recorded.');
     const changes=charges.filter(x=>x.amount_pence!==x.previous_amount_pence);
     if(!changes.length){state.toast('No fee changes were entered');return;}
     const reason=form.elements.reason.value.trim();
     if(reason.length<12)throw Error('Please explain the correction in at least 12 characters.');
     const total=charges.reduce((sum,x)=>sum+x.amount_pence,0);
     const sendEmail=form.elements.send_email.checked;
     const confirmed=await state.confirmDialog({title:'Save corrected family invoice?',
      message:'Change '+changes.length+' student charge'+(changes.length===1?'':'s')+' for '+group.guardian_name+'? New family total: '+money(total),
      details:'This does not record a payment. Existing payments remain unchanged. '+(sendEmail?'One revised family invoice email will be attempted.':'No email will be sent.'),
      actionLabel:'Save corrected charges',tone:'warning'});
     if(!confirmed)return;
     submit.disabled=true;
     const result=await state.post('/fees/families/correct',{family_invoice_id:group.family_invoice_id,
      charges,reason,send_email:sendEmail,confirm:'CORRECT_FAMILY_INVOICE'});
     state.toast('Family invoice corrected: '+money(result.amount_pence)+' total, '+money(result.balance_pence)+' outstanding'+
      (sendEmail?(result.notification_status==='sent'?' · revised email accepted':' · revised email not sent'):''));
     await state.navigate('fees');
    }catch(err){
     console.error('Family invoice correction failed:',err);
     state.toast(err?.message||'Unable to save corrected charges. Please try again.',true);
    }finally{
     if(submit?.isConnected)submit.disabled=false;
    }
    return;
   }
   if(e.target.id==='family-issue-form'){
    e.preventDefault();const form=e.target,mode=form.elements.mode.value;
    const selected=mode==='selected'?$$('input[name="guardian_ids"]:checked',form).map(el=>el.value):[];
    const guardian_id=form.elements.guardian_id.value;
    const list=mode==='all'?state.eligible.filter(x=>x.eligible):
     mode==='one'?state.eligible.filter(x=>x.guardian_id===guardian_id):state.eligible.filter(x=>selected.includes(x.guardian_id));
    const amount_pence=Math.round(Number(form.elements.amount.value)*100);
    if(!list.length){state.toast('Choose at least one verified guardian',true);return;}
    const student_amounts={};
    if(mode==='one')for(const el of $$('input[name="student_fee"]',form))
     student_amounts[el.dataset.studentId]=Math.round(Number(el.value)*100);
    const people=list.reduce((total,x)=>total+x.children.length,0);
    const confirm=await state.confirmDialog({title:'Issue family invoices?',message:'Issue '+list.length+' family invoice(s) for '+people+' enrolled children?',details:'Default charge '+money(amount_pence)+' per child, with any approved individual adjustments. Existing charges will not be duplicated. Sending the consolidated emails is a separate step.',actionLabel:'Issue family invoices',tone:'warning'});
    if(!confirm)return;
    const submit=$('button[type="submit"]',form);submit.disabled=true;
    try{
     const result=await state.post('/fees/families/issue',{mode,guardian_id,guardian_ids:selected,
      amount_pence,student_amounts,period:form.elements.period.value,due_date:form.elements.due_date.value,
      confirm:'ISSUE_FAMILY_INVOICES'});
     state.toast('Family billing saved: '+result.families+' families, '+result.created+' new student charges; '+result.skipped+' existing charges reused. Send pending family emails when ready.');
     await state.navigate('fees');
    }catch(err){state.toast(err.message,true);submit.disabled=false;}
    return;
   }
   if(e.target.matches('.family-payment-form')){
    e.preventDefault();const form=e.target,index=Number(form.dataset.familyPayment);
    const group=state.groups[index];if(!group?.formal)return;
    const amount_pence=Math.round(Number(form.elements.amount.value)*100);
    if(amount_pence<1||amount_pence>group.balance_pence){state.toast('Payment exceeds the outstanding family balance',true);return;}
    const confirmed=await state.confirmDialog({title:'Record family payment?',message:'Record '+money(amount_pence)+' for '+group.guardian_name+'?',details:'This will allocate the payment to individual children’s oldest outstanding charges. The school ledger will be updated immediately.',actionLabel:'Record payment',tone:'warning'});
    if(!confirmed)return;
    const submit=$('button[type="submit"]',form);submit.disabled=true;
    if(!form.dataset.requestKey)form.dataset.requestKey=crypto.randomUUID();
    try{
     const result=await state.post('/fees/families/payments',{family_invoice_id:group.family_invoice_id,
      amount_pence,method:form.elements.method.value,reference:form.elements.reference.value,
      request_key:form.dataset.requestKey});
     state.toast(result.already_recorded?'Payment was already recorded (not duplicated).':
      result.notification_status==='sent'?'Family payment recorded · one receipt email accepted':'Family payment recorded · email receipt may need review.');
     await state.navigate('fees');
    }catch(err){state.toast(err.message,true);submit.disabled=false;}
   }
  });
 }
 window.MadrasahFamilyBilling={html,mount};
})();
