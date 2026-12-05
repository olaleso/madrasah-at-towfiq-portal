import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
const code=read('public/class-certificates.js');
const sandbox={window:{},Blob,TextEncoder,Uint8Array,console};
vm.runInNewContext(code,sandbox,{timeout:1000});
const studio=sandbox.window.MadrasahClassCertificates;

test('class graduation issue ledger is uniquely archived with class snapshots',()=>{
 const schema=read('migrations/20261205_student_completion_certificates.sql');
 assert.match(schema,/CREATE TABLE IF NOT EXISTS student_completion_certificates/);
 for(const field of ['student_name','student_number','class_name','academic_year','graduation_date','issued_by','reference']){
  assert.match(schema,new RegExp('\\b'+field+'\\s+TEXT\\s+NOT NULL'));
 }
 assert.match(schema,/UNIQUE\(student_id,class_id,academic_year\)/);
 assert.match(schema,/REFERENCES students\(id\)/);
 assert.match(schema,/REFERENCES classes\(id\)/);
});
test('API only issues certificates to admins with real active class enrolments and avoids duplicates',()=>{
 const worker=read('src/worker.js');
 const route=worker.slice(worker.indexOf("if(path==='/api/student-completion-certificates')"),
  worker.indexOf("if(path==='/api/masjid/marriage-certificates/file')"));
 assert.match(route,/requireRole\(user,'admin'\)/);
 assert.match(route,/ISSUE_CLASS_COMPLETION_CERTIFICATES/);
 assert.match(route,/new Set\(ids\)\.size!==ids\.length/);
 assert.match(route,/ids\.length>60/);
 assert.match(route,/graduation_date/);
 assert.match(route,/year/);
 assert.match(route,/student\.status!=='active'/);
 assert.match(route,/!student\.class_id\|\|!student\.class_name/);
 assert.match(route,/LEFT JOIN classes c ON c\.id=s\.class_id/);
 assert.match(route,/INSERT OR IGNORE INTO student_completion_certificates/);
 assert.match(route,/await db\.batch\(operations\)/);
 assert.match(route,/issue_class_certificates/);
 assert.doesNotMatch(route,/UPDATE students SET class_id/);
 assert.doesNotMatch(route,/sendEmail|sendMail|notifyLinkedGuardianInApp/);
});
test('UI offers one admin-only simple screen, pupil selection and auto-filled classes',()=>{
 const app=read('public/app.js'),html=read('public/index.html');
 assert.match(app,/\['certificates','Class certificates','award'\]/);
 assert.match(app,/certificates:\['students','classes'\]/);
 assert.match(app,/case'certificates':content=window\.MadrasahClassCertificates/);
 assert.match(app,/if\(S\.page==='certificates'\)window\.MadrasahClassCertificates\?\.mount/);
 assert.match(app,/,'certificates'\]\.includes\(p\)/);
 assert.match(html,/class-certificates\.js/);
 assert.match(html,/class-certificates\.css/);
 assert.match(code,/name="student_ids"/);
 assert.match(code,/s\.class_name\|\|'Class not assigned'/);
 assert.match(code,/data-completion-class/);
 assert.match(code,/ISSUE_CLASS_COMPLETION_CERTIFICATES/);
 assert.match(code,/academic_year/);
 assert.match(code,/downloadCertificates\(result\.items\)/);
 assert.match(code,/Previously issued certificates/);
});
test('certificate is issued by Madrasah, not by the software portal, and has no invented signatures',()=>{
 const design=code.slice(code.indexOf('function drawCertificate('),code.indexOf('async function logoImage('));
 assert.match(design,/MADRASAH AT-TOWFIQ/);
 assert.match(design,/مدرسة التوفيق/);
 assert.match(design,/Certificate of Completion/);
 assert.match(design,/record\.student_name/);
 assert.match(design,/record\.class_name/);
 assert.match(design,/record\.graduation_date/);
 assert.match(design,/record\.reference/);
 assert.match(design,/ADMINISTRATOR SIGNATURE/);
 assert.doesNotMatch(design,/Portal|Learning & Character Portal/);
 assert.doesNotMatch(design,/signature.*data:image|signatoryImage/);
 const svg=read('public/assets/at-towfiiq-certificate-logo.svg');
 assert.match(svg,/<svg /);
});
test('client exports single or batch A4 landscape PDF with independent pages and saved references',async()=>{
 assert.equal(studio.academicYear('2026-12-05'),'2026/2027');
 assert.equal(studio.academicYear('2027-01-05'),'2026/2027');
 const tiny=new Uint8Array([255,216,255,217]);
 const pdf=studio.buildPdf([{bytes:tiny,width:1600,height:1131},{bytes:tiny,width:1600,height:1131}]);
 assert.equal(pdf.type,'application/pdf');
 const body=Buffer.from(await pdf.arrayBuffer()).toString('latin1');
 assert.match(body,/^%PDF-1\.4/);
 assert.match(body,/\/Count 2/);
 assert.match(body,/\/MediaBox \[0 0 841\.89 595\.28\]/);
 assert.equal((body.match(/\/Type \/Page /g)||[]).length,2);
 assert.equal((body.match(/\/Subtype \/Image/g)||[]).length,2);
 assert.match(body,/startxref\n\d+\n%%EOF/);
});

