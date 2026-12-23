import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {parentCommunicationEmailHtml} from '../src/worker.js';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const code=read('public/communications-simple.js');
const worker=read('src/worker.js');
const app=read('public/app.js');
test('admin communication centre has BNMC-style messages and announcements tabs without duplicate tiles',()=>{
 const sandbox={window:{},console};
 vm.runInNewContext(code,sandbox);
 const ui=sandbox.window.MadrasahSimpleCommunications;
 assert.equal(typeof ui.html,'function');
 assert.equal(typeof ui.mount,'function');
 const html=ui.html();
 assert.match(html,/Communication centre/);
 assert.match(html,/data-comms-tab="messages"/);
 assert.match(html,/data-comms-tab="announcements"/);
 assert.match(html,/Parent messages/);
 assert.match(html,/Send message/);
 assert.match(html,/simple-comms-search/);
 assert.match(html,/Start from a template/);
 assert.match(html,/All active linked parents/);
 assert.match(html,/Email message \+ parent portal/);
 assert.doesNotMatch(html,/communications-metrics|three communications-metrics/);
});
test('administrator only uses new workflow; parent and teacher portal conversation views remain intact',()=>{
 assert.match(app,/function communicationPage\(\)\{\s*if\(userCan\('admin'\)\)return window\.MadrasahSimpleCommunications/);
 assert.match(app,/if\(S\.page==='communications'&&userCan\('admin'\)\)/);
 assert.match(app,/openReply:id=>openModal\('reply-message',id\)/);
 assert.match(read('public/index.html'),/communications-simple\.js/);
 assert.match(read('public/index.html'),/communications-simple\.css/);
});
test('broadcast recipient resolution requires admin, active parent, and active linked child',()=>{
 const start=worker.indexOf("if(path==='/api/messages/broadcast'){");
 const end=worker.indexOf("if(path==='/api/messages/delete'){",start);
 assert.ok(start>0&&end>start);
 const endpoint=worker.slice(start,end);
 assert.match(endpoint,/requireRole\(user,'admin'\)/);
 assert.match(endpoint,/SEND_PARENT_MESSAGE/);
 assert.match(endpoint,/role='parent' AND u.active=1/);
 assert.match(endpoint,/s.parent_id=u.id AND s.status='active'/);
 assert.match(endpoint,/expected_recipients/);
 assert.match(endpoint,/individual private thread per parent/i);
 assert.match(endpoint,/INSERT INTO messages/);
 assert.match(endpoint,/db\.batch/);
 assert.match(endpoint,/createInboxNotification/);
 assert.match(endpoint,/mail\(env/);
 assert.match(endpoint,/No valid|valid delivery method/);
 assert.doesNotMatch(endpoint,/DELETE FROM messages|UPDATE messages SET/);
});
test('email+portal delivery contains the actual subject and safely escaped message content',()=>{
 const subject='Term update & reminders <urgent>';
 const body='First line\nPlease bring <books> & the "folder".\n<script>alert(1)</script>';
 const html=parentCommunicationEmailHtml(subject,body);
 assert.match(html,/Term update &amp; reminders &lt;urgent&gt;/);
 assert.match(html,/First line<br>Please bring &lt;books&gt; &amp; the &quot;folder&quot;\./);
 assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
 assert.doesNotMatch(html,/<script>|<books>|<urgent>/);
 assert.match(html,/secure parent portal/);
 const start=worker.indexOf("if(path==='/api/messages/broadcast'){");
 const end=worker.indexOf("if(path==='/api/messages/delete'){",start);
 assert.ok(end>start);
 const route=worker.slice(start,end);
 assert.match(route,/parentCommunicationEmailHtml\(subject,body\)/);
 assert.match(route,/const emailSubject=subject/);
 assert.match(route,/await mail\(env,x\.parent\.email,emailSubject,emailHtml/);
 assert.match(route,/if\(b\.delivery==='email_portal'\)/);
 assert.match(code,/Email message \+ parent portal/);
 assert.match(code,/full message/);
});
test('admin template choices are optional and can be edited before sending',()=>{
 assert.match(code,/Write my own message/);
 assert.match(code,/Fee reminder/);
 assert.match(code,/Attendance reminder/);
 assert.match(code,/School closure/);
 assert.match(code,/form\.elements\.subject\.value=data\.subject/);
 assert.match(code,/form\.elements\.body\.value=data\.body/);
 assert.match(code,/await confirmDialog/);
});

test('send confirmation appears above the communication compose dialog',()=>{
 const styles=read('public/styles.css');
 const modalStyles=read('public/communications-simple.css');
 const dialogLevel=Number(styles.match(/\.action-confirm-overlay\{[^}]*z-index:\s*(\d+)/)?.[1]);
 const composeLevel=Number(modalStyles.match(/\.simple-comms-overlay\{[^}]*z-index:\s*(\d+)/)?.[1]);
 assert.ok(Number.isFinite(composeLevel)&&Number.isFinite(dialogLevel));
 assert.ok(composeLevel<dialogLevel,
  'The Send now confirmation must be above the message editor to receive clicks');
 const submit=code.slice(code.indexOf("root.addEventListener('submit'"),code.indexOf("root.addEventListener('keydown'"));
 assert.match(submit,/compose\.hidden=true/);
 assert.match(submit,/approved=await confirmDialog/);
 assert.match(submit,/if\(!approved\)\{compose\.hidden=false/);
 assert.match(submit,/if\(compose\.isConnected\)compose\.hidden=false/);
 assert.match(submit,/closeCompose\(\)/);
 assert.match(submit,/await navigate\('communications'\)/);
 assert.ok(submit.indexOf('compose.hidden=true')<submit.indexOf('approved=await confirmDialog'),
  'Draft should disappear before the confirmation opens');
 assert.ok(submit.indexOf('if(!approved){compose.hidden=false')<submit.indexOf('closeCompose()'),
  'Cancelling confirmation must restore draft rather than erase it');
 assert.ok(submit.indexOf('closeCompose()')>submit.indexOf("await post('/messages/broadcast'"),
  'Close draft permanently only after successful server response');
});


test('Delete button is limited to administrator-sent messages and requires confirmation',()=>{
 const start=worker.indexOf("if(path==='/api/messages/delete'){");
 const end=worker.indexOf("if(path==='/api/messages'){",start);
 assert.ok(start>=0&&end>start);
 const route=worker.slice(start,end);
 assert.match(route,/requireRole\(user,'admin'\)/);
 assert.match(route,/DELETE_SENT_CONVERSATION/);
 assert.match(route,/root\.created_by!==user\.id/);
 assert.match(route,/thread_root_id=\?/);
 assert.match(route,/DELETE FROM portal_notifications WHERE kind=\?/);
 assert.match(route,/DELETE FROM messages WHERE thread_root_id=\?/);
 assert.match(route,/DELETE FROM messages WHERE id=\? AND created_by=\?/);
 assert.match(route,/delete_parent_conversation/);
 assert.match(route,/await db\.batch\(/);
 assert.doesNotMatch(route,/mail\(env/);
 assert.match(code,/m\.created_by===config\.userId\?' <button/);
 assert.match(code,/data-comms-delete/);
 assert.match(code,/const approved=await confirmDialog/);
 assert.match(code,/if\(!approved\)return/);
 assert.match(code,/Emails already delivered cannot be recalled/);
 assert.match(code,/await post\('\/messages\/delete'/);
});
