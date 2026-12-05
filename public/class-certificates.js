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
 function ornament(ctx,x,y,size,flipX=1,flipY=1){
  ctx.save();ctx.translate(x,y);ctx.scale(flipX,flipY);ctx.strokeStyle='#d4a23e';ctx.lineWidth=3;ctx.globalAlpha=.75;
  for(let i=0;i<7;i++){ctx.save();ctx.rotate(i*Math.PI/14);ctx.strokeRect(26+i*6,20+i*6,54,54);ctx.restore();}
  ctx.beginPath();ctx.arc(12,12,size*.56,0,Math.PI*.51);ctx.stroke();ctx.restore();
 }
 function centred(ctx,text,x,y,base=36,maxWidth=1280,font='Georgia,serif',weight='normal'){
  const value=String(text||'');let sz=base;
  do{ctx.font=weight+' '+sz+'px '+font; if(ctx.measureText(value).width<=maxWidth||sz<=23)break;sz-=2;}while(sz>22);
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(value,x,y,maxWidth);
 }
 function frame(ctx){
  const background=ctx.createLinearGradient(0,0,W,H);background.addColorStop(0,'#fffcf4');background.addColorStop(1,'#fffefd');
  ctx.fillStyle=background;ctx.fillRect(0,0,W,H);
  ctx.fillStyle='#072653';ctx.fillRect(0,0,W,23);ctx.fillRect(0,H-23,W,23);ctx.fillRect(0,0,23,H);ctx.fillRect(W-23,0,23,H);
  ctx.strokeStyle='#d2a13e';ctx.lineWidth=8;ctx.strokeRect(28,28,W-56,H-56);
  ctx.strokeStyle='#e6c788';ctx.lineWidth=3;ctx.strokeRect(41,41,W-82,H-82);
  ctx.strokeStyle='#e8d6ad';ctx.lineWidth=1;ctx.strokeRect(64,64,W-128,H-128);
  ctx.fillStyle='#0a3971';
  for(const [x,y,h,v] of [[27,27,1,1],[W-27,27,-1,1],[27,H-27,1,-1],[W-27,H-27,-1,-1]]){
   ctx.save();ctx.translate(x,y);ctx.scale(h,v);
   ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(282,0);ctx.bezierCurveTo(206,36,139,71,105,122);
   ctx.bezierCurveTo(68,157,35,221,0,291);ctx.closePath();ctx.fill();
   ornament(ctx,0,0,170);ctx.restore();
  }
 }
 function drawCertificate(record,logo){
  const canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;
  const ctx=canvas.getContext('2d',{alpha:false});frame(ctx);
  if(logo)ctx.drawImage(logo,(W-175)/2,70,175,175);
  ctx.fillStyle='#081e48';centred(ctx,'MADRASAH AT-TOWFIQ',W/2,275,58,1100,'Georgia,serif','bold');
  ctx.fillStyle='#113d77';centred(ctx,'مدرسة التوفيق',W/2,333,38,900,'"Traditional Arabic","Amiri",serif');
  ctx.strokeStyle='#c79a3f';ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(240,372);ctx.lineTo(1360,372);ctx.stroke();
  // Navy-and-gold central ribbon inspired by the approved certificate.
  const ribbon=ctx.createLinearGradient(235,0,1365,0);ribbon.addColorStop(0,'#123d7a');ribbon.addColorStop(.5,'#061b48');ribbon.addColorStop(1,'#123d7a');
  roundRect(ctx,215,398,1170,94,18);ctx.fillStyle=ribbon;ctx.fill();ctx.strokeStyle='#c79a3f';ctx.lineWidth=7;ctx.stroke();
  ctx.fillStyle='#f7d891';centred(ctx,'Certificate of Completion',W/2,445,63,1070,'Georgia,serif','bold');
  ctx.fillStyle='#122750';centred(ctx,'This is to certify that',W/2,548,38,1100);
  ctx.fillStyle='#092b64';centred(ctx,record.student_name,W/2,641,74,1210,'"Segoe Script","Georgia",serif','bold');
  ctx.strokeStyle='#c79a3f';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(325,689);ctx.lineTo(1275,689);ctx.stroke();
  ctx.fillStyle='#14284c';centred(ctx,'has successfully completed the requirements of',W/2,745,32,1200);
  ctx.fillStyle='#062956';centred(ctx,record.class_name,W/2,816,52,1100,'Georgia,serif','bold');
  ctx.fillStyle='#1d355e';centred(ctx,'at Madrasah At-Towfiq',W/2,870,29);
  ctx.fillStyle='#3d4564';centred(ctx,'In recognition of dedication, learning and exemplary Islamic character.',W/2,918,24,1280,'Georgia,serif');
  // Decorative seal is emblematic only: no fabricated signature.
  ctx.strokeStyle='#c79a3f';ctx.lineWidth=5;ctx.beginPath();ctx.arc(1430,796,62,0,Math.PI*2);ctx.stroke();
  ctx.strokeStyle='#d8b968';ctx.lineWidth=3;ctx.beginPath();ctx.arc(1430,796,53,0,Math.PI*2);ctx.stroke();
  ctx.fillStyle='#c99d3d';centred(ctx,'✦',1430,792,52,100);
  ctx.fillStyle='#082a55';centred(ctx,'AT-TOWFIQ',1430,830,15,120,'Georgia,serif','bold');
  ctx.strokeStyle='#19375c';ctx.lineWidth=2;
  ctx.beginPath();ctx.moveTo(210,1021);ctx.lineTo(655,1021);ctx.moveTo(960,1021);ctx.lineTo(1390,1021);ctx.stroke();
  ctx.fillStyle='#0b264f';
  centred(ctx,'Date of graduation: '+formatDate(record.graduation_date),432,994,23,530);
  centred(ctx,'Madrasah Administrator',1175,1046,25,460);
  centred(ctx,'Certificate No: '+record.reference+'     •     Academic year: '+record.academic_year,W/2,1090,20,1240);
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
   pages.push({bytes:decodeJpeg(canvas.toDataURL('image/jpeg',.93).split(',')[1]),width:W,height:H});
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
 window.MadrasahClassCertificates={html,mount,buildPdf,academicYear};
})();
