import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const file=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const worker=file('src/worker.js');
const app=file('public/app.js');
const stickers=file('public/stickers.js');
const sql=file('migrations/20261130_reward_stickers.sql');

test('sticker migration contains persistent templates, private awards and indexes',()=>{
 assert.match(sql,/CREATE TABLE IF NOT EXISTS reward_sticker_templates/);
 assert.match(sql,/CREATE TABLE IF NOT EXISTS reward_sticker_awards/);
 assert.match(sql,/student_id TEXT NOT NULL REFERENCES students/);
 assert.match(sql,/visible_to_parent INTEGER NOT NULL DEFAULT 1/);
 assert.match(sql,/revoked_at TEXT/);
 assert.match(sql,/idx_reward_sticker_awards_student/);
 assert.equal((sql.match(/\('[a-z-]+','/g)||[]).length,15);
});

test('API checks role and student scope for reading and awarding stickers',()=>{
 assert.match(worker,/if\(path==='\/api\/stickers\/templates'\)/);
 assert.match(worker,/if\(path==='\/api\/stickers\/awards'\)/);
 assert.match(worker,/const scope=studentScope\(user\)/);
 assert.match(worker,/a\.visible_to_parent=1 AND a\.revoked_at IS NULL/);
 assert.match(worker,/const pupil=await permittedStudent\(db,user,sid\)/);
 assert.match(worker,/ids\.length>60/);
 assert.match(worker,/await db\.batch\(ops\)/);
 assert.match(worker,/revoke_sticker/);
 assert.match(worker,/award_stickers/);
 assert.match(worker,/create_sticker_template/);
});

test('one-page sticker studio supports printing, grouped award and parent gallery',()=>{
 assert.match(stickers,/sticker-award-form/);
 assert.match(stickers,/sticker-print-form/);
 assert.match(stickers,/sticker-template-form/);
 assert.match(stickers,/mode==='class'/);
 assert.match(stickers,/visible_to_parent/);
 assert.match(stickers,/@page\{size:A4/);
 assert.match(stickers,/print-color-adjust:exact/);
 assert.match(stickers,/frame\.contentWindow\.print\(\)/);
 assert.match(stickers,/studentPanel/);
 assert.doesNotMatch(stickers,/window\.prompt\(/);
});

test('simplified menu retains essential admin tasks and advanced tools',()=>{
 assert.match(app,/const ADMIN_NAV=/);
 assert.match(app,/\['stickers','Reward stickers','star'\]/);
 assert.match(app,/title:'More school tools'/);
 assert.match(app,/title:'Other tools & settings'/);
 assert.match(app,/simpleAdminDashboard\(\)/);
 assert.match(app,/case'stickers':content=/);
 assert.match(app,/\['behaviour','Behaviour'\],\['rewards','Rewards'\]/);
 assert.match(app,/tab==='rewards'/);
 assert.match(app,/stickers\/awards/);
});

test('sticker names and printable personalisation are escaped before insertion',()=>{
 assert.match(stickers,/const esc=s=>/);
 assert.match(stickers,/esc\(person\|\|template\.message/);
 assert.match(stickers,/esc\(name\(s\)\)/);
});

test('simplified admin home retains original branded styling and avoids duplicate sidebar shortcuts',()=>{
 const css=file('public/styles.css');
 const start=app.indexOf('function simpleAdminDashboard()');
 const end=app.indexOf('function dashboard()',start);
 const home=app.slice(start,end);
 assert.ok(start>=0&&end>start);
 assert.match(home,/simple-admin-hero/);
 assert.match(home,/simple-admin-kicker/);
 assert.match(home,/simple-home-stat/);
 assert.match(home,/simple-home-action/);
 assert.match(home,/Give a reward sticker/);
 assert.doesNotMatch(home,/What would you like to do\?/);
 assert.match(css,/\.simple-admin-hero\{[^}]*background:radial-gradient/);
 assert.match(css,/\.simple-home-action-icon\{/);
 assert.match(css,/@media\(max-width:760px\)/);
 assert.match(css,/\.single-admin \.top-pill/);
});
