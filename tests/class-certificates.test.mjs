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
 assert.match(design,/Madrasah Administrator/);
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
