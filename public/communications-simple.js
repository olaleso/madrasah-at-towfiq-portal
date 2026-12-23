/* One-admin communications centre. Existing parent/teacher correspondence unchanged. */
(()=>{
'use strict';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date=v=>{if(!v)return '—';const d=new Date(v);return Number.isNaN(d.getTime())?'—':d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});};
const templates={
 fees:{subject:'Madrasah fees reminder',body:'Assalamu alaikum dear parent/guardian,\n\nThis is a gentle reminder to review any outstanding Madrasah fees in your parent portal. Please contact the Madrasah if you need to discuss a payment.\n\nJazakum Allahu khayran.'},
 attendance:{subject:'Attendance reminder',body:'Assalamu alaikum dear parent/guardian,\n\nPlease support your child in attending Madrasah classes regularly and on time. If your child will be absent, kindly notify the Madrasah.\n\nJazakum Allahu khayran.'},
 holiday:{subject:'Madrasah timetable update',body:'Assalamu alaikum dear parent/guardian,\n\nPlease note the following change to the Madrasah timetable:\n\n[Enter confirmed dates and details]\n\nJazakum Allahu khayran.'},
 general:{subject:'Madrasah announcement',body:'Assalamu alaikum dear parent/guardian,\n\n[Enter your message here]\n\nJazakum Allahu khayran.'}
};
const groupMessages=items=>{
 const groups=new Map();
 for(const m of items){
  const id=m.conversation_id||m.thread_root_id||m.id;
  if(!groups.has(id))groups.set(id,[]);
  groups.get(id).push(m);
 }
 return [...groups].map(([id,messages])=>{
  messages.sort((a,b)=>String(a.created_at||'').localeCompare(String(b.created_at||'')));
  return {id,messages,root:messages.find(x=>x.id===id)||messages[0],last:messages[messages.length-1]};
 }).sort((a,b)=>String(b.last.created_at||'').localeCompare(String(a.last.created_at||'')));
};
function html(){
 return '<section class="simple-comms">'+
  '<div class="page-head"><div><h1>Communication centre</h1><p>Send parent messages and publish Madrasah announcements from one place.</p></div>'+
  '<button type="button" class="btn primary" id="simple-comms-compose">+ Send message</button></div>'+
  '<div class="simple-comms-tabs" role="tablist" aria-label="Communication type">'+
  '<button type="button" data-comms-tab="messages" role="tab" aria-selected="true" class="active">Messages</button>'+
  '<button type="button" data-comms-tab="announcements" role="tab" aria-selected="false">Announcements</button></div>'+
  '<section class="surface simple-comms-panel"><div class="surface-head"><div><h3 id="simple-comms-heading">Parent messages</h3>'+
  '<p id="simple-comms-description" class="small muted">Messages, recipients and delivery history.</p></div>'+
  '<button type="button" class="btn white smol" id="simple-comms-refresh">Refresh</button></div>'+
  '<input class="simple-comms-search" type="search" id="simple-comms-search" placeholder="Search subject or parent…" aria-label="Search communication history">'+
  '<div class="table-scroll" id="simple-comms-table"></div>'+
  '<p id="simple-comms-empty" hidden class="small muted">No matching records.</p></section>'+
  '<section class="surface simple-comms-panel" id="simple-comms-view" hidden></section>'+
  '<div class="simple-comms-overlay" id="simple-comms-overlay" hidden>'+
   '<section class="simple-comms-dialog" role="dialog" aria-modal="true" aria-labelledby="simple-comms-dialog-title">'+
    '<header><div><span class="simple-comms-eyebrow">PARENT COMMUNICATION</span><h2 id="simple-comms-dialog-title">Send message</h2></div>'+
      '<button type="button" class="simple-comms-close" id="simple-comms-close" aria-label="Close">×</button></header>'+
    '<form id="simple-comms-form"><div class="simple-comms-form-body">'+
     '<label>Start from a template <small>Optional</small><select id="simple-comms-template"><option value="">Write my own message</option>'+
      '<option value="fees">Fee reminder</option><option value="attendance">Attendance reminder</option><option value="holiday">School closure / timetable</option><option value="general">General update</option></select></label>'+
     '<div class="simple-comms-fields"><label>Send to<select name="audience" id="simple-comms-audience" required>'+
      '<option value="one_parent">One parent</option><option value="active_parents">All active linked parents</option></select></label>'+
      '<label>Delivery method<select name="delivery" required><option value="email_portal">Email message + parent portal</option>'+
       '<option value="portal">Parent portal only</option></select></label></div>'+
     '<label id="simple-comms-parent-field">Parent / guardian<select name="recipient_id" id="simple-comms-parent" required></select></label>'+
     '<label>Subject<input name="subject" type="text" maxlength="160" required placeholder="e.g. Saturday class reminder"></label>'+
     '<label>Message<textarea name="body" maxlength="3000" rows="7" required placeholder="Write the information parents need to receive…"></textarea></label>'+
     '<p class="simple-comms-help" id="simple-comms-help"></p>'+
    '</div><footer><button type="button" class="btn white" id="simple-comms-cancel">Cancel</button>'+
     '<button type="submit" class="btn primary" id="simple-comms-send">Send now</button></footer></form>'+
   '</section></div></section>';
}
function mount(config){
 const {messages=[],announcements=[],contacts=[],students=[],post,toast,confirmDialog,navigate,refresh,openReply}=config;
 const root=document.querySelector('.simple-comms');if(!root)return;
 const $=s=>root.querySelector(s);
 const active=new Set(students.filter(s=>s.status==='active'&&s.parent_id).map(s=>s.parent_id));
 const parents=contacts.filter(x=>x.role==='parent'&&active.has(x.id));
 const groups=groupMessages(messages);
 let tab='messages',selected='',selectedNotice='',busy=false;
 function draw(){
  const isMsg=tab==='messages';
  root.querySelectorAll('[data-comms-tab]').forEach(btn=>{
   btn.classList.toggle('active',btn.dataset.commsTab===tab);
   btn.setAttribute('aria-selected',String(btn.dataset.commsTab===tab));
  });
  $('#simple-comms-compose').textContent=isMsg?'+ Send message':'+ Publish announcement';
  $('#simple-comms-heading').textContent=isMsg?'Parent messages':'School announcements';
  $('#simple-comms-description').textContent=isMsg?
   'Portal and email correspondence. Each linked parent sees only their own portal messages.':
   'Notices published to the selected audience.';
  $('#simple-comms-search').value='';
  $('#simple-comms-search').placeholder=isMsg?'Search subject or parent…':'Search announcements…';
  const container=$('#simple-comms-table');
  if(isMsg){
   container.innerHTML='<table class="table simple-comms-history"><thead><tr><th>Subject</th><th>Recipient</th><th>Delivery</th><th>Date</th><th>Action</th></tr></thead><tbody>'+
    (groups.map(g=>{
     const m=g.root;
     const other=m.created_by===config.userId?m.recipient_name:m.sender_name;
     return '<tr data-comms-record data-comms-search="'+esc((m.subject+' '+(other||'')).toLowerCase())+'">'+
      '<td><strong>'+esc(m.subject)+'</strong><small>'+esc(String(g.last.body||'').slice(0,100))+'</small></td>'+
      '<td>'+esc(other||'Madrasah')+'</td><td><span class="simple-comms-status">Private portal</span></td>'+
      '<td>'+date(m.created_at)+'</td><td><button type="button" class="btn smol outline" data-comms-view="'+esc(g.id)+'">View</button>'+(m.created_by===config.userId?' <button type="button" class="btn smol outline simple-comms-delete" data-comms-delete="'+esc(g.id)+'">Delete</button>':'')+'</td></tr>';
    }).join('')||'<tr><td colspan="5">No messages yet.</td></tr>')+'</tbody></table>';
  }else{
   container.innerHTML='<table class="table simple-comms-history"><thead><tr><th>Subject</th><th>Audience</th><th>Date</th><th>Action</th></tr></thead><tbody>'+
    (announcements.map(a=>'<tr data-comms-record data-comms-search="'+esc((a.title+' '+a.body).toLowerCase())+'">'+
     '<td><strong>'+esc(a.title)+'</strong><small>'+esc(String(a.body||'').slice(0,110))+'</small></td>'+
     '<td>'+esc(a.audience||'All')+'</td><td>'+date(a.created_at)+'</td>'+
     '<td><button type="button" class="btn smol outline" data-comms-notice="'+esc(a.id)+'">View</button></td></tr>').join('')||
      '<tr><td colspan="4">No announcements yet.</td></tr>')+'</tbody></table>';
  }
  $('#simple-comms-view').hidden=true;
 }
 function viewThread(id){
  const g=groups.find(x=>x.id===id);if(!g)return;
  selected=id;
  const block=$('#simple-comms-view');block.hidden=false;
  block.innerHTML='<div class="surface-head"><div><h3>'+esc(g.root.subject)+'</h3>'+
   '<p class="small muted">Private conversation</p></div>'+
   '<button class="btn white smol" data-comms-close-view>Close</button></div>'+
   '<div class="simple-comms-entries">'+g.messages.map(m=>'<div class="simple-comms-entry"><strong>'+
    esc(m.sender_name||'Madrasah')+'</strong><span>'+date(m.created_at)+'</span><p>'+esc(m.body)+'</p></div>').join('')+'</div>'+
   '<button type="button" class="btn primary smol" data-comms-reply="'+esc(id)+'">Reply</button>';
 }
 function viewNotice(id){
  const a=announcements.find(x=>x.id===id);if(!a)return;
  selectedNotice=id;
  const block=$('#simple-comms-view');block.hidden=false;
  block.innerHTML='<div class="surface-head"><h3>'+esc(a.title)+'</h3>'+
   '<button class="btn white smol" data-comms-close-view>Close</button></div>'+
   '<div class="simple-comms-notice-body"><small>Audience: '+esc(a.audience)+' · '+date(a.created_at)+'</small>'+
   '<p>'+esc(a.body)+'</p></div>';
 }
 function updateRecipient(){
  const all=$('#simple-comms-audience').value==='active_parents';
  $('#simple-comms-parent-field').hidden=all;
  $('#simple-comms-parent').required=!all;
  $('#simple-comms-help').textContent=all?
   parents.length+' active linked parent accounts will receive separate messages. When email is selected, it also includes the subject and message.':
   'The parent receives a private portal message. When email is selected, it also includes the subject and full message.';
 }
 function showCompose(){
  if(tab==='announcements'){
   config.openAnnouncement();return;
  }
  const select=$('#simple-comms-parent');
  select.innerHTML='<option value="">Choose a parent</option>'+
   parents.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('');
  $('#simple-comms-form').reset();
  $('#simple-comms-overlay').hidden=false;updateRecipient();
  $('#simple-comms-template').focus();
 }
 function closeCompose(){$('#simple-comms-overlay').hidden=true;}
 root.addEventListener('click',async e=>{
  const t=e.target.closest('button');if(!t)return;
  if(t.dataset.commsTab){tab=t.dataset.commsTab;draw();return;}
  if(t.id==='simple-comms-compose'){showCompose();return;}
  if(t.id==='simple-comms-close'||t.id==='simple-comms-cancel'){closeCompose();return;}
  if(t.id==='simple-comms-refresh'){refresh();return;}
  if(t.dataset.commsView){viewThread(t.dataset.commsView);return;}
  if(t.dataset.commsDelete){
   const thread=groups.find(g=>g.id===t.dataset.commsDelete);
   if(!thread||thread.root.created_by!==config.userId){
    toast('Only conversations you sent can be deleted',true);return;
   }
   const approved=await confirmDialog({
    title:'Delete sent message?',
    message:'Permanently delete "'+thread.root.subject+'" and its conversation?',
    details:'This removes the message and replies from both portal inboxes. Emails already delivered cannot be recalled. The deletion will be recorded in the audit log.',
    actionLabel:'Delete message',tone:'danger'
   });
   if(!approved)return;
   t.disabled=true;
   try{
    const result=await post('/messages/delete',{id:thread.root.id,confirm:'DELETE_SENT_CONVERSATION'});
    toast('Message deleted from portal ('+result.deleted_messages+' conversation entries). Sent emails cannot be recalled.');
    await navigate('communications');
   }catch(err){console.error('Delete communication failed',err);toast(err.message||'Unable to delete message',true);if(t.isConnected)t.disabled=false;}
   return;
  }
  if(t.dataset.commsNotice){viewNotice(t.dataset.commsNotice);return;}
  if(t.hasAttribute('data-comms-close-view')){$('#simple-comms-view').hidden=true;return;}
  if(t.dataset.commsReply){openReply(t.dataset.commsReply);return;}
 });
 root.addEventListener('change',e=>{
  if(e.target.id==='simple-comms-audience')updateRecipient();
  if(e.target.id==='simple-comms-template'){
   const data=templates[e.target.value];if(!data)return;
   const form=$('#simple-comms-form');
   form.elements.subject.value=data.subject;form.elements.body.value=data.body;
  }
 });
 root.addEventListener('input',e=>{
  if(e.target.id!=='simple-comms-search')return;
  const term=e.target.value.trim().toLowerCase();
  let shown=0;
  root.querySelectorAll('[data-comms-record]').forEach(row=>{
   row.hidden=!row.dataset.commsSearch.includes(term);if(!row.hidden)shown++;
  });
  $('#simple-comms-empty').hidden=shown>0;
 });
 root.addEventListener('submit',async e=>{
  if(e.target.id!=='simple-comms-form')return;
  e.preventDefault();if(busy)return;
  const form=e.target,fd=new FormData(form);
  const audience=fd.get('audience'),count=audience==='active_parents'?parents.length:1;
  const recipient=fd.get('recipient_id');
  const subject=String(fd.get('subject')||'').trim(),body=String(fd.get('body')||'').trim();
  if(!subject||!body){toast('Enter a subject and message',true);return;}
  if(audience==='one_parent'&&!parents.some(p=>p.id===recipient)){toast('Choose a linked parent',true);return;}
  if(!count){toast('There are no linked active parents to message',true);return;}
  // Hide the draft while confirming, but retain its DOM and field values.
  // Cancellation or a failed request restores the exact draft for editing.
  const compose=$('#simple-comms-overlay');
  compose.hidden=true;
  let approved=false;
  try{
   approved=await confirmDialog({title:'Send parent communication?',
    message:'Send "'+subject+'" to '+count+' parent'+(count===1?'':'s')+'?',
    details:'Each parent receives a separate private portal message. '+
     (fd.get('delivery')==='email_portal'?'The subject and full message will also be emailed.':'No email will be sent.'),
    actionLabel:'Send now',tone:'warning'});
  }catch(err){
   compose.hidden=false;
   toast(err.message||'Unable to open send confirmation',true);
   return;
  }
  if(!approved){compose.hidden=false;$('#simple-comms-send').focus();return;}
  busy=true;const button=$('#simple-comms-send');button.disabled=true;button.textContent='Sending…';
  try{
   const result=await post('/messages/broadcast',{audience,recipient_id:recipient,
     subject,body,delivery:fd.get('delivery'),expected_recipients:parents.length,
     confirm:'SEND_PARENT_MESSAGE'});
   closeCompose();
   toast(result.created+' private message'+(result.created===1?'':'s')+' saved'+
    (result.delivery==='email_portal'?' · '+result.email_sent+' email notifications accepted'+
     (result.email_failed?' · '+result.email_failed+' not emailed':''):''));
   await navigate('communications');
  }catch(err){
   console.error('Could not send parent communication',err);
   if(compose.isConnected)compose.hidden=false;
   toast(err.message||'Message could not be sent',true);
  }
  finally{busy=false;if(button.isConnected){button.disabled=false;button.textContent='Send now';}}
 });
 root.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#simple-comms-overlay').hidden)closeCompose();});
 draw();
}
window.MadrasahSimpleCommunications={html,mount};
})();