test('refined class certificate keeps readable details within the A4-safe frame',()=>{
 const labels=[],calls=[];
 const ctx={
  createLinearGradient:()=>({addColorStop(){}}),
  fillRect:(...args)=>calls.push({type:'fillRect',args}),
  strokeRect:(...args)=>calls.push({type:'strokeRect',args}),
  beginPath(){},moveTo(){},lineTo(){},stroke(){},
  quadraticCurveTo(){},save(){},restore(){},translate(){},scale(){},rotate(){},
  roundRect(){},fill(){},
  drawImage:(...args)=>calls.push({type:'logo',args}),
  fillText:(value,x,y)=>labels.push({value,x,y}),
  measureText:value=>({width:String(value).length*28}),
  set font(value){this.currentFont=value;},get font(){return this.currentFont;}
 };
 const context={window:{},Blob,TextEncoder,Uint8Array,console,
  document:{createElement:type=>{
   assert.equal(type,'canvas');
   return {width:0,height:0,getContext:()=>ctx};
  }}};
 vm.runInNewContext(code,context,{timeout:1000});
 const record={
  student_name:'Aadla Khair',class_name:'Girls Senior',
  graduation_date:'2026-12-05',academic_year:'2026/2027',
  reference:'MATT-COMP-2026-A3D87C1454B9'
 };
 const canvas=context.window.MadrasahClassCertificates.renderCertificate(record,{});
 assert.equal(canvas.width,1600);assert.equal(canvas.height,1131);
 assert.ok(labels.some(x=>x.value==='MADRASAH AT-TOWFIQ'));
 assert.ok(labels.some(x=>x.value==='مدرسة التوفيق'));
 for(const value of [record.student_name,record.class_name,record.academic_year,'05 / 12 / 2026']){
  assert.ok(labels.some(x=>x.value===value),'Missing '+value);
 }
 const ref=labels.find(x=>x.value.includes(record.reference));
 assert.ok(ref&&ref.y<1090&&ref.y>1030,'Reference must be safely above bottom margin');
 assert.ok(labels.every(x=>x.y>=80&&x.y<=1090),'All text is within safe page area');
 assert.ok(labels.some(x=>x.value==='ADMINISTRATOR SIGNATURE'));
 const logo=calls.find(x=>x.type==='logo');
 assert.ok(logo,'Official logo is preserved');
 assert.ok(calls.some(x=>x.type==='strokeRect'&&x.args[0]===32),'Elegant inset frame should replace the old oval');
 assert.doesNotMatch(code.slice(code.indexOf('function frame('),code.indexOf('async function logoImage(')),
  /lineTo\(282,0\)|bezierCurveTo\(206,36/,'Old oversized corner-filled arcs must not return');
});
