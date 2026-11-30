/* Lightweight reward stickers: one page, private digital awards, browser-only A4 print. */
(()=>{
 'use strict';
 const $=(s,root=document)=>root.querySelector(s);
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const palettes={
  navy:['#10336c','#fff','#f9d67a'],gold:['#fff0ba','#162d55','#c79526'],purple:['#663399','#fff','#f7c95c'],
  green:['#087a4f','#fff','#f1cf61'],red:['#ad2148','#fff','#f4d76e'],sky:['#a8e7ff','#173459','#d5a72f'],
  yellow:['#ffe765','#253e60','#c7931b'],mint:['#a3f4d7','#153d40','#cda139'],
  pink:['#f9cde5','#512457','#c99936'],orange:['#ffad45','#4a2555','#be8d32'],blue:['#125fa7','#fff','#e4bd55']
 };
 const colours=['navy','gold','purple','green','red','sky','yellow','mint','pink','orange','blue'];
 const icons=['🏆','📖','📚','🌟','⭐','✅','📈','🤝','❤️','🌙','✨','💎','🥇','✏️','🎓','💐','🕌'];
 const categories=['Achievement','Qur’an','Qaaidah','Islamic Studies','Homework','Attendance','Character','Effort'];
 const name=s=>[s.first_name,s.last_name].filter(Boolean).join(' ');
 const sticker=(t,size='')=>{
  const [bg,fg,border]=palettes[t.colour]||palettes.navy;
  return '<div class="sticker-token'+(size?' sticker-'+size:'')+'" style="--sticker-bg:'+bg+';--sticker-fg:'+fg+';--sticker-border:'+border+'">'+
   '<span class="sticker-icon">'+esc(t.icon)+'</span><strong>'+esc(t.title)+'</strong>'+
   '<small>'+esc(t.message||'Mā shā’ Allāh')+'</small><span class="sticker-stars">★ ★ ★</span></div>';
 };
 function html({templates=[],awards=[],students=[],classes=[],role='admin'}){
  const manage=role!=='parent',admin=role==='admin',active=templates.filter(t=>t.active);
  const roster=students.filter(s=>s.status==='active');
  const recent=awards.filter(a=>!a.revoked_at).slice(0,12);
  const options=active.map(t=>'<option value="'+esc(t.id)+'">'+esc(t.title)+'</option>').join('');
  const pupilOptions=roster.map(s=>'<option value="'+esc(s.id)+'">'+esc(name(s))+' · '+esc(s.student_no)+'</option>').join('');
  const classOptions=classes.map(c=>'<option value="'+esc(c.id)+'">'+esc(c.name)+'</option>').join('');
  return '<div class="stickers-workspace">'+
   '<div class="page-head"><div><h1>Reward stickers</h1><p>Recognise effort, celebrate progress and print classroom stickers — all in one place.</p></div>'+
   '<span class="tag blue">'+recent.length+' recent rewards</span></div>'+
   (manage?'<section class="surface stickers-award-panel"><div class="surface-head"><h3>Give a sticker</h3><span class="tag green">One simple action</span></div>'+
    '<form id="sticker-award-form"><div class="sticker-pick">'+active.map((t,i)=>'<label class="sticker-choice"><input type="radio" name="template_id" value="'+esc(t.id)+'" '+(i===0?'checked':'')+' required>'+sticker(t,'small')+'</label>').join('')+'</div>'+
    '<div class="form-grid stickers-form"><div class="field"><label for="sticker-target">Award to</label><select id="sticker-target" name="target"><option value="student">One pupil</option><option value="class">Whole class</option></select></div>'+
    '<div class="field" id="sticker-pupil"><label for="sticker-student">Student</label><select id="sticker-student" name="student_id" required><option value="">Choose pupil</option>'+pupilOptions+'</select></div>'+
    '<div class="field" id="sticker-class" hidden><label for="sticker-class-id">Class</label><select id="sticker-class-id" name="class_id"><option value="">Choose class</option>'+classOptions+'</select></div>'+
    '<div class="field wide"><label for="sticker-note">Teacher note (optional)</label><input id="sticker-note" name="note" maxlength="180" placeholder="e.g. Fantastic Qur’an revision today"></div></div>'+
    '<label class="check-row"><input type="checkbox" name="visible_to_parent" checked> Show this reward to the parent</label>'+
    '<div class="sticker-submit-row"><button type="submit" class="btn primary">Award sticker</button><span class="small muted">Digital reward saved to the pupil’s profile; no email is sent.</span></div></form></section>':
    '<section class="surface"><h3>My children’s achievements</h3><p class="muted small" style="margin-top:8px">A private record of the stickers awarded by the madrasah.</p></section>')+
   (manage?'<details class="surface sticker-extra"><summary><strong>Print sticker sheet</strong><span> A4 · save as PDF or print on adhesive paper</span></summary><form id="sticker-print-form" class="form-grid">'+
    '<div class="field"><label>Sticker design</label><select name="template_id">'+options+'</select></div>'+
    '<div class="field"><label>Sticker diameter</label><select name="size"><option value="40">40 mm (recommended)</option><option value="37">37 mm</option><option value="45">45 mm</option><option value="50">50 mm</option></select></div>'+
    '<div class="field"><label>Sheet contents</label><select name="mode"><option value="generic">Generic copies</option><option value="student">Personalised for one pupil</option><option value="class">One sticker per pupil in a class</option></select></div>'+
    '<div class="field" data-print-copies><label>Number of stickers</label><input type="number" name="copies" min="1" max="72" value="20"></div>'+
    '<div class="field" data-print-pupil hidden><label>Student</label><select name="student_id"><option value="">Choose pupil</option>'+pupilOptions+'</select></div>'+
    '<div class="field" data-print-class hidden><label>Class</label><select name="class_id"><option value="">Choose class</option>'+classOptions+'</select></div>'+
    '<div class="wide sticker-submit-row"><button class="btn primary" type="submit">Print / Save as PDF</button><span class="muted small">Printing does not award any digital stickers. Use A4 and actual size (100%) in your printer settings.</span></div></form></details>':'')+
   '<section class="surface"><div class="surface-head"><h3>Recently awarded</h3><span class="muted small">Private student reward history</span></div>'+
    (recent.length?'<div class="sticker-awards-list">'+recent.map(a=>'<article class="sticker-award-row">'+sticker(a,'tiny')+
      '<div class="grow"><strong>'+esc(name(a))+'</strong><p class="small muted">'+esc(a.title)+' · '+esc(String(a.awarded_at).slice(0,10))+(a.note?' · '+esc(a.note):'')+'</p></div>'+
      (admin?'<button type="button" class="btn smol outline" data-sticker-revoke="'+esc(a.id)+'">Revoke</button>':'')+
      '</article>').join('')+'</div>':'<p class="muted small">No stickers awarded yet. Select a sticker and a pupil above to get started.</p>')+
    '</section>'+
   (admin?'<details class="surface sticker-extra"><summary><strong>Manage sticker designs</strong><span> 15 designs ready to use · customise only when needed</span></summary>'+
    '<div class="sticker-template-list">'+templates.map(t=>'<button class="sticker-design-row" type="button" data-sticker-edit="'+esc(t.id)+'">'+esc(t.icon)+' <strong>'+esc(t.title)+'</strong> <span>'+esc(t.category)+(t.active?'':' · Disabled')+'</span></button>').join('')+'</div>'+
    '<form id="sticker-template-form" class="form-grid"><input type="hidden" name="id"><div class="field"><label>Title</label><input name="title" required maxlength="64" minlength="3" placeholder="e.g. Qaaidah Champion"></div>'+
    '<div class="field"><label>Short message</label><input name="message" maxlength="100" placeholder="Well done!"></div>'+
    '<div class="field"><label>Category</label><select name="category">'+categories.map(x=>'<option>'+esc(x)+'</option>').join('')+'</select></div>'+
    '<div class="field"><label>Colour</label><select name="colour">'+colours.map(x=>'<option>'+esc(x)+'</option>').join('')+'</select></div>'+
    '<div class="field"><label>Icon</label><select name="icon">'+icons.map(x=>'<option>'+esc(x)+'</option>').join('')+'</select></div>'+
    '<label class="check-row"><input type="checkbox" name="active" checked> Active (available for awards)</label>'+
    '<div class="wide"><button class="btn primary" type="submit">Save design</button><button class="btn white" type="reset">New design</button></div></form></details>':'')+
   '</div>';
 }
 function studentPanel(student,awards,manage){
  const items=awards.filter(a=>a.student_id===student.id&&!a.revoked_at);
  return '<section class="surface"><div class="surface-head"><h3>Earned reward stickers</h3><span class="tag blue">'+items.length+' sticker'+(items.length===1?'':'s')+'</span></div>'+
   (items.length?'<div class="sticker-gallery">'+items.map(a=>'<div class="sticker-earned">'+sticker(a)+
      '<div class="small muted">'+esc(String(a.awarded_at).slice(0,10))+'</div>'+(a.note?'<p class="small">'+esc(a.note)+'</p>':'')+'</div>').join('')+'</div>':
    '<p class="muted small">No stickers earned yet. New rewards will appear here.</p>')+
   (manage?'<button class="btn primary" data-action="nav" data-value="stickers" style="margin-top:18px">Give a sticker</button>':'')+'</section>';
 }
 function printSheet(template,entries,size){
  const [bg,fg,border]=palettes[template.colour]||palettes.navy;
  const count=entries.length;
  if(!count)throw Error('Select at least one pupil or sticker to print');
  const cols=Math.max(2,Math.floor(190/(size+3))),rows=Math.floor(276/(size+4)),perPage=cols*rows;
  const sheets=[];
  for(let start=0;start<count;start+=perPage){
   sheets.push('<div class="paper"><div class="grid">'+entries.slice(start,start+perPage).map(person=>
    '<div class="circle"><span class="sym">'+esc(template.icon)+'</span><strong>'+esc(template.title)+'</strong>'+
    '<small>'+esc(person||template.message||'Mā shā’ Allāh')+'</small><em>★ ★ ★</em></div>').join('')+'</div></div>');
  }
  const doc='<!doctype html><html><head><meta charset="utf-8"><title>At-Towfiq reward sticker sheet</title>'+
   '<style>@page{size:A4;margin:8mm}html,body{margin:0;background:#fff;font-family:Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}.paper{width:194mm;height:280mm;break-after:page;page-break-after:always;display:flex;align-items:flex-start;justify-content:center}.paper:last-child{break-after:auto}.grid{display:grid;grid-template-columns:repeat('+cols+','+size+'mm);grid-auto-rows:'+size+'mm;gap:3mm}.circle{width:'+size+'mm;height:'+size+'mm;box-sizing:border-box;border:1.3mm solid '+border+';outline:.25mm solid #d9c59b;outline-offset:-2.2mm;border-radius:50%;background:'+bg+';color:'+fg+';display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:2mm;overflow:hidden;break-inside:avoid}.circle .sym{font-size:'+Math.round(size*.36)+'mm;line-height:1.2}.circle strong{font-weight:900;font-size:'+Math.max(8,Math.round(size*.27))+'pt;line-height:1.04;margin-top:1mm}.circle small{font-size:'+Math.max(6,Math.round(size*.19))+'pt;line-height:1.12;margin-top:1mm;overflow-wrap:anywhere}.circle em{font-style:normal;color:'+border+';font-size:10pt;margin-top:1mm}@media screen{body{padding:10mm;background:#ddd}.paper{background:white;box-shadow:0 2px 10px #999;margin:auto auto 10mm}}</style></head><body>'+
   sheets.join('')+'</body></html>';
  const frame=document.createElement('iframe');
  frame.title='Printable Madrasah reward stickers';
  frame.style.cssText='position:fixed;left:-10000px;top:0;width:1px;height:1px;border:0';
  document.body.append(frame);
  frame.onload=()=>{frame.contentWindow.focus();frame.contentWindow.print();setTimeout(()=>frame.remove(),2000);};
  frame.srcdoc=doc;
 }
 function mount(state){
  const root=$('#content');if(!root)return;
  const templates=state.templates,students=state.students,classes=state.classes;
  root.addEventListener('change',e=>{
   const form=e.target.closest('#sticker-award-form');
   if(form&&e.target.name==='target'){
    const isClass=e.target.value==='class';
    $('#sticker-pupil',root).hidden=isClass;$('#sticker-class',root).hidden=!isClass;
    $('#sticker-student',root).required=!isClass;$('#sticker-class-id',root).required=isClass;
   }
   if(e.target.name==='mode'&&e.target.closest('#sticker-print-form')){
    const mode=e.target.value;
    $('[data-print-copies]',root).hidden=mode==='class';
    $('[data-print-pupil]',root).hidden=mode!=='student';
    $('[data-print-class]',root).hidden=mode!=='class';
   }
  });
  root.addEventListener('click',async e=>{
   const edit=e.target.closest('[data-sticker-edit]'),revoke=e.target.closest('[data-sticker-revoke]');
   if(edit){
    const template=templates.find(t=>t.id===edit.dataset.stickerEdit),form=$('#sticker-template-form',root);
    if(!template||!form)return;
    for(const key of ['id','title','message','category','colour','icon'])form.elements[key].value=template[key]||'';
    form.elements.active.checked=!!template.active;
    form.scrollIntoView({behavior:'smooth',block:'center'});return;
   }
   if(revoke){
    const id=revoke.dataset.stickerRevoke;
    const reason=await new Promise(resolve=>{
      const dialog=document.createElement('dialog');dialog.className='sticker-revoke-dialog';
      dialog.innerHTML='<form method="dialog"><h3>Revoke a sticker?</h3><p>Explain why this award was entered incorrectly. The correction is recorded for audit.</p><textarea name="reason" rows="3" minlength="8" required maxlength="220" placeholder="Reason for correction"></textarea><div><button class="btn white" value="cancel" formnovalidate>Cancel</button><button class="btn danger" value="revoke">Revoke sticker</button></div></form>';
      document.body.append(dialog);dialog.addEventListener('close',()=>{const v=dialog.returnValue==='revoke'?dialog.querySelector('textarea').value.trim():null;dialog.remove();resolve(v);},{once:true});
      dialog.showModal();
    });
    if(reason===null)return;
    if(reason.length<8){state.toast('Please enter a reason of at least eight characters',true);return;}
    try{await state.post('/stickers/awards',{id,reason},'PATCH');state.toast('Sticker revoked; audit history retained');await state.navigate('stickers');}
    catch(err){state.toast(err.message,true);}
   }
  });
  root.addEventListener('submit',async e=>{
   const form=e.target;
   if(!['sticker-award-form','sticker-print-form','sticker-template-form'].includes(form.id))return;
   e.preventDefault();const button=form.querySelector('[type="submit"]');if(button.disabled)return;
   button.disabled=true;
   try{
    const fd=new FormData(form),raw=Object.fromEntries(fd.entries());
    if(form.id==='sticker-award-form'){
     const chosen=raw.target==='class'?students.filter(s=>s.status==='active'&&s.class_id===raw.class_id).map(s=>s.id):[raw.student_id];
     if(!chosen.length||chosen.some(x=>!x))throw Error('Choose a pupil or a class with enrolled pupils');
     if(chosen.length>60)throw Error('Choose a class with at most 60 pupils');
     const result=await state.post('/stickers/awards',{student_ids:chosen,template_id:raw.template_id,note:raw.note,visible_to_parent:fd.has('visible_to_parent')});
     state.toast(result.awarded+' reward sticker'+(result.awarded===1?'':'s')+' awarded');
     await state.navigate('stickers');
    }else if(form.id==='sticker-template-form'){
     const payload={...raw,active:fd.has('active')};const edit=!!payload.id;if(!edit)delete payload.id;
     await state.post('/stickers/templates',payload,edit?'PATCH':'POST');
     state.toast('Sticker design saved');await state.navigate('stickers');
    }else{
     const template=templates.find(t=>t.id===raw.template_id);
     if(!template)throw Error('Choose a sticker design');
     const chosen=raw.mode==='class'?students.filter(s=>s.status==='active'&&s.class_id===raw.class_id).map(name):
      raw.mode==='student'?[name(students.find(s=>s.id===raw.student_id)||{})]:Array(Math.min(72,Math.max(1,Number(raw.copies)||20))).fill('');
     if(raw.mode!=='generic'&&(!chosen.length||chosen.some(x=>!x)))throw Error('Choose a pupil or an enrolled class');
     printSheet(template,chosen,Number(raw.size)||40);
    }
   }catch(error){state.toast(error.message,true);}
   finally{button.disabled=false;}
  });
 }
 window.MadrasahStickers={html,mount,studentPanel};
})();
