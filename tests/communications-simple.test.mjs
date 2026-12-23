import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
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
 assert.match(html,/Email notice \+ parent portal/);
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
 const end=worker.indexOf("if(path==='/api/messages'){",start);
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
test('bulk notifications never include private text or identify a child in email',()=>{
 const start=worker.indexOf("if(path==='/api/messages/broadcast'){");
 const end=worker.indexOf("if(path==='/api/messages'){",start);
 const endpoint=worker.slice(start,end);
 assert.match(endpoint,/For privacy, the message itself is not included in this email/);
 assert.match(endpoint,/Madrasah At-Towfiq portal inbox/);
 assert.doesNotMatch(endpoint,/escapeHtml\(body\)|emailHtml.*\+body/);
 assert.match(code,/email_failed/);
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
 assert.match(submit,/const approved=await confirmDialog/);
 assert.match(submit,/if\(!approved\)return/);
 assert.match(submit,/closeCompose\(\)/);
 assert.match(submit,/await navigate\('communications'\)/);
 assert.ok(submit.indexOf('if(!approved)return')<submit.indexOf('closeCompose()'),
  'Cancelling confirmation must retain the editable message draft');
 assert.ok(submit.indexOf('closeCompose()')>submit.indexOf("await post('/messages/broadcast'"),
  'Close draft only after successful server response');
});
