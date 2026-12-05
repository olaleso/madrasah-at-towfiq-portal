/* Madrasah At-Towfiq: approved class-completion certificate studio.
   Admin-only issue ledger. Certificates are re-created from saved snapshots;
   no fabricated signatures and no automatic class promotions or emails. */
(()=>{
 'use strict';
 const $=(selector,root=document)=>root.querySelector(selector);
 const $$=(selector,root=document)=>[...root.querySelectorAll(selector)];
 const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
 const W=1600,H=1131;
 const today=()=>{const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const value=t=>parts.find(p=>p.type===t)?.value||'';return [value('year'),value('month'),value('day')].join('-');};
 const academicYear=date=>{
  const year=Number(date.slice(0,4)),month=Number(date.slice(5,7));
  const first=month>=9?year:year-1;
  return first+'/'+(first+1);
 };
 const name=student=>[student.first_name,student.last_name].filter(Boolean).join(' ').trim();
 const formatDate=date=>{
  const parts=String(date||'').split('-');
  return parts.length===3?parts.reverse().join(' / '):String(date||'');
 };
 function html({students=[],classes=[]}={}){
  const active=students.filter(s=>s.status==='active');
  const classOptions=classes.map(c=>'<option value="'+escape(c.id)+'">'+escape(c.name)+'</option>').join('');
  return '<div class="completion-studio">'+
   '<div class="page-head"><div><h1>Class completion certificates</h1><p>Celebrate pupils who have successfully completed their classes. Class names are filled automatically from enrolment.</p></div></div>'+
   '<section class="surface completion-issue-panel"><div class="surface-head"><div><h3>Issue certificates</h3><p class="small muted">Select pupils, confirm their completion and download their certificates together.</p></div></div>'+
   '<form id="completion-issue-form">'+
    '<div class="completion-controls"><div class="field"><label for="completion-class-filter">Class</label><select id="completion-class-filter">'+
      '<option value="">All assigned classes</option>'+classOptions+'</select></div>'+
    '<div class="field"><label for="completion-student-search">Find pupil</label><input type="search" id="completion-student-search" placeholder="Student name or registration number"></div>'+
    '<div class="field"><label for="completion-date">Date of graduation</label><input type="date" name="graduation_date" id="completion-date" required></div>'+
    '<div class="field"><label for="completion-academic-year">Academic year</label><input type="text" name="academic_year" id="completion-academic-year" maxlength="9" pattern="20[0-9]{2}/20[0-9]{2}" placeholder="2026/2027" required></div></div>'+
    '<div class="completion-select-line"><label><input type="checkbox" id="completion-select-all"> Select all visible pupils</label>'+
     '<strong id="completion-selected-count">0 selected</strong></div>'+
    '<div class="completion-student-list" id="completion-student-list">'+
    active.map(s=>'<label class="completion-student-row" data-completion-class="'+escape(s.class_id||'')+'" data-completion-search="'+escape((name(s)+' '+(s.student_no||'')).toLowerCase())+'">'+
     '<input type="checkbox" name="student_ids" value="'+escape(s.id)+'" '+(!s.class_id?'disabled':'')+'>'+
     '<span class="completion-student-name"><strong>'+escape(name(s))+'</strong><small>'+escape(s.student_no||'—')+'</small></span>'+
     '<span class="completion-student-class">'+escape(s.class_name||'Class not assigned')+'</span></label>').join('')+
    (active.length?'':'<p class="muted small">No active pupils are available.</p>')+'</div>'+
    '<div class="completion-actions"><label class="completion-confirm"><input type="checkbox" name="confirmed" required>'+
      ' I confirm the selected pupils have completed their displayed classes.</label>'+
     '<button type="submit" class="btn primary" id="completion-generate" disabled>Issue & download certificates</button>'+
     '<p class="small muted">One A4 landscape PDF containing all selected certificates. Nothing is emailed and no pupil is promoted automatically.</p></div></form></section>'+
   '<section class="surface"><div class="surface-head"><div><h3>Previously issued certificates</h3>'+
     '<p class="small muted">Re-download a certificate at any time using its saved class and pupil details.</p></div>'+
    '<input id="completion-archive-search" type="search" placeholder="Search pupil, class or reference" aria-label="Search issued certificates"></div>'+
    '<div id="completion-archive-list"><p class="small muted">Loading issued certificates…</p></div></section>'+
   '</div>';
 }
 function roundRect(ctx,x,y,w,h,r){ctx.beginPath();ctx.roundRect(x,y,w,h,r);}
 // Small restrained corner ornaments replace the former giant navy
 // scallops, leaving the certificate interior light and uncluttered.
 function cornerMotif(ctx,x,y,sx,sy){
  ctx.save();ctx.translate(x,y);ctx.scale(sx,sy);
  ctx.strokeStyle='#c99a40';ctx.lineWidth=2.6;ctx.globalAlpha=.86;
  for(let i=0;i<3;i++){
   ctx.save();ctx.translate(49,49);ctx.rotate(i*Math.PI/6);
   ctx.strokeRect(-24,-24,48,48);ctx.restore();
  }
  ctx.beginPath();ctx.moveTo(0,98);ctx.quadraticCurveTo(73,95,98,0);ctx.stroke();
  ctx.strokeStyle='#e1c587';ctx.lineWidth=1.4;
  ctx.beginPath();ctx.moveTo(0,115);ctx.quadraticCurveTo(92,101,115,0);ctx.stroke();
  ctx.restore();
 }
 function centred(ctx,text,x,y,base=36,maxWidth=1280,font='Georgia,serif',weight='normal'){
  const value=String(text||'');let sz=base;
  do{ctx.font=weight+' '+sz+'px '+font;if(ctx.measureText(value).width<=maxWidth||sz<=23)break;sz-=2;}while(sz>22);
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(value,x,y,maxWidth);
 }
 function thinRule(ctx,x1,x2,y,colour='#cb9d44'){
  ctx.strokeStyle=colour;ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x1,y);ctx.lineTo(x2,y);ctx.stroke();
 }
 function diamond(ctx,x,y,size=8){
  ctx.save();ctx.translate(x,y);ctx.rotate(Math.PI/4);
  ctx.fillStyle='#c89b43';ctx.fillRect(-size/2,-size/2,size,size);ctx.restore();
 }
 function frame(ctx){
  const background=ctx.createLinearGradient(0,0,W,H);
  background.addColorStop(0,'#fffdf8');background.addColorStop(.55,'#fffefa');
  background.addColorStop(1,'#fbf7ed');
  ctx.fillStyle=background;ctx.fillRect(0,0,W,H);
  // All borders remain within the printable area; no large oval or corner fills.
  ctx.fillStyle='#0a2b59';
  ctx.fillRect(0,0,W,17);ctx.fillRect(0,H-17,W,17);
  ctx.fillRect(0,0,17,H);ctx.fillRect(W-17,0,17,H);
  ctx.strokeStyle='#cda049';ctx.lineWidth=6;ctx.strokeRect(32,32,W-64,H-64);
  ctx.strokeStyle='#e4c98b';ctx.lineWidth=2;ctx.strokeRect(46,46,W-92,H-92);
  ctx.strokeStyle='#efe3c8';ctx.lineWidth=1;ctx.strokeRect(63,63,W-126,H-126);
  cornerMotif(ctx,64,64,1,1);
  cornerMotif(ctx,W-64,64,-1,1);
  cornerMotif(ctx,64,H-64,1,-1);
  cornerMotif(ctx,W-64,H-64,-1,-1);
 }
 function drawCertificate(record,logo){
  const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
  const ctx=canvas.getContext('2d',{alpha:false});frame(ctx);
  // Use the existing official blue emblem; no artificial school crest or seal.
  if(logo)ctx.drawImage(logo,(W-212)/2,66,212,212);
  ctx.fillStyle='#0b2855';
  centred(ctx,'MADRASAH AT-TOWFIQ',W/2,280,54,1130,'Georgia,"Times New Roman",serif','bold');
  ctx.fillStyle='#144379';
  centred(ctx,'مدرسة التوفيق',W/2,328,37,980,'"Traditional Arabic","Amiri",serif');
  thinRule(ctx,365,735,356);thinRule(ctx,865,1235,356);diamond(ctx,W/2,356,12);
  // Formal navy title band with simple gold edging.
  const ribbon=ctx.createLinearGradient(228,0,1372,0);
  ribbon.addColorStop(0,'#153e78');ribbon.addColorStop(.5,'#071e48');ribbon.addColorStop(1,'#153e78');
  roundRect(ctx,223,388,1154,91,15);
  ctx.fillStyle=ribbon;ctx.fill();
  ctx.strokeStyle='#cba14b';ctx.lineWidth=5;ctx.stroke();
  ctx.fillStyle='#f4dfa6';
  centred(ctx,'Certificate of Completion',W/2,433,60,1070,'Georgia,"Times New Roman",serif','bold');
  // Recipient and class take centre stage with generous vertical breathing room.
  ctx.fillStyle='#304565';
  centred(ctx,'This is to certify that',W/2,537,32,1030);
  ctx.fillStyle='#082d63';
  centred(ctx,record.student_name,W/2,613,71,1180,'Georgia,"Times New Roman",serif','bold italic');
  thinRule(ctx,335,755,667,'#d6af63');thinRule(ctx,845,1265,667,'#d6af63');diamond(ctx,W/2,667,12);
  ctx.fillStyle='#253b5e';
  centred(ctx,'has successfully completed the requirements of',W/2,719,31,1190);
  const panel=ctx.createLinearGradient(0,758,0,825);
  panel.addColorStop(0,'#fff9ea');panel.addColorStop(1,'#f8edce');
  roundRect(ctx,329,761,942,73,13);
  ctx.fillStyle=panel;ctx.fill();
  ctx.strokeStyle='#cda34e';ctx.lineWidth=2.5;ctx.stroke();
  ctx.fillStyle='#0a305f';
  centred(ctx,record.class_name,W/2,798,45,880,'Georgia,"Times New Roman",serif','bold');
  ctx.fillStyle='#304563';
  centred(ctx,'at Madrasah At-Towfiq',W/2,855,26,1080);
  centred(ctx,'In recognition of dedication, learning and exemplary Islamic character.',W/2,899,24,1220,'Georgia,"Times New Roman",serif','italic');
  // Date, year and real handwritten-signature area have distinct columns.
  thinRule(ctx,188,1412,949,'#e0c78e');
  ctx.fillStyle='#6a7282';
  centred(ctx,'DATE OF GRADUATION',335,977,17,310,'Arial, sans-serif','bold');
  centred(ctx,'ACADEMIC YEAR',790,977,17,310,'Arial, sans-serif','bold');
  centred(ctx,'ADMINISTRATOR SIGNATURE',1245,1029,16,370,'Arial, sans-serif','bold');
  ctx.fillStyle='#0a2d5a';
  centred(ctx,formatDate(record.graduation_date),335,1011,28,350,'Georgia,serif');
  centred(ctx,record.academic_year,790,1011,27,350,'Georgia,serif');
  thinRule(ctx,1051,1439,1001,'#19365a');
  // A clearly readable reference is placed above, not on, the bottom border.
  ctx.fillStyle='#51647c';
  centred(ctx,'Certificate No: '+record.reference,W/2,1067,17,1200,'Georgia,"Times New Roman",serif');
  return canvas;
 }
 async function logoImage(){
  return new Promise((resolve,reject)=>{
   const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error('Could not load the official Madrasah certificate logo'));
   img.src='/assets/at-towfiiq-certificate-logo.svg';
  });
 }
 function decodeJpeg(base64){
  const binary=atob(base64),out=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)out[i]=binary.charCodeAt(i);
  return out;
 }
 function buildPdf(images){
  if(!Array.isArray(images)||!images.length)throw Error('No certificates to export');
  const encoder=new TextEncoder(),chunks=[];let length=0;const positions=[0];
  const append=data=>{const buffer=typeof data==='string'?encoder.encode(data):data;chunks.push(buffer);length+=buffer.byteLength;};
  const object=(n,body)=>{positions[n]=length;append(n+' 0 obj\n'+body+'\nendobj\n');};
  const nPages=images.length;
  append('%PDF-1.4\n%At-Towfiq-class-completion\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  const pageIds=images.map((_,i)=>3+i*3);
  object(2,'<< /Type /Pages /Kids ['+pageIds.map(x=>x+' 0 R').join(' ')+'] /Count '+nPages+' >>');
  for(let i=0;i<images.length;i++){
   const {bytes,width,height}=images[i],page=3+3*i,picture=page+1,content=page+2;
   object(page,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 841.89 595.28] /Resources << /XObject << /Img '+picture+' 0 R >> >> /Contents '+content+' 0 R >>');
   positions[picture]=length;
   append(picture+' 0 obj\n<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+
    ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+bytes.byteLength+' >>\nstream\n');
   append(bytes);append('\nendstream\nendobj\n');
   const scale=Math.min(841.89/width,595.28/height);
   const w=(width*scale).toFixed(3),h=(height*scale).toFixed(3);
   const x=((841.89-width*scale)/2).toFixed(3),y=((595.28-height*scale)/2).toFixed(3);
   const instructions='q\n'+w+' 0 0 '+h+' '+x+' '+y+' cm\n/Img Do\nQ\n';
   object(content,'<< /Length '+encoder.encode(instructions).length+' >>\nstream\n'+instructions+'endstream');
  }
  const xref=length,count=3+3*nPages;
  append('xref\n0 '+count+'\n0000000000 65535 f \n');
  for(let i=1;i<count;i++)append(String(positions[i]).padStart(10,'0')+' 00000 n \n');
  append('trailer\n<< /Size '+count+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF');
  return new Blob(chunks,{type:'application/pdf'});
 }
 function download(blob,filename){
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
 }
 async function downloadCertificates(records){
  if(!records.length)throw Error('There are no certificates to download');
  const logo=await logoImage(),pages=[];
  for(const record of records){
   const canvas=drawCertificate(record,logo);
   pages.push({bytes:decodeJpeg(canvas.toDataURL('image/jpeg',.96).split(',')[1]),width:W,height:H});
  }
  const fileName=records.length===1?'MATT-Completion-'+records[0].reference+'.pdf':
   'MATT-Completion-'+records.length+'-pupils-'+records[0].graduation_date+'.pdf';
  download(buildPdf(pages),fileName);
 }
 function archiveRows(records){
  if(!records.length)return '<p class="small muted">No certificates issued yet. Select pupils above to create the first ones.</p>';
  return '<div class="table-scroll"><table class="table completion-archive-table"><thead><tr><th>Student</th><th>Completed class</th><th>Date</th><th>Certificate</th></tr></thead><tbody>'+
   records.map(x=>'<tr><td><strong>'+escape(x.student_name)+'</strong><small>'+escape(x.student_number)+'</small></td>'+
    '<td>'+escape(x.class_name)+'<small>'+escape(x.academic_year)+'</small></td><td>'+escape(formatDate(x.graduation_date))+'</td>'+
    '<td><button type="button" class="btn smol outline" data-completion-download="'+escape(x.id)+'">Download PDF</button></td></tr>').join('')+'</tbody></table></div>';
 }
 function mount({api,post,toast,confirmDialog}){
  const root=$('.completion-studio');if(!root)return;
  const date=$('#completion-date',root),year=$('#completion-academic-year',root);
  date.value=today();date.max=today();year.value=academicYear(date.value);
  const selected=()=>$$('input[name="student_ids"]:checked',root);
  const visible=()=>$$('.completion-student-row',root).filter(r=>!r.hidden);
  const refresh=()=>{
   const group=$('#completion-class-filter',root).value;
   const query=$('#completion-student-search',root).value.trim().toLowerCase();
   for(const row of $$('.completion-student-row',root)){
    row.hidden=(!!group&&row.dataset.completionClass!==group)||!!query&&!row.dataset.completionSearch.includes(query);
   }
   const candidates=visible().map(row=>$('input[name="student_ids"]',row)).filter(el=>!el.disabled);
   const all=$('#completion-select-all',root);
   all.checked=!!candidates.length&&candidates.every(x=>x.checked);
   all.indeterminate=candidates.some(x=>x.checked)&&!all.checked;
   $('#completion-selected-count',root).textContent=selected().length+' selected';
   $('#completion-generate',root).disabled=selected().length===0;
  };
  root.addEventListener('input',e=>{if(['completion-class-filter','completion-student-search'].includes(e.target.id))refresh();});
  root.addEventListener('change',e=>{
   if(e.target.id==='completion-date')year.value=academicYear(date.value);
   if(e.target.id==='completion-select-all'){
    for(const row of visible()){const checkbox=$('input[name="student_ids"]',row);if(!checkbox.disabled)checkbox.checked=e.target.checked;}
   }
   if(e.target.name==='student_ids'||e.target.id==='completion-select-all')refresh();
   if(e.target.id==='completion-class-filter')refresh();
  });
  root.addEventListener('submit',async e=>{
   if(e.target.id!=='completion-issue-form')return;
   e.preventDefault();
   const form=e.target,button=$('#completion-generate',root);
   if(button.disabled)return;
   const ids=selected().map(x=>x.value);
   if(!ids.length){toast('Select at least one student',true);return;}
   if(ids.length>60){toast('Issue up to 60 certificates at a time',true);return;}
   if(!form.elements.confirmed.checked){toast('Confirm the pupils have completed their classes',true);return;}
   const dateValue=date.value,academic=year.value.trim();
   const confirmed=await confirmDialog({title:'Issue class completion certificates?',
    message:'Issue '+ids.length+' official Madrasah certificate'+(ids.length===1?'':'s')+' for the pupils’ currently assigned classes?',
    details:'Each certificate is saved to the issue register and can be downloaded again. Issuing does not change the pupil’s class or send any email.',
    actionLabel:'Issue certificates',tone:'warning'});
   if(!confirmed)return;
   button.disabled=true;button.textContent='Issuing certificates…';
   try{
    const result=await post('/student-completion-certificates',{student_ids:ids,
     graduation_date:dateValue,academic_year:academic,confirm:'ISSUE_CLASS_COMPLETION_CERTIFICATES'});
    toast(result.created+' certificate'+(result.created===1?'':'s')+' issued'+(result.existing?' · '+result.existing+' previously issued reused':''));
    await refreshArchive();
    await downloadCertificates(result.items);
   }catch(err){console.error('Class certificate generation error',err);toast(err.message||'Could not issue or download certificates',true);}
   finally{button.textContent='Issue & download certificates';refresh();}
  });
  let archive=[];
  async function refreshArchive(){
   const list=$('#completion-archive-list',root);if(!list)return;
   try{const data=await api('/student-completion-certificates');archive=data.items||[];filterArchive();}
   catch(error){list.textContent='Unable to load issued certificates: '+error.message;}
  }
  function filterArchive(){
   const list=$('#completion-archive-list',root);if(!list)return;
   const term=$('#completion-archive-search',root).value.trim().toLowerCase();
   list.innerHTML=archiveRows(archive.filter(x=>
    [x.student_name,x.student_number,x.class_name,x.reference,x.academic_year].some(v=>String(v||'').toLowerCase().includes(term))));
  }
  root.addEventListener('input',e=>{if(e.target.id==='completion-archive-search')filterArchive();});
  root.addEventListener('click',async e=>{
   const btn=e.target.closest('[data-completion-download]');if(!btn)return;
   const record=archive.find(r=>r.id===btn.dataset.completionDownload);if(!record)return;
   btn.disabled=true;
   try{await downloadCertificates([record]);}
   catch(err){toast('Could not prepare certificate PDF: '+err.message,true);}
   finally{btn.disabled=false;}
  });
  refresh();refreshArchive();
 }
 window.MadrasahClassCertificates={html,mount,buildPdf,academicYear,renderCertificate:drawCertificate};
})();
