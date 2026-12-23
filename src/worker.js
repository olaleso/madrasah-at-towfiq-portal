import {groupFamilyFeeRows,allocateFamilyPayment} from './family-billing.mjs';
import {loadCommunity,saveCommunity,validateCommunityEntry,publicCommunity,COMMUNITY_LIMIT} from './masjid-community.mjs';
import {validateLegacyBatch,validateLegacyRow,matchExistingLegacy,validLegacyDate,normalizeLegacyPhone} from './legacy-students.mjs';
import {legacyMigrationEmail,LEGACY_MIGRATION_SUBJECT} from './legacy-migration-email.mjs';
const ROLES = ['admin','staff','teacher','parent'];

const QURAN_SURAHS='Al-Fatihah|Al-Baqarah|Aal-Imran|An-Nisa|Al-Maidah|Al-Anam|Al-Araf|Al-Anfal|At-Tawbah|Yunus|Hud|Yusuf|Ar-Rad|Ibrahim|Al-Hijr|An-Nahl|Al-Isra|Al-Kahf|Maryam|Ta-Ha|Al-Anbiya|Al-Hajj|Al-Muminun|An-Nur|Al-Furqan|Ash-Shuara|An-Naml|Al-Qasas|Al-Ankabut|Ar-Rum|Luqman|As-Sajdah|Al-Ahzab|Saba|Fatir|Ya-Sin|As-Saffat|Sad|Az-Zumar|Ghafir|Fussilat|Ash-Shura|Az-Zukhruf|Ad-Dukhan|Al-Jathiyah|Al-Ahqaf|Muhammad|Al-Fath|Al-Hujurat|Qaf|Adh-Dhariyat|At-Tur|An-Najm|Al-Qamar|Ar-Rahman|Al-Waqiah|Al-Hadid|Al-Mujadilah|Al-Hashr|Al-Mumtahanah|As-Saff|Al-Jumuah|Al-Munafiqun|At-Taghabun|At-Talaq|At-Tahrim|Al-Mulk|Al-Qalam|Al-Haqqah|Al-Maarij|Nuh|Al-Jinn|Al-Muzzammil|Al-Muddaththir|Al-Qiyamah|Al-Insan|Al-Mursalat|An-Naba|An-Naziat|Abasa|At-Takwir|Al-Infitar|Al-Mutaffifin|Al-Inshiqaq|Al-Buruj|At-Tariq|Al-Ala|Al-Ghashiyah|Al-Fajr|Al-Balad|Ash-Shams|Al-Layl|Ad-Duha|Ash-Sharh|At-Tin|Al-Alaq|Al-Qadr|Al-Bayyinah|Az-Zalzalah|Al-Adiyat|Al-Qariah|At-Takathur|Al-Asr|Al-Humazah|Al-Fil|Quraysh|Al-Maun|Al-Kawthar|Al-Kafirun|An-Nasr|Al-Masad|Al-Ikhlas|Al-Falaq|An-Nas'.split('|');
const QURAN_VERSE_COUNTS=[7,286,200,176,120,165,206,75,129,109,123,111,43,52,99,128,111,110,98,135,112,78,118,64,77,227,93,88,69,60,34,30,73,54,45,83,182,88,75,85,54,53,89,59,37,35,38,29,18,45,60,49,62,55,78,96,29,22,24,13,14,11,11,18,12,12,30,52,52,44,28,28,20,56,40,31,50,40,46,42,29,19,36,25,22,17,19,26,30,20,15,21,11,8,8,19,5,8,8,11,11,8,3,9,5,4,7,3,6,3,5,4,5,6];
// Surah and ayah bounds use the standard 6236-verse (Kufan) numbering.
function checkQuranRange(b){
 const start=QURAN_SURAHS.indexOf(String(b.surah_from||''));
 const end=QURAN_SURAHS.indexOf(String(b.surah_to||''));
 if(start<0||end<0)error('Choose valid starting and ending Surahs');
 const firstVerse=Number(b.verse_from),lastVerse=Number(b.verse_to);
 if(!Number.isInteger(firstVerse)||firstVerse<1||firstVerse>QURAN_VERSE_COUNTS[start])
  error('From verse must be between 1 and '+QURAN_VERSE_COUNTS[start]+' for '+QURAN_SURAHS[start]);
 if(!Number.isInteger(lastVerse)||lastVerse<1||lastVerse>QURAN_VERSE_COUNTS[end])
  error('To verse must be between 1 and '+QURAN_VERSE_COUNTS[end]+' for '+QURAN_SURAHS[end]);
 if(end<start||(start===end&&lastVerse<firstVerse))
  error('Ending Surah/verse cannot come before starting Surah/verse');
}

const DAY = 86400;
const SESSION_AGE = 7 * DAY;
const iso = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const enc = new TextEncoder();
const b64 = a => btoa(String.fromCharCode(...new Uint8Array(a)));
const from64 = s => Uint8Array.from(atob(s), x=>x.charCodeAt(0));
const random = (size=32) => b64(crypto.getRandomValues(new Uint8Array(size))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
async function sha(str){return b64(await crypto.subtle.digest('SHA-256',enc.encode(str)));}
// Cloudflare Workers WebCrypto limits a single PBKDF2 derivation to 100,000 iterations.
// Prefix all new hashes with their scheme and iteration count. Older local-preview
// accounts used an unversioned 210,000-iteration hash; retain verification for them.
const PASSWORD_ROUNDS = 100000;
const LEGACY_PASSWORD_ROUNDS = 210000;
const PASSWORD_SCHEME = 'pbkdf2-sha256';
async function passwordDerive(pass,salt,rounds){
 const k=await crypto.subtle.importKey('raw',enc.encode(String(pass)), 'PBKDF2',false,['deriveBits']);
 return b64(await crypto.subtle.deriveBits({name:'PBKDF2',salt:from64(salt),iterations:rounds,hash:'SHA-256'},k,256));
}
async function passwordHash(pass,salt){
 return `${PASSWORD_SCHEME}:${PASSWORD_ROUNDS}:${await passwordDerive(pass,salt,PASSWORD_ROUNDS)}`;
}
async function verifyPassword(pass,salt,stored){
 const hash=String(stored||'');
 const parts=hash.split(':');
 const versioned=parts.length===3&&parts[0]===PASSWORD_SCHEME;
 const rounds=versioned?Number(parts[1]):LEGACY_PASSWORD_ROUNDS;
 const digest=versioned?parts[2]:hash;
 if(!digest||![PASSWORD_ROUNDS,LEGACY_PASSWORD_ROUNDS].includes(rounds))return false;
 try {return await safeEqual(await passwordDerive(pass,salt,rounds),digest);}
 catch(err){
  if(rounds===LEGACY_PASSWORD_ROUNDS && err?.name==='NotSupportedError')
   error('Legacy password cannot be verified on Cloudflare. Contact an administrator for a password reset.',409);
  throw err;
 }
}
async function safeEqual(a,b){const x=enc.encode(a||'');const y=enc.encode(b||'');let d=x.length^y.length;for(let i=0;i<Math.max(x.length,y.length);i++) d |= (x[i]||0)^(y[i]||0);return d===0;}
const short = (x,n=220)=>String(x??'').trim().slice(0,n);
const email = x=>short(x,254).toLowerCase();
const json = (body,status=200,headers={})=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
function error(message,status=400){throw Object.assign(new Error(message),{status});}
async function input(req){if(Number(req.headers.get('content-length')||0)>120000) error('Request too large',413);let b;try{b=await req.json();}catch{error('A valid JSON request is required');}if(typeof b!=='object'||!b||Array.isArray(b)) error('Invalid request body');return b;}
async function all(db,sql,...bind){return (await db.prepare(sql).bind(...bind).all()).results||[];}
async function first(db,sql,...bind){return db.prepare(sql).bind(...bind).first();}
async function run(db,sql,...bind){return db.prepare(sql).bind(...bind).run();}
const nowDate=()=>new Date().toISOString().slice(0,10);
// Absent notices use the local Bolton calendar day rather than UTC near midnight.
const schoolLocalDate=()=>{
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const val=type=>parts.find(p=>p.type===type)?.value||'';
 return [val('year'),val('month'),val('day')].join('-');
};
const nextIso=(seconds)=>new Date(Date.now()+seconds*1000).toISOString();
const isDate = s=> /^\d{4}-\d{2}-\d{2}$/.test(String(s||'')) && !Number.isNaN(Date.parse(s+'T00:00:00Z'));
const isDbsDate = date=>isDate(date)&&new Date(date+'T00:00:00Z').toISOString().slice(0,10)===date;
const isMoney = x=>Number.isInteger(Number(x))&&Number(x)>=0&&Number(x)<=100000000;
function requireRole(user,...roles){if(!roles.includes(user.role)) error('You do not have permission to perform this action',403);}
function consented(req){const origin=req.headers.get('origin');if(origin&&origin!==new URL(req.url).origin)error('Invalid origin',403);const site=req.headers.get('sec-fetch-site');if(site&&!['same-origin','none'].includes(site))error('Cross-site request blocked',403);}
function cookie(req){return req.headers.get('cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith('at_session='))?.slice(11)||'';}
function setCookie(req,token,age){const secure=new URL(req.url).protocol==='https:'?'; Secure':'';return `at_session=${token}; HttpOnly; Path=/; SameSite=Lax${secure}; Max-Age=${age}`;}
async function session(req,env){
 const token=cookie(req);if(!token)return null;
 const digest=await sha(token);
 const user=await first(env.DB,`SELECT u.id,u.name,u.email,u.role,u.active,s.csrf_hash,s.token_hash FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?`,digest,iso());
 if(!user?.active)return null;
 if(req.headers.get('x-portal-view')==='family' && user.role!=='parent'){
  const linked=await first(env.DB,"SELECT id FROM students WHERE parent_id=? AND status='active' LIMIT 1",user.id);
  if(!linked)error('Family access is not enabled for this account',403);
  user.primary_role=user.role;
  user.role='parent'; // Restrict ALL API calls to parent permissions in Family view.
 }
 return user;
}
// Session response constructed separately so cookie is always set on login.
async function signedIn(req,env,user){
 const token=random(32),csrf=random(24);
 await run(env.DB,'INSERT INTO sessions(token_hash,csrf_hash,user_id,expires_at) VALUES(?,?,?,?)',await sha(token),await sha(csrf),user.id,nextIso(SESSION_AGE));
 const family=await first(env.DB,"SELECT id FROM students WHERE parent_id=? AND status='active' LIMIT 1",user.id);
 return json({ok:true,user:{id:user.id,name:user.name,email:user.email,role:user.role,has_family:!!family},csrf},200,{'Set-Cookie':setCookie(req,token,SESSION_AGE)});
}
async function audit(db,user,action,entity,entity_id='',detail=''){await run(db,'INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)',id(),user?.id||null,action,entity,entity_id,short(detail,600));}
function studentScope(user,alias='s'){if(user.role==='admin'||user.role==='staff')return {where:'1=1',args:[]};if(user.role==='teacher')return {where:`${alias}.class_id IN (SELECT id FROM classes WHERE teacher_id=?)`,args:[user.id]};return {where:`${alias}.parent_id=?`,args:[user.id]};}
async function permittedStudent(db,user,sid){const s=await first(db,'SELECT * FROM students WHERE id=?',sid);if(!s)error('Student not found',404);if(['admin','staff'].includes(user.role))return s;if(user.role==='parent'&&s.parent_id===user.id)return s;if(user.role==='teacher'){const c=await first(db,'SELECT id FROM classes WHERE id=? AND teacher_id=?',s.class_id,user.id);if(c)return s;}error('You are not assigned to this student',403);}

const DBS_RETENTION_DAYS=180;
const DBS_MAX_FILE_BYTES=3*1024*1024;
const dbsDayDiff=(date,base=schoolLocalDate())=>Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(base+'T00:00:00Z'))/86400000);
const dbsNotice=(due,base=schoolLocalDate())=>{
 const days=dbsDayDiff(due,base);
 return {days_remaining:days,alert:days<0?'overdue':days<=60?'due_soon':'current'};
};
async function purgeExpiredInAppNotifications(env){
 if(!env.DB)return;
 // A short-term operational inbox, not an indefinite archive of children’s records.
 await run(env.DB,"DELETE FROM portal_notifications WHERE created_at < datetime('now','-365 days')");
}
async function purgeOldDbsDocuments(env){
 if(!env.DB||!env.DBS_FILES)return 0;
 const records=await all(env.DB,"SELECT id,document_key FROM staff_dbs_checks WHERE document_key IS NOT NULL AND document_purge_after<=? LIMIT 150",iso());
 let count=0;
 for(const rec of records){
  await env.DBS_FILES.delete(rec.document_key);
  await run(env.DB,'UPDATE staff_dbs_checks SET document_key=NULL,document_mime=NULL,document_uploaded_at=NULL,document_purge_after=NULL WHERE id=? AND document_key=?',rec.id,rec.document_key);
  count++;
 }
 return count;
}


/*
 * Private, provider-independent notifications. Never put safeguarding, medical,
 * message text or detailed behaviour notes into the notification body.
 * A new notification is only delivered to the currently linked user account.
 * UNIQUE(recipient_id,kind,source_id) makes retries idempotent.
 */
async function createInboxNotification(db,recipientId,studentId,kind,sourceId,title,body,targetPage){
 if(!recipientId)return;
 try{
  await run(db,'INSERT OR IGNORE INTO portal_notifications(id,recipient_id,student_id,kind,source_id,title,body,target_page) VALUES(?,?,?,?,?,?,?,?)',
   id(),recipientId,studentId||null,kind,String(sourceId),short(title,160),short(body,300),targetPage);
 }catch(err){console.error('Private in-app notification could not be saved',err);}
}
async function notifyLinkedGuardianInApp(db,studentId,kind,sourceId,title,body,targetPage){
 try{
  const linked=await first(db,`SELECT s.parent_id,s.first_name,s.last_name
    FROM students s JOIN users u ON u.id=s.parent_id AND u.active=1
    WHERE s.id=? AND s.status='active'`,studentId);
  if(!linked?.parent_id)return;
  const display=[linked.first_name,linked.last_name].filter(Boolean).join(' ');
  await createInboxNotification(db,linked.parent_id,studentId,kind,sourceId,title,
   body.replace('{student}',display),targetPage);
 }catch(err){console.error('Guardian in-app notification unavailable',err);}
}

const FIELDS_STUDENT=['first_name','last_name','dob','gender','class_id','parent_id','phone','address','medical_notes','status'];
const CATALOG=[
 ['talking','Talking repeatedly during lessons',-1],['instructions','Not following instructions',-1],['distracting','Distracting other pupils',-1],['unprepared','Being unprepared for lessons repeatedly',-1],['lateness','Repeated lateness without a valid reason',-1],
 ['disrespect','Disrespectful language',-2],['disruption','Deliberately disrupting the lesson',-2],['refusal','Refusing to follow reasonable instructions',-2],['disturbing','Repeatedly disturbing other pupils’ learning',-2],['arguing','Arguing aggressively with another pupil',-3],['swearing','Swearing or using offensive language',-3],['damage','Deliberately damaging property',-4],['bullying','Bullying or repeated intimidation',-5],['threatening','Threatening another pupil',-5],['fighting','Fighting or physical aggression',-5],['harassment','Serious harassment or discriminatory abuse',-5],
 ['punctual','Arriving on time',1],['equipment','Bringing all books and equipment',1],['homework','Completing homework',1],['manners','Showing excellent manners',1],['following','Following instructions promptly',1],['participation','Participating positively in class',1],['helping','Helping another student',2],['respect','Showing exceptional respect to teachers',2],['hifdh-effort','Excellent effort in Qur’an memorisation',2],['leadership','Demonstrating leadership and responsibility',2],['resolution','Helping resolve a disagreement peacefully',3],['improvement','Outstanding improvement in behaviour',3],['kindness','Exceptional act of kindness or character',3]
].map(([code,label,points])=>({code,label,points,category:points>0?'positive':'concern'}));
async function mail(env,to,subject,html,options={}){
 const e=id();
 if(!env.RESEND_API_KEY||!env.EMAIL_FROM){
  await run(env.DB,'INSERT INTO email_log(id,recipient,subject,status,error) VALUES(?,?,?,?,?)',
   e,to,subject,'not_configured','Resend API key or sender not configured');
  return {sent:false,error:'Resend API key or sender not configured',status:0};
 }
 try{
  const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{
   'Authorization':`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'
  },body:JSON.stringify({from:env.EMAIL_FROM,to:[to],subject,html,
   ...(options.replyTo?{reply_to:options.replyTo}:{})})});
  if(!r.ok){
   let detail='';
   try{const response=await r.json();detail=String(response?.message||response?.error||'').slice(0,180);}catch{}
   throw Object.assign(new Error('Provider returned '+r.status+(detail?': '+detail:'')),{status:r.status});
  }
  await run(env.DB,'INSERT INTO email_log(id,recipient,subject,status) VALUES(?,?,?,?)',
   e,to,subject,'sent');
  return {sent:true,status:r.status};
 }catch(err){
  const message=short(err.message,280);
  await run(env.DB,'INSERT INTO email_log(id,recipient,subject,status,error) VALUES(?,?,?,?,?)',
   e,to,subject,'failed',message);
  return {sent:false,status:err.status||0,error:message};
 }
}

// Resend's standard API limit is commonly two requests per second.
// Use a conservative sequential pace instead of bursts of five parallel
// requests. Stop immediately on 429 so other notices stay queued for retry.
// Keep each execution bounded to leave time for D1 writes in waitUntil.
export async function dispatchLegacyMigrationNotices(env,maxCount=30){
 if(!env.DB||!env.RESEND_API_KEY||!env.EMAIL_FROM)return 0;
 const db=env.DB;
 const notices=await all(db,`SELECT * FROM legacy_migration_notices
   WHERE attempts<4 AND
    (status IN ('pending','failed') OR
     (status='sending' AND updated_at<datetime('now','-15 minutes')))
   ORDER BY created_at,id LIMIT ?`,Math.min(Math.max(1,maxCount),30));
 let sent=0;
 for(const notice of notices){
  const claimed=await run(db,`UPDATE legacy_migration_notices SET status='sending',
   attempts=attempts+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND attempts<4 AND
   (status IN ('pending','failed') OR
    (status='sending' AND updated_at<datetime('now','-15 minutes')))`,notice.id);
  if(Number(claimed.meta?.changes??1)!==1)continue;
  let rateLimited=false;
  try{
   let ids;
   try{ids=JSON.parse(notice.student_ids_json);}catch{ids=[];}
   if(!Array.isArray(ids)||ids.length<1||ids.length>100)throw Error('Invalid notice student list');
   const children=await all(db,`SELECT id,student_no,first_name,last_name
    FROM students WHERE id IN (${ids.map(()=>'?').join(',')}) ORDER BY last_name,first_name`,...ids);
   if(children.length!==ids.length)throw Error('Some pupil records could not be located');
   const html=legacyMigrationEmail({guardianName:notice.guardian_name,children});
   const outcome=await mail(env,notice.guardian_email,LEGACY_MIGRATION_SUBJECT,html,
    {replyTo:'admissions@attowfiqmasjid.org'});
   if(!outcome.sent){
    rateLimited=outcome.status===429;
    throw Error(outcome.error||'Email provider did not accept the message');
   }
   await run(db,`UPDATE legacy_migration_notices SET status='sent',sent_at=?,
    last_error='',updated_at=CURRENT_TIMESTAMP WHERE id=?`,iso(),notice.id);
   sent++;
  }catch(err){
   await run(db,`UPDATE legacy_migration_notices SET status='failed',
    last_error=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,short(err.message,280),notice.id);
  }
  if(rateLimited)break;
  await new Promise(resolve=>setTimeout(resolve,650));
 }
 return sent;
}


const LEGACY_ONBOARD_SUBJECT='Welcome to Madrasah At-Towfiq | Your family portal access';
export function legacyOnboardingHtml(name,children,activationUrl='',existingStaff=false,resetUrl=''){
 const guardian=escapeHtml(short(name||'Parent / Guardian',100));
 const rows=children.map(x=>'<tr><td style="padding:10px;border-bottom:1px solid #e3eaf4">'+escapeHtml(x.first_name+' '+x.last_name)+'</td><td style="padding:10px;border-bottom:1px solid #e3eaf4">'+escapeHtml(x.student_no)+'</td></tr>').join('');
 const activated=Boolean(activationUrl);
 const link=escapeHtml(activationUrl||'https://portal.attowfiqmasjid.org/');
 const recovery=resetUrl?escapeHtml(resetUrl):'';
 return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#edf2f8;font-family:Arial,sans-serif;color:#263e60"><table width="100%" role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:30px 12px"><table role="presentation" cellpadding="0" cellspacing="0" width="590" style="max-width:100%;background:white;border-radius:14px;overflow:hidden"><tr><td style="background:#112d58;padding:27px;text-align:center;color:white"><img src="https://portal.attowfiqmasjid.org/assets/at-towfiq-madrasah-logo.png" width="165" alt="Madrasah At-Towfiq" style="background:white;padding:7px;border-radius:8px"><p style="color:#dfc28c;font-size:12px;letter-spacing:2px">MADRASAH AT-TOWFIQ · BOLTON</p><p lang="ar" dir="rtl" style="font-size:22px">السَّلَامُ عَلَيْكُمْ وَرَحْمَةُ اللَّهِ وَبَرَكَاتُهُ</p></td></tr><tr><td style="padding:32px"><p style="font-size:12px;color:#987338;font-weight:bold">WELCOME TO YOUR MADRASAH FAMILY PORTAL</p><h1 style="font:normal 28px Georgia,serif;color:#15315a">Welcome to your Madrasah family portal</h1><p>Assalāmu ʿalaykum, <strong>${guardian}</strong>,</p><p style="line-height:1.7">We are pleased to welcome you to the Madrasah At-Towfiq family portal. Your child's existing madrasah registration has been carried over to our secure system, where you can stay connected with their learning and school updates.</p><p>The following student record(s) have been linked to your family account:</p><table width="100%" style="border-collapse:collapse;color:#304968"><tr><th align="left">Student</th><th align="left">Registration number</th></tr>${rows}</table><p style="line-height:1.7">${activated?'Please activate your parent account using the secure, one-time link below and choose your own password. Once activated, you can view your children’s learning progress, homework, attendance and school communications.':`Your email is associated with an existing portal account. You can sign in using your existing password, or securely set a new password using the separate link below. ${existingStaff?'After signing in, select Family view to see your linked children.':'Once signed in, your linked children will appear in your family portal.'}`}</p>${!activated&&resetUrl?`<p style="margin:22px 0 12px"><a href="${recovery}" style="display:inline-block;background:#24559a;color:white;padding:15px 22px;border-radius:8px;text-decoration:none;font-weight:bold">Set or reset my password</a></p>`:''}<p style="margin:16px 0"><a href="${link}" style="display:inline-block;${activated?'background:#24559a;color:white;':'border:1px solid #24559a;color:#24559a;'}padding:15px 22px;border-radius:8px;text-decoration:none;font-weight:bold">${activated?'Activate my parent account':'Open my family portal'}</a></p>${activated?'<p style="font-size:13px;color:#60758e">Your secure activation link expires in 7 days and can be used only once. If expired, contact the madrasah for a new invitation.</p>':`<p style="font-size:13px;color:#60758e">${resetUrl?'This secure password-reset link expires in 30 minutes and can be used only once.':'If you cannot sign in, select Forgot password on the portal login screen.'} Your existing password remains valid until you change it.</p>`}<p style="line-height:1.7">Please review the available details after signing in and contact the school to correct anything missing or inaccurate. Never email confidential medical or safeguarding details.</p><p>Jazākum Allāhu khayran,<br><strong>Madrasah At-Towfiq Administration</strong></p></td></tr><tr><td style="padding:23px;background:#f3f6fb;text-align:center;color:#61738e;font-size:12px">24 Punch Street, Bolton, BL3 5BJ, United Kingdom<br><a href="https://attowfiqmasjid.org">attowfiqmasjid.org</a> · <a href="mailto:admissions@attowfiqmasjid.org">admissions@attowfiqmasjid.org</a></td></tr></table></td></tr></table></body></html>`;
}
async function dispatchLegacyParentOnboarding(env,maxCount=10){
 if(!env.DB||!env.RESEND_API_KEY||!env.EMAIL_FROM)return 0;
 const db=env.DB,rows=await all(db,`SELECT * FROM legacy_parent_onboarding
  WHERE attempts<4 AND (status IN ('pending','failed') OR
  (status='sending' AND updated_at<datetime('now','-15 minutes')))
  ORDER BY created_at,id LIMIT ?`,Math.min(10,Math.max(1,maxCount)));
 let accepted=0;
 for(const item of rows){
  const claim=await run(db,`UPDATE legacy_parent_onboarding SET status='sending',attempts=attempts+1,updated_at=CURRENT_TIMESTAMP
   WHERE id=? AND attempts<4 AND (status IN ('pending','failed') OR
   (status='sending' AND updated_at<datetime('now','-15 minutes')))`,item.id);
  // Cloudflare D1 reports changes in meta.changes. The Node SQLite smoke
  // adapter returns changes directly; require an actual claim in both.
  if(Number(claim.meta?.changes ?? claim.changes ?? 0)!==1)continue;
  let rateLimited=false;
  try{
   const uid=item.user_id;
   const account=await first(db,'SELECT id,email,role,active,password_hash FROM users WHERE id=?',uid);
   if(!account||email(account.email)!==item.guardian_email)throw Error('Guardian account requires manual review');
   if(account.password_hash&&!account.active)throw Error('Deactivated account requires manual review');
   const ids=JSON.parse(item.student_ids_json);
   if(!Array.isArray(ids)||!ids.length||ids.length>100)throw Error('Invalid linked pupil list');
   const children=await all(db,`SELECT id,student_no,first_name,last_name,parent_id FROM students
    WHERE id IN (${ids.map(()=>'?').join(',')})`,...ids);
   if(children.length!==ids.length||children.some(c=>c.parent_id!==uid))throw Error('Guardian link changed; manual review required');
   let link='',resetLink='';
   if(account.active&&account.password_hash){
    const token=random(32);
    await db.batch([
     db.prepare("DELETE FROM auth_tokens WHERE user_id=? AND purpose='reset'").bind(uid),
     db.prepare('INSERT INTO auth_tokens(token_hash,user_id,purpose,expires_at) VALUES(?,?,?,?)')
      .bind(await sha(token),uid,'reset',nextIso(1800))
    ]);
    resetLink='https://portal.attowfiqmasjid.org/?reset='+encodeURIComponent(token);
   }
   if(!account.active||!account.password_hash){
    const token=random(32);
    await db.batch([
     db.prepare("DELETE FROM auth_tokens WHERE user_id=? AND purpose='invite'").bind(uid),
     db.prepare('INSERT INTO auth_tokens(token_hash,user_id,purpose,expires_at) VALUES(?,?,?,?)')
      .bind(await sha(token),uid,'invite',nextIso(7*DAY))
    ]);
    link='https://portal.attowfiqmasjid.org/?invite='+encodeURIComponent(token);
   }
   const html=legacyOnboardingHtml(item.guardian_name,children,link,account.role!=='parent',resetLink);
   const result=await mail(env,item.guardian_email,LEGACY_ONBOARD_SUBJECT,html,
    {replyTo:'admissions@attowfiqmasjid.org'});
   if(!result.sent){
    rateLimited=result.status===429;
    throw Error(result.error||'Provider rejected onboarding email');
   }
   await run(db,`UPDATE legacy_parent_onboarding SET status='sent',sent_at=?,last_error='',updated_at=CURRENT_TIMESTAMP WHERE id=?`,iso(),item.id);
   accepted++;
  }catch(err){
   await run(db,`UPDATE legacy_parent_onboarding SET status='failed',last_error=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,short(err.message,280),item.id);
  }
  if(rateLimited)break;
  await new Promise(resolve=>setTimeout(resolve,650));
 }
 return accepted;
}
function passwordResetEmailHtml(accountName,resetUrl,contactAddress){
 const person=escapeHtml(short(accountName||'Portal user',100));
 const link=escapeHtml(resetUrl);
 const support=escapeHtml(contactAddress||'admissions@attowfiqmasjid.org');
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Reset your Madrasah At-Towfiq password</title><style>@media(max-width:600px){.reset-wrap{width:100%!important}.reset-pad{padding:25px 21px!important}.reset-btn{display:block!important;text-align:center!important}}</style></head>
 <body style="margin:0;background:#f2f5fa;color:#233a61;font-family:Arial,Helvetica,sans-serif"><span style="display:none!important;max-height:0;opacity:0;overflow:hidden">Secure account recovery — your one-time link expires in 30 minutes.</span>
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2f5fa"><tr><td align="center" style="padding:35px 14px">
 <table role="presentation" width="580" class="reset-wrap" cellspacing="0" cellpadding="0" style="max-width:580px;width:100%;background:#fff;border:1px solid #dce8f5;border-radius:18px;overflow:hidden">
 <tr><td style="padding:27px 34px;background:#172e57;text-align:center"><img src="https://portal.attowfiqmasjid.org/assets/at-towfiq-madrasah-logo.png" alt="Madrasah At-Towfiq" width="180" style="display:block;width:180px;margin:0 auto 15px;max-width:80%;background:#fff;padding:7px;border-radius:8px"><p style="margin:0;color:#bed7f9;font-size:11px;letter-spacing:2px">MADRASAH AT-TOWFIQ · BOLTON</p></td></tr>
 <tr><td class="reset-pad" style="padding:38px 41px 31px">
 <p style="font-size:11px;letter-spacing:1.5px;font-weight:bold;color:#3769b9">ACCOUNT SECURITY</p>
 <h1 style="margin:0 0 23px;font:normal 30px/1.25 Georgia,'Times New Roman',serif;color:#1c365f">Reset your portal password</h1>
 <p lang="ar" dir="rtl" style="text-align:left;font-size:23px;color:#1c477d;margin:0 0 4px">السلام عليكم ورحمة الله وبركاته</p>
 <p style="font-size:13px;font-style:italic;color:#77879d;margin:0 0 21px">Assalāmu ʿalaykum wa raḥmatullāhi wa barakātuh</p>
 <p style="font-size:15px;color:#435879;line-height:1.85">Dear <strong>${person}</strong>,</p>
 <p style="font-size:15px;color:#435879;line-height:1.85">We received a request to reset the password for your secure Madrasah At-Towfiq account. Please use the link below if you made this request.</p>
 <p style="margin:24px 0"><a class="reset-btn" href="${link}" style="display:inline-block;padding:16px 25px;background:#386bc8;color:#fff;text-decoration:none;border-radius:9px;font-size:14px;font-weight:bold">Reset my password &nbsp;→</a></p>
 <div style="background:#f0f5fe;border:1px solid #dce8f8;border-radius:10px;padding:16px;color:#466082;font-size:13px;line-height:1.75"><strong>Security reminder:</strong> This link expires in 30 minutes and can be used only once. A successful reset signs out other sessions on the account.</div>
 <p style="font-size:12px;color:#667e9d;line-height:1.85;word-break:break-all">If the button does not open, copy this link into your browser:<br><a href="${link}" style="color:#3364b9">${link}</a></p>
 <p style="font-size:13px;color:#627a9c;line-height:1.8">If you did not request this change, no action is needed. Your password has not been changed.</p>
 <p style="font-size:13px;color:#627a9c;line-height:1.8">Questions? Contact <a href="mailto:${support}" style="color:#315eaf">${support}</a>.</p>
 <p style="font-size:14px;color:#435879;line-height:1.75">Jazākum Allāhu khayran,<br><strong>The Madrasah At-Towfiq Team</strong></p>
 </td></tr><tr><td style="padding:21px 32px;text-align:center;background:#f7f9fd;font-size:11px;color:#8293ae">Rooted in faith, guided by knowledge.</td></tr>
 </table></td></tr></table></body></html>`;
}
async function inviteGuardianAfterAcceptance(db,env,req,application,actor){
 const guardianEmail=email(application.guardian_email);
 if(!/^\S+@\S+\.\S+$/.test(guardianEmail))return {invitation_status:'invalid_email'};
 const existing=await first(db,'SELECT id,email,name,role,password_hash,active FROM users WHERE email=?',guardianEmail);
 const pupil=await first(db,'SELECT id,parent_id,first_name,last_name FROM students WHERE id=?',application.student_id||application.id);
 if(!pupil)return {invitation_status:'student_not_found'};
 // An unrelated pre-existing parent assignment must never be silently replaced.
 if(pupil.parent_id && (!existing||pupil.parent_id!==existing.id))
   return {invitation_status:'manual_review'};
 // Do not use admission acceptance to reactivate a deliberately deactivated account.
 if(existing?.password_hash && !existing.active)return {invitation_status:'manual_review'};
 let uid=existing?.id;
 if(!uid){
  uid=id();
  await run(db,'INSERT INTO users(id,name,email,role,active) VALUES(?,?,?,?,0)',
   uid,short(application.guardian_name,100)||'Parent / Guardian',guardianEmail,'parent');
 }
 // Linking is immediate on acceptance, independent of email delivery.
 // Pending accounts remain inactive until their invitation is accepted.
 if(!pupil.parent_id)await run(db,'UPDATE students SET parent_id=? WHERE id=? AND parent_id IS NULL',uid,pupil.id);
 const name=guardianGreetingName(application.preferred_greeting_name,application.guardian_name);
 const pupilName=[pupil.first_name,pupil.last_name].map(x=>short(x,80)).filter(Boolean).join(' ');
 const active=Boolean(existing?.active&&existing?.password_hash);
 if(active){
  // An existing teacher/staff/admin may also be a guardian. Keep their staff role
  // and current password unchanged; show the child in an explicit family view.
  const html=guardianExistingAccountHtml(name,pupilName,env.ADMISSIONS_EMAIL,existing.role!=='parent');
  let delivered={sent:false};
  try{delivered=await mail(env,guardianEmail,'Your child is linked to your Madrasah At-Towfiq account',html,{replyTo:env.ADMISSIONS_EMAIL});}
  catch(emailErr){try{await audit(db,actor,'guardian_link_email_error','students',pupil.id,short(emailErr.message,150));}catch{}}
  try{await audit(db,actor,'guardian_link_existing','students',pupil.id,delivered.sent?'email_sent':'delivery_not_confirmed');}catch{}
  // A notification or audit-log failure cannot turn a completed link into an
  // error. The caller receives the actual enrolment and email outcomes separately.
  return {invitation_status:'linked_existing',email_status:delivered.sent?'sent':'not_sent',linked:true};
 }
 // For a new or still-pending account, email a single-use password activation
 // invitation immediately after recording the parent/child relationship.
 const token=random(32);
 await run(db,"DELETE FROM auth_tokens WHERE user_id=? AND purpose='invite'",uid);
 await run(db,'INSERT INTO auth_tokens(token_hash,user_id,purpose,expires_at) VALUES(?,?,?,?)',await sha(token),uid,'invite',nextIso(7*DAY));
 const link='https://portal.attowfiqmasjid.org/?invite='+encodeURIComponent(token);
 const html=guardianInvitationHtml(name,link,env.ADMISSIONS_EMAIL,pupilName);
 const delivered=await mail(env,guardianEmail,'Welcome to Madrasah At-Towfiq | Parent account invitation',html,{replyTo:env.ADMISSIONS_EMAIL});
 await audit(db,actor,'guardian_invitation','users',uid,delivered.sent?'email_sent':'delivery_not_confirmed');
 return {invitation_status:delivered.sent?'sent':'delivery_not_configured_or_failed',
  invitation_url:delivered.sent?null:link,linked:true};
}
function guardianExistingAccountHtml(name,pupilName,admissionsEmail,showFamilySwitch){
 const greeting=escapeHtml(short(name||'Parent / Guardian',60));
 const child=escapeHtml(short(pupilName||'your child',170));
 const support=escapeHtml(admissionsEmail||'admissions@attowfiqmasjid.org');
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Your child's portal access | Madrasah At-Towfiq</title>
 <style>@media(max-width:600px){.guardian-email-wrap{width:100%!important}.guardian-email-pad{padding:24px 19px!important}}</style></head>
 <body style="margin:0;background:#f2f5fb;font-family:Arial,Helvetica,sans-serif;color:#253d60">
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2f5fb"><tr><td align="center" style="padding:30px 12px">
 <table role="presentation" class="guardian-email-wrap" width="580" cellspacing="0" cellpadding="0" style="max-width:580px;width:100%;background:#fff;border:1px solid #dde6f3;border-radius:18px;overflow:hidden">
 <tr><td align="center" style="padding:28px;background:#172e57;color:#c5dafa">
 <img src="https://portal.attowfiqmasjid.org/assets/at-towfiq-madrasah-logo.png" alt="Madrasah At-Towfiq" width="180" style="display:block;width:180px;max-width:80%;margin:0 auto 14px;background:#fff;border-radius:9px;padding:7px">
 <span style="font-size:11px;letter-spacing:2px">MADRASAH AT-TOWFIQ · BOLTON</span></td></tr>
 <tr><td class="guardian-email-pad" style="padding:35px 40px">
 <h1 style="font:normal 29px/1.3 Georgia,serif;color:#1c365d;margin:0 0 22px">Welcome to your child's learning journey</h1>
 <p lang="ar" dir="rtl" style="text-align:left;color:#234975;font-size:23px;margin:0 0 5px">السلام عليكم ورحمة الله وبركاته</p>
 <p style="font-size:13px;color:#778aa4;margin:0 0 23px;font-style:italic">Assalāmu ʿalaykum wa raḥmatullāhi wa barakātuh</p>
 <p>Dear <strong>${greeting}</strong>,</p>
 <p style="line-height:1.9;color:#465a76">We are pleased to confirm that <strong>${child}</strong> has been enrolled at Madrasah At-Towfiq and securely linked to your existing account.</p>
 <p style="line-height:1.9;color:#465a76">You do not need to create a second account or change your password. Simply sign in using your existing credentials.${showFamilySwitch?' Then select <strong>Family view</strong> to access your child’s learning dashboard.':''}</p>
 <p><a href="https://portal.attowfiqmasjid.org/" style="display:inline-block;padding:15px 23px;background:#386bc8;color:#fff;text-decoration:none;border-radius:9px;font-weight:bold">Open the parent portal →</a></p>
 <p style="font-size:13px;line-height:1.85;color:#657d9d;margin:25px 0 0">For help, email <a href="mailto:${support}" style="color:#315fb3">${support}</a>. Please keep your account details private.</p>
 <p style="font-size:14px;color:#465a76;margin:23px 0 0">Jazākum Allāhu khayran,<br><strong>The Admissions Team</strong><br>Madrasah At-Towfiq</p>
 </td></tr><tr><td align="center" style="background:#f7f9fd;padding:19px;font-size:11px;color:#8295ae">Rooted in faith, guided by knowledge.</td></tr>
 </table></td></tr></table></body></html>`;
}

const guardianGreetingName=(preferred,fullName)=>{
 const chosen=short(preferred||'',60).trim();
 if(chosen)return chosen.split(/\s+/)[0];
 // The current admissions form stores one full-name field (often surname first).
 // Manual invites let staff review/edit the preferred name when ordering differs.
 const parts=short(fullName||'',120).trim().split(/\s+/).filter(Boolean);
 return parts.length?parts[parts.length-1]:'Parent / Guardian';
};
function guardianInvitationHtml(name,activationUrl,admissionsEmail,studentFullName){
 const first=escapeHtml(short(name||'Parent / Guardian',60));
 const pupil=escapeHtml(short(studentFullName||'your child',170));
 const link=escapeHtml(activationUrl);
 const contact=escapeHtml(admissionsEmail||'admissions@attowfiqmasjid.org');
 const logo='https://portal.attowfiqmasjid.org/assets/at-towfiq-madrasah-logo.png';
 return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Madrasah At-Towfiq – Parent invitation</title>
<style>@media only screen and (max-width:600px){.mail-wrap{width:100%!important}.mail-pad{padding:27px 22px!important}.mail-title{font-size:27px!important}.mail-button{display:block!important;text-align:center!important}}</style></head>
<body style="margin:0;padding:0;background:#f2f5fb;color:#172d50;font-family:Arial,Helvetica,sans-serif">
<span style="display:none!important;font-size:1px;color:#f2f5fb;max-height:0;max-width:0;opacity:0;overflow:hidden">Your private invitation to the Madrasah At-Towfiq parent portal.</span>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f2f5fb"><tr><td align="center" style="padding:36px 15px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" class="mail-wrap" style="max-width:600px;width:100%;background:#fff;border:1px solid #e2e9f4;border-radius:18px;overflow:hidden">
<tr><td style="padding:29px 34px 24px;background:#172e57;text-align:center">
<img src="${logo}" alt="Madrasah At-Towfiq" width="190" style="display:block;margin:0 auto 16px;width:190px;max-width:80%;height:auto;border:0;background:#ffffff;border-radius:9px;padding:7px">
<p style="margin:0;color:#b8d7ff;font-size:11px;font-weight:bold;letter-spacing:2.3px">MADRASAH AT-TOWFIQ · BOLTON</p></td></tr>
<tr><td class="mail-pad" style="padding:39px 42px 22px">
<p style="margin:0 0 12px;color:#3067bc;font-size:12px;font-weight:bold;letter-spacing:1.3px;text-transform:uppercase">Parent &amp; guardian account invitation</p>
<h1 class="mail-title" style="margin:0 0 25px;color:#18325b;font-family:Georgia,'Times New Roman',serif;font-size:31px;line-height:1.27;font-weight:normal">Welcome to our learning community</h1>
<p lang="ar" dir="rtl" style="margin:0 0 4px;text-align:left;color:#183b70;font-size:24px;line-height:1.8">السلام عليكم ورحمة الله وبركاته</p>
<p style="margin:0 0 24px;color:#75849a;font-size:13px;font-style:italic">Assalāmu ʿalaykum wa raḥmatullāhi wa barakātuh</p>
<p style="margin:0 0 18px;color:#1d3558;font-size:16px;line-height:1.8"><strong>Dear ${first},</strong></p>
<p style="margin:0 0 17px;color:#435573;font-size:15px;line-height:1.85">We are pleased to inform you that the application submitted for <strong>${pupil}</strong> has been accepted by <strong>Madrasah At-Towfiq</strong>.</p>
<p style="margin:0 0 23px;color:#435573;font-size:15px;line-height:1.85">You are formally invited to activate your secure parent account. Through the portal, you can follow your child’s homework, attendance and learning progress, and receive important madrasah updates.</p>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 25px;background:#f0f5fd;border:1px solid #dce9f9;border-radius:11px"><tr><td style="padding:17px 19px;color:#315b92;font-size:13px;line-height:1.75"><strong>Your next step</strong><br>Activate your account securely and create your personal password.</td></tr></table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 23px"><tr><td bgcolor="#386bc8" style="border-radius:9px;background:#386bc8"><a class="mail-button" href="${link}" style="display:inline-block;padding:17px 27px;font-weight:bold;font-size:14px;letter-spacing:.1px;text-decoration:none;color:#ffffff">Activate my parent account &nbsp;→</a></td></tr></table>
<p style="margin:0 0 12px;color:#667a96;font-size:13px;line-height:1.75"><strong>For your security:</strong> this link can be used once and expires in 7 days. Please keep it private.</p>
<p style="margin:0 0 29px;color:#667a96;font-size:12px;line-height:1.7">If the button does not open, copy this link into your browser:<br><a href="${link}" style="color:#325fb7;word-break:break-all;overflow-wrap:anywhere">${link}</a></p>
<p style="margin:0 0 8px;color:#435573;font-size:15px;line-height:1.85">We look forward to working with you to nurture your child’s knowledge, good character and faith.</p>
<p style="margin:0 0 10px;color:#435573;font-size:15px;line-height:1.85">Jazākum Allāhu khayran,<br><strong>The Admissions Team</strong><br>Madrasah At-Towfiq</p>
</td></tr><tr><td style="padding:23px 34px;background:#f7f9fd;border-top:1px solid #e7edf6;text-align:center">
<p style="margin:0 0 7px;color:#506483;font-size:12px;line-height:1.7">Questions? <a href="mailto:${contact}" style="color:#325fb7;text-decoration:none">${contact}</a></p>
<p style="margin:0;color:#8798b0;font-size:11px;line-height:1.6">Madrasah At-Towfiq · Bolton, United Kingdom<br>If you were not expecting this invitation, please contact the admissions team.</p>
</td></tr></table>
<p style="margin:20px 0 0;text-align:center;font-size:11px;color:#8798b0">Rooted in faith, guided by knowledge.</p>
</td></tr></table></body></html>`;
}


function applicationReceiptReference(applicationId,receivedAt){
 const year=String(receivedAt||'').slice(0,4)||String(new Date().getUTCFullYear());
 const slug=String(applicationId||'').replace(/[^a-zA-Z0-9]/g,'').slice(0,10).toUpperCase();
 return 'MAT-'+year+'-'+slug;
}
function applicationReceiptHtml({guardianName,studentName,reference,submittedAt,admissionsEmail}){
 const name=escapeHtml(short(guardianName||'Parent / Guardian',120));
 const student=escapeHtml(short(studentName||'your child',170));
 const ref=escapeHtml(reference);
 const submitted=escapeHtml(submittedAt);
 const contact=escapeHtml(admissionsEmail||'admissions@attowfiqmasjid.org');
 const logo='https://portal.attowfiqmasjid.org/assets/at-towfiq-madrasah-logo.png';
 return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Application received | Madrasah At-Towfiq</title>
<style>@media only screen and (max-width:600px){.mail-wrap{width:100%!important}.mail-pad{padding:27px 22px!important}.mail-title{font-size:27px!important}.ref-table td{display:block!important;width:auto!important;padding:5px 0!important}}</style>
</head><body style="margin:0;padding:0;background:#f2f5fb;color:#172d50;font-family:Arial,Helvetica,sans-serif">
<span style="display:none!important;font-size:1px;color:#f2f5fb;max-height:0;max-width:0;opacity:0;overflow:hidden">We have received your admission application. Please retain your reference number for future correspondence.</span>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f2f5fb"><tr><td align="center" style="padding:34px 14px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" class="mail-wrap" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #e0e8f4;border-radius:18px;overflow:hidden">
<tr><td style="background:#172e57;text-align:center;padding:28px 34px 24px">
<img src="${logo}" alt="Madrasah At-Towfiq logo" width="190" style="display:block;margin:0 auto 16px;width:190px;max-width:80%;height:auto;border:0;border-radius:9px;background:#ffffff;padding:7px">
<p style="margin:0;color:#bbd7fd;font-size:11px;font-weight:bold;letter-spacing:2.3px">MADRASAH AT-TOWFIQ · BOLTON</p>
</td></tr>
<tr><td class="mail-pad" style="padding:38px 42px 25px">
<p style="margin:0 0 11px;color:#3769be;text-transform:uppercase;font-size:11px;letter-spacing:1.6px;font-weight:bold">Admissions · Confirmation of receipt</p>
<h1 class="mail-title" style="margin:0 0 15px;font-family:Georgia,'Times New Roman',serif;font-size:31px;line-height:1.3;font-weight:normal;color:#1c365f">Your application has been received</h1>
<p style="margin:0 0 26px;color:#4a8467;font-size:13px;font-weight:bold">✓ Successfully recorded · Awaiting review</p>
<p dir="rtl" lang="ar" style="margin:0 0 5px;font-size:24px;line-height:1.8;color:#193e76;text-align:left">السلام عليكم ورحمة الله وبركاته</p>
<p style="margin:0 0 23px;font-size:13px;font-style:italic;color:#74849b">Assalāmu ʿalaykum wa raḥmatullāhi wa barakātuh</p>
<p style="margin:0 0 18px;color:#20395b;font-size:16px;line-height:1.8"><strong>Dear ${name},</strong></p>
<p style="margin:0 0 19px;font-size:15px;line-height:1.85;color:#435573">Jazākum Allāhu khayran for your interest in Madrasah At-Towfiq. We are pleased to acknowledge receipt of the admission application submitted for <strong>${student}</strong>.</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.85;color:#435573">Your application has been securely recorded and will be reviewed by our admissions team. We appreciate the trust you have placed in the madrasah.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 26px;background:#f0f5fd;border:1px solid #dce8f7;border-radius:12px">
<tr><td style="padding:18px 20px">
<p style="margin:0 0 13px;color:#325994;font-size:11px;letter-spacing:1.1px;font-weight:bold">YOUR APPLICATION DETAILS</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="ref-table">
<tr><td style="padding:6px 0;color:#71839e;font-size:12px;width:36%">Reference</td><td style="padding:6px 0;color:#1e3864;font-weight:bold;font-size:14px">${ref}</td></tr>
<tr><td style="padding:6px 0;color:#71839e;font-size:12px">Received on</td><td style="padding:6px 0;color:#1e3864;font-weight:bold;font-size:13px">${submitted}</td></tr>
<tr><td style="padding:6px 0;color:#71839e;font-size:12px">Application status</td><td style="padding:6px 0;color:#1e3864;font-weight:bold;font-size:13px">Received — awaiting review</td></tr>
</table></td></tr></table>
<h2 style="margin:0 0 12px;color:#243f6b;font-size:17px;line-height:1.4">What happens next?</h2>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 20px">
<tr><td valign="top" style="width:33px;padding:4px 8px 12px 0;color:#3566bd;font-weight:bold;font-size:15px">01</td><td style="padding:4px 0 12px;color:#495d7a;font-size:14px;line-height:1.75"><strong style="color:#263f67">Application review.</strong> Our admissions team will review the information provided.</td></tr>
<tr><td valign="top" style="padding:4px 8px 12px 0;color:#3566bd;font-weight:bold;font-size:15px">02</td><td style="padding:4px 0 12px;color:#495d7a;font-size:14px;line-height:1.75"><strong style="color:#263f67">Further information.</strong> We will contact you if clarification or additional details are needed.</td></tr>
<tr><td valign="top" style="padding:4px 8px 12px 0;color:#3566bd;font-weight:bold;font-size:15px">03</td><td style="padding:4px 0 12px;color:#495d7a;font-size:14px;line-height:1.75"><strong style="color:#263f67">Decision and next steps.</strong> You will be notified separately when a decision has been made.</td></tr>
</table>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 25px;background:#fffbef;border-left:3px solid #dbb365;border-radius:6px"><tr><td style="padding:14px 16px;color:#7b653d;font-size:12px;line-height:1.75"><strong>Please note:</strong> This email confirms receipt only. It is not an offer of admission or confirmation of an allocated place.</td></tr></table>
<p style="margin:0 0 10px;color:#435573;font-size:14px;line-height:1.8">Please keep the reference above for future enquiries. For questions, contact <a href="mailto:${contact}" style="color:#3568bc;text-decoration:none">${contact}</a>.</p>
<p style="margin:21px 0 0;color:#435573;font-size:14px;line-height:1.8">With kind regards and duʿā’,<br><strong>The Admissions Team</strong><br>Madrasah At-Towfiq</p>
</td></tr>
<tr><td style="background:#f7f9fd;border-top:1px solid #e7edf6;padding:22px 32px;text-align:center">
<p style="margin:0 0 8px;color:#4d6589;font-size:12px">Madrasah At-Towfiq · Bolton, United Kingdom</p>
<p style="margin:0;color:#8294ad;font-size:11px;line-height:1.7">This is an automated acknowledgement sent to the email address recorded on the application. Please do not send sensitive student or medical information by ordinary email.</p>
</td></tr></table>
<p style="margin:19px 0 0;color:#8a98ae;font-size:11px;text-align:center">Rooted in faith, guided by knowledge.</p>
</td></tr></table></body></html>`;
}
async function sendApplicationReceipt(db,env,application){
 const guardianEmail=email(application.guardian_email);
 const receivedAt=application.created_at||iso();
 const reference=applicationReceiptReference(application.id,receivedAt);
 const receivedDate=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',day:'numeric',month:'long',year:'numeric'}).format(new Date(receivedAt));
 const html=applicationReceiptHtml({
  guardianName:application.guardian_name,studentName:[application.first_name,application.last_name].filter(Boolean).join(' ')||application.child_name,
  reference,submittedAt:receivedDate,admissionsEmail:env.ADMISSIONS_EMAIL
 });
 const outcome=await mail(env,guardianEmail,'Madrasah At-Towfiq | Application received ('+reference+')',html,{replyTo:env.ADMISSIONS_EMAIL});
 return {acknowledgement_status:outcome.sent?'sent':'not_sent',reference};
}


const publicPortalUrl='https://portal.attowfiqmasjid.org/';
function safeEmailDate(value){
 const date=new Date(String(value||'').slice(0,10)+'T12:00:00Z');
 return Number.isNaN(date.getTime())?'See your parent portal':new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/London'}).format(date);
}
async function studentNotificationRecipient(db,studentId){
 const row=await first(db,`SELECT s.id,s.first_name,s.last_name,s.status,s.parent_id,
  p.email AS linked_email,p.name AS linked_name,p.role AS linked_role,p.active AS linked_active,p.password_hash AS linked_password_hash,
  a.guardian_email,a.guardian_name
  FROM students s LEFT JOIN users p ON p.id=s.parent_id
  LEFT JOIN admissions a ON a.student_id=s.id AND a.status='accepted'
  WHERE s.id=?`,studentId);
 if(!row||row.status!=='active')return null;
 let to,guardianName;
 if(row.parent_id){
  // A manually reassigned guardian supersedes the old admission email.
  // Never leak pupil records to an obsolete guardian.
  if(!['parent','teacher','staff','admin'].includes(row.linked_role))return null;
  if(row.linked_active){
   to=email(row.linked_email);guardianName=row.linked_name;
  }else if(row.linked_role==='parent'&&!row.linked_password_hash&&row.guardian_email
   &&email(row.linked_email)===email(row.guardian_email)){
   // New parent is linked but hasn't activated login yet. The accepted admission
   // is still the verified contact for homework/behaviour notifications.
   to=email(row.guardian_email);guardianName=row.guardian_name;
  }else return null;
 }else{
  to=email(row.guardian_email);guardianName=row.guardian_name;
 }
 if(!/^\S+@\S+\.\S+$/.test(to||''))return null;
 return {to,firstName:short(row.first_name,80),lastName:short(row.last_name,80),fullName:[row.first_name,row.last_name].map(x=>short(x,80)).filter(Boolean).join(' '),guardianName:short(guardianName||'Parent / Guardian',100)};
}
function studentActivityEmail({recipient,kind,subjectTitle,summaryLabel,summaryValue,description,explanation,dueDate,admissionsEmail}){
 const greeting=escapeHtml(guardianGreetingName('',recipient.guardianName));
 const pupil=escapeHtml(recipient.fullName);
 const label=escapeHtml(summaryLabel);
 const value=escapeHtml(summaryValue);
 const details=escapeHtml(description);
 const guidance=escapeHtml(explanation);
 const contact=escapeHtml(admissionsEmail||'admissions@attowfiqmasjid.org');
 const heading=escapeHtml(subjectTitle);
 const logo='https://portal.attowfiqmasjid.org/assets/at-towfiq-madrasah-logo.png';
 const extra=dueDate?`<tr><td style="padding:8px 0;color:#6e829f;font-size:13px">Due date</td><td style="padding:8px 0;color:#233e6b;font-size:14px;font-weight:bold;text-align:right">${escapeHtml(dueDate)}</td></tr>`:'';
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${heading} | Madrasah At-Towfiq</title><style>@media only screen and (max-width:600px){.notify-wrap{width:100%!important}.notify-pad{padding:27px 21px!important}.notify-title{font-size:25px!important}.notify-button{display:block!important;text-align:center!important}}</style></head>
 <body style="margin:0;padding:0;background:#f1f5fb;font-family:Arial,Helvetica,sans-serif;color:#263c5f">
 <span style="display:none!important;opacity:0;max-height:0;overflow:hidden;color:#f1f5fb">A new ${kind==='homework'?'homework assignment':kind==='attendance'?'attendance update':'behaviour points update'} is available in your child’s parent portal.</span>
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f1f5fb"><tr><td align="center" style="padding:34px 15px">
 <table role="presentation" width="600" class="notify-wrap" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#fff;border:1px solid #e2eaf6;border-radius:18px;overflow:hidden">
 <tr><td style="background:#172e57;padding:26px 32px 23px;text-align:center">
 <img src="${logo}" alt="Madrasah At-Towfiq" width="185" style="display:block;margin:0 auto 16px;width:185px;max-width:80%;height:auto;background:#fff;border-radius:8px;padding:7px;border:0">
 <p style="margin:0;color:#c2d8f8;letter-spacing:2.1px;font-size:11px;font-weight:bold">MADRASAH AT-TOWFIQ · BOLTON</p></td></tr>
 <tr><td class="notify-pad" style="padding:38px 42px 28px">
 <p style="margin:0 0 11px;color:#396abd;font-size:11px;font-weight:bold;letter-spacing:1.6px;text-transform:uppercase">LEARNING &amp; CHARACTER · PARENT UPDATE</p>
 <h1 class="notify-title" style="margin:0 0 23px;font:normal 30px/1.28 Georgia,'Times New Roman',serif;color:#1c365f">${heading}</h1>
 <p lang="ar" dir="rtl" style="margin:0 0 5px;text-align:left;color:#244578;font-size:23px;line-height:1.8">السلام عليكم ورحمة الله وبركاته</p>
 <p style="margin:0 0 23px;color:#79889e;font-size:13px;font-style:italic">Assalāmu ʿalaykum wa raḥmatullāhi wa barakātuh</p>
 <p style="margin:0 0 18px;color:#1d355a;font-size:16px;line-height:1.75"><strong>Dear ${greeting},</strong></p>
 <p style="margin:0 0 22px;color:#455977;font-size:15px;line-height:1.85">${guidance} The update relates to <strong>${pupil}</strong>.</p>
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;background:#f0f5fd;border:1px solid #dbe7f7;border-radius:12px">
 <tr><td style="padding:19px 22px"><p style="margin:0 0 12px;color:#5474a6;font-size:11px;letter-spacing:1.3px;font-weight:bold">${label}</p>
 <p style="margin:0 0 11px;font-size:22px;font-weight:bold;color:#1c4077;line-height:1.4">${value}</p>
 <p style="margin:0 0 12px;color:#536b89;font-size:13px;line-height:1.75">${details}</p>
 ${extra?'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #dce7f5;margin-top:11px">'+extra+'</table>':''}
 </td></tr></table>
 <p style="margin:0 0 22px;color:#556983;font-size:14px;line-height:1.8">For full details, learning instructions and any additional teacher feedback, sign in securely to the parent portal.</p>
 <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 25px"><tr><td bgcolor="#386bc8" style="border-radius:9px;background:#386bc8">
 <a class="notify-button" href="${publicPortalUrl}" style="display:inline-block;color:#fff;text-decoration:none;padding:16px 27px;font-size:14px;font-weight:bold">Open the parent portal &nbsp;→</a>
 </td></tr></table>
 <p style="margin:0;color:#697e9c;font-size:12px;line-height:1.7">This is a confidential update for the recorded parent or guardian. Please do not forward pupil records. If you have a question, contact <a href="mailto:${contact}" style="color:#315fb3;text-decoration:none">${contact}</a>.</p>
 <p style="margin:22px 0 0;color:#455977;font-size:14px;line-height:1.8">Jazākum Allāhu khayran,<br><strong>The Madrasah Team</strong><br>Madrasah At-Towfiq</p>
 </td></tr>
 <tr><td style="padding:20px 32px;background:#f7f9fd;border-top:1px solid #e7edf6;text-align:center;color:#8394ae;font-size:11px;line-height:1.7">Madrasah At-Towfiq · Bolton, United Kingdom<br>Rooted in faith, guided by knowledge.</td></tr>
 </table></td></tr></table></body></html>`;
}
async function notifyGuardianAboutRecord(db,env,studentId,kind,item,actor){
 const recipient=await studentNotificationRecipient(db,studentId);
 if(!recipient)return {notification_status:'no_guardian_email'};
 let emailSubject,template;
 if(kind==='homework'){
  const types={hifdh:'Qur’an memorisation (Hifdh)',murajaa:'Qur’an revision (Muraja’a)',qaaidah:'Qaaidah',islamic_studies:'Islamic Studies'};
  const type=types[item.type]||'Homework';
  const part=['hifdh','murajaa'].includes(item.type)
    ?item.surah_from+' (verse '+item.verse_from+') to '+item.surah_to+' (verse '+item.verse_to+')'
    :'Page '+short(item.page_number,50);
  emailSubject='New homework assignment | Madrasah At-Towfiq';
  template=studentActivityEmail({recipient,kind,
   subjectTitle:'A new homework assignment',summaryLabel:'ASSIGNMENT',summaryValue:type,
   description:part,explanation:'A new learning task has been assigned to your child.',
   dueDate:safeEmailDate(item.due_date),admissionsEmail:env.ADMISSIONS_EMAIL});
 }else if(kind==='behaviour'){
  const delta=Number(item.points),positive=delta>0;
  emailSubject='Behaviour points update | Madrasah At-Towfiq';
  template=studentActivityEmail({recipient,kind,
   subjectTitle:positive?'Celebrating positive character':'A behaviour points update',
   summaryLabel:positive?'POINTS AWARDED':'POINTS DEDUCTED',
   summaryValue:(positive?'+':'')+delta+' '+(Math.abs(delta)===1?'point':'points'),
   description:short(item.description,150),
   explanation:positive?'We are pleased to recognise a positive contribution to our madrasah community.':'A behaviour points adjustment has been recorded in our learning and character system.',
   admissionsEmail:env.ADMISSIONS_EMAIL});
 }else return {notification_status:'unsupported'};
 const sent=await mail(env,recipient.to,emailSubject,template,{replyTo:env.ADMISSIONS_EMAIL});
 const result=sent.sent?'sent':'not_sent';
 try{await audit(db,actor,'parent_'+kind+'_notification',kind,item.id,result);}catch{}
 return {notification_status:result};
}



// Only send on an explicitly recorded new absence, once per pupil and date.
// Claiming the unique key first avoids duplicate messages on repeated saves.
async function notifyGuardianOfAbsence(db,env,studentId,date,actor){
 const claim=await run(db,"INSERT OR IGNORE INTO attendance_family_alerts(student_id,attendance_date,state) VALUES(?,?,'processing')",studentId,date);
 if(Number(claim?.meta?.changes??claim?.changes??0)!==1)return 'already_attempted';
 let outcome='not_sent';
 try{
  const recipient=await studentNotificationRecipient(db,studentId);
  if(!recipient)outcome='no_guardian_email';
  else{
   const html=studentActivityEmail({recipient,kind:'attendance',
    subjectTitle:'An attendance update for your child',summaryLabel:'ATTENDANCE STATUS',summaryValue:'Absent',
    description:'Recorded for '+safeEmailDate(date),
    explanation:'The attendance register records an absence for your child. If this is unexpected or incorrect, please contact the madrasah.',
    admissionsEmail:env.ADMISSIONS_EMAIL});
   const sent=await mail(env,recipient.to,'Attendance update | Madrasah At-Towfiq',html,{replyTo:env.ADMISSIONS_EMAIL});
   outcome=sent.sent?'sent':'not_sent';
  }
 }catch(err){outcome='not_sent';}
 try{
  await run(db,'UPDATE attendance_family_alerts SET state=? WHERE student_id=? AND attendance_date=?',outcome,studentId,date);
  await audit(db,actor,'parent_absence_notice','attendance',studentId,date+' '+outcome);
 }catch{}
 return outcome;
}

const financeMoney=pence=>'£'+(Number(pence||0)/100).toFixed(2);
const financePeriod=period=>{
 const match=/^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(period||''));
 if(!match)return String(period||'');
 return new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(Date.UTC(Number(match[1]),Number(match[2])-1,1)));
};
function financeNoticeHtml({recipient,kind,invoice,paidPence=0,paymentPence=0,remainingPence=0,admissionsEmail}){
 const name=escapeHtml(guardianGreetingName('',recipient.guardianName));
 const child=escapeHtml(recipient.fullName);
 const period=escapeHtml(financePeriod(invoice.period));
 const amount=escapeHtml(financeMoney(invoice.amount_pence));
 const paid=escapeHtml(financeMoney(paidPence));
 const remaining=escapeHtml(financeMoney(remainingPence));
 const payment=escapeHtml(financeMoney(paymentPence));
 const due=invoice.due_date?escapeHtml(safeEmailDate(invoice.due_date)):'See your parent portal';
 const support=escapeHtml(admissionsEmail||'admissions@attowfiqmasjid.org');
 const receipt=kind==='receipt',reminder=kind==='reminder';
 const title=receipt?'Your payment has been recorded':reminder?'Your madrasah fee statement':'A new fee invoice is available';
 const status=receipt?(remainingPence===0?'Invoice fully paid':'Payment received · balance remaining'):reminder?'Fee balance reminder':'New invoice issued';
 const intro=receipt?'Thank you for your payment. We are pleased to confirm that it has been entered in the madrasah fee ledger.':reminder?'This is a courteous reminder of an outstanding balance on your child’s fee account. If you have recently paid, please contact the admissions team so the records can be checked.':'A new fee invoice has been issued for your child. Please review the amount and due date below.';
 const extra=receipt?`<tr><td style="padding:7px 0;color:#7184a3;font-size:13px">Payment recorded</td><td align="right" style="padding:7px 0;font-weight:bold;color:#193962">${payment}</td></tr>`:'';
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${title} | Madrasah At-Towfiq</title>
 <style>@media only screen and (max-width:600px){.finance-wrap{width:100%!important}.finance-pad{padding:26px 21px!important}.finance-title{font-size:25px!important}.finance-cta{display:block!important;text-align:center!important}}</style></head>
 <body style="margin:0;background:#f2f5fb;color:#243a5e;font-family:Arial,Helvetica,sans-serif"><span style="display:none!important;max-height:0;opacity:0;overflow:hidden">A private fee update is available in your family portal.</span>
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f5fb"><tr><td align="center" style="padding:32px 13px">
 <table role="presentation" width="580" class="finance-wrap" cellpadding="0" cellspacing="0" style="width:100%;max-width:580px;background:#fff;border:1px solid #dfe8f6;border-radius:18px;overflow:hidden">
 <tr><td style="padding:29px 33px 23px;text-align:center;background:#172e57"><img src="https://portal.attowfiqmasjid.org/assets/at-towfiq-madrasah-logo.png" alt="Madrasah At-Towfiq" width="183" style="display:block;width:183px;max-width:80%;height:auto;padding:7px;border-radius:8px;background:#fff;margin:0 auto 15px"><p style="color:#bdd8fb;font-size:11px;letter-spacing:2px;margin:0">MADRASAH AT-TOWFIQ · BOLTON</p></td></tr>
 <tr><td class="finance-pad" style="padding:37px 41px 29px">
 <p style="font-size:11px;font-weight:bold;letter-spacing:1.6px;color:#376bbd;margin:0 0 11px">FAMILY ACCOUNTS · PRIVATE UPDATE</p>
 <h1 class="finance-title" style="font:normal 30px/1.28 Georgia,'Times New Roman',serif;color:#1e3965;margin:0 0 12px">${title}</h1>
 <p style="font-size:13px;color:#398565;font-weight:bold;margin:0 0 24px">${status}</p>
 <p lang="ar" dir="rtl" style="text-align:left;color:#224777;font-size:23px;margin:0 0 5px">السلام عليكم ورحمة الله وبركاته</p>
 <p style="font-style:italic;color:#7b8ba4;font-size:13px;margin:0 0 23px">Assalāmu ʿalaykum wa raḥmatullāhi wa barakātuh</p>
 <p style="line-height:1.8;font-size:15px;color:#435778;margin:0 0 18px"><strong>Dear ${name},</strong></p>
 <p style="line-height:1.9;font-size:15px;color:#435778;margin:0 0 16px">${intro}</p>
 <p style="line-height:1.8;font-size:14px;color:#536c8b;margin:0 0 23px">Student: <strong>${child}</strong></p>
 <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f0f5fe;border:1px solid #dbe6f7;border-radius:12px;margin-bottom:24px"><tr><td style="padding:17px 19px">
 <p style="font-size:11px;letter-spacing:1.2px;color:#426aa4;font-weight:bold;margin:0 0 13px">FEE ACCOUNT SUMMARY</p>
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
 <tr><td style="padding:7px 0;font-size:13px;color:#7184a3">Billing period</td><td align="right" style="padding:7px 0;font-weight:bold;color:#193962">${period}</td></tr>
 <tr><td style="padding:7px 0;font-size:13px;color:#7184a3">Invoice total</td><td align="right" style="padding:7px 0;font-weight:bold;color:#193962">${amount}</td></tr>
 ${extra}
 <tr><td style="padding:7px 0;font-size:13px;color:#7184a3">Total paid</td><td align="right" style="padding:7px 0;font-weight:bold;color:#193962">${paid}</td></tr>
 <tr><td style="padding:9px 0 7px;font-size:14px;color:#244778;border-top:1px solid #d8e4f4">Balance remaining</td><td align="right" style="padding:9px 0 7px;font-size:17px;font-weight:bold;color:#244778;border-top:1px solid #d8e4f4">${remaining}</td></tr>
 <tr><td style="padding:7px 0;font-size:13px;color:#7184a3">Due date</td><td align="right" style="padding:7px 0;font-size:13px;font-weight:bold;color:#193962">${due}</td></tr>
 </table></td></tr></table>
 <p style="font-size:13px;color:#5c7290;line-height:1.8;margin:0 0 22px">The amount above reflects the madrasah’s recorded ledger. This email is ${receipt?'a receipt for a payment recorded by staff':'a statement of the amount currently recorded'}; it does not process a bank payment or establish a direct debit.</p>
 <p style="margin:0 0 26px"><a href="https://portal.attowfiqmasjid.org/" class="finance-cta" style="display:inline-block;background:#386bc8;color:#fff;text-decoration:none;padding:16px 24px;border-radius:9px;font-size:14px;font-weight:bold">View my fee statement &nbsp;→</a></p>
 <p style="font-size:12px;color:#697d9a;line-height:1.75;margin:0">If you believe a payment is missing or have questions, contact <a href="mailto:${support}" style="color:#3565bc">${support}</a>. Please do not reply with card or bank-account information.</p>
 <p style="font-size:14px;color:#435778;line-height:1.8;margin:23px 0 0">Jazākum Allāhu khayran,<br><strong>The Madrasah Accounts Team</strong><br>Madrasah At-Towfiq</p>
 </td></tr><tr><td style="padding:19px 32px;text-align:center;background:#f7f9fd;color:#8296b0;font-size:11px">Rooted in faith, guided by knowledge.</td></tr>
 </table></td></tr></table></body></html>`;
}
async function financeEmailForInvoice(db,env,invoiceId,kind,actor,paymentPence=0){
 const invoice=await first(db,'SELECT id,student_id,period,amount_pence,due_date FROM fee_invoices WHERE id=?',invoiceId);
 if(!invoice)return {notification_status:'not_sent'};
 const paid=await first(db,'SELECT COALESCE(SUM(amount_pence),0) AS total FROM payments WHERE invoice_id=?',invoiceId);
 const paidPence=Number(paid?.total||0),remainingPence=Math.max(0,Number(invoice.amount_pence)-paidPence);
 if(kind==='reminder'&&remainingPence===0)return {notification_status:'already_paid'};
 const recipient=await studentNotificationRecipient(db,invoice.student_id);
 if(!recipient)return {notification_status:'no_guardian_email'};
 const html=financeNoticeHtml({recipient,kind,invoice,paidPence,paymentPence,remainingPence,admissionsEmail:env.ADMISSIONS_EMAIL});
 const subject=kind==='receipt'?'Payment receipt | Madrasah At-Towfiq':kind==='reminder'?'Fee balance reminder | Madrasah At-Towfiq':'New fee invoice | Madrasah At-Towfiq';
 const sent=await mail(env,recipient.to,subject,html,{replyTo:env.ADMISSIONS_EMAIL});
 const result=sent.sent?'sent':'not_sent';
 try{await audit(db,actor,'family_fee_'+kind,'invoice',invoiceId,result);}catch{}
 return {notification_status:result};
}


async function familyLedgerRows(db,guardianId='',familyId=''){
 const where=familyId?'WHERE fam.id=?':guardianId?'WHERE s.parent_id=?':'';
 return all(db,`SELECT f.id AS invoice_id,f.student_id,f.period,f.amount_pence,COALESCE(fam.due_date,f.due_date) AS due_date,
  s.first_name,s.last_name,s.student_no,s.parent_id AS guardian_id,
  u.name AS guardian_name,u.email AS guardian_email,
  fam.id AS family_invoice_id,fam.guardian_id AS family_guardian_id,fam.invoice_number,
  (SELECT COALESCE(SUM(p.amount_pence),0) FROM payments p WHERE p.invoice_id=f.id) AS paid_pence
  FROM fee_invoices f JOIN students s ON s.id=f.student_id
  LEFT JOIN users u ON u.id=s.parent_id
  LEFT JOIN family_invoice_lines fil ON fil.invoice_id=f.id
  LEFT JOIN family_invoices fam ON fam.id=fil.family_invoice_id
  ${where} ORDER BY f.period DESC,s.last_name,s.first_name`,...(familyId?[familyId]:guardianId?[guardianId]:[]));
}

async function familyIssuedStatement(db,invoiceId,viewer=null){
 const record=await first(db,'SELECT id,guardian_id,period,invoice_number,due_date FROM family_invoices WHERE id=?',invoiceId);
 if(!record)error('Family invoice not found',404);
 if(viewer?.role==='parent'&&viewer.id!==record.guardian_id)error('Family invoice not available to this account',403);
 const rows=await familyLedgerRows(db,'',record.id);
 if(!rows.length)error('Family invoice has no student charges',409);
 if(rows.some(x=>x.guardian_id!==record.guardian_id||x.period!==record.period))
  error('Family relationships have changed. School administration must review this invoice.',409);
 const group=groupFamilyFeeRows(rows)[0];
 if(!group||group.requires_review||group.lines.length!==rows.length)
  error('Family invoice requires guardian review',409);
 return {...group,guardian_id:record.guardian_id,family_invoice_id:record.id,invoice_number:record.invoice_number,
  due_date:record.due_date||group.due_date,formal:true};
}

function familyFinanceEmailHtml(group,kind,paidNow=0){
 const currency=p=>financeMoney(p);
 const safe=x=>escapeHtml(String(x??''));
 const payment=kind==='receipt',reminder=kind==='reminder';
 const title=payment?'Your family payment has been recorded':reminder?'Your family fee statement':'Your family invoice is ready';
 const intro=payment?'We have recorded your family payment. The statement below shows how the amount has been allocated across your children’s accounts.':reminder?'Please find your updated family balance below. If you have recently paid, contact the school so we can reconcile the records.':'Your monthly madrasah fees are now available as one family invoice with each child’s charge shown separately.';
 const rows=group.lines.map(x=>`<tr><td style="border-bottom:1px solid #e7eef7;padding:11px 6px">${safe(x.student_name)}<small style="display:block;color:#7485a1">${safe(x.student_no)}</small></td>
  <td align="right" style="border-bottom:1px solid #e7eef7;padding:11px 6px">${currency(x.amount_pence)}</td>
  <td align="right" style="border-bottom:1px solid #e7eef7;padding:11px 6px">${currency(x.paid_pence)}</td>
  <td align="right" style="border-bottom:1px solid #e7eef7;padding:11px 6px">${currency(x.balance_pence)}</td></tr>`).join('');
 return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
 <body style="margin:0;background:#f0f4fa;color:#263c61;font-family:Arial,sans-serif">
 <table role="presentation" width="100%"><tr><td align="center" style="padding:28px 12px"><table role="presentation" width="620" style="width:100%;max-width:620px;background:#fff;border-radius:14px;border-collapse:collapse;overflow:hidden">
 <tr><td style="padding:24px;background:#122f58;text-align:center;color:white"><img src="https://portal.attowfiqmasjid.org/assets/at-towfiq-madrasah-logo.png" width="150" alt="Madrasah At-Towfiq" style="background:white;border-radius:6px;padding:7px"><p style="letter-spacing:1.5px;font-size:11px">MADRASAH AT-TOWFIQ · BOLTON</p><p lang="ar" dir="rtl" style="font-size:19px">السلام عليكم ورحمة الله وبركاته</p></td></tr>
 <tr><td style="padding:30px"><p style="font-size:11px;color:#957139;font-weight:bold">FAMILY BILLING · ${safe(group.invoice_number||'Statement')}</p><h1 style="font:normal 29px Georgia,serif;color:#1c3d6a">${title}</h1><p>Assalāmu ʿalaykum, <strong>${safe(group.guardian_name)}</strong>,</p><p style="line-height:1.7">${intro}</p>
 <p><strong>Billing month:</strong> ${safe(financePeriod(group.period))}<br><strong>Invoice number:</strong> ${safe(group.invoice_number||'Family statement')}<br><strong>Payment due:</strong> ${group.due_date?safe(safeEmailDate(group.due_date)):'See parent portal'}</p>
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:12px"><tr style="background:#ecf3fb"><th align="left" style="padding:10px 6px">Student</th><th align="right">Charge</th><th align="right">Paid</th><th align="right">Outstanding</th></tr>${rows}</table>
 <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:20px"><tr><td style="padding:5px 0">Family charges</td><td align="right">${currency(group.total_pence)}</td></tr><tr><td style="padding:5px 0">Total paid</td><td align="right">${currency(group.paid_pence)}</td></tr>${payment?`<tr><td style="padding:5px 0">Payment just recorded</td><td align="right">${currency(paidNow)}</td></tr>`:''}<tr style="color:#123e75;font-weight:bold;font-size:18px"><td style="border-top:1px solid #cad9eb;padding-top:14px">Family balance</td><td align="right" style="border-top:1px solid #cad9eb;padding-top:14px">${currency(group.balance_pence)}</td></tr></table>
 <p style="margin:28px 0"><a href="https://portal.attowfiqmasjid.org/" style="background:#2664b9;color:white;text-decoration:none;padding:14px 20px;border-radius:6px">View my family fee account</a></p>
 <p style="font-size:12px;line-height:1.6;color:#617693">This statement records school charges and payments already entered. It does not collect payments automatically. To report a missing payment, contact <a href="mailto:admissions@attowfiqmasjid.org">admissions@attowfiqmasjid.org</a>.</p><p>Jazākum Allāhu khayran,<br><strong>Madrasah At-Towfiq Accounts</strong></p></td></tr>
 <tr><td style="background:#eef3f9;text-align:center;padding:17px;color:#667b97;font-size:11px">24 Punch Street, Bolton, BL3 5BJ, UK · attowfiqmasjid.org</td></tr></table></td></tr></table></body></html>`;
}

async function sendFamilyFinanceEmail(db,env,invoiceId,kind,actor=null,paidNow=0){
 const group=await familyIssuedStatement(db,invoiceId);
 if(kind==='reminder'&&!group.balance_pence)return {notification_status:'already_paid'};
 const guardian=await first(db,'SELECT name,email,active,password_hash FROM users WHERE id=?',group.guardian_id);
 if(!guardian||!guardian.active||!guardian.password_hash||!/^\S+@\S+\.\S+$/.test(guardian.email||''))
  return {notification_status:'guardian_not_activated'};
 const html=familyFinanceEmailHtml(group,kind,paidNow);
 const subject=kind==='receipt'?'Family payment receipt | Madrasah At-Towfiq':
  kind==='reminder'?'Family fee reminder | Madrasah At-Towfiq':'Your family invoice | Madrasah At-Towfiq';
 const response=await mail(env,guardian.email,subject,html,{replyTo:env.ADMISSIONS_EMAIL});
 if(actor)try{await audit(db,actor,'family_invoice_'+kind,'family_invoice',invoiceId,response.sent?'sent':'not_sent');}catch{}
 return {notification_status:response.sent?'sent':'not_sent',status:response.status||0,error:response.error||''};
}

async function dispatchFamilyInvoiceEmails(env,maxCount=6){
 if(!env.DB||!env.RESEND_API_KEY||!env.EMAIL_FROM)return 0;
 const db=env.DB;
 const queue=await all(db,`SELECT family_invoice_id FROM family_invoice_email_queue
  WHERE attempts<4 AND (status IN ('pending','failed') OR
  (status='sending' AND updated_at<datetime('now','-15 minutes')))
  ORDER BY updated_at,family_invoice_id LIMIT ?`,Math.min(Math.max(1,maxCount),6));
 let accepted=0;
 for(const item of queue){
  const claim=await run(db,`UPDATE family_invoice_email_queue SET status='sending',attempts=attempts+1,updated_at=CURRENT_TIMESTAMP
   WHERE family_invoice_id=? AND attempts<4 AND
   (status IN ('pending','failed') OR (status='sending' AND updated_at<datetime('now','-15 minutes')))`,item.family_invoice_id);
  // The Worker returns meta.changes; the local SQLite smoke adapter
  // returns changes directly. Never send unless one row was claimed.
  if(Number(claim.meta?.changes ?? claim.changes ?? 0)!==1)continue;
  let rateLimited=false;
  try{
   const result=await sendFamilyFinanceEmail(db,env,item.family_invoice_id,'issued');
   rateLimited=result.status===429;
   if(result.notification_status!=='sent')throw Error(result.error||result.notification_status);
   await run(db,`UPDATE family_invoice_email_queue SET status='sent',sent_at=CURRENT_TIMESTAMP,last_error='',updated_at=CURRENT_TIMESTAMP WHERE family_invoice_id=?`,item.family_invoice_id);
   accepted++;
  }catch(err){
   await run(db,`UPDATE family_invoice_email_queue SET status='failed',last_error=?,updated_at=CURRENT_TIMESTAMP WHERE family_invoice_id=?`,short(err.message,280),item.family_invoice_id);
  }
  if(rateLimited)break;
  await new Promise(resolve=>setTimeout(resolve,650));
 }
 return accepted;
}

async function eligibleFamilyGuardians(db){
 const rows=await all(db,`SELECT s.id AS student_id,s.student_no,s.first_name,s.last_name,
  u.id AS guardian_id,u.name AS guardian_name,u.email AS guardian_email,
  u.active,CASE WHEN u.password_hash IS NOT NULL THEN 1 ELSE 0 END AS activated
  FROM students s JOIN users u ON u.id=s.parent_id WHERE s.status='active'
  ORDER BY u.name,s.last_name,s.first_name`);
 const byId=new Map();
 for(const row of rows){
  const key=row.guardian_id;
  if(!byId.has(key))byId.set(key,{guardian_id:key,guardian_name:row.guardian_name,guardian_email:row.guardian_email,
   eligible:!!(row.active&&row.activated),children:[]});
  byId.get(key).children.push({id:row.student_id,name:[row.first_name,row.last_name].filter(Boolean).join(' '),
   student_no:row.student_no});
 }
 const missing=await first(db,"SELECT COUNT(*) AS n FROM students WHERE status='active' AND parent_id IS NULL");
 return {items:[...byId.values()],unlinked_students:Number(missing?.n||0)};
}

// Correct existing family charges without inventing a payment or replacing the
// invoice reference. Every affected student charge is updated together.
async function correctFamilyInvoiceCharges(db,env,b,actor){
 if(b.confirm!=='CORRECT_FAMILY_INVOICE')error('Confirm the family invoice correction',400);
 const invoiceId=short(b.family_invoice_id,100);
 if(!invoiceId)error('Select a family invoice',400);
 const reason=short(b.reason,350).trim();
 if(reason.length<12)error('Explain the correction (at least 12 characters)',400);
 const requested=b.charges;
 if(!Array.isArray(requested)||requested.length<1||requested.length>60)
  error('Provide the fee amount for every child in the family invoice',400);
 const group=await familyIssuedStatement(db,invoiceId);
 if(group.requires_review)error('Review this family’s guardian links before editing charges',409);
 if(requested.length!==group.lines.length)error('Family membership has changed. Refresh the invoice and retry.',409);
 const expected=new Map(group.lines.map(line=>[line.invoice_id,line]));
 const seen=new Set(),changes=[];
 for(const raw of requested){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))error('Invalid student charge',400);
  const line=expected.get(short(raw.invoice_id,100));
  if(!line||seen.has(line.invoice_id))error('Unknown or repeated student invoice',409);
  seen.add(line.invoice_id);
  const current=Number(raw.previous_amount_pence),newAmount=Number(raw.amount_pence);
  if(!Number.isSafeInteger(current)||current!==line.amount_pence)
   error('An invoice charge has changed. Refresh and try again.',409);
  if(!Number.isSafeInteger(newAmount)||newAmount<0||newAmount>10000000)
   error('Enter a valid student charge from £0.00 to £100,000.00',400);
  if(newAmount<line.paid_pence)
   error(line.student_name+': revised charge cannot be lower than payments already recorded',409);
  if(newAmount!==line.amount_pence)changes.push({line,amount_pence:newAmount});
 }
 if(seen.size!==group.lines.length)error('Include all children from this family invoice',409);
 if(!changes.length)return {ok:true,changed:0,amount_pence:group.total_pence,
  balance_pence:group.balance_pence,notification_status:'not_sent'};
 // Preserve full before/after amounts and reason in the existing audit trail.
 const detail=JSON.stringify({reason,period:group.period,invoice_number:group.invoice_number,
  changes:changes.map(x=>({invoice_id:x.line.invoice_id,student_id:x.line.student_id,
   from_pence:x.line.amount_pence,to_pence:x.amount_pence,paid_pence:x.line.paid_pence}))});
 const ops=changes.map(x=>db.prepare('UPDATE fee_invoices SET amount_pence=? WHERE id=? AND amount_pence=?')
  .bind(x.amount_pence,x.line.invoice_id,x.line.amount_pence));
 ops.push(db.prepare('INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
  .bind(id(),actor.id,'correct_family_invoice','family_invoice',invoiceId,detail));
 const results=await db.batch(ops);
 if(results.slice(0,changes.length).some(x=>Number(x.meta?.changes??x.changes??0)!==1))
  error('An invoice changed while being corrected. Refresh and verify the current fees.',409);
 const revised=await familyIssuedStatement(db,invoiceId);
 let notification_status='not_sent';
 if(b.send_email===true){
  try{
   const sent=await sendFamilyFinanceEmail(db,env,invoiceId,'issued',actor);
   notification_status=sent.notification_status;
   if(sent.notification_status==='sent'){
    await run(db,"UPDATE family_invoice_email_queue SET status='sent',sent_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE family_invoice_id=? AND status IN ('pending','failed')",invoiceId);
   }
  }catch(err){console.error('Could not send corrected family invoice',err);}
 }
 return {ok:true,changed:changes.length,amount_pence:revised.total_pence,
  balance_pence:revised.balance_pence,notification_status};
}

async function issueFamilyInvoices(db,env,b,actor){
 if(b.confirm!=='ISSUE_FAMILY_INVOICES')error('Confirm family invoice issue',400);
 if(!['one','selected','all'].includes(b.mode))error('Choose one, selected or all eligible families',400);
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(b.period||'')))error('Select a valid billing month',400);
 const baseAmount=Number(b.amount_pence);
 if(!Number.isSafeInteger(baseAmount)||baseAmount<1||baseAmount>10000000)error('Valid default fee amount required',400);
 if(b.due_date&&!isDbsDate(b.due_date))error('Choose a valid due date',400);
 if(!b.due_date)error('Payment due date is required',400);
 const overrides=b.student_amounts||{};
 if(!overrides||typeof overrides!=='object'||Array.isArray(overrides)||
    Object.keys(overrides).length>100)error('Invalid per-student fee overrides',400);
 for(const amount of Object.values(overrides))
  if(!Number.isSafeInteger(Number(amount))||Number(amount)<0||Number(amount)>10000000)
   error('Fee overrides must be valid amounts in pence',400);
 const roster=await eligibleFamilyGuardians(db);
 const allEligible=roster.items.filter(g=>g.eligible);
 const wanted=b.mode==='all'?allEligible.map(g=>g.guardian_id):
  b.mode==='one'?[b.guardian_id]:(Array.isArray(b.guardian_ids)?b.guardian_ids:[]);
 if(wanted.length<1||wanted.length>60||new Set(wanted).size!==wanted.length)
  error('Select between 1 and 60 distinct verified families',400);
 const groups=wanted.map(x=>allEligible.find(g=>g.guardian_id===x));
 if(groups.some(g=>!g))error('Family not verified, inactive or missing. Review the guardian account before issuing fees.',409);
 const allowedStudentIds=new Set(groups.flatMap(g=>g.children.map(c=>c.id)));
 if(Object.keys(overrides).some(sid=>!allowedStudentIds.has(sid)))error('A fee override targets a student outside the selected families',400);
 let created=0,alreadyCharged=0,familiesCreated=0;
 const results=[];
 for(const group of groups){
  // All linked children already billed for this month remain in the existing ledger.
  const previous=await all(db,`SELECT f.id,fil.family_invoice_id FROM fee_invoices f
    JOIN students s ON s.id=f.student_id
    LEFT JOIN family_invoice_lines fil ON fil.invoice_id=f.id
    WHERE s.parent_id=? AND f.period=?`,group.guardian_id,b.period);
  const priorHeader=await first(db,'SELECT id FROM family_invoices WHERE guardian_id=? AND period=?',
   group.guardian_id,b.period);
  if(previous.some(x=>x.family_invoice_id&&x.family_invoice_id!==priorHeader?.id))
   error('Some student charges belong to a different family invoice. Review their guardian records.',409);
  const fid=priorHeader?.id||id();
  const newlyBilled=group.children.map(child=>({
   child,invoiceId:id(),amount_pence:Object.hasOwn(overrides,child.id)?Number(overrides[child.id]):baseAmount
  }));
  const ops=[];
  if(!priorHeader)ops.push(db.prepare(`INSERT INTO family_invoices(id,guardian_id,period,invoice_number,due_date,created_by)
     VALUES(?,?,?,?,?,?)`).bind(fid,group.guardian_id,b.period,
      'MAT-FAM-'+b.period.replace('-','')+'-'+fid.slice(0,8).toUpperCase(),b.due_date,actor.id));
  for(const row of newlyBilled){
   ops.push(db.prepare(`INSERT OR IGNORE INTO fee_invoices(id,student_id,period,amount_pence,due_date)
     VALUES(?,?,?,?,?)`).bind(row.invoiceId,row.child.id,b.period,row.amount_pence,b.due_date));
  }
  // Attach all existing and newly created student charges without changing amounts.
  for(const row of previous)ops.push(db.prepare(
   'INSERT OR IGNORE INTO family_invoice_lines(invoice_id,family_invoice_id) VALUES(?,?)'
  ).bind(row.id,fid));
  for(const row of newlyBilled)ops.push(db.prepare(`INSERT OR IGNORE INTO family_invoice_lines(invoice_id,family_invoice_id)
    SELECT id,? FROM fee_invoices WHERE student_id=? AND period=?`).bind(fid,row.child.id,b.period));
  ops.push(db.prepare(`INSERT OR IGNORE INTO family_invoice_email_queue(family_invoice_id) VALUES(?)`).bind(fid));
  const committed=await db.batch(ops);
  const offset=priorHeader?0:1;
  const added=newlyBilled.reduce((sum,_,i)=>sum+Number(committed[offset+i]?.meta?.changes||0),0);
  const check=await all(db,`SELECT f.id,fil.family_invoice_id FROM fee_invoices f
    JOIN students s ON s.id=f.student_id
    LEFT JOIN family_invoice_lines fil ON fil.invoice_id=f.id
    WHERE s.parent_id=? AND f.period=?`,group.guardian_id,b.period);
  if(check.some(x=>x.family_invoice_id!==fid))
   error('One or more charges need guardian review before a complete family invoice can be issued',409);
  created+=added;alreadyCharged+=newlyBilled.length-added;
  familiesCreated+=priorHeader?0:1;
  results.push({guardian_id:group.guardian_id,family_invoice_id:fid,children:group.children.length,
   new_charges:added,existing_charges:newlyBilled.length-added});
 }
 try{await audit(db,actor,'issue_family_invoice','family_invoice','',
  `${b.period}: ${familiesCreated} family headers, ${created} new student charges, ${alreadyCharged} existing charges retained`);}catch{}
 // Issue does not send every message at once; the admin controls queued batches.
 return {ok:true,families:results.length,families_created:familiesCreated,
  created,skipped:alreadyCharged,unlinked_students:roster.unlinked_students,results};
}

async function recordFamilyPayment(db,env,b,actor){
 const ref=short(b.request_key,80);
 if(!/^[A-Za-z0-9_-]{16,80}$/.test(ref))error('Missing unique payment request reference',400);
 const previous=await first(db,'SELECT id,family_invoice_id,amount_pence,method FROM family_payment_batches WHERE request_key=?',ref);
 if(previous){
  if(previous.family_invoice_id!==b.family_invoice_id||Number(previous.amount_pence)!==Number(b.amount_pence)||previous.method!==b.method)error('This payment request reference has already been used for a different payment',409);
  return {ok:true,already_recorded:true,id:previous.id,notification_status:'previously_recorded'};
 }
 if(!['cash','bank_transfer','card_external','other'].includes(b.method))
  error('Choose a valid payment method',400);
 const amount=Number(b.amount_pence);
 if(!Number.isSafeInteger(amount)||amount<1||amount>10000000)error('Enter a valid positive payment amount',400);
 const group=await familyIssuedStatement(db,short(b.family_invoice_id,100));
 if(amount>group.balance_pence)error('Payment exceeds the family invoice balance',400);
 let allocations;
 try{allocations=allocateFamilyPayment(group.lines,amount);}
 catch(e){error(e.message,400);}
 const batchId=id();
 const ops=[db.prepare(`INSERT INTO family_payment_batches(id,family_invoice_id,amount_pence,method,reference,request_key,recorded_by)
  VALUES(?,?,?,?,?,?,?)`).bind(batchId,group.family_invoice_id,amount,b.method,short(b.reference,120),ref,actor.id)];
 for(const line of allocations){
  const paymentId=id();
  ops.push(db.prepare(`INSERT INTO payments(id,invoice_id,student_id,amount_pence,method,reference,recorded_by)
   VALUES(?,?,?,?,?,?,?)`).bind(paymentId,line.invoice_id,line.student_id,line.amount_pence,b.method,short(b.reference,120),actor.id));
  ops.push(db.prepare(`INSERT INTO family_payment_allocations(batch_id,payment_id) VALUES(?,?)`).bind(batchId,paymentId));
 }
 try{await db.batch(ops);}
 catch(err){
  // A concurrent payment can change the outstanding balance; the database
  // trigger prevents over-allocation even when both requests saw the same balance.
  if(/UNIQUE constraint failed: family_payment_batches.request_key/i.test(err.message||'')){
   const repeat=await first(db,'SELECT id FROM family_payment_batches WHERE request_key=?',ref);
   if(repeat)return {ok:true,already_recorded:true,id:repeat.id,notification_status:'previously_recorded'};
  }
  if(/Payment exceeds|constraint/i.test(err.message||''))error('Account balance changed. Refresh the family invoice before recording another payment.',409);
  throw err;
 }
 try{await audit(db,actor,'family_payment','family_invoice',group.family_invoice_id,
  `Recorded ${amount} pence across ${allocations.length} student fee records`);}catch{}
 let emailStatus={notification_status:'not_sent'};
 try{emailStatus=await sendFamilyFinanceEmail(db,env,group.family_invoice_id,'receipt',actor,amount);}
 catch(err){console.error('Family receipt not sent',err);}
 return {ok:true,id:batchId,allocations:allocations.length,amount_pence:amount,...emailStatus};
}


async function reverseRecordedPayment(db,b,actor){
 const reason=short(b.reason,350).trim();
 if(reason.length<12)error('Explain the payment correction (at least 12 characters)',400);
 if(b.confirm!=='REVERSE RECORDED PAYMENT')error('Explicit payment reversal confirmation required',400);
 const pid=short(b.payment_id,100),batchId=short(b.family_batch_id,100);
 if(!pid&&!batchId)error('Select a payment to reverse',400);
 let payments=[],record=null;
 if(batchId){
  record=await first(db,'SELECT id,family_invoice_id,amount_pence,method FROM family_payment_batches WHERE id=?',batchId);
  if(!record)error('Consolidated payment not found',404);
  payments=await all(db,'SELECT p.id,p.invoice_id,p.amount_pence,p.method,p.student_id FROM payments p JOIN family_payment_allocations a ON a.payment_id=p.id WHERE a.batch_id=?',batchId);
  if(!payments.length)error('Family payment allocations missing; review the record',409);
 }else{
  const payment=await first(db,'SELECT p.id,p.invoice_id,p.amount_pence,p.method,p.student_id,a.batch_id FROM payments p LEFT JOIN family_payment_allocations a ON a.payment_id=p.id WHERE p.id=?',pid);
  if(!payment)error('Payment not found',404);
  if(payment.batch_id)error('Reverse the complete family payment, not one allocation',409);
  payments=[payment];
 }
 const amount=payments.reduce((n,p)=>n+Number(p.amount_pence),0);
 const detail=JSON.stringify({reason,amount_pence:amount,method:record?.method||payments[0].method,
  allocations:payments.map(p=>({id:p.id,student_id:p.student_id,invoice_id:p.invoice_id,amount_pence:p.amount_pence}))});
 const ops=[db.prepare('INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
  .bind(id(),actor.id,'reverse_recorded_payment',batchId?'family_payment':'payment',batchId||pid,detail)];
 if(batchId){
  ops.push(db.prepare('DELETE FROM family_payment_allocations WHERE batch_id=?').bind(batchId));
  for(const p of payments)ops.push(db.prepare('DELETE FROM payments WHERE id=?').bind(p.id));
  ops.push(db.prepare('DELETE FROM family_payment_batches WHERE id=?').bind(batchId));
 }else ops.push(db.prepare('DELETE FROM payments WHERE id=?').bind(pid));
 await db.batch(ops);
 return {ok:true,reversed:payments.length,amount_pence:amount,notification_status:'not_sent'};
}

async function settleHistoricalFamilyCash(db,env,b,actor){
 if(b.confirm!=='CONFIRM FAMILY CASH RECEIVED')error('Confirm that family cash has been received',400);
 const guardianId=short(b.guardian_id,100),period=short(b.period,7);
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))error('Select a valid billing month',400);
 const guardian=await first(db,"SELECT id,name,email,role,active,password_hash FROM users WHERE id=? AND role='parent'",guardianId);
 if(!guardian)error('Choose an existing parent account',404);
 const groups=groupFamilyFeeRows(await familyLedgerRows(db,guardianId));
 const group=groups.find(x=>x.period===period);
 if(!group||group.formal||group.requires_review)error('Historical family statement requires guardian review',409);
 if(!group.balance_pence)error('Family has no outstanding balance for this month',409);
 if(group.lines.some(x=>x.family_invoice_id))error('Formal family invoices must use consolidated family payments',409);
 const ops=[];
 for(const line of group.lines.filter(x=>Number(x.balance_pence)>0))
  ops.push(db.prepare('INSERT INTO payments(id,invoice_id,student_id,amount_pence,method,reference,recorded_by) VALUES(?,?,?,?,?,?,?)')
   .bind(id(),line.invoice_id,line.student_id,Number(line.balance_pence),'cash','Family cash received by school office',actor.id));
 const count=ops.length;
 ops.push(db.prepare('INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
  .bind(id(),actor.id,'settle_historical_family_cash','users',guardianId,
   JSON.stringify({period,amount_pence:group.balance_pence,students:count})));
 await db.batch(ops);
 let notification_status='not_sent';
 try{
  const fresh=groupFamilyFeeRows(await familyLedgerRows(db,guardianId)).find(x=>x.period===period);
  if(fresh&&fresh.balance_pence===0&&guardian.active&&guardian.password_hash&&guardian.email){
   const sent=await mail(env,guardian.email,'Family payment receipt | Madrasah At-Towfiq',
    familyFinanceEmailHtml(fresh,'receipt',group.balance_pence),{replyTo:env.ADMISSIONS_EMAIL});
   notification_status=sent.sent?'sent':'not_sent';
  }
 }catch(e){console.error('One family receipt could not be sent',e);}
 return {ok:true,students:count,amount_pence:group.balance_pence,notification_status};
}

async function reassignExistingGuardian(db,b,actor){
 if(b.confirm!=='VERIFY AND REASSIGN GUARDIAN'||b.guardianship_verified!==true)
  error('Verify the guardian identity and authorisation before reassignment',400);
 const reason=short(b.reason,350).trim();
 if(reason.length<12)error('Explain the relationship correction (at least 12 characters)',400);
 const sid=short(b.student_id,100),guardianId=short(b.guardian_id,100);
 const child=await first(db,'SELECT s.id,s.student_no,s.first_name,s.last_name,s.parent_id,a.id AS admission_id,a.guardian_email FROM students s LEFT JOIN admissions a ON a.student_id=s.id WHERE s.id=?',sid);
 if(!child)error('Pupil not found',404);
 if(child.parent_id===guardianId)error('Student already belongs to this guardian',409);
 const guardian=await first(db,'SELECT id,name,email,role,active FROM users WHERE id=?',guardianId);
 if(!guardian||guardian.role!=='parent'||!guardian.active||!/^\S+@\S+\.\S+$/.test(guardian.email||''))
  error('Choose an existing active parent with a valid email',409);
 if(!child.admission_id)error('Admission contact record missing; correct it before reassignment',409);
 const formal=await first(db,'SELECT fil.invoice_id FROM fee_invoices f JOIN family_invoice_lines fil ON fil.invoice_id=f.id WHERE f.student_id=? LIMIT 1',sid);
 if(formal)error('A formally issued family invoice exists for this pupil. Finance must reconcile it before changing guardian access.',409);
 const queues=await all(db,"SELECT id,student_ids_json FROM legacy_parent_onboarding WHERE status IN ('pending','failed','sending')");
 for(const q of queues){
  let ids;try{ids=JSON.parse(q.student_ids_json);}catch{continue;}
  if(Array.isArray(ids)&&ids.includes(sid))error('The wrong guardian has a pending onboarding invitation. Resolve it first to prevent disclosure.',409);
 }
 const ops=[
  db.prepare('UPDATE students SET parent_id=? WHERE id=?').bind(guardianId,sid),
  db.prepare('UPDATE admissions SET guardian_name=?,guardian_email=?,updated_at=? WHERE student_id=?')
   .bind(guardian.name,guardian.email,iso(),sid),
  db.prepare('INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
   .bind(id(),actor.id,'reassign_student_guardian','students',sid,
    JSON.stringify({reason,student_no:child.student_no,old_parent_id:child.parent_id,new_parent_id:guardianId,old_email:child.guardian_email,new_email:guardian.email}))
 ];
 await db.batch(ops);
 return {ok:true,student_id:sid,guardian_id:guardianId,notification_status:'not_sent'};
}

// Masjid website video curation. Uses an existing settings row: no schema changes,
// no cross-domain access to private pupil/guardian records.
const MASJID_VIDEO_KEY='masjid_public_videos_v1';
const MASJID_VIDEO_CATEGORIES=['Khutbah','Lecture','Qur’an','Community'];
function masjidYoutubeId(value){
 try{
  const u=new URL(String(value||'').trim());
  if(u.protocol!=='https:')return null;
  const host=u.hostname.toLowerCase(),parts=u.pathname.split('/').filter(Boolean);
  let candidate='';
  if(host==='youtu.be'||host==='www.youtu.be')candidate=parts[0]||'';
  else if(['youtube.com','www.youtube.com','m.youtube.com','www.youtube-nocookie.com','youtube-nocookie.com'].includes(host)){
   candidate=parts[0]==='watch'?u.searchParams.get('v')||'':['shorts','live','embed'].includes(parts[0])?parts[1]||'':'';
  }
  return /^[A-Za-z0-9_-]{11}$/.test(candidate)?candidate:null;
 }catch{return null;}
}
async function masjidVideos(db){
 const row=await first(db,'SELECT value FROM school_settings WHERE key=?',MASJID_VIDEO_KEY);
 if(!row?.value)return [];
 const list=JSON.parse(row.value);
 if(!Array.isArray(list))throw Error('Invalid website video content');
 return list.slice(0,30);
}
function publicMasjidVideo(v){
 return {id:v.id,youtube_id:v.youtube_id,title:v.title,description:v.description,category:v.category,
         published_at:v.published_at||null,featured:!!v.featured};
}
async function saveMasjidVideos(db,items){
 await run(db,'INSERT INTO school_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',MASJID_VIDEO_KEY,JSON.stringify(items));
}



const GALLERY_KEY='masjid_public_photos_v1';
async function galleryList(db){
 const row=await first(db,'SELECT value FROM school_settings WHERE key=?',GALLERY_KEY);
 if(!row?.value)return [];
 const x=JSON.parse(row.value);if(!Array.isArray(x))throw Error('Gallery settings damaged');
 return x.slice(0,12);
}
async function gallerySave(db,items){
 await run(db,'INSERT INTO school_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',GALLERY_KEY,JSON.stringify(items));
}
function galleryPublic(x){return {id:x.id,title:x.title,alt:x.alt,featured:!!x.featured,updated_at:x.updated_at};}
function galleryImageResponse(encoded,publicImage){
 return new Response(from64(encoded),{headers:{'Content-Type':'image/jpeg','X-Content-Type-Options':'nosniff','Cache-Control':publicImage?'public, max-age=60, s-maxage=120':'private, no-store'}});
}
function galleryToBase64(bytes){
 let result='';for(let i=0;i<bytes.length;i+=16000)result+=String.fromCharCode(...bytes.subarray(i,i+16000));
 return btoa(result);
}

const MASJID_PUBLIC_ORIGINS=['https://attowfiqmasjid.org','https://www.attowfiqmasjid.org'];
function publicMasjidContactOrigin(req){
 const origin=req.headers.get('origin')||'';
 if(MASJID_PUBLIC_ORIGINS.includes(origin))return origin;
 const self=new URL(req.url);
 return self.hostname==='localhost'&&origin===self.origin?origin:'';
}
async function publicMasjidEnquiry(req,env){
 if(!publicMasjidContactOrigin(req))error('Use the official Masjid At-Towfiq contact page',403);
 if(req.method==='GET')return json({accepting:true},200,{'Cache-Control':'no-store'});
 if(req.method!=='POST')error('Method not allowed',405);
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||''))error('JSON enquiry required',415);
 const x=await input(req);
 // Invisible bot field. No personal information from automated spam is stored.
 if(String(x.website||'').trim())return json({ok:true,reference:null},200,{'Cache-Control':'no-store'});
 const t=Number(x.form_started_at);
 if(!Number.isFinite(t)||t>Date.now()-2300||t<Date.now()-7200000)
   error('Please refresh the contact page and complete the enquiry form',400);
 if(x.privacy_confirmed!==true)error('Please confirm that the masjid may use your details to respond',400);
 const name=String(x.name||'').trim(),mailAddress=String(x.email||'').trim().toLowerCase(),
  phone=String(x.phone||'').trim(),message=String(x.message||'').trim(),topic=String(x.topic||'');
 if(name.length<2||name.length>100||/[<>]/.test(name))error('Enter your name (2–100 characters)',400);
 if(mailAddress.length>254||!/^\S+@\S+\.\S+$/.test(mailAddress))error('Enter a valid email address',400);
 if(phone.length>35||/[<>]/.test(phone))error('Invalid telephone number',400);
 if(!['general','nikah','counselling','funeral','sheikh','volunteering','other'].includes(topic))
  error('Select an enquiry category',400);
 if(message.length<20||message.length>2000)error('Enter a message between 20 and 2000 characters',400);
 // A single daily counter covers a submitted form, not the number of children.
 const day=nowDate().replace(/-/g,'');
 for(const [kind,token,limit] of [['ip',req.headers.get('CF-Connecting-IP')||'local-test',8],['email',mailAddress,5]]){
  const key='masjid_contact_rate_'+day+'_'+kind+'_'+(await sha(token)).slice(0,26);
  const result=await run(env.DB,"INSERT INTO school_settings(key,value) VALUES(?,'1') ON CONFLICT(key) DO UPDATE SET value=CAST(CAST(value AS INTEGER)+1 AS TEXT) WHERE CAST(value AS INTEGER)<?",key,limit);
  if(Number(result?.meta?.changes??result?.changes??0)===0)error('Daily enquiry limit reached. Please phone the masjid for assistance.',429);
 }
 const rid=id();
 await run(env.DB,'INSERT INTO masjid_contact_enquiries(id,name,email,phone,topic,message) VALUES(?,?,?,?,?,?)',
  rid,name,mailAddress,phone,topic,message);
 return json({ok:true,reference:'MAS-'+rid.replace(/[^a-zA-Z0-9]/g,'').slice(0,10).toUpperCase()},201,{'Cache-Control':'no-store'});
}

// Public website admission intake: submissions only; acceptance stays staff-only.
const PUBLIC_MADRASAH_ORIGINS=['https://madrasah.attowfiqmasjid.org','https://attowfiqmasjid.org','https://www.attowfiqmasjid.org'];
function publicAdmissionOrigin(req){
 const origin=req.headers.get('origin')||'';
 return PUBLIC_MADRASAH_ORIGINS.includes(origin) || 
   (new URL(req.url).hostname==='localhost' && origin===new URL(req.url).origin)?origin:'';
}
function publicAdmissionCors(origin){
 return {'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
 'Access-Control-Allow-Headers':'Content-Type','Access-Control-Max-Age':'600','Vary':'Origin','Cache-Control':'no-store'};
}
async function publicAdmissionSubmit(req,env){
 if(!publicAdmissionOrigin(req))error('The application must be submitted from the official Madrasah website',403);
 if(req.method==='GET')return json({accepting:true,max_children:6},200,{'Cache-Control':'no-store'});
 if(req.method!=='POST')error('Method not allowed',405);
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||''))error('JSON application required',415);
 const b=await input(req);
 if(b.website)return json({ok:true,reference:null,acknowledgement_status:'not_sent'});
 if(!Number.isFinite(Number(b.form_started_at))||
    Number(b.form_started_at)>Date.now()-2800||Number(b.form_started_at)<Date.now()-7200000)
  error('Please reload the form and complete the application before submitting');
 if(b.parent_confirmed!==true)error('Please confirm the parent or guardian declaration');
 // Older single-pupil clients remain supported. New families submit one shared
 // guardian/address record and an array of independently reviewed children.
 const children=b.children===undefined?[b]:b.children;
 if(!Array.isArray(children)||!children.length||children.length>6)
  error('Please include between one and six children per application');
 const sharedNames=['home_address','postcode','home_telephone','guardian_name','guardian_email',
  'guardian_phone','emergency_phone','guardian_relationship'];
 const shared=Object.fromEntries(sharedNames.map(k=>[k,b[k]]));
 if(!short(shared.home_address,260)||!short(shared.postcode,16))error('Home address and postcode are required');
 if(!short(shared.guardian_name,120)||!/^\S+@\S+\.\S+$/.test(email(shared.guardian_email)))error('Guardian name and valid email are required');
 if(!short(shared.guardian_phone,40)||!short(shared.guardian_relationship,50))
  error('Guardian contact number and relationship are required');
 const booleans=['level_starting','level_qaaidah','level_quran','arabic_read_write','consent_first_aid','consent_photos'];
 const fields=['first_name','last_name','dob','gender','home_address','postcode','home_telephone','guardian_name','guardian_email',
  'guardian_phone','emergency_phone','guardian_relationship','previous_attended','previous_institute','level_starting','level_qaaidah',
  'qaaidah_page','level_quran','quran_surah','arabic_read_write','medical_information','allergies','additional_learning_needs',
  'consent_first_aid','consent_photos','message'];
 const sizes={first_name:80,last_name:80,dob:10,gender:30,home_address:260,postcode:16,home_telephone:40,guardian_name:120,
  guardian_email:254,guardian_phone:40,emergency_phone:40,guardian_relationship:50,previous_attended:12,previous_institute:150,
  qaaidah_page:55,quran_surah:100,medical_information:1600,allergies:1000,additional_learning_needs:1600,message:1500};
 const unique=new Set();
 const checked=children.map((raw,i)=>{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))error('Invalid child details',400);
  const entry={...raw,...shared};
  const firstName=short(entry.first_name,80),lastName=short(entry.last_name,80);
  const name=short([firstName,lastName].filter(Boolean).join(' '),170);
  if(!firstName||!lastName||!isDbsDate(entry.dob)||Date.parse(entry.dob+'T00:00:00Z')>Date.now())
   error('Child '+(i+1)+': enter a name and valid date of birth');
  if(!['Male','Female','Prefer not to say'].includes(entry.gender))error('Child '+(i+1)+': select a valid gender');
  if(!['yes','no','unknown'].includes(entry.previous_attended))error('Child '+(i+1)+': choose previous madrasah attendance');
  if(entry.previous_attended==='yes'&&!short(entry.previous_institute,150))
   error('Child '+(i+1)+': enter the previous madrasah name');
  if(booleans.some(k=>typeof entry[k]!=='boolean'))error('Child '+(i+1)+': confirm learning levels and consent choices');
  const signature=(firstName+'|'+lastName+'|'+entry.dob).toLowerCase();
  if(unique.has(signature))error('The same child has been added twice. Please review the application',400);
  unique.add(signature);
  const values=fields.map(k=>booleans.includes(k)?Number(entry[k]):k==='guardian_email'?email(entry[k]):short(entry[k],sizes[k]||120));
  return {name,firstName,lastName,values};
 });
 // Rate-limit one form submission, not each sibling. Never store the source IP.
 const day=nowDate().replace(/-/g,'');
 for(const [category,token,maximum] of [['ip',req.headers.get('CF-Connecting-IP')||'local-test',6],['guardian',email(shared.guardian_email),4]]){
  const key='public_admission_rate_'+day+'_'+category+'_'+(await sha(token)).slice(0,26);
  const result=await run(env.DB,"INSERT INTO school_settings(key,value) VALUES(?,'1') ON CONFLICT(key) DO UPDATE SET value=CAST(CAST(value AS INTEGER)+1 AS TEXT) WHERE CAST(value AS INTEGER)<?",key,maximum);
  if(Number(result?.meta?.changes??result?.changes??0)===0)error('Daily submission limit reached. Please contact the madrasah.',429);
 }
 const familyId=checked.length>1?id():null;
 const columns=['id','child_name','phone','parent_confirmed','family_application_id',...fields];
 const sql='INSERT INTO admissions('+columns.join(',')+') VALUES('+columns.map(()=>'?').join(',')+')';
 const entries=checked.map(child=>({...child,id:id()}));
 // D1 batch applies all child inserts in one atomic transaction: no half-submitted families.
 await env.DB.batch(entries.map(child=>env.DB.prepare(sql).bind(
   child.id,child.name,short(shared.guardian_phone,40),1,familyId,...child.values)));
 const responseItems=entries.map(child=>({
   student_name:child.name,reference:applicationReceiptReference(child.id,iso())
 }));
 let acknowledgement_status='not_sent';
 let reference=responseItems[0].reference;
 if(familyId){
  reference='MAT-FAM-'+new Date().getUTCFullYear()+'-'+familyId.replace(/[^a-zA-Z0-9]/g,'').slice(0,10).toUpperCase();
  try{
   const html=familyApplicationReceiptHtml({
     guardianName:shared.guardian_name,reference,applications:responseItems,admissionsEmail:env.ADMISSIONS_EMAIL
   });
   const sent=await mail(env,email(shared.guardian_email),
     'Madrasah At-Towfiq | Family application received ('+reference+')',html,{replyTo:env.ADMISSIONS_EMAIL});
   acknowledgement_status=sent.sent?'sent':'not_sent';
  }catch(err){console.error('Family application receipt unavailable',err);}
 }else{
  try{
   const record=await first(env.DB,'SELECT id,child_name,guardian_name,guardian_email,created_at FROM admissions WHERE id=?',entries[0].id);
   const receipt=await sendApplicationReceipt(env.DB,env,record);
   reference=receipt.reference;acknowledgement_status=receipt.acknowledgement_status;
  }catch(err){console.error('Public application acknowledgement unavailable',err);}
 }
 return json({ok:true,reference,applications:responseItems,acknowledgement_status},201,{'Cache-Control':'no-store'});
}
function familyApplicationReceiptHtml({guardianName,reference,applications,admissionsEmail}){
 const safe=escapeHtml;
 const names=applications.map(x=>'<li style="padding:8px 0;border-bottom:1px solid #e4e9f2"><strong>'+safe(x.student_name)+'</strong><span style="display:block;color:#61738b;font-size:12px">Individual reference: '+safe(x.reference)+'</span></li>').join('');
 return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'+
  '<body style="background:#f1f4fa;margin:0;padding:24px;font-family:Arial,sans-serif;color:#203b60">'+
  '<div style="max-width:600px;margin:auto;background:#fff;border:1px solid #dae4f2;border-radius:15px;overflow:hidden">'+
  '<div style="background:#172e57;color:#fff;padding:26px;text-align:center"><strong style="font-size:21px">Madrasah At-Towfiq</strong><p style="font-size:12px;color:#d7dfea">FAMILY ADMISSIONS · BOLTON</p></div>'+
  '<div style="padding:30px"><p>Assalāmu ʿalaykum wa raḥmatullāhi wa barakātuh</p><p><strong>Dear '+safe(guardianName)+',</strong></p>'+
  '<h1 style="font:normal 27px Georgia,serif">Your family application has been received</h1>'+
  '<p>Jazākum Allāhu khayran. We have received '+applications.length+' applications in one submission. Each child will be reviewed individually.</p>'+
  '<p style="background:#f1f5fb;padding:14px;border-left:3px solid #d8b66b"><strong>Family reference: '+safe(reference)+'</strong></p>'+
  '<h2 style="font-size:18px">Children included</h2><ul style="list-style:none;padding:0">'+names+'</ul>'+
  '<p>This acknowledgement is not an offer of admission. The team will contact you about the outcome for each child.</p>'+
  '<p>For enquiries, email <a href="mailto:'+safe(admissionsEmail||'admissions@attowfiqmasjid.org')+'">'+safe(admissionsEmail||'admissions@attowfiqmasjid.org')+'</a>.</p>'+
  '<p>Kind regards,<br><strong>The Admissions Team</strong><br>Madrasah At-Towfiq</p></div></div></body></html>';
}

const escapeHtml=x=>String(x||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function parentCommunicationEmailHtml(subject,body){
 const safeSubject=escapeHtml(String(subject||''));
 const safeBody=escapeHtml(String(body||'')).replace(/\r\n?|\n/g,'<br>');
 return '<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.65;color:#243957;padding:26px;max-width:620px;margin:0 auto">'+
  '<div style="font-size:19px;font-weight:700;color:#12376c;border-bottom:3px solid #d6b65e;padding-bottom:14px">Madrasah At-Towfiq</div>'+
  '<p>Assalamu alaikum,</p><p>You have received a message from Madrasah At-Towfiq:</p>'+
  '<h2 style="font-size:22px;color:#0d2e60;line-height:1.35">'+safeSubject+'</h2>'+
  '<div style="padding:16px 20px;background:#f5f8fd;border-left:4px solid #cba75c;border-radius:6px;overflow-wrap:anywhere;white-space:normal">'+safeBody+'</div>'+
  '<p>Jazakum Allahu khayran,<br>Madrasah At-Towfiq</p>'+
  '<p style="padding-top:13px;border-top:1px solid #dae3ee;font-size:13px;color:#51627c">You can also read and reply to this message in your '+
  '<a href="https://portal.attowfiqmasjid.org/" style="color:#1a5fb5">secure parent portal</a>.</p></div>';
}

async function handle(req,env,ctx){
 const u=new URL(req.url), path=u.pathname,method=req.method,db=env.DB;
 if(!db)error('Cloudflare D1 binding missing. Configure wrangler.jsonc and run migrations.',503);
 if(method!=='GET'&&!['/api/public/admissions','/api/public/masjid-enquiries'].includes(path)) consented(req);
 if(path==='/api/health')return json({ok:true,service:'Madrasah At-Towfiq portal'});
 if(path==='/api/public/admissions')return publicAdmissionSubmit(req,env);
 if(path==='/api/public/masjid-enquiries')return publicMasjidEnquiry(req,env);


 // Entire Phase 1 feed is hidden until an administrator enables it.
 // When disabled the existing static website experience remains unchanged.
 if(path==='/api/public/masjid-community'){
  if(method!=='GET')error('Method not allowed',405);
  return json(publicCommunity(await loadCommunity(db)),200,
    {'Cache-Control':'public, max-age=15, s-maxage=30'});
 }

 if(path==='/api/public/masjid-videos'){
  if(method!=='GET')error('Method not allowed',405);
  const entries=await masjidVideos(db);
  return json({items:entries.filter(v=>v.published).map(publicMasjidVideo)},200,{'Cache-Control':'public, max-age=30, s-maxage=60'});
 }


 if(path==='/api/public/masjid-photos'){
  if(method!=='GET')error('Method not allowed',405);
  return json({items:(await galleryList(db)).filter(p=>p.published).map(galleryPublic)},200,{'Cache-Control':'public, max-age=30, s-maxage=60'});
 }
 if(path.startsWith('/api/public/masjid-photo/')){
  if(method!=='GET')error('Method not allowed',405);
  const pid=path.slice('/api/public/masjid-photo/'.length);
  if(!/^[a-f0-9-]{36}$/.test(pid)||(await galleryList(db)).every(p=>p.id!==pid||!p.published))error('Photo not found',404);
  const image=await first(db,'SELECT value FROM school_settings WHERE key=?','masjid_photo_'+pid);
  if(!image?.value)error('Photo unavailable',404);
  return galleryImageResponse(image.value,true);
 }
 if(path==='/api/auth/setup-status' && method==='GET'){const a=await first(db,"SELECT COUNT(*) AS n FROM users WHERE role='admin'");return json({needs_setup:!a?.n});}
 if(path==='/api/auth/setup' && method==='POST'){
  const b=await input(req),n=await first(db,"SELECT COUNT(*) AS n FROM users WHERE role='admin'");if(n?.n)error('Initial setup already completed',409);
  if(!env.SETUP_KEY||env.SETUP_KEY.length<16||!(await safeEqual(short(b.setup_key,300),env.SETUP_KEY)))error('Invalid setup key',403);
  if(!b.email||!String(b.email).includes('@')||!b.name||String(b.password||'').length<12)error('Name, valid email and a password of at least 12 characters required');
  const salt=b64(crypto.getRandomValues(new Uint8Array(16)));const uid=id();await run(db,'INSERT INTO users(id,name,email,role,password_hash,password_salt) VALUES(?,?,?,?,?,?)',uid,short(b.name,80),email(b.email),'admin',await passwordHash(b.password,salt),salt);
  await audit(db,{id:uid},'setup','users',uid);return signedIn(req,env,{id:uid,name:short(b.name,80),email:email(b.email),role:'admin'});
 }
 if(path==='/api/auth/login'&&method==='POST'){
  const b=await input(req),user=await first(db,'SELECT * FROM users WHERE email=?',email(b.email));
  if(!user||!user.active||!user.password_hash)error('Invalid email or password',401);
  if(user.locked_until&&user.locked_until>iso())error('Account temporarily locked. Try again later.',429);
  const ok=await verifyPassword(String(b.password||''),user.password_salt,user.password_hash);
  if(!ok){const failures=(user.failed_logins||0)+1;await run(db,'UPDATE users SET failed_logins=?,locked_until=? WHERE id=?',failures,failures>=6?nextIso(900):null,user.id);error('Invalid email or password',401);}
  await run(db,'UPDATE users SET failed_logins=0,locked_until=NULL WHERE id=?',user.id);await audit(db,user,'login','session');return signedIn(req,env,user);
 }
 if(path==='/api/auth/accept-invite'&&method==='POST'){
  const b=await input(req),token=String(b.token||'');if(String(b.password||'').length<12)error('Password must be at least 12 characters');
  const row=await first(db,"SELECT user_id,expires_at FROM auth_tokens WHERE token_hash=? AND purpose='invite'",await sha(token));if(!row||row.expires_at<iso())error('Invitation expired or invalid',400);
  const account=await first(db,'SELECT id,email,role FROM users WHERE id=?',row.user_id);
  if(!account)error('Invitation account not found',404);
  const salt=b64(crypto.getRandomValues(new Uint8Array(16)));
  const operations=[
    db.prepare('UPDATE users SET password_hash=?,password_salt=?,active=1 WHERE id=?').bind(await passwordHash(b.password,salt),salt,row.user_id),
    db.prepare("DELETE FROM auth_tokens WHERE user_id=? AND purpose='invite'").bind(row.user_id)
  ];
  // Link only already-accepted, unlinked pupils with an exact registered guardian email.
  // Never replace a parent's existing assignment. Requiring activation prevents linking
  // pupils to an invitation before the guardian actually accepts it.
  if(account.role==='parent'){
    operations.push(db.prepare(`UPDATE students SET parent_id=?
       WHERE parent_id IS NULL AND id IN (
         SELECT a.student_id FROM admissions a
         WHERE a.status='accepted' AND a.student_id IS NOT NULL
           AND lower(trim(a.guardian_email))=?
       )`).bind(account.id,email(account.email)));
  }
  const result=await db.batch(operations);
  const user=await first(db,'SELECT * FROM users WHERE id=?',row.user_id);
  await audit(db,user,'invite_accepted','users',user.id);
  if(account.role==='parent' && Number(result[2]?.meta?.changes||0)>0)
    await audit(db,user,'guardian_auto_link','students','',String(result[2].meta.changes)+' matching unlinked pupils');
  return signedIn(req,env,user);
 }
 if(path==='/api/auth/forgot'&&method==='POST'){
  const b=await input(req);
  const user=await first(db,'SELECT id,email,name,active,password_hash FROM users WHERE email=?',email(b.email));
  // Generic response regardless of account existence or delivery status:
  // never reveal whether a child's parent, teacher or admin has an account.
  const message='If the address belongs to an active account, you will receive a password reset email shortly. Please check your inbox and spam folder.';
  if(user?.active&&user.password_hash&&env.RESEND_API_KEY&&env.EMAIL_FROM){
   try{
    const existingReset=await first(db,"SELECT created_at FROM auth_tokens WHERE user_id=? AND purpose='reset' ORDER BY created_at DESC LIMIT 1",user.id);
    const lastAttempt=existingReset?Date.parse(existingReset.created_at):0;
    if(!lastAttempt||Date.now()-lastAttempt>=60000){
     const token=random(32);
     await run(db,"DELETE FROM auth_tokens WHERE user_id=? AND purpose='reset'",user.id);
     await run(db,'INSERT INTO auth_tokens(token_hash,user_id,purpose,expires_at) VALUES(?,?,?,?)',await sha(token),user.id,'reset',nextIso(1800));
     const resetUrl='https://portal.attowfiqmasjid.org/?reset='+encodeURIComponent(token);
     const html=passwordResetEmailHtml(user.name,resetUrl,env.ADMISSIONS_EMAIL);
     const sent=await mail(env,user.email,'Reset your Madrasah At-Towfiq password',html,{replyTo:env.ADMISSIONS_EMAIL});
     try{await audit(db,user,'password_reset_requested','users',user.id,sent.sent?'email_accepted':'email_failed');}catch{}
    }
   }catch(err){
    try{await audit(db,user,'password_reset_request_error','users',user.id,short(err.message,180));}catch{}
   }
  }
  return json({ok:true,message});
 }
 if(path==='/api/auth/reset'&&method==='POST'){
  const b=await input(req);if(String(b.password||'').length<12)error('Password must be at least 12 characters');if(b.password!==b.confirm_password)error('Passwords do not match',400);const tok=await sha(String(b.token||''));
  const row=await first(db,"SELECT user_id,expires_at FROM auth_tokens WHERE token_hash=? AND purpose='reset'",tok);if(!row||row.expires_at<iso())error('Reset link expired or invalid');
  const salt=b64(crypto.getRandomValues(new Uint8Array(16)));await run(db,'UPDATE users SET password_salt=?,password_hash=?,failed_logins=0,locked_until=NULL WHERE id=?',salt,await passwordHash(b.password,salt),row.user_id);await run(db,'DELETE FROM auth_tokens WHERE user_id=?',row.user_id);await run(db,'DELETE FROM sessions WHERE user_id=?',row.user_id);return json({ok:true});
 }
 const user=await session(req,env);if(!user)error('Your session has expired. Please sign in.',401);
 if(path==='/api/auth/me'&&method==='GET'){
   const csrf=random(24);await run(db,'UPDATE sessions SET csrf_hash=? WHERE token_hash=?',await sha(csrf),user.token_hash);
   const family=await first(db,"SELECT id FROM students WHERE parent_id=? AND status='active' LIMIT 1",user.id);
   return json({user:{id:user.id,name:user.name,email:user.email,role:user.primary_role||user.role,has_family:!!family},csrf});
 }
 if(method!=='GET'){const received=req.headers.get('x-csrf-token');if(!received||!(await safeEqual(await sha(received),user.csrf_hash)))error('Security token expired. Reload your page.',403);}


 if(path.startsWith('/api/website/photos/preview/')){
  requireRole(user,'admin');
  if(method!=='GET')error('Method not allowed',405);
  const pid=path.slice('/api/website/photos/preview/'.length);
  if(!/^[a-f0-9-]{36}$/.test(pid)||(await galleryList(db)).every(p=>p.id!==pid))error('Photo not found',404);
  const image=await first(db,'SELECT value FROM school_settings WHERE key=?','masjid_photo_'+pid);
  if(!image?.value)error('Photo unavailable',404);
  return galleryImageResponse(image.value,false);
 }


 // Private, admin-only blank certificate artwork. A generated certificate is
 // stored only after a separate explicit Save certificate action.

 // Saved Nikah PDFs are private admin-only records, stored under their own
 // R2 prefix, never in the public assets or school settings.
 // Issued by Madrasah At-Towfiq. Generating a certificate never promotes a
 // pupil automatically. Class and name are validated from the school's D1 data.
 if(path==='/api/student-completion-certificates'){
  requireRole(user,'admin');
  if(method==='GET'){
   const rows=await all(db,'SELECT id,reference,student_id,student_name,student_number,class_id,class_name,academic_year,graduation_date,issued_at FROM student_completion_certificates ORDER BY issued_at DESC,id DESC LIMIT 500');
   return json({items:rows},200,{'Cache-Control':'private, no-store'});
  }
  if(method!=='POST')error('Method not allowed',405);
  const b=await input(req);
  if(b.confirm!=='ISSUE_CLASS_COMPLETION_CERTIFICATES')
   error('Confirm that these pupils completed their assigned class',400);
  const ids=Array.isArray(b.student_ids)?b.student_ids:[];
  if(ids.length<1||ids.length>60||new Set(ids).size!==ids.length||
     ids.some(x=>typeof x!=='string'||!x.trim()||x.length>100))
   error('Choose between 1 and 60 distinct students',400);
  const date=short(b.graduation_date,10);
  if(!isDbsDate(date)||date>schoolLocalDate())
   error('Graduation date must be a valid date on or before today',400);
  const year=short(b.academic_year,9);
  const match=/^(20\d{2})\/(20\d{2})$/.exec(year);
  if(!match||Number(match[2])!==Number(match[1])+1)
   error('Choose a valid academic year, for example 2026/2027',400);
  const eligible=[];
  for(const sid of ids){
   const student=await first(db,'SELECT s.id,s.student_no,s.first_name,s.last_name,s.status,s.class_id,c.name AS class_name FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE s.id=?',sid);
   if(!student)error('A selected student could not be found',404);
   if(student.status!=='active')error(student.first_name+' '+student.last_name+' is not actively enrolled',409);
   if(!student.class_id||!student.class_name)
    error(student.first_name+' '+student.last_name+' must be assigned to a class first',409);
   eligible.push(student);
  }
  // INSERT OR IGNORE intentionally preserves already-issued references and
  // class snapshots when an admin repeats the same class/year selection.
  const operations=eligible.map(s=>{
   const certificateId=id(),ref='MATT-COMP-'+year.slice(0,4)+'-'+certificateId.replace(/-/g,'').slice(0,12).toUpperCase();
   return db.prepare('INSERT OR IGNORE INTO student_completion_certificates(id,reference,student_id,student_name,student_number,class_id,class_name,academic_year,graduation_date,issued_by) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .bind(certificateId,ref,s.id,short(s.first_name+' '+s.last_name,180),s.student_no||'',s.class_id,s.class_name,year,date,user.id);
  });
  operations.push(db.prepare('INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
   .bind(id(),user.id,'issue_class_certificates','student_completion_certificates','',
    JSON.stringify({student_ids:ids,academic_year:year,graduation_date:date}).slice(0,600)));
  const results=await db.batch(operations);
  const created=results.slice(0,eligible.length).filter(x=>Number(x.meta?.changes||0)>0).length;
  const archived=await all(db,'SELECT id,reference,student_id,student_name,student_number,class_id,class_name,academic_year,graduation_date,issued_at FROM student_completion_certificates WHERE academic_year=? ORDER BY issued_at DESC,id DESC LIMIT 500',year);
  const chosen=new Set(eligible.map(s=>s.id+'|'+s.class_id));
  const items=archived.filter(x=>chosen.has(x.student_id+'|'+x.class_id));
  if(items.length!==eligible.length)
   error('Certificates were issued, but the archive could not load every document. Refresh the list before printing.',503);
  return json({ok:true,created,existing:eligible.length-created,items},201,
   {'Cache-Control':'private, no-store'});
 }
 if(path==='/api/masjid/marriage-certificates/file'){
  requireRole(user,'admin');
  if(method!=='GET')error('Method not allowed',405);
  const cid=short(u.searchParams.get('id'),60);
  if(!/^[0-9a-f-]{36}$/i.test(cid))error('Invalid certificate ID',400);
  const cert=await first(db,'SELECT id,reference,document_key FROM marriage_certificates WHERE id=? AND deleted_at IS NULL',cid);
  if(!cert)error('Saved certificate not found',404);
  if(!env.DBS_FILES)error('Private certificate storage is unavailable',503);
  let pdf;
  try{pdf=await env.DBS_FILES.get(cert.document_key);}
  catch(e){console.error('Nikah certificate PDF storage retrieval failed',e);error('Private storage could not retrieve the certificate. Please retry.',503);}
  if(!pdf)error('Stored certificate PDF is missing; contact the administrator',404);
  try{await audit(db,user,'download','marriage_certificate',cert.id,'Downloaded '+cert.reference);}
  catch(e){console.error('Marriage archive download audit failed',e);}
  return new Response(pdf.body,{headers:{
   'Content-Type':'application/pdf',
   'Content-Disposition':'attachment; filename="'+cert.reference+'.pdf"',
   'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff',
   'Content-Security-Policy':"sandbox",'Referrer-Policy':'no-referrer'
  }});
 }
 if(path==='/api/masjid/marriage-certificates'){
  requireRole(user,'admin');
  if(method==='GET'){
   const q=short(u.searchParams.get('q'),100).trim();
   const filter=q?'WHERE deleted_at IS NULL AND (instr(lower(reference),lower(?))>0 OR instr(lower(groom_name),lower(?))>0 OR instr(lower(bride_name),lower(?))>0)':'WHERE deleted_at IS NULL';
   const records=await all(db,'SELECT id,reference,groom_name,bride_name,nikah_date,issue_date,created_at FROM marriage_certificates '+filter+' ORDER BY created_at DESC,id DESC LIMIT 100',...(q?[q,q,q]:[]));
   return json({items:records},200,{'Cache-Control':'no-store, private'});
  }
  if(method==='POST'){
   if(!env.DBS_FILES)error('Secure certificate storage is unavailable. No certificate was saved.',503);
   if(Number(req.headers.get('content-length')||0)>3250000)error('Certificate upload exceeds 3 MB',413);
   if(!(req.headers.get('content-type')||'').toLowerCase().startsWith('multipart/form-data;'))
    error('Submit a generated PDF document',415);
   const form=await req.formData();
   if(form.get('retention_confirmed')!=='YES')
    error('Confirm that the masjid is authorised to retain this marriage certificate',400);
   const key=short(form.get('request_key'),90);
   if(!/^[0-9a-f-]{36}$/i.test(key))error('Invalid save request; generate the certificate again',400);
   const groom=short(form.get('groom'),120),bride=short(form.get('bride'),120),
    witness1=short(form.get('witness1'),120),witness2=short(form.get('witness2'),120),
    imam=short(form.get('imam'),120),mahr=short(form.get('mahr'),160),
    nikah=short(form.get('nikahDate'),10),issued=short(form.get('issueDate'),10);
   if(!groom||!bride||!witness1||!witness2||!imam)
    error('Complete both names, both witnesses and the authorised imam',400);
   if(!isDbsDate(issued)||(nikah&&!isDbsDate(nikah)))
    error('Enter valid certificate dates',400);
   const previous=await first(db,'SELECT id,reference,groom_name,bride_name,issue_date,deleted_at FROM marriage_certificates WHERE request_key=?',key);
   if(previous){
    if(previous.deleted_at||previous.groom_name!==groom||previous.bride_name!==bride||previous.issue_date!==issued)
     error('This save request is already associated with a different certificate',409);
    return json({ok:true,id:previous.id,reference:previous.reference,already_saved:true});
   }
   const upload=form.get('certificate');
   if(!(upload instanceof Blob)||upload.size<120||upload.size>3145728)
    error('Choose a generated PDF smaller than 3 MB',413);
   const pdf=new Uint8Array(await upload.arrayBuffer());
   const header=new TextDecoder().decode(pdf.subarray(0,8));
   const trailer=new TextDecoder().decode(pdf.subarray(Math.max(0,pdf.length-128)));
   if(!header.startsWith('%PDF-')||!trailer.includes('%%EOF'))
    error('Only a valid generated PDF can be saved',415);
   const certId=id();
   const reference='MAT-NIK-'+issued.slice(0,4)+'-'+certId.slice(0,8).toUpperCase();
   const objectKey='private/marriage-certificates/'+certId+'.pdf';
   try{await env.DBS_FILES.put(objectKey,pdf,{httpMetadata:{contentType:'application/pdf'}});}
   catch(e){console.error('Nikah certificate private storage write failed',e);error('The private store could not save the PDF. No certificate record was created.',503);}
   try{
    await run(db,'INSERT INTO marriage_certificates (id,reference,request_key,groom_name,bride_name,witness1_name,witness2_name,imam_name,nikah_date,issue_date,mahr,document_key,document_size,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
     certId,reference,key,groom,bride,witness1,witness2,imam,nikah||null,issued,mahr,objectKey,pdf.length,user.id);
   }catch(e){
    try{await env.DBS_FILES.delete(objectKey);}catch(err){console.error('Nikah archive upload rollback failed',err);}
    const duplicate=await first(db,'SELECT id,reference,deleted_at FROM marriage_certificates WHERE request_key=?',key);
    if(duplicate&&!duplicate.deleted_at)return json({ok:true,id:duplicate.id,reference:duplicate.reference,already_saved:true});
    throw e;
   }
   try{await audit(db,user,'save','marriage_certificate',certId,'Saved PDF '+reference);}
   catch(e){console.error('Nikah certificate save audit failed',e);}
   return json({ok:true,id:certId,reference,already_saved:false},201,{'Cache-Control':'no-store'});
  }
  if(method==='DELETE'){
   const b=await input(req);
   const cert=await first(db,'SELECT id,reference,document_key,deleted_at FROM marriage_certificates WHERE id=?',short(b.id,60));
   if(!cert||cert.deleted_at)error('Saved certificate not found',404);
   if(b.confirm!=='DELETE_CERTIFICATE'||b.reference!==cert.reference)
    error('Confirm the exact certificate reference to delete the stored copy',400);
   if(!env.DBS_FILES)error('Secure certificate storage is unavailable; deletion was not completed',503);
   try{await env.DBS_FILES.delete(cert.document_key);}
   catch(e){console.error('Nikah certificate private delete failed',e);error('Could not remove the private PDF. Deletion was not completed.',503);}
   await run(db,"UPDATE marriage_certificates SET deleted_at=?,deleted_by=?,groom_name='[Deleted]',bride_name='[Deleted]',witness1_name='',witness2_name='',imam_name='',nikah_date=NULL,mahr='' WHERE id=? AND deleted_at IS NULL",iso(),user.id,cert.id);
   try{await audit(db,user,'delete','marriage_certificate',cert.id,'Deleted PDF '+cert.reference);}
   catch(e){console.error('Nikah certificate deletion audit failed',e);}
   return json({ok:true});
  }
  error('Method not allowed',405);
 }
 if(path==='/api/masjid/marriage-template'){
  requireRole(user,'admin');
  // New approved artwork uses its own key: print witness names and officiating imam but do not reuse previous witness-signature or witness-free templates.
  const key='masjid_marriage_certificate_template_v4_imam_footer';
  if(method==='GET'){
   const record=await first(db,'SELECT value FROM school_settings WHERE key=?',key);
   return json({configured:!!record?.value,image:record?.value||null},200,
      {'Cache-Control':'private, no-store'});
  }
  if(method==='PUT'){
   const length=Number(req.headers.get('content-length')||0);
   if(length>1100000)error('Template exceeds 1.1 MB',413);
   const raw=await req.text();
   if(raw.length>1100000)error('Template exceeds 1.1 MB',413);
   let payload;
   try{payload=JSON.parse(raw);}catch{error('Invalid image upload',400);}
   const img=payload?.image;
   if(typeof img!=='string'||!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]+$/.test(img)||img.length<15000||img.length>1050000)
    error('Upload a valid optimised JPEG certificate template (maximum 750 KB)',400);
   if(payload.confirmed!==true)error('Confirm this is the approved Masjid At-Towfiq certificate template',400);
   await run(db,'INSERT INTO school_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',key,img);
   await audit(db,user,'update_template','masjid_marriage_certificate',key,'Approved background JPEG uploaded');
   return json({ok:true,configured:true},200,{'Cache-Control':'private, no-store'});
  }
  error('Method not allowed',405);
 }

 if(path==='/api/website/enquiries'){
  requireRole(user,'admin');
  if(method==='GET'){
   return json({items:await all(db,`SELECT id,name,email,phone,topic,message,status,admin_note,created_at,updated_at
     FROM masjid_contact_enquiries ORDER BY CASE WHEN status='new' THEN 0 WHEN status='in_progress' THEN 1 ELSE 2 END, created_at DESC LIMIT 200`)});
  }
  if(method==='PATCH'){
   const x=await input(req),enquiryId=String(x.id||''),status=String(x.status||'');
   if(!['new','in_progress','closed'].includes(status))error('Invalid enquiry status',400);
   const note=String(x.admin_note||'').trim();
   if(note.length>500)error('Internal note must be 500 characters or fewer',400);
   const original=await first(db,'SELECT id FROM masjid_contact_enquiries WHERE id=?',enquiryId);
   if(!original)error('Enquiry not found',404);
   await run(db,`UPDATE masjid_contact_enquiries SET status=?,admin_note=?,reviewed_by=?,updated_at=? WHERE id=?`,
    status,note,user.id,iso(),enquiryId);
   await audit(db,user,'review','masjid_contact_enquiry',enquiryId,status);
   return json({ok:true});
  }
  error('Method not allowed',405);
 }

 if(path==='/api/website/community'){
  requireRole(user,'admin');
  const community=await loadCommunity(db);
  if(method==='GET')return json(community);
  if(method!=='POST')error('Method not allowed',405);
  const b=await input(req);
  const action=String(b.action||'');
  let target=community.items.find(x=>x.id===b.id);
  if(action==='enable'){
   if(b.enabled!==true&&b.enabled!==false)error('Invalid community switch state');
   if(b.enabled===true&&!community.items.some(x=>x.published))error('Publish at least one event or announcement before enabling',409);
   community.enabled=b.enabled;
  }else if(action==='save'){
   if(b.id&&!target)error('Community record not found',404);
   if(!b.id&&community.items.length>=COMMUNITY_LIMIT)error('Public community content is limited to 40 entries',409);
   let entry;
   try{entry=validateCommunityEntry(b,target);}catch(err){error(err.message,400);}
   if(target)community.items[community.items.indexOf(target)]=entry;
   else community.items.unshift(entry);
   target=entry;
  }else if(action==='toggle'){
   if(!target)error('Community record not found',404);
   target.published=!target.published;target.updated_at=iso();
   if(!community.items.some(x=>x.published))community.enabled=false;
  }else if(action==='delete'){
   if(!target)error('Community record not found',404);
   community.items.splice(community.items.indexOf(target),1);
   if(!community.items.some(x=>x.published))community.enabled=false;
  }else error('Invalid community action');
  await saveCommunity(db,community);
  await audit(db,user,action,'masjid_community',target?.id||'',String(target?.title||community.enabled).slice(0,120));
  return json({ok:true,...community});
 }

 if(path==='/api/website/photos'){
  requireRole(user,'admin');
  const photos=await galleryList(db);
  if(method==='GET')return json({items:photos});
  if(method!=='POST')error('Method not allowed',405);
  if((req.headers.get('content-type')||'').toLowerCase().startsWith('multipart/form-data')){
   if(Number(req.headers.get('content-length')||0)>375000)error('Photo upload too large',413);
   if(photos.length>=12)error('Gallery limit is 12 photographs',409);
   const f=await req.formData(),photo=f.get('photo');
   if(!photo||typeof photo.arrayBuffer!=='function'||photo.type!=='image/jpeg')error('Upload a JPEG photograph',415);
   const title=String(f.get('title')||'').trim(),alt=String(f.get('alt')||'').trim();
   if(title.length<4||title.length>120||alt.length<8||alt.length>160)error('Title or description is missing or too long');
   if(f.get('permission')!=='yes')error('Confirm permission to publish before uploading',403);
   const bytes=new Uint8Array(await photo.arrayBuffer());
   if(bytes.length<500||bytes.length>250000)error('Optimised image must be at most 250 KB',413);
   if(bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217)error('Not a valid JPEG image',415);
   const published=f.get('published')==='yes',featured=published&&f.get('featured')==='yes';
   if(featured)for(const item of photos)item.featured=false;
   const entry={id:id(),title,alt,published,featured,created_at:iso(),updated_at:iso()};
   await run(db,'INSERT INTO school_settings(key,value) VALUES(?,?)','masjid_photo_'+entry.id,galleryToBase64(bytes));
   photos.unshift(entry);
   try{await gallerySave(db,photos);}catch(err){await run(db,'DELETE FROM school_settings WHERE key=?','masjid_photo_'+entry.id);throw err;}
   await audit(db,user,'create','masjid_photo',entry.id,title);
   return json({ok:true,items:photos},201);
  }
  const b=await input(req),action=String(b.action||'');
  if(!['toggle','feature','move','delete'].includes(action))error('Invalid photo action');
  const target=photos.find(p=>p.id===b.id);
  if(!target)error('Photograph not found',404);
  if(action==='toggle'){target.published=!target.published;if(!target.published)target.featured=false;}
  if(action==='feature'){if(!target.published)error('Publish this image first');for(const p of photos)p.featured=p.id===target.id;}
  if(action==='move'){
   const from=photos.indexOf(target),to=from+(b.direction==='up'?-1:b.direction==='down'?1:0);
   if(from===to||to<0||to>=photos.length)error('Photo cannot move in that direction');
   photos.splice(from,1);photos.splice(to,0,target);
  }
  if(action==='delete')photos.splice(photos.indexOf(target),1);
  target.updated_at=iso();
  await gallerySave(db,photos);
  if(action==='delete')await run(db,'DELETE FROM school_settings WHERE key=?','masjid_photo_'+target.id);
  await audit(db,user,action,'masjid_photo',target.id,target.title);
  return json({ok:true,items:photos});
 }
 if(path==='/api/website/videos'){
  requireRole(user,'admin');
  if(method==='GET')return json({items:await masjidVideos(db)});
  if(method!=='POST')error('Method not allowed',405);
  const body=await input(req);
  const action=String(body.action||'');
  const items=await masjidVideos(db);
  if(!['create','update','toggle','delete','move'].includes(action))error('Invalid video action');
  let target=items.find(v=>v.id===body.id);
  if(action!=='create'&&!target)error('Video not found',404);
  if(action==='create'||action==='update'){
   const url=String(body.url||'').trim(),youtubeId=masjidYoutubeId(url);
   const title=String(body.title||'').trim(),description=String(body.description||'').trim();
   const category=String(body.category||'Lecture');
   if(!youtubeId)error('Enter a valid public YouTube watch, live, Shorts or youtu.be link');
   if(title.length<4||title.length>140)error('Video title must be between 4 and 140 characters');
   if(description.length>450)error('Video description must not exceed 450 characters');
   if(!MASJID_VIDEO_CATEGORIES.includes(category))error('Choose a valid video category');
   if(items.some(v=>v.youtube_id===youtubeId&&v.id!==body.id))error('That YouTube video is already on the list',409);
   if(action==='create'&&items.length>=30)error('You can manage up to 30 videos. Remove an old entry first');
   const record={id:target?.id||id(),url:'https://www.youtube.com/watch?v='+youtubeId,youtube_id:youtubeId,
     title,description,category,published:body.published===true,featured:body.featured===true,
     published_at:target?.published_at||null,created_at:target?.created_at||iso(),updated_at:iso()};
   if(record.published && !record.published_at)record.published_at=iso();
   if(!record.published)record.featured=false;
   if(record.featured)for(const item of items)item.featured=false;
   if(target)items[items.indexOf(target)]=record;else items.unshift(record);
   target=record;
  }else if(action==='toggle'){
   target.published=!target.published;
   if(!target.published)target.featured=false;
   if(target.published&&!target.published_at)target.published_at=iso();
   target.updated_at=iso();
  }else if(action==='delete'){
   items.splice(items.indexOf(target),1);
  }else if(action==='move'){
   const from=items.indexOf(target),to=from+(body.direction==='up'?-1:body.direction==='down'?1:0);
   if(to<0||to>=items.length||to===from)error('Cannot move that video in this direction');
   items.splice(from,1);items.splice(to,0,target);
  }
  await saveMasjidVideos(db,items);
  await audit(db,user,action,'masjid_website_video',target?.id||'',target?.youtube_id||'');
  return json({ok:true,items});
 }

 if(path==='/api/auth/logout'&&method==='POST'){await run(db,'DELETE FROM sessions WHERE token_hash=?',user.token_hash);return json({ok:true},200,{'Set-Cookie':setCookie(req,'',0)});}
 if(path==='/api/auth/password'&&method==='POST'){const b=await input(req),r=await first(db,'SELECT password_hash,password_salt FROM users WHERE id=?',user.id);if(!await verifyPassword(b.current_password||'',r.password_salt,r.password_hash))error('Current password is incorrect');if(String(b.new_password||'').length<12)error('New password must be at least 12 characters');const salt=b64(crypto.getRandomValues(new Uint8Array(16)));await run(db,'UPDATE users SET password_hash=?,password_salt=? WHERE id=?',await passwordHash(b.new_password,salt),salt,user.id);await run(db,'DELETE FROM sessions WHERE user_id=? AND token_hash<>?',user.id,user.token_hash);return json({ok:true});}

 // Account-specific notifications. No API accepts a client-supplied recipient.
 // Recheck current pupil links on every read or acknowledgement, including Family view.
 if(path==='/api/notifications'){
  const scope=user.role==='parent'
   ?' AND (n.student_id IS NULL OR EXISTS (SELECT 1 FROM students s WHERE s.id=n.student_id AND s.parent_id=? AND s.status=\'active\'))'
   :user.role==='teacher'
   ?' AND (n.student_id IS NULL OR EXISTS (SELECT 1 FROM students s JOIN classes c ON c.id=s.class_id WHERE s.id=n.student_id AND c.teacher_id=? AND s.status=\'active\'))'
   :'';
  const bindings=[user.id,...(scope?[user.id]:[])];
  if(method==='GET'){
   const items=await all(db,`SELECT n.id,n.kind,n.student_id,n.title,n.body,n.target_page,n.read_at,n.created_at
    FROM portal_notifications n WHERE n.recipient_id=?${scope}
    ORDER BY n.created_at DESC,n.id DESC LIMIT 150`,...bindings);
   const total=await first(db,`SELECT COUNT(*) AS n FROM portal_notifications n WHERE n.recipient_id=? AND n.read_at IS NULL${scope}`,...bindings);
   return json({items,unread:Number(total?.n||0)});
  }
  if(method==='PATCH'){
   const b=await input(req);
   if(b.mark_all===true){
    await run(db,`UPDATE portal_notifications AS n SET read_at=COALESCE(read_at,?)
      WHERE n.recipient_id=? AND n.read_at IS NULL${scope}`,iso(),...bindings);
    return json({ok:true});
   }
   const targetId=short(b.id,100);
   if(!targetId)error('Choose a notification to mark as read');
   const notice=await first(db,`SELECT n.id FROM portal_notifications n
    WHERE n.id=? AND n.recipient_id=?${scope}`,targetId,...bindings);
   if(!notice)error('Notification not found for this account',404);
   await run(db,'UPDATE portal_notifications SET read_at=COALESCE(read_at,?) WHERE id=? AND recipient_id=?',iso(),targetId,user.id);
   return json({ok:true});
  }
  error('Method not allowed',405);
 }


 // Academic calendar: all authenticated families and staff may read dates.
 // Only administrators change terms; administrators and office staff manage entries.
 if(path==='/api/academic/terms'){
  if(method==='GET')return json({items:await all(db,'SELECT * FROM academic_terms ORDER BY starts_on ASC,name ASC LIMIT 150')});
  requireRole(user,'admin');const b=await input(req);
  if(method==='DELETE'){
   const termId=short(b.id,100);
   if(!await first(db,'SELECT id FROM academic_terms WHERE id=?',termId))error('Term not found',404);
   const linked=await first(db,'SELECT COUNT(*) AS n FROM academic_calendar_entries WHERE term_id=?',termId);
   if(Number(linked.n))error('Remove or reassign the term’s calendar dates before deleting it',409);
   await run(db,'DELETE FROM academic_terms WHERE id=?',termId);
   await audit(db,user,'delete','academic_term',termId);
   return json({ok:true});
  }
  if(method!=='POST'&&method!=='PATCH')error('Method not allowed',405);
  const name=short(b.name,100),year=short(b.academic_year,7),notes=short(b.notes,700);
  if(!name||typeof b.name!=='string'||b.name.length>100)error('Term name required (up to 100 characters)');
  if(!/^20\d{2}\/\d{2}$/.test(year)||Number(year.slice(5))!==((Number(year.slice(0,4))+1)%100))error('Academic year should look like 2026/27');
  if(!isDbsDate(b.starts_on)||!isDbsDate(b.ends_on)||b.starts_on>b.ends_on)error('Choose valid term dates in order');
  const termId=method==='PATCH'?short(b.id,100):id();
  if(method==='PATCH'&&!await first(db,'SELECT id FROM academic_terms WHERE id=?',termId))error('Term not found',404);
  const overlap=await first(db,'SELECT id FROM academic_terms WHERE id<>? AND starts_on<=? AND ends_on>=? LIMIT 1',termId,b.ends_on,b.starts_on);
  if(overlap)error('Term dates cannot overlap another term',409);
  const outOfTerm=await first(db,'SELECT id FROM academic_calendar_entries WHERE term_id=? AND (starts_on<? OR ends_on>?) LIMIT 1',termId,b.starts_on,b.ends_on);
  if(outOfTerm)error('An existing calendar entry falls outside the new term dates',409);
  if(method==='POST')await run(db,'INSERT INTO academic_terms(id,name,academic_year,starts_on,ends_on,notes,created_by) VALUES(?,?,?,?,?,?,?)',termId,name,year,b.starts_on,b.ends_on,notes,user.id);
  else await run(db,'UPDATE academic_terms SET name=?,academic_year=?,starts_on=?,ends_on=?,notes=?,updated_at=? WHERE id=?',name,year,b.starts_on,b.ends_on,notes,iso(),termId);
  await audit(db,user,method==='POST'?'create':'update','academic_term',termId);
  return json({ok:true,id:termId});
 }
 if(path==='/api/academic/calendar'){
  if(method==='GET')return json({items:await all(db,`SELECT a.*,t.name AS term_name FROM academic_calendar_entries a
   LEFT JOIN academic_terms t ON t.id=a.term_id ORDER BY a.starts_on ASC,a.created_at ASC LIMIT 500`)});
  requireRole(user,'admin','staff');const b=await input(req);
  if(method==='DELETE'){
   const entryId=short(b.id,100);
   if(!await first(db,'SELECT id FROM academic_calendar_entries WHERE id=?',entryId))error('Calendar entry not found',404);
   await run(db,'DELETE FROM academic_calendar_entries WHERE id=?',entryId);
   await audit(db,user,'delete','academic_calendar',entryId);
   return json({ok:true});
  }
  if(method!=='POST'&&method!=='PATCH')error('Method not allowed',405);
  const title=short(b.title,140),kind=short(b.kind,30),notes=short(b.notes,700);
  if(!title||typeof b.title!=='string'||b.title.length>140)error('Enter a calendar title of up to 140 characters');
  if(!['holiday','closure','assessment','parent_meeting','school_event','other'].includes(kind))error('Choose a recognised calendar event type');
  if(!isDbsDate(b.starts_on)||!isDbsDate(b.ends_on)||b.starts_on>b.ends_on)error('Choose valid start and end dates');
  const termId=short(b.term_id,100)||null;
  if(termId){
   const term=await first(db,'SELECT starts_on,ends_on FROM academic_terms WHERE id=?',termId);
   if(!term)error('Selected academic term does not exist',404);
   if(b.starts_on<term.starts_on||b.ends_on>term.ends_on)error('Calendar dates must fall within their selected term');
  }
  const entryId=method==='PATCH'?short(b.id,100):id();
  if(method==='PATCH'&&!await first(db,'SELECT id FROM academic_calendar_entries WHERE id=?',entryId))error('Calendar entry not found',404);
  if(method==='POST')await run(db,'INSERT INTO academic_calendar_entries(id,term_id,title,kind,starts_on,ends_on,notes,created_by) VALUES(?,?,?,?,?,?,?,?)',entryId,termId,title,kind,b.starts_on,b.ends_on,notes,user.id);
  else await run(db,'UPDATE academic_calendar_entries SET term_id=?,title=?,kind=?,starts_on=?,ends_on=?,notes=?,updated_at=? WHERE id=?',termId,title,kind,b.starts_on,b.ends_on,notes,iso(),entryId);
  await audit(db,user,method==='POST'?'create':'update','academic_calendar',entryId);
  return json({ok:true,id:entryId});
 }
 // Guardian-controlled future-channel consent. No outbound SMS/WhatsApp is enabled by this API.
 // In-app transactional notices and essential operational email are unaffected.
 if(path==='/api/communication-preferences'){
  requireRole(user,'parent');
  const linked=await first(db,"SELECT id FROM students WHERE parent_id=? AND status='active' LIMIT 1",user.id);
  if(!linked)error('No currently linked pupil account',403);
  if(method==='GET'){
   const current=await first(db,'SELECT mobile_e164,sms_opt_in,whatsapp_opt_in,community_updates_opt_in,consent_updated_at,updated_at FROM guardian_communication_preferences WHERE user_id=?',user.id);
   return json({preferences:current||{mobile_e164:'',sms_opt_in:0,whatsapp_opt_in:0,community_updates_opt_in:0,consent_updated_at:null}});
  }
  if(method!=='POST')error('Method not allowed',405);
  const b=await input(req);
  for(const key of ['sms_opt_in','whatsapp_opt_in','community_updates_opt_in'])
   if(typeof b[key]!=='boolean')error('All communication choices must be explicitly selected');
  if(typeof b.mobile_e164!=='string'||b.mobile_e164.length>20)error('Enter a valid international mobile number');
  const mobile=short(b.mobile_e164,20);
  if(mobile&&!/^\+[1-9]\d{7,14}$/.test(mobile))error('Enter mobile number in international format, e.g. +447700900123');
  if((b.sms_opt_in||b.whatsapp_opt_in)&&!mobile)error('A mobile number is required before opting in to SMS or WhatsApp');
  if((b.sms_opt_in||b.whatsapp_opt_in||b.community_updates_opt_in)&&b.confirm_consent!==true)
   error('Please confirm the communication consent statement');
  const n=iso(),sms=Number(b.sms_opt_in),wa=Number(b.whatsapp_opt_in),community=Number(b.community_updates_opt_in);
  const previous=await first(db,'SELECT mobile_e164,sms_opt_in,whatsapp_opt_in,community_updates_opt_in FROM guardian_communication_preferences WHERE user_id=?',user.id);
  const changed=!previous||previous.mobile_e164!==mobile||Number(previous.sms_opt_in)!==sms||Number(previous.whatsapp_opt_in)!==wa||Number(previous.community_updates_opt_in)!==community;
  if(changed){
   await db.batch([
    db.prepare(`INSERT INTO guardian_communication_preferences(user_id,mobile_e164,sms_opt_in,whatsapp_opt_in,community_updates_opt_in,consent_updated_at,updated_at)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET mobile_e164=excluded.mobile_e164,sms_opt_in=excluded.sms_opt_in,whatsapp_opt_in=excluded.whatsapp_opt_in,community_updates_opt_in=excluded.community_updates_opt_in,consent_updated_at=excluded.consent_updated_at,updated_at=excluded.updated_at`)
     .bind(user.id,mobile,sms,wa,community,n,n),
    db.prepare('INSERT INTO guardian_communication_preference_audit(id,user_id,changed_by,sms_opt_in,whatsapp_opt_in,community_updates_opt_in,mobile_e164,changed_at) VALUES(?,?,?,?,?,?,?,?)')
     .bind(id(),user.id,user.id,sms,wa,community,mobile,n)
   ]);
   await audit(db,user,'update','communication_preferences',user.id,'Parent-controlled messaging choices changed');
  }
  return json({ok:true,changed,external_delivery_enabled:false});
 }

 if(path==='/api/search'&&method==='GET'){
  const query=short(u.searchParams.get('q')||'',70);if(query.length<2)return json({students:[],homework:[],classes:[]});const like='%'+query.replace(/[\%_]/g,x=>'\\'+x)+'%';const scope=studentScope(user);
  const students=await all(db,`SELECT s.id,s.student_no,s.first_name,s.last_name,c.name AS class_name FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE ${scope.where} AND (s.first_name LIKE ? ESCAPE '\\' OR s.last_name LIKE ? ESCAPE '\\' OR s.student_no LIKE ? ESCAPE '\\') LIMIT 10`,...scope.args,like,like,like);
  const homework=await all(db,`SELECT h.id,h.student_id,h.type,h.due_date,s.first_name,s.last_name FROM homework h JOIN students s ON s.id=h.student_id WHERE ${scope.where} AND (h.type LIKE ? ESCAPE '\\' OR s.first_name LIKE ? ESCAPE '\\' OR s.last_name LIKE ? ESCAPE '\\') LIMIT 7`,...scope.args,like,like,like);
  const classes=user.role==='parent'?[]:await all(db,'SELECT id,name,stage FROM classes WHERE name LIKE ? LIMIT 5',like);return json({students,homework,classes});
 }
 if(path==='/api/classes/enrolment'){
  requireRole(user,'admin','staff');
  if(method!=='PATCH')error('Method not allowed',405);
  const b=await input(req);
  const classId=short(b.class_id,100);
  const course=await first(db,'SELECT id,name,capacity FROM classes WHERE id=?',classId);
  if(!course)error('Select a valid class before assigning pupils',404);
  if(!Array.isArray(b.student_ids)||b.student_ids.length>500)error('Select a valid list of no more than 500 pupils',400);
  const requested=b.student_ids.map(x=>short(x,100));
  if(new Set(requested).size!==requested.length||requested.some(x=>!x))error('Duplicate or invalid pupil selection',400);
  if(requested.length>Number(course.capacity))error('Class capacity exceeded. Select no more than '+course.capacity+' pupils.',409);
  const current=await all(db,'SELECT id FROM students WHERE class_id=?',classId);
  const currentIds=new Set(current.map(x=>x.id));
  if(current.some(x=>!requested.includes(x.id)))error('Do not remove existing pupils from an active class. Move a pupil using Change class in their profile.',409);
  const pupils=requested.length?await all(db,`SELECT id,class_id,status FROM students WHERE id IN (${requested.map(()=>'?').join(',')})`,...requested):[];
  if(pupils.length!==requested.length)error('One or more pupils could not be found',404);
  if(pupils.some(x=>x.class_id && x.class_id!==classId))error('A selected pupil belongs to a different class. Reassign that pupil from their profile first.',409);
  if(pupils.some(x=>x.status!=='active'&&!currentIds.has(x.id)))error('Only active pupils can be newly enrolled into a class',409);
  const desired=new Set(requested);
  const updates=pupils.filter(x=>!currentIds.has(x.id)).map(x=>db.prepare('UPDATE students SET class_id=? WHERE id=? AND class_id IS NULL').bind(classId,x.id));
  if(updates.length)await db.batch(updates);
  await audit(db,user,'assign_roster','class',classId,`${requested.length} pupils selected; ${updates.length} class links changed`);
  return json({ok:true,class_id:classId,assigned:requested.length,changed:updates.length});
 }
 // A weekly timetable is a distinct, structured record. The legacy class
 // schedule description stays intact for existing classes.
 if(path==='/api/timetable'){
  if(method==='GET'){
   let scope='1=1',params=[];
   if(user.role==='teacher'){scope='c.teacher_id=?';params=[user.id];}
   else if(user.role==='parent'){
    scope="EXISTS (SELECT 1 FROM students s WHERE s.class_id=c.id AND s.parent_id=? AND s.status='active')";
    params=[user.id];
   }
   return json({items:await all(db,`SELECT t.id,t.class_id,t.weekday,t.starts_at,t.ends_at,t.subject,t.room,t.notes,
      c.name AS class_name,c.stage,c.teacher_id,u.name AS teacher_name
      FROM class_timetable_sessions t JOIN classes c ON c.id=t.class_id
      LEFT JOIN users u ON u.id=c.teacher_id
      WHERE ${scope}
      ORDER BY t.weekday,t.starts_at,c.name,t.subject LIMIT 1500`,...params)});
  }
  requireRole(user,'admin','staff');
  if(method!=='POST'&&method!=='PATCH'&&method!=='DELETE')error('Method not allowed',405);
  const b=await input(req);
  if(method==='DELETE'){
   const sessionId=short(b.id,100);
   const row=await first(db,'SELECT id FROM class_timetable_sessions WHERE id=?',sessionId);
   if(!row)error('Timetable session not found',404);
   await run(db,'DELETE FROM class_timetable_sessions WHERE id=?',sessionId);
   await audit(db,user,'delete','class_timetable',sessionId);
   return json({ok:true});
  }
  const classId=short(b.class_id,100);
  const classRecord=await first(db,'SELECT id,teacher_id,name FROM classes WHERE id=?',classId);
  if(!classRecord)error('Select an existing learning class',404);
  const weekday=Number(b.weekday);
  if(!Number.isInteger(weekday)||weekday<1||weekday>7)error('Choose a valid weekday (Monday to Sunday)',400);
  const startsAt=short(b.starts_at,5),endsAt=short(b.ends_at,5);
  const validTime=t=>/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(t);
  if(!validTime(startsAt)||!validTime(endsAt)||startsAt>=endsAt)
   error('Choose valid class times; end time must be after start time',400);
  const subject=short(b.subject,100),room=short(b.room,80),notes=short(b.notes,400);
  if(!subject||typeof b.subject!=='string'||b.subject.trim().length>100)error('Enter a lesson name of up to 100 characters',400);
  if(typeof b.room==='string'&&b.room.length>80)error('Room name is too long',400);
  if(typeof b.notes==='string'&&b.notes.length>400)error('Session notes are too long',400);
  const timetableId=method==='PATCH'?short(b.id,100):id();
  if(method==='PATCH'&&!await first(db,'SELECT id FROM class_timetable_sessions WHERE id=?',timetableId))
   error('Timetable session not found',404);
  const overlapping=await all(db,`SELECT t.id,t.class_id,t.subject,t.room,c.name AS class_name,c.teacher_id
    FROM class_timetable_sessions t JOIN classes c ON c.id=t.class_id
    WHERE t.weekday=? AND t.id<>? AND t.starts_at<? AND t.ends_at>?`,
    weekday,timetableId,endsAt,startsAt);
  const overlap=overlapping.find(x=>x.class_id===classId ||
    (classRecord.teacher_id&&x.teacher_id===classRecord.teacher_id) ||
    (room&&String(x.room||'').trim().toLowerCase()===room.toLowerCase()));
  if(overlap){
   let conflict=overlap.class_id===classId?'This class already has an overlapping lesson':
    classRecord.teacher_id&&overlap.teacher_id===classRecord.teacher_id?'The assigned teacher is teaching another class at that time':
    'The selected room is booked by another class at that time';
   error(conflict+' ('+overlap.class_name+': '+overlap.subject+')',409);
  }
  if(method==='POST'){
   await run(db,`INSERT INTO class_timetable_sessions(id,class_id,weekday,starts_at,ends_at,subject,room,notes,created_by)
      VALUES(?,?,?,?,?,?,?,?,?)`,timetableId,classId,weekday,startsAt,endsAt,subject,room,notes,user.id);
  }else{
   await run(db,`UPDATE class_timetable_sessions
      SET class_id=?,weekday=?,starts_at=?,ends_at=?,subject=?,room=?,notes=?,updated_at=CURRENT_TIMESTAMP
      WHERE id=?`,classId,weekday,startsAt,endsAt,subject,room,notes,timetableId);
  }
  await audit(db,user,method==='POST'?'create':'update','class_timetable',timetableId);
  return json({ok:true,id:timetableId});
 }
 // Only active teacher accounts may be assigned to a learning class.
 async function checkedClassTeacher(teacherId,classId=''){
  const tid=short(teacherId,100);
  if(!tid)return null;
  const candidate=await first(db,"SELECT id FROM users WHERE id=? AND role='teacher' AND active=1",tid);
  if(!candidate)error('Select an active teacher account from the list',400);
  if(classId){
   const conflict=await first(db,`SELECT other.id FROM class_timetable_sessions mine
    JOIN class_timetable_sessions other ON other.weekday=mine.weekday
     AND other.class_id<>mine.class_id AND other.starts_at<mine.ends_at
     AND other.ends_at>mine.starts_at
    JOIN classes linked ON linked.id=other.class_id
    WHERE mine.class_id=? AND linked.teacher_id=? LIMIT 1`,classId,tid);
   if(conflict)error('This teacher is already teaching another class at an overlapping timetable time',409);
  }
  return tid;
 }
 if(path==='/api/classes/teachers'&&method==='GET'){
  requireRole(user,'admin','staff');
  return json({items:await all(db,"SELECT id,name FROM users WHERE role='teacher' AND active=1 ORDER BY name")});
 }
 if(path==='/api/classes/teacher'&&method==='PATCH'){
  requireRole(user,'admin','staff');
  const b=await input(req);
  const classId=short(b.class_id,100);
  if(!classId||typeof b.teacher_id!=='string')error('Class and teacher selection are required',400);
  const current=await first(db,'SELECT id,name,teacher_id FROM classes WHERE id=?',classId);
  if(!current)error('Class not found',404);
  const teacherId=await checkedClassTeacher(b.teacher_id,classId);
  await run(db,'UPDATE classes SET teacher_id=? WHERE id=?',teacherId,classId);
  await audit(db,user,'assign_class_teacher','classes',classId,
   'Teacher assignment updated for '+current.name);
  return json({ok:true,teacher_id:teacherId});
 }
 if(path==='/api/classes'){
  if(method==='GET'){
   const base='SELECT c.*,u.name AS teacher_name,(SELECT COUNT(*) FROM students s WHERE s.class_id=c.id) AS enrolled FROM classes c LEFT JOIN users u ON u.id=c.teacher_id';
   let query=base+' ORDER BY c.name',args=[];
   if(user.role==='teacher'){query=base+' WHERE c.teacher_id=? ORDER BY c.name';args=[user.id];}
   else if(user.role==='parent'){
    // Families must not receive another class's name, membership count or timetable.
    query=base+" WHERE EXISTS (SELECT 1 FROM students s WHERE s.class_id=c.id AND s.parent_id=? AND s.status='active') ORDER BY c.name";args=[user.id];
   }
   return json({items:await all(db,query,...args)});
  }
  requireRole(user,'admin','staff');const b=await input(req);
  if(method==='POST'){
   if(!short(b.name,100))error('Class name required');
   const capacity=b.capacity===undefined?25:Number(b.capacity);
   if(!Number.isInteger(capacity)||capacity<1||capacity>1000)error('Class capacity must be between 1 and 1000',400);
   const teacherId=await checkedClassTeacher(b.teacher_id||'');
   const cid=id();await run(db,'INSERT INTO classes(id,name,stage,teacher_id,capacity,schedule) VALUES(?,?,?,?,?,?)',cid,short(b.name,100),short(b.stage,60)||'Foundation',teacherId,capacity,short(b.schedule,200));
   await audit(db,user,'create','class',cid);return json({ok:true,id:cid});
  }
  if(method==='PATCH'){
   if(!b.id)error('Class ID required');
   const current=await first(db,'SELECT id FROM classes WHERE id=?',b.id);
   if(!current)error('Class not found',404);
   const capacity=b.capacity===undefined?25:Number(b.capacity);
   if(!Number.isInteger(capacity)||capacity<1||capacity>1000)error('Class capacity must be between 1 and 1000',400);
   const total=await first(db,'SELECT COUNT(*) AS total FROM students WHERE class_id=?',b.id);
   if(Number(total?.total||0)>capacity)error('Class already has '+total.total+' pupils. Increase capacity or reallocate pupils first.',409);
   const teacherId=await checkedClassTeacher(b.teacher_id||'',b.id);
   await run(db,'UPDATE classes SET name=?,stage=?,teacher_id=?,capacity=?,schedule=? WHERE id=?',short(b.name,100),short(b.stage,60),teacherId,capacity,short(b.schedule,200),b.id);
   await audit(db,user,'update','class',b.id);return json({ok:true});
  }
 }
 if(path==='/api/users'){
  requireRole(user,'admin');if(method==='GET')return json({items:await all(db,'SELECT id,name,email,role,active,created_at FROM users ORDER BY created_at DESC')});
  if(method==='POST'){const b=await input(req);if(!b.name||!String(b.email||'').includes('@')||!ROLES.includes(b.role))error('Name, valid email and role required');const uid=id();await run(db,'INSERT INTO users(id,name,email,role,active) VALUES(?,?,?,?,1)',uid,short(b.name,100),email(b.email),b.role);
    const t=random(32);await run(db,"INSERT INTO auth_tokens(token_hash,user_id,purpose,expires_at) VALUES(?,?,?,?)",await sha(t),uid,'invite',nextIso(7*DAY));const link=new URL('/?invite='+encodeURIComponent(t),req.url).href;const mailed=await mail(env,email(b.email),'You are invited to Madrasah At-Towfiq',`<p>Welcome to Madrasah At-Towfiq.</p><p><a href="${escapeHtml(link)}">Activate your account</a></p><p>This link expires in seven days.</p>`);
    await audit(db,user,'invite','users',uid);return json({ok:true,id:uid,invitation_url:mailed.sent?null:link,emailed:mailed.sent});}
  if(method==='DELETE'){
   const b=await input(req);
   const target=await first(db,'SELECT id,name,email,role,active FROM users WHERE id=?',short(b.id,100));
   if(!target)error('Staff account not found',404);
   if(!['teacher','staff'].includes(target.role))error('Only teacher and office staff accounts can be deleted here',403);
   if(target.id===user.id)error('You cannot delete your own account',403);
   if(Number(target.active)!==0)error('Deactivate this account before requesting permanent deletion',409);
   const phrase=target.role==='teacher'?'DELETE TEACHER':'DELETE STAFF';
   if(b.confirmation!==phrase||email(b.email)!==email(target.email))
    error('Enter the exact account email and confirm permanent deletion',400);

   // Do not rely on per-table PRAGMA introspection at request time. On D1,
   // schema introspection failures surfaced as opaque 500 errors. An explicit
   // allowlisted map is safer and avoids database-specific PRAGMA behaviour.
   // Any school record referencing this user blocks physical deletion.
   // In particular, never cascade DBS, messages, notifications, or audit.
   const protectedReferences=[
    ['classes','teacher_id'],['students','parent_id'],
    ['attendance','recorded_by'],['homework','assigned_by'],
    ['behaviour','recorded_by'],['payments','recorded_by'],
    ['announcements','created_by'],['messages','created_by'],
    ['messages','recipient_id'],['quiz_attempts','user_id'],
    ['audit_log','actor_id'],['pupil_progress_reports','author_id'],
    ['compliance_policies','created_by'],['compliance_concerns','reported_by'],
    ['staff_dbs_checks','user_id'],['staff_dbs_checks','updated_by'],
    ['portal_notifications','recipient_id'],['academic_terms','created_by'],
    ['academic_calendar_entries','created_by'],
    ['guardian_communication_preferences','user_id'],
    ['guardian_communication_preference_audit','user_id'],
    ['guardian_communication_preference_audit','changed_by'],
    ['class_timetable_sessions','created_by'],
    ['student_leave_requests','submitted_by'],
    ['student_leave_requests','reviewed_by'],
    ['masjid_contact_enquiries','reviewed_by'],
    ['legacy_student_import_records','imported_by'],
    ['legacy_parent_onboarding','user_id'],
    ['family_invoices','guardian_id'],['family_invoices','created_by'],
    ['family_payment_batches','recorded_by']
   ];
   for(const [table,column] of protectedReferences){
    const referenced=await first(db,'SELECT 1 AS linked FROM "'+table+'" WHERE "'+column+'"=? LIMIT 1',target.id);
    if(referenced)error('This account has linked school records ('+table+'). Keep it deactivated to preserve the records.',409);
   }
   try{
    await db.batch([
     db.prepare('DELETE FROM sessions WHERE user_id=?').bind(target.id),
     db.prepare('DELETE FROM auth_tokens WHERE user_id=?').bind(target.id),
     db.prepare("DELETE FROM users WHERE id=? AND role=? AND active=0").bind(target.id,target.role),
     db.prepare('INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
      .bind(id(),user.id,'delete_unused_staff_account','users',target.id,
       'Unused inactive '+target.role+' account permanently removed')
    ]);
   }catch(err){
    // If the schema gained additional foreign keys, fail safely rather than
    // exposing a raw D1 error or removing any linked education records.
    console.error('Staff deletion blocked by database',err);
    error('Account deletion is blocked by related records. Keep the account deactivated and contact the administrator.',409);
   }
   return json({ok:true});
  }
  if(method==='PATCH'){
   const b=await input(req);
   const original=await first(db,'SELECT id,name,email,role,active,password_hash,password_salt FROM users WHERE id=?',b.id);
   if(!original)error('Account not found',404);
   if(b.id===user.id&&b.active===false)error('Cannot deactivate your own account');
   if(b.role&&!ROLES.includes(b.role))error('Invalid role');
   const role=b.role||original.role,active=b.active===undefined?original.active:(b.active?1:0);
   if(original.role==='admin'&&(role!=='admin'||!active)){
    const admins=await first(db,"SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1");
    if(admins.n<=1)error('You cannot deactivate or demote the last admin');
   }
   const newEmail=b.email===undefined?original.email:email(b.email);
   if(!/^\S+@\S+\.\S+$/.test(newEmail))error('Valid email required');
   const name=b.name===undefined?original.name:short(b.name,100);
   if(!name)error('Name required');
   const changedEmail=newEmail!==original.email;
   if(changedEmail&&await first(db,'SELECT id FROM users WHERE email=? AND id<>?',newEmail,b.id))error('Email already belongs to another account',409);
   if(changedEmail&&b.id===user.id){
    if(!b.current_password||!await verifyPassword(b.current_password,original.password_salt,original.password_hash))
      error('Enter your current password to change your own administrator email',403);
   }
   // For an email reassignment to another person, invalidate existing sessions,
   // remove the old password and require new-inbox activation before access resumes.
   await run(db,'UPDATE users SET name=?,email=?,role=?,active=?,password_hash=?,password_salt=? WHERE id=?',
    name,newEmail,role,active,changedEmail&&b.id!==user.id?null:original.password_hash,
    changedEmail&&b.id!==user.id?null:original.password_salt,b.id);
   if(changedEmail&&b.id!==user.id){
    await run(db,'DELETE FROM sessions WHERE user_id=?',b.id);
    await run(db,"DELETE FROM auth_tokens WHERE user_id=? AND purpose='invite'",b.id);
    const token=random(32);
    await run(db,'INSERT INTO auth_tokens(token_hash,user_id,purpose,expires_at) VALUES(?,?,?,?)',await sha(token),b.id,'invite',nextIso(7*DAY));
    const link=new URL('/?invite='+encodeURIComponent(token),req.url).href;
    const delivered=await mail(env,newEmail,'Madrasah At-Towfiq — Confirm your updated account email',
      '<p>Your madrasah account email has been updated. Activate the account using <a href="'+escapeHtml(link)+'">this secure invitation link</a>. This link expires in seven days.</p>');
    await audit(db,user,'update_and_reinvite','users',b.id);
    return json({ok:true,emailed:delivered.sent,invitation_url:delivered.sent?null:link});
   }
   await audit(db,user,'update','users',b.id);return json({ok:true});
  }
 }
 if(path==='/api/guardians/reassign'&&method==='POST'){
  requireRole(user,'admin');return json(await reassignExistingGuardian(db,await input(req),user));
 }
 if(path==='/api/guardians'){
  requireRole(user,'admin','staff');
  if(method==='GET'){
   const rows=await all(db,`SELECT s.id AS student_id,s.student_no,s.first_name,s.last_name,
      a.id AS admission_id,a.guardian_name,a.guardian_email,a.guardian_phone,
      s.parent_id,COALESCE(u.id,pending.id) AS account_id,
      CASE WHEN u.active=1 AND u.password_hash IS NOT NULL THEN 1 ELSE 0 END AS activated,
      CASE WHEN s.parent_id IS NOT NULL AND u.active=1 AND u.password_hash IS NOT NULL THEN 'linked'
           WHEN s.parent_id IS NOT NULL THEN 'pending_activation'
           WHEN pending.id IS NOT NULL THEN 'invited_or_pending' ELSE 'not_invited' END AS link_status
     FROM students s LEFT JOIN admissions a ON a.student_id=s.id
       LEFT JOIN users u ON u.id=s.parent_id
       LEFT JOIN users pending ON pending.email=lower(trim(a.guardian_email))
     ORDER BY s.last_name,s.first_name`);
   return json({items:rows});
  }
  if(method==='POST'){
   const b=await input(req);
   if(!b.student_id)error('Student required');
   const admission=await first(db,"SELECT a.* FROM admissions a JOIN students s ON s.id=a.student_id WHERE a.student_id=? AND a.status='accepted'",b.student_id);
   if(!admission)error('Accepted admission not found',404);
   const outcome=await inviteGuardianAfterAcceptance(db,env,req,{...admission,preferred_greeting_name:short(b.greeting_name,60)},user);
   return json({ok:true,...outcome});
  }
 }
 if(path==='/api/contacts'&&method==='GET'){
  const contacts=user.role==='parent'
    ?await all(db,"SELECT DISTINCT u.id,u.name,u.role FROM users u JOIN classes c ON c.teacher_id=u.id JOIN students s ON s.class_id=c.id WHERE s.parent_id=? AND s.status='active' AND u.active=1 ORDER BY u.name",user.id)
    :user.role==='teacher'
     ?await all(db,"SELECT DISTINCT u.id,u.name,u.email,u.role FROM users u JOIN students s ON s.parent_id=u.id JOIN classes c ON c.id=s.class_id WHERE c.teacher_id=? AND u.active=1 ORDER BY u.name",user.id)
     :await all(db,"SELECT id,name,email,role FROM users WHERE active=1 AND id<>? ORDER BY name",user.id);return json({items:contacts});
 }

 // Explicit administrator-only legacy roster migration. This does not relax the
 // public admissions requirements or send guardian invitations without review.
 if(path==='/api/legacy-students'){
  requireRole(user,'admin');
  if(method!=='GET')error('Method not allowed',405);
  return json({items:await all(db,`SELECT li.id,li.source_hash,li.source_filename,
    li.source_row,li.review_note,li.imported_at,li.first_aid_consent,li.photo_consent,s.id AS student_id,
    s.student_no,s.first_name,s.last_name,s.dob,s.gender,s.address,s.phone,
    s.class_id,c.name AS class_name,s.parent_id,s.status,
    a.guardian_name,a.guardian_email,a.guardian_phone,a.guardian_relationship,a.emergency_phone,
    a.medical_information,a.allergies,a.additional_learning_needs
    FROM legacy_student_import_records li
    JOIN students s ON s.id=li.student_id
    LEFT JOIN admissions a ON a.student_id=s.id
    LEFT JOIN classes c ON c.id=s.class_id
    ORDER BY li.imported_at DESC,li.source_row ASC LIMIT 500`)});
 }

 if(path==='/api/legacy-students/families'&&method==='GET'){
  requireRole(user,'admin');
  const data=await all(db,`SELECT s.id AS student_id,s.student_no,s.first_name,s.last_name,s.parent_id,
    lower(trim(a.guardian_email)) AS guardian_email,trim(a.guardian_name) AS guardian_name,
    u.id AS account_id,u.role AS account_role,u.active AS account_active,
    CASE WHEN u.password_hash IS NULL THEN 0 ELSE 1 END AS has_password,
    q.status AS onboarding_status,q.attempts AS onboarding_attempts
    FROM legacy_student_import_records li JOIN students s ON s.id=li.student_id
    JOIN admissions a ON a.student_id=s.id
    LEFT JOIN users u ON u.email=lower(trim(a.guardian_email))
    LEFT JOIN legacy_parent_onboarding q ON q.guardian_email=lower(trim(a.guardian_email))
    ORDER BY a.guardian_email,s.last_name,s.first_name`);
  return json({items:data});
 }
 // Repair a missing legacy guardian address for one specific imported pupil.
 // Never infer guardianship from matching names or an email alone.
 if(path==='/api/legacy-students/families/link-missing-email'&&method==='POST'){
  requireRole(user,'admin');
  const b=await input(req);
  if(b.confirmation!=='VERIFY AND LINK LEGACY GUARDIAN'||b.guardian_verified!==true)
   error('Verify the authorised guardian and their email address first',400);
  const sid=short(b.student_id,100),addr=email(b.guardian_email);
  if(!/^\S+@\S+\.\S+$/.test(addr))error('Enter a valid guardian email',400);
  const child=await first(db,`SELECT s.id,s.parent_id,s.first_name,s.last_name,a.guardian_name,a.guardian_email
   FROM legacy_student_import_records li JOIN students s ON s.id=li.student_id
   JOIN admissions a ON a.student_id=s.id WHERE s.id=?`,sid);
  if(!child)error('Imported student record not found',404);
  if(child.parent_id)error('This student already has a linked guardian. Review the existing link before changing it.',409);
  if(email(child.guardian_email))error('This student already has a recorded guardian email. Use the verified family onboarding workflow.',409);
  const guardianName=short(child.guardian_name,100).trim();
  if(!guardianName)error('Complete the guardian name before linking',409);
  const other=await first(db,`SELECT a.guardian_name FROM admissions a
   WHERE lower(trim(a.guardian_email))=? AND a.student_id<>? LIMIT 1`,addr,sid);
  if(other&&short(other.guardian_name,100).trim().toLowerCase()!==guardianName.toLowerCase())
   error('This address belongs to a differently named guardian. Review identity before linking.',409);
  const existing=await first(db,'SELECT id,role,active,password_hash FROM users WHERE email=?',addr);
  if(existing&&existing.role!=='parent')
   error('This email belongs to another account role. Review the guardian relationship manually.',409);
  if(existing&&(!existing.active&&existing.password_hash))
   error('This guardian account is deactivated. Review it before linking.',409);
  const previous=await first(db,'SELECT * FROM legacy_parent_onboarding WHERE guardian_email=?',addr);
  if(previous&&previous.user_id!==existing?.id)error('Guardian account and onboarding record do not match',409);
  let studentIds=[];
  if(previous){
   try{studentIds=JSON.parse(previous.student_ids_json);}catch{error('Onboarding record requires manual review',409);}
   if(!Array.isArray(studentIds)||studentIds.length>99||!studentIds.every(x=>typeof x==='string'))
    error('Onboarding record requires manual review',409);
  }
  if(studentIds.includes(sid))error('Student already has a pending guardian invitation',409);
  const uid=existing?.id||id();
  const ops=[];
  if(!existing)ops.push(db.prepare('INSERT INTO users(id,name,email,role,active) VALUES(?,?,?,?,0)')
   .bind(uid,guardianName,addr,'parent'));
  ops.push(db.prepare('UPDATE admissions SET guardian_email=?,updated_at=? WHERE student_id=?').bind(addr,iso(),sid));
  ops.push(db.prepare('UPDATE students SET parent_id=? WHERE id=? AND parent_id IS NULL').bind(uid,sid));
  if(previous){
   ops.push(db.prepare(`UPDATE legacy_parent_onboarding SET student_ids_json=?,status='pending',
    attempts=0,last_error='',sent_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
    .bind(JSON.stringify([...studentIds,sid]),previous.id));
  }else{
   ops.push(db.prepare(`INSERT INTO legacy_parent_onboarding
    (id,guardian_email,guardian_name,user_id,student_ids_json) VALUES(?,?,?,?,?)`)
    .bind(id(),addr,guardianName,uid,JSON.stringify([sid])));
  }
  await db.batch(ops);
  await audit(db,user,'legacy_guardian_missing_email_linked','students',sid,
   'Verified guardian address supplied; parent account linked and secure welcome queued');
  // Sending is attempted immediately; a provider rejection keeps it retryable in the queue.
  try{await dispatchLegacyParentOnboarding(env,10);}
  catch(err){console.error('Legacy guardian welcome dispatch failed',err);}
  const queued=await first(db,'SELECT status FROM legacy_parent_onboarding WHERE guardian_email=?',addr);
  const accepted=queued?.status==='sent';
  return json({ok:true,student_id:sid,linked:true,invitation_accepted:accepted,
   message:accepted?'Guardian linked and onboarding email accepted for delivery.':
    'Guardian linked. Invitation not yet accepted by the email provider; use Send queued follow-up invitations to retry.'});
 }
 if(path==='/api/legacy-students/families/onboard'&&method==='POST'){
  requireRole(user,'admin');
  const b=await input(req);
  if(b.confirmation!=='LINK VERIFIED GUARDIANS'||!Array.isArray(b.emails)||b.emails.length<1||b.emails.length>30)
   error('Select verified guardians and confirm onboarding',400);
  if(b.guardians_verified!==true)error('Verify guardian identity and email ownership before linking student records',400);
  const emails=[...new Set(b.emails.map(email))];
  if(emails.length!==b.emails.length)error('Duplicate guardian address',400);
  const results=[];
  for(const addr of emails){
   if(!/^\S+@\S+\.\S+$/.test(addr)){results.push({email:addr,status:'review',reason:'Invalid address'});continue;}
   const children=await all(db,`SELECT s.id,s.parent_id,s.first_name,s.last_name,a.guardian_name
     FROM legacy_student_import_records li JOIN students s ON s.id=li.student_id
     JOIN admissions a ON a.student_id=s.id WHERE lower(trim(a.guardian_email))=?`,addr);
   if(!children.length){results.push({email:addr,status:'review',reason:'No imported pupils'});continue;}
   const names=[...new Set(children.map(x=>short(x.guardian_name,100).toLowerCase()).filter(Boolean))];
   if(names.length!==1){results.push({email:addr,status:'review',reason:'Inconsistent or missing guardian names'});continue;}
   const existing=await first(db,'SELECT id,role,active,password_hash FROM users WHERE email=?',addr);
   if(existing?.password_hash&&!existing.active){results.push({email:addr,status:'review',reason:'Deactivated account'});continue;}
   if(children.some(x=>x.parent_id&&x.parent_id!==existing?.id)){
    results.push({email:addr,status:'review',reason:'Existing different guardian assignment'});continue;
   }
   const prior=await first(db,'SELECT id,status FROM legacy_parent_onboarding WHERE guardian_email=?',addr);
   if(prior){results.push({email:addr,status:'already_queued',reason:prior.status});continue;}
   const uid=existing?.id||id();
   const ops=[];
   if(!existing)ops.push(db.prepare('INSERT INTO users(id,name,email,role,active) VALUES(?,?,?,?,0)')
     .bind(uid,short(children[0].guardian_name,100),addr,'parent'));
   for(const child of children)if(!child.parent_id)
    ops.push(db.prepare('UPDATE students SET parent_id=? WHERE id=? AND parent_id IS NULL').bind(uid,child.id));
   ops.push(db.prepare(`INSERT INTO legacy_parent_onboarding
     (id,guardian_email,guardian_name,user_id,student_ids_json) VALUES(?,?,?,?,?)`)
    .bind(id(),addr,short(children[0].guardian_name,100),uid,JSON.stringify(children.map(x=>x.id))));
   try{
    await db.batch(ops);
    results.push({email:addr,status:'queued',children:children.length});
    try{await audit(db,user,'legacy_guardian_onboard','users',uid,
      'Verified guardian group linked and follow-up invitation queued');}catch{}
   }catch(err){results.push({email:addr,status:'review',reason:'Could not link family; inspect existing records'});}
  }
  return json({ok:true,results});
 }
 if(path==='/api/legacy-students/families/correct-email'&&method==='POST'){
  requireRole(user,'admin');
  const b=await input(req);
  if(b.confirmation!=='CORRECT VERIFIED GUARDIAN EMAIL'||b.guardian_verified!==true)
   error('Confirm the guardian identity and their correct email before proceeding',400);
  const previous=email(b.old_email),replacement=email(b.new_email);
  if(!/^\S+@\S+\.\S+$/.test(replacement)||!/^\S+@\S+\.\S+$/.test(previous)
     ||previous===replacement)error('Supply two different, valid guardian addresses',400);
  // This repair is deliberately limited to a pending account whose email has
  // never been activated. Active accounts require manual safeguarding review.
  const queue=await first(db,'SELECT * FROM legacy_parent_onboarding WHERE guardian_email=?',previous);
  if(!queue)error('Legacy guardian onboarding record not found',404);
  const account=await first(db,'SELECT id,email,active,password_hash,role FROM users WHERE id=?',queue.user_id);
  if(!account||email(account.email)!==previous||account.active||account.password_hash)
   error('This guardian account is active or has a password. Contact the school administrator for manual account review.',409);
  const collision=await first(db,'SELECT id FROM users WHERE email=?',replacement);
  if(collision)error('The corrected email is already associated with an account. Review the family relationship manually.',409);
  const targetQueue=await first(db,'SELECT id FROM legacy_parent_onboarding WHERE guardian_email=?',replacement);
  if(targetQueue)error('Another guardian onboarding record uses the corrected address',409);
  const ids=JSON.parse(queue.student_ids_json);
  if(!Array.isArray(ids)||!ids.length||ids.length>100||new Set(ids).size!==ids.length)
   error('Invalid linked family records; manual review required',409);
  const pupils=await all(db,`SELECT s.id,s.parent_id,lower(trim(a.guardian_email)) AS guardian_email
    FROM students s JOIN admissions a ON a.student_id=s.id
    JOIN legacy_student_import_records li ON li.student_id=s.id
    WHERE s.id IN (${ids.map(()=>'?').join(',')})`,...ids);
  if(pupils.length!==ids.length||pupils.some(p=>p.parent_id!==account.id||p.guardian_email!==previous))
   error('Family records no longer match the original guardian; manual review required',409);
  const other=await first(db,`SELECT id FROM students WHERE parent_id=? AND id NOT IN
    (${ids.map(()=>'?').join(',')}) LIMIT 1`,account.id,...ids);
  if(other)error('The guardian account has other linked pupils; manual review required',409);
  const otherAdmissions=await first(db,`SELECT a.id FROM admissions a WHERE lower(trim(a.guardian_email))=?
    AND a.student_id NOT IN (${ids.map(()=>'?').join(',')}) LIMIT 1`,previous,...ids);
  if(otherAdmissions)error('The old address is used in other student records; manual review required',409);
  // Do not allow an outstanding migration-only message to reach the wrong
  // address after correcting the guardian and access invitation.
  const updates=[
    db.prepare('UPDATE users SET email=? WHERE id=? AND active=0 AND password_hash IS NULL').bind(replacement,account.id),
    ...ids.map(sid=>db.prepare('UPDATE admissions SET guardian_email=?,updated_at=? WHERE student_id=? AND lower(trim(guardian_email))=?').bind(replacement,iso(),sid,previous)),
    db.prepare(`UPDATE legacy_parent_onboarding SET guardian_email=?,status='pending',attempts=0,
      sent_at=NULL,last_error='',updated_at=CURRENT_TIMESTAMP WHERE id=?`).bind(replacement,queue.id),
    db.prepare("DELETE FROM auth_tokens WHERE user_id=? AND purpose IN ('invite','reset')").bind(account.id),
    db.prepare('DELETE FROM sessions WHERE user_id=?').bind(account.id),
    db.prepare(`UPDATE legacy_migration_notices SET status='failed',attempts=4,
       last_error='Guardian email corrected; preliminary notice suppressed',updated_at=CURRENT_TIMESTAMP
       WHERE guardian_email=? AND status IN ('pending','failed')`).bind(previous)
  ];
  await db.batch(updates);
  try{await audit(db,user,'legacy_guardian_email_corrected','users',account.id,
    'Verified legacy guardian email corrected; old tokens revoked; fresh welcome queued');}catch(e){
    console.error('Guardian correction audit failed',e);
  }
  return json({ok:true,queued:true,students:ids.length,
    message:'Guardian email corrected. A new welcome invitation is queued; send it from Family onboarding.'});
 }
 if(path==='/api/legacy-students/families/access-email'&&method==='POST'){
  requireRole(user,'admin');
  const b=await input(req);
  if(b.confirmation!=='SEND ACCESS RECOVERY')error('Confirm sending access recovery',400);
  const address=email(b.email);
  const record=await first(db,'SELECT * FROM legacy_parent_onboarding WHERE guardian_email=?',address);
  if(!record||record.status!=='sent')error('Family must have a previously accepted onboarding invitation',409);
  const account=await first(db,'SELECT id,email,role,active,password_hash FROM users WHERE id=?',record.user_id);
  if(!account||email(account.email)!==address||!account.active||!account.password_hash)
   error('Family account is not active or requires manual review',409);
  const ids=JSON.parse(record.student_ids_json);
  if(!Array.isArray(ids)||!ids.length||ids.length>100)error('Invalid family group',409);
  const children=await all(db,`SELECT id,student_no,first_name,last_name,parent_id FROM students WHERE id IN (${ids.map(()=>'?').join(',')})`,...ids);
  if(children.length!==ids.length||children.some(child=>child.parent_id!==account.id))
   error('Family links have changed; review before sending',409);
  const previous=await first(db,"SELECT created_at FROM auth_tokens WHERE user_id=? AND purpose='reset' ORDER BY created_at DESC LIMIT 1",account.id);
  if(previous&&Date.now()-Date.parse(previous.created_at+'Z')<60000)error('Please wait one minute before sending another reset link',429);
  const token=random(32);
  await db.batch([
   db.prepare("DELETE FROM auth_tokens WHERE user_id=? AND purpose='reset'").bind(account.id),
   db.prepare('INSERT INTO auth_tokens(token_hash,user_id,purpose,expires_at) VALUES(?,?,?,?)')
    .bind(await sha(token),account.id,'reset',nextIso(1800))
  ]);
  const link='https://portal.attowfiqmasjid.org/?reset='+encodeURIComponent(token);
  const html=legacyOnboardingHtml(record.guardian_name,children,'',account.role!=='parent',link);
  const outcome=await mail(env,address,LEGACY_ONBOARD_SUBJECT,html,
   {replyTo:'admissions@attowfiqmasjid.org'});
  try{await audit(db,user,'legacy_family_access_recovery','users',account.id,
   outcome.sent?'recovery_email_accepted':'recovery_email_failed');}catch{}
  return json({ok:true,accepted:outcome.sent,error:outcome.sent?'':outcome.error||'Email provider rejected message'});
 }
 if(path==='/api/legacy-students/families/send'&&method==='POST'){
  requireRole(user,'admin');
  const b=await input(req);
  if(b.confirmation!=='SEND FAMILY FOLLOWUPS')error('Confirm sending follow-up invitations',400);
  const accepted=await dispatchLegacyParentOnboarding(env,10);
  const counts=await all(db,'SELECT status,COUNT(*) AS total FROM legacy_parent_onboarding GROUP BY status');
  return json({ok:true,accepted,counts});
 }
 if(path==='/api/legacy-students/notices/retry'&&method==='POST'){
  requireRole(user,'admin');
  const payload=await input(req);
  if(payload.confirmation!=='RETRY FAILED NOTICES')error('Confirm the retry action',400);
  const before=await all(db,`SELECT status,COUNT(*) AS total FROM legacy_migration_notices GROUP BY status`);
  const eligible=await first(db,`SELECT COUNT(*) AS total FROM legacy_migration_notices
   WHERE status='failed' AND attempts<4`);
  if(!Number(eligible?.total||0))return json({ok:true,eligible:0,accepted:0,
   message:'No failed notices are eligible for retry.',before});
  const accepted=await dispatchLegacyMigrationNotices(env,30);
  const after=await all(db,`SELECT status,COUNT(*) AS total FROM legacy_migration_notices GROUP BY status`);
  try{await audit(db,user,'legacy_notice_manual_retry','legacy_migration_notices','',
   'Requested retry of '+eligible.total+' eligible failed notices; provider accepted '+accepted);}catch(err){console.error('Notice retry audit failed',err);}
  return json({ok:true,eligible:Number(eligible.total),accepted,before,after});
 }
 if(path==='/api/legacy-students/notices'&&method==='GET'){
  requireRole(user,'admin');
  const counts=await all(db,`SELECT status,COUNT(*) AS count FROM legacy_migration_notices GROUP BY status`);
  return json({counts:Object.fromEntries(counts.map(x=>[x.status,Number(x.count)])),
   items:await all(db,`SELECT guardian_email,status,attempts,last_error,sent_at,created_at
    FROM legacy_migration_notices ORDER BY created_at DESC LIMIT 120`)});
 }
 // Administrator-entered existing pupils use the same legacy record model as bulk import.
 // No application acknowledgement or guardian invitation is sent automatically.
 if(path==='/api/legacy-students/manual'&&method==='POST'){
  requireRole(user,'admin');
  const b=await input(req);
  if(b.confirmation!=='REGISTER EXISTING LEGACY PUPIL')
   error('Confirm this child is an existing legacy pupil',400);
  const checked=validateLegacyRow({
   source_row:2,first_name:b.first_name,last_name:b.last_name,
   dob:b.dob,gender:b.gender,guardian_name:b.guardian_name,
   guardian_email:b.guardian_email,guardian_phone:b.guardian_phone,
   address:b.home_address,class_id:b.class_id,review_note:b.review_note
  });
  if(checked.errors.length)error(checked.errors.join('; '),400);
  const pupil=checked.student;
  const existing=await all(db,'SELECT id,student_no,first_name,last_name,dob FROM students');
  const matches=matchExistingLegacy(pupil,existing);
  if(matches.length)error('Possible duplicate student: '+matches.map(x=>x.student_no).join(', ')+'. Review the directory before registering.',409);
  if(pupil.class_id){
   const target=await first(db,'SELECT id,capacity FROM classes WHERE id=?',pupil.class_id);
   if(!target)error('Selected class was not found',404);
   const n=await first(db,'SELECT COUNT(*) AS total FROM students WHERE class_id=? AND status=\'active\'',pupil.class_id);
   if(Number(n.total)>=Number(target.capacity))error('Selected class is full',409);
  }
  const year=Number(schoolLocalDate().slice(0,4)),sid=id();
  const seq=await first(db,'SELECT last_number FROM student_number_sequences WHERE enrollment_year=?',year);
  if(Number(seq?.last_number||0)>=9999)error('Registration number limit reached',409);
  const guardianEmail=pupil.guardian_email;
  const note=short([pupil.review_note,'Manually registered existing legacy pupil; family access pending verification'].filter(Boolean).join(' | '),500);
  const ops=[
   db.prepare(`INSERT INTO student_number_sequences(enrollment_year,last_number) VALUES(?,1)
    ON CONFLICT(enrollment_year) DO UPDATE SET last_number=last_number+1 WHERE last_number<9999`).bind(year),
   db.prepare(`INSERT INTO students
    (id,student_no,first_name,last_name,dob,gender,class_id,parent_id,phone,address,status,medical_notes)
    SELECT ?,'MATT-'||printf('%04d',?)||'-'||printf('%04d',last_number),
    ?,?,?,?,?,NULL,?,?,'active',?
    FROM student_number_sequences WHERE enrollment_year=?`)
    .bind(sid,year,pupil.first_name,pupil.last_name,pupil.dob||null,pupil.gender||'',
     pupil.class_id||null,pupil.guardian_phone||'',pupil.address||'',
     short(b.medical_information,600),year),
   db.prepare(`INSERT INTO admissions
    (id,child_name,first_name,last_name,dob,gender,guardian_name,guardian_email,
    guardian_phone,home_address,phone,status,student_id,message,parent_confirmed,
    emergency_phone,guardian_relationship,medical_information,allergies,additional_learning_needs)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?)`)
    .bind(sid,[pupil.first_name,pupil.last_name].join(' '),pupil.first_name,pupil.last_name,
     pupil.dob||null,pupil.gender||'',pupil.guardian_name,guardianEmail,
     pupil.guardian_phone||'',pupil.address||'',pupil.guardian_phone||'',
     'accepted',sid,note,short(b.emergency_phone,40),short(b.guardian_relationship,50),
     short(b.medical_information,1600),short(b.allergies,1000),
     short(b.additional_learning_needs,1600)),
   db.prepare(`INSERT INTO legacy_student_import_records
    (id,source_hash,source_filename,source_row,student_id,imported_by,review_note)
    VALUES(?,?,?,?,?,?,?)`).bind(id(),id(),'Manual legacy registration',2,sid,user.id,note)
  ];
  await db.batch(ops);
  const created=await first(db,'SELECT student_no FROM students WHERE id=?',sid);
  try{await audit(db,user,'legacy_manual_registration','students',sid,
   'Existing legacy pupil registered manually; guardian not linked or invited');}catch{}
  return json({ok:true,student_id:sid,student_no:created?.student_no,
   warnings:checked.warnings,guardian_linked:false,invitation_status:'not_sent'});
 }
 if(path==='/api/legacy-students/preview'||path==='/api/legacy-students/commit'){
  requireRole(user,'admin');
  if(method!=='POST')error('Method not allowed',405);
  const payload=await input(req);
  if(!/^[0-9a-f]{64}$/i.test(String(payload.source_hash||'')))
   error('Invalid source file fingerprint',400);
  const sourceHash=String(payload.source_hash).toLowerCase();
  const filename=short(payload.filename,100)||'Legacy pupil roster.csv';
  let checked;
  try{checked=validateLegacyBatch(payload.items);}
  catch(err){error(err.message,400);}
  const existing=await all(db,'SELECT id,student_no,first_name,last_name,dob FROM students');
  const sameSource=await all(db,
    'SELECT source_row,student_id FROM legacy_student_import_records WHERE source_hash=?',sourceHash);
  const imported=new Map(sameSource.map(x=>[Number(x.source_row),x.student_id]));
  const classes=await all(db,'SELECT id,name,capacity,(SELECT COUNT(*) FROM students WHERE class_id=c.id) AS enrolled FROM classes c');
  const capacity=new Map(classes.map(x=>[x.id,{capacity:Number(x.capacity),enrolled:Number(x.enrolled)}]));
  const requested=new Map();
  const results=checked.map((result)=>{
   const {student,errors,warnings}=result;
   const already=imported.has(student.source_row);
   const matches=already?[]:matchExistingLegacy(student,existing);
   if(matches.length)errors.push('Possible existing student: '+matches.map(x=>x.student_no).join(', '));
   if(student.class_id){
    if(!capacity.has(student.class_id))errors.push('Selected class no longer exists');
    else requested.set(student.class_id,(requested.get(student.class_id)||0)+Number(!already));
   }
   return {source_row:student.source_row,name:[student.first_name,student.last_name].join(' '),
    errors,warnings,already_imported:already,existing_student_id:already?imported.get(student.source_row):null,
    missing_count:result.missing.length};
  });
  for(const item of results){
   const source=checked.find(x=>x.student.source_row===item.source_row)?.student;
   if(source?.class_id&&capacity.has(source.class_id)){
    const limit=capacity.get(source.class_id);
    if(limit.enrolled+(requested.get(source.class_id)||0)>limit.capacity)
     item.errors.push('Selected class capacity would be exceeded');
   }
  }
  const fresh=checked.filter(x=>!imported.has(x.student.source_row));
  const blocking=results.filter(x=>x.errors.length&&!x.already_imported);
  if(path.endsWith('/preview')){
   return json({items:results,summary:{total:checked.length,
    ready:fresh.length-blocking.length,blocked:blocking.length,
    already_imported:checked.length-fresh.length,
    missing_details:results.filter(x=>x.missing_count>0).length}});
  }
  if(payload.confirmation!=='IMPORT LEGACY STUDENTS')
   error('Type IMPORT LEGACY STUDENTS to confirm the reviewed import',400);
  const notifyGuardians=payload.notify_guardians===true;
  if(notifyGuardians&&payload.guardian_contacts_verified!==true)
   error('Confirm guardian email addresses have been reviewed before emailing families',400);
  if(blocking.length)error('Fix or deselect '+blocking.length+' blocked rows before importing',409);
  if(!fresh.length)return json({ok:true,created:0,already_imported:checked.length});
  // Once the ten deleted development pupils are gone, an administrator can
  // explicitly start the first live cohort at 0001. Never recycle numbers
  // while even one pupil, admission or previous legacy import still exists.
  const resetFirstCohort=payload.start_first_cohort_at_one===true;
  if(resetFirstCohort){
   const n=await first(db,`SELECT (SELECT COUNT(*) FROM admissions) AS admissions,
    (SELECT COUNT(*) FROM legacy_student_import_records) AS legacy_imports`);
   if(existing.length||Number(n.admissions)||Number(n.legacy_imports))
    error('Starting the first live cohort from 0001 requires an empty student, admissions and legacy import directory',409);
  }
  const year=Number(schoolLocalDate().slice(0,4));
  const sequence=await first(db,'SELECT last_number FROM student_number_sequences WHERE enrollment_year=?',year);
  if((resetFirstCohort?0:Number(sequence?.last_number||0))+fresh.length>9999)
   error('The student registration number allocation limit has been reached',409);
  const ops=[];
  if(resetFirstCohort&&sequence)
   ops.push(db.prepare(`UPDATE student_number_sequences SET last_number=0
    WHERE enrollment_year=? AND NOT EXISTS(SELECT 1 FROM students)
     AND NOT EXISTS(SELECT 1 FROM admissions)
     AND NOT EXISTS(SELECT 1 FROM legacy_student_import_records)`).bind(year));
  ops.push(db.prepare(`INSERT INTO student_number_sequences(enrollment_year,last_number) VALUES(?,?)
     ON CONFLICT(enrollment_year) DO UPDATE SET last_number=last_number+?
     WHERE last_number+?<=9999`).bind(year,fresh.length,fresh.length,fresh.length));
  const batchId=id(),notices=new Map();
  for(let index=0;index<fresh.length;index++){
   const {student}=fresh[index],sid=id();
   if(notifyGuardians&&student.guardian_email){
    if(!notices.has(student.guardian_email))
     notices.set(student.guardian_email,{name:student.guardian_name,ids:[]});
    notices.get(student.guardian_email).ids.push(sid);
   }
   ops.push(db.prepare(`INSERT INTO students
      (id,student_no,first_name,last_name,dob,gender,class_id,parent_id,phone,address,status)
     SELECT ?,'MATT-'||printf('%04d',?)||'-'||printf('%04d',last_number-?+?),
       ?,?,?,?,?,NULL,?,?,'active'
     FROM student_number_sequences WHERE enrollment_year=?`)
    .bind(sid,year,fresh.length,index+1,student.first_name,student.last_name,
     student.dob||null,student.gender||'',student.class_id||null,
     student.guardian_phone,student.address,year));
   ops.push(db.prepare(`INSERT INTO admissions
     (id,child_name,first_name,last_name,dob,gender,guardian_name,guardian_email,
      guardian_phone,home_address,phone,status,student_id,message,parent_confirmed)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`)
    .bind(sid,[student.first_name,student.last_name].join(' '),student.first_name,
     student.last_name,student.dob||null,student.gender||'',student.guardian_name,
     student.guardian_email,student.guardian_phone,student.address,
     student.guardian_phone,'accepted',sid,
     'Existing student imported from a legacy school roster. Details pending verification.'));
   ops.push(db.prepare(`INSERT INTO legacy_student_import_records
     (id,source_hash,source_filename,source_row,student_id,imported_by,review_note)
     VALUES(?,?,?,?,?,?,?)`).bind(id(),sourceHash,filename,student.source_row,sid,user.id,student.review_note));
  }
  for(const [recipient,family] of notices){
   ops.push(db.prepare(`INSERT INTO legacy_migration_notices
     (id,source_hash,batch_id,guardian_email,guardian_name,student_ids_json)
     VALUES(?,?,?,?,?,?)`).bind(id(),sourceHash,batchId,recipient,family.name,JSON.stringify(family.ids)));
  }
  // D1 batches are a transaction: all student registrations, historical
  // admissions and import references commit together or all roll back.
  await db.batch(ops);
  try{await audit(db,user,'legacy_bulk_import','students',sourceHash.slice(0,16),
    'Created '+fresh.length+' enrolled legacy pupils without automatic family invitations');}catch(err){console.error('Legacy import audit unavailable',err);}
  // Immediate, bounded delivery continues after response; daily cron retries
  // remaining pending/failed notices without changing pupil registration.
  if(notices.size&&ctx?.waitUntil)
   ctx.waitUntil(dispatchLegacyMigrationNotices(env,30).catch(err=>
    console.error('Immediate legacy notification dispatch failed',err)));
  return json({ok:true,created:fresh.length,already_imported:checked.length-fresh.length,
   notices_queued:notices.size,first_registration_number:
    'MATT-'+year+'-'+String((resetFirstCohort?0:Number(sequence?.last_number||0))+1).padStart(4,'0')});
 }
 if(path==='/api/legacy-students/profile'){
  if(!['PATCH','GET'].includes(method))error('Method not allowed',405);
  requireRole(user,'admin','parent');
  const details=method==='GET'?{student_id:new URL(req.url).searchParams.get('student_id')}:await input(req);
  const studentId=String(details.student_id||'');
  const pupil=await permittedStudent(db,user,studentId);
  const legacy=await first(db,'SELECT * FROM legacy_student_import_records WHERE student_id=?',studentId);
  if(!legacy)error('Not a legacy imported pupil',404);
  const admission=await first(db,'SELECT * FROM admissions WHERE student_id=?',studentId);
  if(!admission)error('Imported pupil admission record was not found',404);
  if(method==='GET')return json({profile:{
   student_id:studentId,dob:pupil.dob||'',gender:pupil.gender||'',phone:pupil.phone||'',address:pupil.address||'',
   guardian_name:admission.guardian_name||'',guardian_email:user.role==='admin'?admission.guardian_email||'':null,
   guardian_phone:user.role==='admin'?admission.guardian_phone||'':null,
   emergency_phone:admission.emergency_phone||'',guardian_relationship:admission.guardian_relationship||'',
   medical_information:admission.medical_information||'',allergies:admission.allergies||'',
   additional_learning_needs:admission.additional_learning_needs||'',
   first_aid_consent:legacy.first_aid_consent===null?'':legacy.first_aid_consent?'yes':'no',
   photo_consent:legacy.photo_consent===null?'':legacy.photo_consent?'yes':'no'
  }},200,{'Cache-Control':'private, no-store'});
  const fields=['dob','gender','phone','address'],changes={};
  for(const key of fields){
   if(details[key]===undefined)continue;
   const val=short(details[key],key==='address'?260:100);
   if(key==='dob'&&val&&!validLegacyDate(val))error('Use a valid date of birth',400);
   if(key==='gender'&&val&&!['Male','Female','Prefer not to say'].includes(val))
    error('Select a valid gender',400);
   if(key==='phone'&&val&&(/[<>]/.test(val)||val.length>35))error('Invalid contact number',400);
   if(user.role==='parent'&&String(pupil[key]||'').trim()&&String(pupil[key]).trim()!==val)
    error('An existing detail can only be corrected by the school office',403);
   changes[key]=key==='phone'?normalizeLegacyPhone(val):val;
  }
  const next={...pupil,...changes};
  const guardianName=details.guardian_name!==undefined?short(details.guardian_name,120):admission.guardian_name;
  const guardianEmail=details.guardian_email!==undefined?email(details.guardian_email):admission.guardian_email;
  const guardianPhone=details.guardian_phone!==undefined?normalizeLegacyPhone(details.guardian_phone):admission.guardian_phone;
  if(user.role==='parent'&&['guardian_name','guardian_email','guardian_phone'].some(k=>details[k]!==undefined))
   error('Contact account changes must be verified by the madrasah office',403);
  if(guardianEmail&&!/^\S+@\S+\.\S+$/.test(guardianEmail))
   error('Invalid guardian email',400);
  if(pupil.parent_id&&guardianEmail!==email(admission.guardian_email))
   error('A linked guardian email cannot be changed here. Contact the office to verify and re-link the correct account.',409);
  const extraValues={},limits={emergency_phone:35,guardian_relationship:50,
   medical_information:1600,allergies:1000,additional_learning_needs:1600};
  for(const [key,max] of Object.entries(limits)){
   if(details[key]===undefined)continue;
   const value=short(details[key],max);
   if(user.role==='parent'&&String(admission[key]||'').trim()&&
      String(admission[key]).trim()!==value)
    error('A previously recorded support/contact detail must be corrected by the madrasah office',403);
   extraValues[key]=value;
  }
  for(const field of ['emergency_phone','guardian_relationship'])
   if(extraValues[field]&&/[<>]/.test(extraValues[field]))error('Invalid emergency contact detail',400);
  const consent={};
  for(const [field,column] of [['consent_first_aid','first_aid_consent'],['consent_photos','photo_consent']]){
   if(details[field]===undefined||details[field]==='')continue;
   if(!['yes','no'].includes(details[field]))error('Explicitly choose Yes or No for the requested consent',400);
   const value=details[field]==='yes'?1:0;
   if(user.role==='parent'&&legacy[column]!==null&&legacy[column]!==value)
     error('An existing consent answer must be reviewed by school staff',403);
   consent[column]=value;
  }
  const finalExtra=Object.fromEntries(Object.keys(limits).map(k=>[k,extraValues[k]??admission[k]??'']));
  const aid=consent.first_aid_consent??legacy.first_aid_consent;
  const photo=consent.photo_consent??legacy.photo_consent;
  await db.batch([
   db.prepare('UPDATE students SET dob=?,gender=?,phone=?,address=? WHERE id=?')
    .bind(next.dob||null,next.gender||'',next.phone||'',next.address||'',studentId),
   db.prepare(`UPDATE admissions SET dob=?,gender=?,guardian_name=?,guardian_email=?,
     guardian_phone=?,phone=?,home_address=?,emergency_phone=?,guardian_relationship=?,
     medical_information=?,allergies=?,additional_learning_needs=?,
     consent_first_aid=?,consent_photos=?,updated_at=? WHERE student_id=?`)
    .bind(next.dob||null,next.gender||'',guardianName||'',guardianEmail||'',
     guardianPhone||'',next.phone||'',next.address||'',
     finalExtra.emergency_phone,finalExtra.guardian_relationship,
     finalExtra.medical_information,finalExtra.allergies,finalExtra.additional_learning_needs,
     aid??0,photo??0,iso(),studentId),
   db.prepare('UPDATE legacy_student_import_records SET first_aid_consent=?,photo_consent=? WHERE student_id=?')
    .bind(aid??null,photo??null,studentId)
  ]);
  await audit(db,user,'complete_legacy_profile','student',studentId,'Edited legacy pupil profile fields');
  return json({ok:true});
 }

 if(path==='/api/students/bulk'&&method==='POST')error('New pupils must be enrolled through an accepted admission application',403);
 if(path==='/api/students'){
  if(method==='GET'){const s=studentScope(user);return json({items:await all(db,`SELECT s.*,c.name AS class_name,u.name AS parent_name,CASE WHEN li.student_id IS NOT NULL THEN 1 ELSE 0 END AS legacy_imported,CASE WHEN li.student_id IS NOT NULL AND (s.dob IS NULL OR trim(s.dob)='' OR trim(coalesce(s.gender,''))='' OR trim(coalesce(s.phone,''))='' OR trim(coalesce(s.address,''))='' OR s.class_id IS NULL OR s.parent_id IS NULL OR li.first_aid_consent IS NULL OR li.photo_consent IS NULL) THEN 1 ELSE 0 END AS legacy_incomplete,CASE WHEN li.student_id IS NOT NULL AND (s.dob IS NULL OR trim(s.dob)='' OR trim(coalesce(s.gender,''))='' OR trim(coalesce(s.phone,''))='' OR trim(coalesce(s.address,''))='' OR li.first_aid_consent IS NULL OR li.photo_consent IS NULL) THEN 1 ELSE 0 END AS legacy_parent_incomplete,(SELECT COALESCE(SUM(points),0) FROM behaviour b WHERE b.student_id=s.id) AS behaviour_score FROM students s LEFT JOIN classes c ON c.id=s.class_id LEFT JOIN users u ON u.id=s.parent_id LEFT JOIN legacy_student_import_records li ON li.student_id=s.id WHERE ${s.where} ORDER BY s.first_name,s.last_name`,...s.args)});}
  requireRole(user,'admin','staff');const b=await input(req);
  if(method==='POST')error('New pupils must be enrolled through an accepted admission application',403);
  if(method==='PATCH'){if(!b.id)error('Student ID required');const existing=await first(db,'SELECT * FROM students WHERE id=?',b.id);if(!existing)error('Student not found',404);if(b.parent_id!==undefined&&String(b.parent_id||'')!==String(existing.parent_id||''))error('Use Parents & guardians → Reassign guardian for relationship changes',409);const obj={...existing};for(const k of FIELDS_STUDENT)if(b[k]!==undefined)obj[k]=b[k];
   if(b.class_id!==undefined && !b.class_id && existing.class_id && existing.status==='active')error('Active pupils with an assigned class must be reassigned rather than unassigned.',400);
   if(b.class_id!==undefined && b.class_id!==existing.class_id && b.class_id){
    if(existing.status!=='active')error('Only active pupils can be newly assigned to a class',409);
    const target=await first(db,'SELECT id,capacity FROM classes WHERE id=?',b.class_id);
    if(!target)error('Selected class was not found',404);
    const count=await first(db,'SELECT COUNT(*) AS total FROM students WHERE class_id=? AND id<>?',b.class_id,b.id);
    if(Number(count.total)>=Number(target.capacity))error('Selected class is full. Choose another class or increase its capacity.',409);
   }
   await run(db,'UPDATE students SET first_name=?,last_name=?,dob=?,gender=?,class_id=?,parent_id=?,phone=?,address=?,medical_notes=?,status=? WHERE id=?',...FIELDS_STUDENT.map(k=>(obj[k]===null||(['class_id','parent_id'].includes(k)&&!obj[k]))?null:short(obj[k],k==='medical_notes'?600:250)),b.id);await audit(db,user,'update','student',b.id);return json({ok:true});}
  if(method==='DELETE'){
   if(!b.id)error('Student ID required');
   const billed=await first(db,`SELECT fil.invoice_id FROM family_invoice_lines fil
     JOIN fee_invoices f ON f.id=fil.invoice_id WHERE f.student_id=? LIMIT 1`,b.id);
   if(billed)error('This pupil has an issued family invoice. Retain the accounting history and mark the pupil inactive instead of deleting the record.',409);
   await run(db,'DELETE FROM students WHERE id=?',b.id);
   await audit(db,user,'delete','student',b.id,'Hard deleted student and linked records');
   return json({ok:true});
  }
 }
 // Full paper-form-equivalent admissions. Records are restricted to office roles.
 if(path==='/api/admissions'){
  requireRole(user,'admin','staff');
  if(method==='GET')return json({items:await all(db,'SELECT * FROM admissions ORDER BY created_at DESC')});
  const b=await input(req);
  if(method==='POST'||(method==='PATCH'&&b.update_details===true)){
   const childFirst=short(b.first_name,80),childLast=short(b.last_name,80);
   const childName=short([childFirst,childLast].filter(Boolean).join(' '),170);
   if(!childFirst||!childLast||!isDate(b.dob))error('Student forename, surname and valid date of birth are required');
   if(!['Male','Female','Prefer not to say'].includes(b.gender))error('Choose a valid gender option');
   if(!short(b.home_address,260)||!short(b.postcode,16))error('Home address and postcode are required');
   if(!short(b.guardian_name,120)||!/^\S+@\S+\.\S+$/.test(email(b.guardian_email)))error('Guardian full name and valid email are required');
   if(!short(b.guardian_phone,40))error('Guardian mobile/contact number is required');
   if(b.previous_attended&&!['yes','no','unknown'].includes(b.previous_attended))error('Invalid previous education answer');
   if(b.previous_attended==='yes'&&!short(b.previous_institute,150))error('Please enter the previous madrasah or institution');
   const names=['first_name','last_name','dob','gender','home_address','postcode','home_telephone','guardian_name','guardian_email','guardian_phone','emergency_phone','guardian_relationship','previous_attended','previous_institute','level_starting','level_qaaidah','qaaidah_page','level_quran','quran_surah','arabic_read_write','medical_information','allergies','additional_learning_needs','consent_first_aid','consent_photos','message'];
   const integers=new Set(['level_starting','level_qaaidah','level_quran','arabic_read_write','consent_first_aid','consent_photos']);
   const sizes={first_name:80,last_name:80,dob:10,gender:30,home_address:260,postcode:16,home_telephone:40,guardian_name:120,guardian_email:254,guardian_phone:40,emergency_phone:40,guardian_relationship:50,previous_attended:12,previous_institute:150,qaaidah_page:55,quran_surah:100,medical_information:1600,allergies:1000,additional_learning_needs:1600,message:1500};
   const values=names.map(k=>integers.has(k)?((b[k]===true||b[k]===1||b[k]==='1'||b[k]==='on')?1:0):k==='guardian_email'?email(b[k]):short(b[k],sizes[k]||120));
   const phone=short(b.guardian_phone||'',40);
   if(method==='POST'){
    const rid=id(), cols=['id','child_name','phone',...names];
    await run(db,`INSERT INTO admissions(${cols.join(',')}) VALUES(${cols.map(()=>'?').join(',')})`,rid,childName,phone,...values);
    await audit(db,user,'create','admission',rid);
    // Email is a best-effort notification AFTER the admission has been saved.
    // If sending or logging fails, the application must still exist and return success.
    let receipt={acknowledgement_status:'not_sent',reference:applicationReceiptReference(rid,iso())};
    try{
     const recorded=await first(db,'SELECT id,child_name,guardian_name,guardian_email,created_at FROM admissions WHERE id=?',rid);
     receipt=await sendApplicationReceipt(db,env,recorded);
     await audit(db,user,'application_receipt','admission',rid,receipt.acknowledgement_status);
    }catch(err){
     try{await audit(db,user,'application_receipt_error','admission',rid,short(err.message,180));}catch{}
    }
    return json({ok:true,id:rid,...receipt});
   }
   if(!b.id||!await first(db,'SELECT id FROM admissions WHERE id=?',b.id))error('Application not found',404);
   const existingAdmission=await first(db,'SELECT student_id FROM admissions WHERE id=?',b.id);
   const admissionUpdate=db.prepare(`UPDATE admissions SET child_name=?,phone=?,${names.map(k=>k+'=?').join(',')},updated_at=? WHERE id=?`).bind(childName,phone,...values,iso(),b.id);
   if(existingAdmission?.student_id){
    const home=[short(b.home_address,260),short(b.postcode,16)].filter(Boolean).join(', ');
    await db.batch([admissionUpdate,db.prepare('UPDATE students SET first_name=?,last_name=?,dob=?,gender=?,phone=?,address=? WHERE id=?').bind(childFirst,childLast,b.dob,b.gender,phone,home,existingAdmission.student_id)]);
   }else await admissionUpdate.run();
   await audit(db,user,'edit','admission',b.id);return json({ok:true,id:b.id});
  }
  if(method==='PATCH'){
   const application=b.id?await first(db,'SELECT * FROM admissions WHERE id=?',b.id):null;
   if(!application)error('Application not found',404);
   if(!['new','reviewing','accepted','declined'].includes(b.status))error('Invalid status');
   if(b.status==='accepted'){
    // An existing admission remains enrolled; do not allocate another number.
    if(application.student_id){
     const already=await first(db,`SELECT s.id,s.parent_id,u.email AS linked_email
       FROM students s LEFT JOIN users u ON u.id=s.parent_id WHERE s.id=?`,application.student_id);
     const sameGuardian=!!(already?.parent_id && email(already.linked_email)===email(application.guardian_email));
     return json({ok:true,student_id:application.student_id,enrolled:true,already_enrolled:true,
       linked:sameGuardian,invitation_status:sameGuardian?'already_linked':'manual_review',
       email_status:'not_attempted'});
    }
    if(!short(application.first_name)||!short(application.last_name)||!isDate(application.dob))
      error('Complete the pupil name and date of birth before approval');
    const sid=application.id;
    const guardian=await first(db,'SELECT id FROM users WHERE email=? AND (active=1 OR password_hash IS NULL)',email(application.guardian_email));
    const proposedClass=short(b.class_id,100);
    if(!proposedClass)error('Assign a learning class before accepting this admission. Create a class under Classes & enrolment if needed.',400);
    let chosenClass=null;
    if(proposedClass){
     chosenClass=await first(db,'SELECT id,capacity,name FROM classes WHERE id=?',proposedClass);
     if(!chosenClass)error('Selected class does not exist. Refresh the class list.',404);
     const occupancy=await first(db,'SELECT COUNT(*) AS total FROM students WHERE class_id=?',proposedClass);
     if(Number(occupancy.total)>=Number(chosenClass.capacity))error('Selected class is full. Choose a different class or accept without one.',409);
    }
    const year=Number(nowDate().slice(0,4));
    const seq=await first(db,'SELECT last_number FROM student_number_sequences WHERE enrollment_year=?',year);
    if(seq?.last_number>=9999)error('Student number capacity reached for '+year+'. Contact an administrator.',409);
    const address=[short(application.home_address,260),short(application.postcode,16)].filter(Boolean).join(', ');
    // D1 batch is transactional: number allocation, enrolment and status update succeed together.
    await db.batch([
     db.prepare(`INSERT INTO student_number_sequences(enrollment_year,last_number) VALUES(?,1)
       ON CONFLICT(enrollment_year) DO UPDATE SET last_number=last_number+1 WHERE last_number<9999`).bind(year),
     db.prepare(`INSERT INTO students(id,student_no,first_name,last_name,dob,gender,class_id,parent_id,phone,address,status)
       SELECT ?, 'MATT-'||printf('%04d',?)||'-'||printf('%04d',last_number),?,?,?,?,?,?,?,?,'active'
       FROM student_number_sequences WHERE enrollment_year=? AND last_number BETWEEN 1 AND 9999
       ON CONFLICT(id) DO NOTHING`).bind(sid,year,short(application.first_name,80),short(application.last_name,80),application.dob,short(application.gender,30),chosenClass?.id||null,guardian?.id||null,short(application.guardian_phone||application.phone,40),address,year),
     db.prepare('UPDATE admissions SET status=?,student_id=?,updated_at=? WHERE id=?').bind('accepted',sid,iso(),application.id)
    ]);
    await audit(db,user,'enrol','admission',application.id,`Student ${sid}`);
    let invitation={invitation_status:'not_attempted'};
    try{invitation=await inviteGuardianAfterAcceptance(db,env,req,{...application,student_id:sid},user);}
    catch(err){await audit(db,user,'guardian_invitation_error','admission',application.id,short(err.message,150));invitation={invitation_status:'error'};}
    return json({ok:true,student_id:sid,enrolled:true,...invitation});
   }
   if(application.student_id)error('This pupil is already enrolled. Update their student profile instead of reversing acceptance.',409);
   await run(db,'UPDATE admissions SET status=?,updated_at=? WHERE id=?',b.status,iso(),b.id);
   await audit(db,user,'review','admission',b.id,b.status);return json({ok:true});
  }
 }

 // Guardian absence notifications and leave requests. These do not alter the
 // official attendance register; only staff make or approve that decision.
 if(path==='/api/leave-requests'){
  if(method==='GET'){
   const scope=studentScope(user);
   const items=await all(db,`SELECT r.id,r.student_id,r.request_type,r.starts_on,r.ends_on,
     r.reason,r.details,r.status,r.review_note,r.reviewed_at,r.created_at,r.updated_at,
     s.first_name,s.last_name,s.student_no,c.name AS class_name,
     COALESCE(p.name,'Former guardian') AS parent_name
     FROM student_leave_requests r JOIN students s ON s.id=r.student_id
     LEFT JOIN classes c ON c.id=s.class_id
     LEFT JOIN users p ON p.id=r.submitted_by
     WHERE ${scope.where} AND s.status='active'${user.role==='parent'?' AND r.submitted_by=?':''}
     ORDER BY CASE WHEN r.status='pending' THEN 0 ELSE 1 END,r.created_at DESC LIMIT 250`,...scope.args,...(user.role==='parent'?[user.id]:[]));
   return json({items});
  }
  if(method==='POST'){
   requireRole(user,'parent');
   const b=await input(req);
   const pupil=await permittedStudent(db,user,String(b.student_id||''));
   if(pupil.status!=='active')error('Leave requests are only available for enrolled students',403);
   const type=String(b.request_type||'');
   if(!['absence','leave'].includes(type))error('Choose Absence notification or Leave request');
   const startsOn=String(b.starts_on||''),endsOn=String(b.ends_on||'');
   if(!isDbsDate(startsOn)||!isDbsDate(endsOn))error('Enter valid start and end dates');
   const day=x=>Date.parse(x+'T00:00:00Z');
   const startDays=Math.round((day(startsOn)-day(schoolLocalDate()))/86400000);
   const duration=Math.round((day(endsOn)-day(startsOn))/86400000)+1;
   if(duration<1||duration>30)error('Select a date range of 1–30 days');
   if(startDays < -60 ||startDays > 365)error('Choose dates within the last 60 days or the coming year');
   const reason=String(b.reason||'');
   if(!['illness','appointment','family','travel','other'].includes(reason))error('Select a reason');
   const details=short(b.details||'',500);
   if(String(b.details||'').trim().length>500)error('Additional information must be 500 characters or fewer');
   const overlap=await first(db,`SELECT id FROM student_leave_requests
      WHERE student_id=? AND status IN ('pending','approved','acknowledged')
      AND starts_on<=? AND ends_on>=? LIMIT 1`,pupil.id,endsOn,startsOn);
   if(overlap)error('An active notice already covers some of these dates. Review it before submitting another.',409);
   const requestId=id();
   await run(db,`INSERT INTO student_leave_requests
     (id,student_id,submitted_by,request_type,starts_on,ends_on,reason,details,status)
     VALUES(?,?,?,?,?,?,?,?, 'pending')`,
     requestId,pupil.id,user.id,type,startsOn,endsOn,reason,details);
   await audit(db,user,'submit','student_leave_request',requestId,type+' '+startsOn+' to '+endsOn);
   const label=type==='leave'?'Leave request':'Absence notification';
   const allStaff=await all(db,`SELECT DISTINCT u.id FROM users u
     LEFT JOIN classes c ON c.teacher_id=u.id
     WHERE u.active=1 AND (u.role IN ('admin','staff') OR
       (u.role='teacher' AND c.id=?))`,pupil.class_id);
   for(const member of allStaff){
    await createInboxNotification(db,member.id,pupil.id,'attendance',requestId,
       'New student '+label.toLowerCase(),
       label+' submitted for '+pupil.first_name+' '+pupil.last_name+'. Review it in Leave & absence.',
       'attendance');
   }
   return json({ok:true,id:requestId,status:'pending'},201);
  }
  if(method==='PATCH'){
   const b=await input(req),rid=String(b.id||'');
   const record=await first(db,`SELECT r.*,s.parent_id,s.first_name,s.last_name
     FROM student_leave_requests r JOIN students s ON s.id=r.student_id WHERE r.id=?`,rid);
   if(!record)error('Request not found',404);
   if(b.action==='cancel'){
    requireRole(user,'parent');
    if(record.parent_id!==user.id||record.submitted_by!==user.id)error('This is not your request',403);
    if(record.status!=='pending')error('Only pending submissions can be withdrawn',409);
    await run(db,`UPDATE student_leave_requests
     SET status='cancelled',updated_at=? WHERE id=? AND status='pending'`,iso(),rid);
    await audit(db,user,'cancel','student_leave_request',rid);
    // The original notice may already have been read. Notify office staff and
    // the class teacher about the withdrawal with a distinct idempotency key.
    const roster=await all(db,`SELECT DISTINCT u.id FROM users u
      LEFT JOIN classes c ON c.teacher_id=u.id
      JOIN students s ON s.id=?
      WHERE u.active=1 AND (u.role IN ('admin','staff') OR
        (u.role='teacher' AND c.id=s.class_id))`,record.student_id);
    for(const member of roster){
     await createInboxNotification(db,member.id,record.student_id,'attendance',
      rid+'|withdrawn','Student leave / absence withdrawn',
      'A guardian withdrew a previously submitted leave or absence notice. See the Leave & absence queue.',
      'attendance');
    }
    return json({ok:true,status:'cancelled'});
   }
   requireRole(user,'admin','staff');
   if(b.action!=='review')error('Invalid review action');
   if(record.status!=='pending')error('This request has already been reviewed or withdrawn',409);
   const decision=String(b.status||'');
   const allowed=record.request_type==='absence'?['acknowledged','declined']:['approved','declined'];
   if(!allowed.includes(decision))error('Choose an appropriate review outcome');
   if(String(b.review_note||'').length>300)error('Review note must be 300 characters or fewer');
   const reviewNote=short(b.review_note||'',300);
   await run(db,`UPDATE student_leave_requests
      SET status=?,review_note=?,reviewed_by=?,reviewed_at=?,updated_at=?
      WHERE id=? AND status='pending'`,decision,reviewNote,user.id,iso(),iso(),rid);
   await audit(db,user,'review','student_leave_request',rid,decision);
   const parent=await first(db,`SELECT s.parent_id FROM students s JOIN users u
     ON u.id=s.parent_id AND u.active=1 WHERE s.id=? AND s.status='active'`,record.student_id);
   if(parent?.parent_id){
    await createInboxNotification(db,parent.parent_id,record.student_id,'attendance',rid+'|'+decision,
      record.request_type==='leave'?'Leave request update':'Absence notice update',
      'Your submission for '+record.first_name+' '+record.last_name+' has been '+decision+'. Open Leave & absence for details.',
      'attendance');
   }
   return json({ok:true,status:decision});
  }
  error('Method not allowed',405);
 }

 if(path==='/api/attendance'){
  if(method==='GET'){const s=studentScope(user),day=short(u.searchParams.get('date')||nowDate(),10);const rows=await all(db,`SELECT a.*,s.first_name,s.last_name,s.class_id FROM attendance a JOIN students s ON s.id=a.student_id WHERE ${s.where} AND (?='' OR a.date=?) ORDER BY s.first_name`,...s.args,u.searchParams.has('date')?day:'',u.searchParams.has('date')?day:'');return json({items:rows});}
   requireRole(user,'admin','staff','teacher');
   if(method==='POST'){
    const b=await input(req),records=Array.isArray(b.records)?b.records:[b];
    if(!records.length||records.length>100)error('Choose 1–100 attendance records');
    const alertFamilies=b.notify_guardians===true,seen=new Set(),prepared=[];
    // Verify all records, including teacher scope, before writing any.
    for(const a of records){
     if(!a||!a.student_id||!['present','absent','late','excused'].includes(a.status)||!isDate(a.date))
      error('Choose a valid attendance status and date for each selected pupil');
     const key=a.student_id+'|'+a.date;
     if(seen.has(key))error('Duplicate pupil attendance entry',400);
     seen.add(key);
     const pupil=await permittedStudent(db,user,a.student_id);
     if(pupil.status!=='active')error('Attendance can only be recorded for active pupils',400);
     if(alertFamilies&&a.date!==schoolLocalDate())error('Family absence alerts can only be sent for today’s register',400);
     const previous=alertFamilies?await first(db,'SELECT status FROM attendance WHERE student_id=? AND date=?',a.student_id,a.date):null;
     prepared.push({student_id:a.student_id,date:a.date,status:a.status,note:short(a.note,300),newAbsence:alertFamilies&&a.status==='absent'&&previous?.status!=='absent'});
    }
    await db.batch(prepared.map(a=>db.prepare(
     'INSERT INTO attendance(id,student_id,date,status,note,recorded_by) VALUES(?,?,?,?,?,?) ON CONFLICT(student_id,date) DO UPDATE SET status=excluded.status,note=excluded.note,recorded_by=excluded.recorded_by'
    ).bind(id(),a.student_id,a.date,a.status,a.note,user.id)));
    try{await audit(db,user,'record','attendance','',prepared.length+' records');}catch{}
    for(const a of prepared.filter(x=>x.newAbsence)){
     await notifyLinkedGuardianInApp(db,a.student_id,'attendance',a.student_id+'|'+a.date,
      'Attendance update','An absence has been recorded for {student}. Please open the secure attendance record.','attendance');
    }
    const alert_results={eligible:0,sent:0,not_sent:0,no_guardian_email:0,already_attempted:0};
    for(const a of prepared.filter(x=>x.newAbsence)){
     alert_results.eligible++;
     try{
      const result=await notifyGuardianOfAbsence(db,env,a.student_id,a.date,user);
      alert_results[result]=(alert_results[result]||0)+1;
     }catch{alert_results.not_sent++;}
    }
    return json({ok:true,count:prepared.length,alert_results});
   }
 }
 if(path==='/api/homework'){
  if(method==='GET'){const s=studentScope(user);return json({items:await all(db,`SELECT h.*,s.first_name,s.last_name,s.class_id,u.name AS teacher_name FROM homework h JOIN students s ON s.id=h.student_id LEFT JOIN users u ON u.id=h.assigned_by WHERE ${s.where} ORDER BY h.due_date DESC,h.created_at DESC LIMIT 500`,...s.args)});}
  requireRole(user,'admin','staff','teacher');const b=await input(req);
  if(method==='POST'){
   await permittedStudent(db,user,b.student_id);
   if(!['hifdh','murajaa','qaaidah','islamic_studies'].includes(b.type)||!isDate(b.due_date))
    error('Choose a subject and valid due date');
   if(['hifdh','murajaa'].includes(b.type))checkQuranRange(b);
   if(['qaaidah','islamic_studies'].includes(b.type)&&!short(b.page_number,50))error('Page number required');
   const hid=id();
   await run(db,'INSERT INTO homework(id,student_id,type,surah_from,verse_from,surah_to,verse_to,page_number,comments,due_date,assigned_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',hid,b.student_id,b.type,short(b.surah_from,100),['hifdh','murajaa'].includes(b.type)?Number(b.verse_from):null,short(b.surah_to,100),['hifdh','murajaa'].includes(b.type)?Number(b.verse_to):null,short(b.page_number,50),short(b.comments,1000),b.due_date,user.id);
   await audit(db,user,'assign','homework',hid);
   await notifyLinkedGuardianInApp(db,b.student_id,'homework',hid,'New learning assignment',
    'A new assignment has been added for {student}. Sign in to view the details.','homework');
   let notification={notification_status:'not_sent'};
   try{
    notification=await notifyGuardianAboutRecord(db,env,b.student_id,'homework',{...b,id:hid},user);
   }catch(err){
    try{await audit(db,user,'parent_homework_notification_error','homework',hid,short(err.message,150));}catch{}
   }
   return json({ok:true,id:hid,...notification});
  }
  if(method==='PATCH'){const h=await first(db,'SELECT * FROM homework WHERE id=?',b.id);if(!h)error('Homework not found',404);await permittedStudent(db,user,h.student_id);if(!['complete','incomplete'].includes(b.status))error('Invalid status');await run(db,'UPDATE homework SET status=?,teacher_feedback=?,completed_at=? WHERE id=?',b.status,short(b.teacher_feedback,1000),b.status==='complete'?iso():null,b.id);await audit(db,user,'grade','homework',b.id,b.status);return json({ok:true});}
  if(method==='DELETE'){requireRole(user,'admin','staff');const h=await first(db,'SELECT student_id FROM homework WHERE id=?',b.id);if(!h)error('Homework not found',404);await run(db,'DELETE FROM homework WHERE id=?',b.id);await audit(db,user,'delete','homework',b.id);return json({ok:true});}
 }
 if(path==='/api/behaviour-catalog'&&method==='GET')return json({items:CATALOG});
 if(path==='/api/behaviour'){
  if(method==='GET'){const s=studentScope(user);return json({items:await all(db,`SELECT b.*,s.first_name,s.last_name,u.name AS recorded_by_name FROM behaviour b JOIN students s ON s.id=b.student_id LEFT JOIN users u ON u.id=b.recorded_by WHERE ${s.where} ORDER BY b.created_at DESC LIMIT 600`,...s.args)});}
  requireRole(user,'admin','staff','teacher');const b=await input(req);
  if(method==='POST'){await permittedStudent(db,user,b.student_id);const c=CATALOG.find(x=>x.code===b.reason_code);if(!c)error('Behaviour type not recognised');const bid=id();await run(db,'INSERT INTO behaviour(id,student_id,reason_code,description,points,notes,recorded_by) VALUES(?,?,?,?,?,?,?)',bid,b.student_id,c.code,c.label,c.points,short(b.notes,800),user.id);await audit(db,user,'record','behaviour',bid,`${c.label}: ${c.points}`);
   await notifyLinkedGuardianInApp(db,b.student_id,'behaviour',bid,'Learning and character update',
    'A new learning and character update is available for {student} in the private portal.','behaviour');
   let notification={notification_status:'not_sent'};
   try{
    notification=await notifyGuardianAboutRecord(db,env,b.student_id,'behaviour',{id:bid,points:c.points,description:c.label},user);
   }catch(err){
    try{await audit(db,user,'parent_behaviour_notification_error','behaviour',bid,short(err.message,150));}catch{}
   }
   return json({ok:true,id:bid,...notification});}
  if(method==='DELETE'){requireRole(user,'admin');await run(db,'DELETE FROM behaviour WHERE id=?',b.id);await audit(db,user,'remove','behaviour',b.id);return json({ok:true});}
 }
 if(path==='/api/fees/families' && method==='GET'){
  if(!['admin','staff','parent'].includes(user.role))error('Fee accounts are not available for this role',403);
  const rows=await familyLedgerRows(db,user.role==='parent'?user.id:'');
  return json({items:groupFamilyFeeRows(rows)});
 }
 if(path==='/api/fees/families/eligible' && method==='GET'){
  requireRole(user,'admin','staff');
  return json(await eligibleFamilyGuardians(db));
 }
 if(path==='/api/fees/families/payment-history' && method==='GET'){
  if(!['admin','staff','parent'].includes(user.role))error('Access not permitted',403);
  const privateScope=user.role==='parent'?'WHERE f.guardian_id=? AND NOT EXISTS (SELECT 1 FROM family_invoice_lines l JOIN fee_invoices i ON i.id=l.invoice_id JOIN students s ON s.id=i.student_id WHERE l.family_invoice_id=f.id AND (s.parent_id IS NULL OR s.parent_id<>?))':'';
  const rows=await all(db,'SELECT b.id,b.family_invoice_id,b.amount_pence,b.method,b.reference,b.created_at,f.period,f.invoice_number FROM family_payment_batches b JOIN family_invoices f ON f.id=b.family_invoice_id '+privateScope+' ORDER BY b.created_at DESC',...(user.role==='parent'?[user.id,user.id]:[]));
  return json({items:rows});
 }
 if(path==='/api/fees/families/email-status' && method==='GET'){
  requireRole(user,'admin','staff');
  return json({items:await all(db,'SELECT status,COUNT(*) AS total FROM family_invoice_email_queue GROUP BY status')});
 }
 if(path==='/api/payments/reverse'&&method==='POST'){
  requireRole(user,'admin');return json(await reverseRecordedPayment(db,await input(req),user));
 }
 if(path==='/api/fees/families/historical-cash'&&method==='POST'){
  requireRole(user,'admin');return json(await settleHistoricalFamilyCash(db,env,await input(req),user));
 }
 if(path==='/api/fees/families/correct'&&method==='POST'){
  requireRole(user,'admin');
  return json(await correctFamilyInvoiceCharges(db,env,await input(req),user));
 }
 if(path==='/api/fees/families/issue' && method==='POST'){
  requireRole(user,'admin','staff');
  const b=await input(req);
  return json(await issueFamilyInvoices(db,env,b,user));
 }
 if(path==='/api/fees/families/payments' && method==='POST'){
  requireRole(user,'admin','staff');
  const b=await input(req);
  return json(await recordFamilyPayment(db,env,b,user));
 }
 if(path==='/api/fees/families/notify' && method==='POST'){
  requireRole(user,'admin','staff');
  const b=await input(req);
  if(b.confirm!=='SEND_FAMILY_STATEMENT')error('Confirm family reminder',400);
  const result=await sendFamilyFinanceEmail(db,env,short(b.family_invoice_id,100),'reminder',user);
  return json({ok:true,...result});
 }
 if(path==='/api/fees/families/send' && method==='POST'){
  requireRole(user,'admin','staff');
  const b=await input(req);
  if(b.confirm!=='SEND_FAMILY_INVOICES')error('Confirm sending family invoice emails',400);
  const accepted=await dispatchFamilyInvoiceEmails(env,6);
  const statuses=await all(db,'SELECT status,COUNT(*) AS total FROM family_invoice_email_queue GROUP BY status');
  return json({ok:true,accepted,statuses});
 }
 if(path==='/api/fees/bulk' && method==='POST'){
  const user=await session(req,env);if(!user)error('Your session has expired. Please sign in.',401);
  requireRole(user,'admin','staff');
  const b=await input(req);
  if(b.confirm!=='ISSUE_BULK_INVOICES')error('Bulk invoice confirmation required',400);
  if(!['all','selected'].includes(b.mode))error('Select all or selected students',400);
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(b.period||'')))error('Valid billing month required',400);
  if(!isMoney(b.amount_pence)||Number(b.amount_pence)<1)error('Valid positive amount required',400);
  if(b.due_date&&!isDate(b.due_date))error('Valid due date required',400);
  if(method!=='GET'){const received=req.headers.get('x-csrf-token');if(!received||!(await safeEqual(await sha(received),user.csrf_hash)))error('Security token expired. Reload your page.',403);}
  const roster=await all(db,"SELECT id FROM students WHERE status='active' ORDER BY id");
  const activeIds=new Set(roster.map(x=>x.id));
  let targets;
  if(b.mode==='all')targets=roster.map(x=>x.id);
  else{
    if(!Array.isArray(b.student_ids)||b.student_ids.length>1000)error('Select between 1 and 1000 active students',400);
    targets=[...new Set(b.student_ids)];
    if(targets.some(x=>typeof x!=='string'||!activeIds.has(x)))error('Selection includes an inactive or unknown student',400);
  }
  if(!targets.length)error('No active students selected for invoicing',400);
  // D1 batch executes each chunk transactionally. INSERT OR IGNORE prevents duplicate monthly invoices.
  let created=0;
  for(let i=0;i<targets.length;i+=75){
    const group=targets.slice(i,i+75);
    const prepared=group.map(sid=>({sid,fid:id()}));
    const ops=prepared.map(x=>db.prepare('INSERT OR IGNORE INTO fee_invoices(id,student_id,period,amount_pence,due_date) VALUES(?,?,?,?,?)').bind(x.fid,x.sid,b.period,Number(b.amount_pence),b.due_date||null));
    const results=await db.batch(ops);
    for(let j=0;j<results.length;j++){
     if(Number(results[j].meta?.changes||0)<1)continue;
     created++;
     await notifyLinkedGuardianInApp(db,prepared[j].sid,'invoice',prepared[j].fid,
      'New fee statement','A fee statement is available for {student}. Please open your secure fee account.','fees');
    }
  }
  await audit(db,user,'bulk-issue','invoice','',`${b.mode}: ${created}/${targets.length} created for ${b.period}`);
  return json({ok:true,selected:targets.length,created,skipped:targets.length-created,period:b.period});
 }
 if(path==='/api/fees'){
  if(method==='GET'){const s=studentScope(user);return json({items:await all(db,`SELECT f.*,s.first_name,s.last_name,(SELECT COALESCE(SUM(p.amount_pence),0) FROM payments p WHERE p.invoice_id=f.id) AS paid_pence FROM fee_invoices f JOIN students s ON s.id=f.student_id WHERE ${s.where} ORDER BY f.period DESC,s.first_name`,...s.args)});}
  requireRole(user,'admin','staff');if(method==='POST'){const b=await input(req);await permittedStudent(db,user,b.student_id);if(!/^\d{4}-\d{2}$/.test(b.period||'')||!isMoney(b.amount_pence))error('Period (YYYY-MM) and positive amount required');const fid=id();await run(db,'INSERT INTO fee_invoices(id,student_id,period,amount_pence,due_date) VALUES(?,?,?,?,?)',fid,b.student_id,b.period,Number(b.amount_pence),b.due_date||null);await audit(db,user,'issue','invoice',fid);
   await notifyLinkedGuardianInApp(db,b.student_id,'invoice',fid,'New fee statement',
    'A fee statement is available for {student}. Please open your secure fee account.','fees');
   let notification={notification_status:'not_sent'};
   try{notification=await financeEmailForInvoice(db,env,fid,'issued',user);}
   catch(e){try{await audit(db,user,'fee_notification_error','invoice',fid,short(e.message,160));}catch{}}
   return json({ok:true,id:fid,...notification});}
 }
 if(path==='/api/fees/notify' && method==='POST'){
  requireRole(user,'admin','staff');
  const b=await input(req);
  if(!b.invoice_id)error('Select an invoice',400);
  const invoice=await first(db,'SELECT id,student_id FROM fee_invoices WHERE id=?',b.invoice_id);
  if(!invoice)error('Invoice not found',404);
  let result={notification_status:'not_sent'};
  try{result=await financeEmailForInvoice(db,env,invoice.id,'reminder',user);}
  catch(err){try{await audit(db,user,'fee_reminder_error','invoice',invoice.id,short(err.message,150));}catch{}}
  return json({ok:true,...result});
 }
 if(path==='/api/payments'){
  if(method==='GET'){const s=studentScope(user);return json({items:await all(db,`SELECT p.*,s.first_name,s.last_name,f.period,a.batch_id AS family_batch_id FROM payments p JOIN students s ON s.id=p.student_id JOIN fee_invoices f ON f.id=p.invoice_id LEFT JOIN family_payment_allocations a ON a.payment_id=p.id WHERE ${s.where} ORDER BY p.created_at DESC`,...s.args)});}
  requireRole(user,'admin','staff');if(method==='POST'){const b=await input(req),f=await first(db,'SELECT * FROM fee_invoices WHERE id=?',b.invoice_id);if(!f)error('Invoice not found',404);if(!isMoney(b.amount_pence)||Number(b.amount_pence)<=0)error('Valid payment amount required');const paid=await first(db,'SELECT COALESCE(SUM(amount_pence),0) AS total FROM payments WHERE invoice_id=?',f.id);if(Number(b.amount_pence)>f.amount_pence-paid.total)error('Payment exceeds outstanding invoice balance');const pid=id();await run(db,'INSERT INTO payments(id,invoice_id,student_id,amount_pence,method,reference,recorded_by) VALUES(?,?,?,?,?,?,?)',pid,f.id,f.student_id,Number(b.amount_pence),short(b.method,30)||'manual',short(b.reference,120),user.id);await audit(db,user,'payment','invoice',f.id,`${b.amount_pence} pence`);
   await notifyLinkedGuardianInApp(db,f.student_id,'payment',pid,'Payment recorded',
    'A payment has been recorded for {student}. View the receipt in your secure fee account.','fees');
   let notification={notification_status:'not_sent'};
   try{notification=await financeEmailForInvoice(db,env,f.id,'receipt',user,Number(b.amount_pence));}
   catch(e){try{await audit(db,user,'fee_receipt_error','invoice',f.id,short(e.message,160));}catch{}}
   return json({ok:true,id:pid,...notification});}
 }
 if(path==='/api/announcements'){
  if(method==='GET'){let rows=await all(db,'SELECT a.*,u.name AS author FROM announcements a LEFT JOIN users u ON a.created_by=u.id ORDER BY a.created_at DESC LIMIT 100');return json({items:rows.filter(x=>x.audience==='all'||x.audience===user.role||user.role==='admin'||user.role==='staff')});}
  requireRole(user,'admin','staff');const b=await input(req);
  if(method==='POST'){if(!b.title||!b.body)error('Title and message required');if(!['all','parent','teacher','staff','admin'].includes(b.audience||'all'))error('Invalid audience');const aid=id();await run(db,'INSERT INTO announcements(id,title,body,audience,created_by) VALUES(?,?,?,?,?)',aid,short(b.title,150),short(b.body,2500),b.audience||'all',user.id);await audit(db,user,'publish','announcement',aid);return json({ok:true});}
  if(method==='DELETE'){requireRole(user,'admin','staff');await run(db,'DELETE FROM announcements WHERE id=?',b.id);return json({ok:true});}
 }

 // Threaded private portal conversations. Only actual participants can reply.
 // Recipient is derived from the root message for all replies, never trusted from the client.
 // One administrator-facing communication form for verified active guardians.
 // Uses the existing secure message inbox and neutral email alert, never
 // leaks private message content into outbound email.
 if(path==='/api/messages/broadcast'){
  requireRole(user,'admin');
  if(method!=='POST')error('Method not allowed',405);
  const b=await input(req);
  if(b.confirm!=='SEND_PARENT_MESSAGE')error('Confirm parent communication delivery',400);
  const subject=short(b.subject,160).trim(),body=short(b.body,3000).trim();
  if(!subject||!body||String(b.subject||'').length>160||String(b.body||'').length>3000)
   error('Subject and message are required (160 and 3000 character limits)',400);
  if(!['portal','email_portal'].includes(b.delivery))error('Choose a valid delivery method',400);
  const audience=short(b.audience,30);
  if(!['one_parent','active_parents'].includes(audience))error('Choose one parent or all active parents',400);
  const parents=audience==='active_parents'
   ?await all(db,"SELECT u.id,u.name,u.email FROM users u WHERE u.role='parent' AND u.active=1 AND EXISTS(SELECT 1 FROM students s WHERE s.parent_id=u.id AND s.status='active') ORDER BY u.name,u.id LIMIT 501")
   :await all(db,"SELECT u.id,u.name,u.email FROM users u WHERE u.id=? AND u.role='parent' AND u.active=1 AND EXISTS(SELECT 1 FROM students s WHERE s.parent_id=u.id AND s.status='active')",short(b.recipient_id,100));
  if(!parents.length)error('No active linked parent accounts match the selected audience',409);
  if(parents.length>100)error('More than 100 parents are eligible; contact support before mass sending',409);
  if(audience==='active_parents'&&Number(b.expected_recipients)!==parents.length)
   error('Parent list changed. Refresh the page and confirm the recipient count again.',409);
  // Create one individual private thread per parent; no unrelated family can
  // access another parent's message. Audit the group and each recipient.
  const issued=parents.map(p=>({parent:p,messageId:id()}));
  await db.batch([
   ...issued.map(x=>db.prepare('INSERT INTO messages(id,recipient_id,subject,body,student_id,created_by,thread_root_id) VALUES(?,?,?,?,?,?,NULL)')
    .bind(x.messageId,x.parent.id,subject,body,null,user.id)),
   db.prepare('INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
    .bind(id(),user.id,'send_parent_communication','messages','',
     JSON.stringify({audience,count:parents.length,subject}).slice(0,550))
  ]);
  for(const x of issued)
   await createInboxNotification(db,x.parent.id,null,'message',x.messageId,
    'New private message','A private message is waiting in your Madrasah At-Towfiq portal inbox.','communications');
  let email_sent=0,email_failed=0;
  if(b.delivery==='email_portal'){
   if(!env.RESEND_API_KEY||!env.EMAIL_FROM||env.EMAIL_FROM.includes('example.org')){
    email_failed=parents.length;
   }else{
    for(const x of issued){
     const emailHtml=parentCommunicationEmailHtml(subject,body);
     const emailSubject=subject.replace(/[\r\n]+/g,' ')+' | Madrasah At-Towfiq';
     const result=await mail(env,x.parent.email,emailSubject,emailHtml,{replyTo:env.ADMISSIONS_EMAIL});
     if(result.sent)email_sent++;else email_failed++;
     if(result.status===429){email_failed+=issued.length-email_sent-email_failed;break;}
     // Avoid provider bursts; parent inbox delivery already succeeded.
     if(issued.length>1)await new Promise(resolve=>setTimeout(resolve,550));
    }
   }
  }else if(b.delivery!=='portal'){
   error('Choose a valid delivery method',400);
  }
  return json({ok:true,created:parents.length,email_sent,email_failed,delivery:b.delivery},201);
 }
 // Delete an administrator-originated conversation only after explicit approval.
 // Portal messages are removed from both inboxes; delivered emails cannot be recalled.
 if(path==='/api/messages/delete'){
  requireRole(user,'admin');
  if(method!=='POST')error('Method not allowed',405);
  const b=await input(req);
  if(b.confirm!=='DELETE_SENT_CONVERSATION')error('Explicit confirmation is required to delete a message',400);
  const root=await first(db,
   'SELECT id,created_by,recipient_id FROM messages WHERE id=? AND thread_root_id IS NULL',
   short(b.id,100));
  if(!root)error('Message not found or already deleted',404);
  if(root.created_by!==user.id)error('Only messages sent by this administrator may be deleted',403);
  const replies=await all(db,'SELECT id FROM messages WHERE thread_root_id=?',root.id);
  const ids=[root.id,...replies.map(x=>x.id)];
  const notificationCleanup=db.prepare(
   'DELETE FROM portal_notifications WHERE kind=? AND source_id IN ('+ids.map(()=>'?').join(',')+')'
  ).bind('message',...ids);
  await db.batch([
   notificationCleanup,
   db.prepare('DELETE FROM messages WHERE thread_root_id=?').bind(root.id),
   db.prepare('DELETE FROM messages WHERE id=? AND created_by=?').bind(root.id,user.id),
   db.prepare('INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
    .bind(id(),user.id,'delete_parent_conversation','messages',root.id,
     JSON.stringify({recipient_id:root.recipient_id,deleted_messages:ids.length,deleted_at:iso()}))
  ]);
  return json({ok:true,deleted_messages:ids.length},200);
 }
 if(path==='/api/messages'){
  if(method==='GET'){
   const scope=user.role==='admin'||user.role==='staff'
    ?{where:'1=1',args:[]}
    :user.role==='parent'
     ?{where:"(m.recipient_id=? OR m.created_by=?) AND (m.student_id IS NULL OR EXISTS (SELECT 1 FROM students s WHERE s.id=m.student_id AND s.parent_id=?))",args:[user.id,user.id,user.id]}
     :{where:"(m.recipient_id=? OR m.created_by=?) AND (m.student_id IS NULL OR EXISTS (SELECT 1 FROM students s JOIN classes c ON c.id=s.class_id WHERE s.id=m.student_id AND c.teacher_id=?))",args:[user.id,user.id,user.id]};
   return json({items:await all(db,`SELECT m.*,COALESCE(m.thread_root_id,m.id) AS conversation_id,
     receiver.name AS recipient_name,sender.name AS sender_name
     FROM messages m LEFT JOIN users receiver ON receiver.id=m.recipient_id
     LEFT JOIN users sender ON sender.id=m.created_by
     WHERE ${scope.where} ORDER BY m.created_at DESC,m.id DESC LIMIT 500`,...scope.args)});
  }
  if(method==='PATCH'){
   const b=await input(req);if(!b.id)error('Message ID required');
   const message=await first(db,'SELECT recipient_id FROM messages WHERE id=?',short(b.id,100));
   if(!message)error('Message not found',404);
   if(message.recipient_id!==user.id)error('Only the recipient can mark this message read',403);
   await run(db,'UPDATE messages SET read_at=COALESCE(read_at,?) WHERE id=?',iso(),short(b.id,100));
   return json({ok:true});
  }
  if(method==='POST'){
   const b=await input(req);
   if(typeof b.body!=='string'||!b.body.trim()||b.body.length>3000)error('Write a message of up to 3000 characters');
   let target=null,subject='',linkedPupil=null,threadRoot=null;
   if(b.reply_to){
    const root=await first(db,'SELECT * FROM messages WHERE id=? AND thread_root_id IS NULL',short(b.reply_to,100));
    if(!root)error('Conversation not found',404);
    if(user.id!==root.created_by&&user.id!==root.recipient_id)
     error('Only a participant can reply to this conversation',403);
    if(root.student_id){
     // Guardian/class link changes must immediately revoke access to pupil messages.
     linkedPupil=await permittedStudent(db,user,root.student_id);
    }
    threadRoot=root.id;
    target=await first(db,'SELECT id,name,email,role,active FROM users WHERE id=?',
     user.id===root.created_by?root.recipient_id:root.created_by);
    if(!target?.active)error('The other participant is not an active account',409);
    subject=short(root.subject,160);
    if(b.recipient_id&&b.recipient_id!==target.id)error('The recipient cannot be changed during a reply',403);
   }else{
    requireRole(user,'admin','staff','teacher','parent');
    if(typeof b.subject!=='string'||!b.subject.trim()||b.subject.length>160)error('Subject required (up to 160 characters)');
    if(!b.recipient_id)error('Select a recipient');
    target=await first(db,'SELECT id,name,email,role,active FROM users WHERE id=?',short(b.recipient_id,100));
    if(!target?.active)error('Select an active recipient',404);
    if(target.id===user.id)error('Choose a different recipient');
    if(user.role==='teacher'){
     if(target.role!=='parent')error('Teachers can only message linked guardians',403);
     const linked=await first(db,'SELECT s.id FROM students s JOIN classes c ON c.id=s.class_id WHERE s.parent_id=? AND c.teacher_id=? LIMIT 1',target.id,user.id);
     if(!linked)error('Recipient is not a guardian in your assigned class',403);
    }
    if(user.role==='parent'){
     // Parent-initiated correspondence must be for their own active pupil
     // and addressed only to that pupil's currently assigned lead teacher.
     if(!b.student_id)error('Select your linked pupil before messaging a teacher');
     linkedPupil=await permittedStudent(db,user,short(b.student_id,100));
     if(linkedPupil.status!=='active')error('Messages require an actively enrolled pupil',403);
     const assignment=await first(db,'SELECT teacher_id FROM classes WHERE id=?',linkedPupil.class_id);
     if(target.role!=='teacher'||assignment?.teacher_id!==target.id)
      error('Parents can only contact their own child’s assigned teacher',403);
    }
    if(b.student_id){
     linkedPupil=await permittedStudent(db,user,short(b.student_id,100));
     if(target.role==='parent'&&linkedPupil.parent_id!==target.id)
      error('The selected pupil is not linked to this recipient',403);
    }
    subject=short(b.subject,160);
   }
   const mid=id();
   await run(db,'INSERT INTO messages(id,recipient_id,subject,body,student_id,created_by,thread_root_id) VALUES(?,?,?,?,?,?,?)',
    mid,target.id,subject,short(b.body,3000),linkedPupil?.id||null,user.id,threadRoot);
   try{await audit(db,user,threadRoot?'reply':'send','message',mid,threadRoot?'thread '+threadRoot:'private conversation');}catch{}
   await createInboxNotification(db,target.id,linkedPupil?.id||null,'message',mid,
    'New private message','A private message is waiting for you in the Communications Centre.','communications');
   let notification_status='not_sent';
   if(env.RESEND_API_KEY&&env.EMAIL_FROM&&!env.EMAIL_FROM.includes('example.org')){
    // Email is a generic inbox alert: no message text, learner name or confidential metadata.
    const emailHtml=`<div style="background:#f2f5fb;padding:28px 14px;font-family:Arial,sans-serif;color:#243b61">
      <div style="max-width:560px;margin:auto;background:#fff;padding:28px;border-radius:12px">
      <h2 style="color:#19345e">Madrasah At-Towfiq · Private message</h2>
      <p>Assalamu alaikum. A new private message${linkedPupil?' concerning <strong>'+escapeHtml([linkedPupil.first_name,linkedPupil.last_name].filter(Boolean).join(' '))+'</strong>':''} is waiting in your secure Madrasah At-Towfiq portal inbox.</p>
      <p>For your privacy, the message content is not included in this email.</p>
      <a href="https://portal.attowfiqmasjid.org/" style="background:#376ac5;color:white;padding:12px 16px;border-radius:8px;display:inline-block;text-decoration:none">Open secure portal</a>
      </div></div>`;
    try{const result=await mail(env,target.email,'New private portal message | Madrasah At-Towfiq',emailHtml,{replyTo:env.ADMISSIONS_EMAIL});
     notification_status=result.sent?'sent':'not_sent';}
    catch(err){try{await audit(db,user,'message_email_failed','message',mid,short(err.message,160));}catch{}}
   }
   return json({ok:true,id:mid,conversation_id:threadRoot||mid,notification_status});
  }
  error('Method not allowed',405);
 }
 if(path==='/api/events'){
  if(method==='GET')return json({items:await all(db,'SELECT * FROM events ORDER BY event_date ASC LIMIT 200')});requireRole(user,'admin','staff');const b=await input(req);
  if(method==='POST'){if(!b.title||!isDate(b.event_date))error('Event title and valid date required');const eid=id();await run(db,'INSERT INTO events(id,title,event_date,description,category) VALUES(?,?,?,?,?)',eid,short(b.title,150),b.event_date,short(b.description,1500),short(b.category,50)||'community');await audit(db,user,'create','event',eid);return json({ok:true});}
  if(method==='DELETE'){await run(db,'DELETE FROM events WHERE id=?',b.id);return json({ok:true});}
 }
 if(path==='/api/quizzes'){
  if(method==='GET'){const qs=await all(db,'SELECT id,question,options_json,category,created_at FROM quizzes ORDER BY created_at DESC LIMIT 100');const answered=await all(db,'SELECT quiz_id,answer_index,is_correct,points FROM quiz_attempts WHERE user_id=?',user.id);return json({items:qs.map(q=>({...q,options:JSON.parse(q.options_json)})),attempts:answered});}
  requireRole(user,'admin','staff','teacher');if(method==='POST'){const b=await input(req);if(!b.question||!Array.isArray(b.options)||b.options.length!==4||!Number.isInteger(Number(b.answer_index))||b.answer_index<0||b.answer_index>3)error('Question, four answers and correct option required');const qid=id();await run(db,'INSERT INTO quizzes(id,question,options_json,answer_index,category) VALUES(?,?,?,?,?)',qid,short(b.question,500),JSON.stringify(b.options.map(x=>short(x,250))),b.answer_index,short(b.category,60)||'Islamic Knowledge');await audit(db,user,'create','quiz',qid);return json({ok:true});}
 }
 if(path==='/api/quizzes/answer'&&method==='POST'){const b=await input(req),q=await first(db,'SELECT * FROM quizzes WHERE id=?',b.quiz_id);if(!q)error('Quiz not found',404);const chosen=Number(b.answer_index);if(!Number.isInteger(chosen)||chosen<0||chosen>3)error('Invalid answer');const correct=chosen===q.answer_index;await run(db,'INSERT INTO quiz_attempts(id,quiz_id,user_id,answer_index,is_correct,points) VALUES(?,?,?,?,?,?)',id(),q.id,user.id,chosen,correct?1:0,correct?10:0);return json({ok:true,correct,correct_index:q.answer_index,points:correct?10:0});}
 if(path==='/api/leaderboard'&&method==='GET')return json({items:await all(db,'SELECT u.name,COUNT(a.id) AS played,SUM(a.points) AS points FROM quiz_attempts a JOIN users u ON u.id=a.user_id GROUP BY a.user_id ORDER BY points DESC,played DESC LIMIT 30')});
 if(path==='/api/settings'){
  if(method==='GET')return json({items:await all(db,'SELECT * FROM school_settings ORDER BY key')});requireRole(user,'admin');const b=await input(req);if(method==='POST'){if(!['monthly_fee_pence','school_email','school_phone','school_address','academic_year','jumah_schedule','jumah_message','jumah_enabled','brand_note'].includes(b.key))error('Invalid setting');await run(db,'INSERT INTO school_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',b.key,short(b.value,1200));await audit(db,user,'setting','settings',b.key);return json({ok:true});}
 }

 if(path==='/api/compliance/consents'&&method==='GET'){
  requireRole(user,'admin','staff');
  const items=await all(db,`SELECT s.id AS student_id,s.student_no,s.first_name,s.last_name,c.name AS class_name,
   a.id AS admission_id,a.consent_first_aid,a.consent_photos,a.created_at AS declared_at
   FROM students s LEFT JOIN classes c ON c.id=s.class_id
   LEFT JOIN admissions a ON a.id=(SELECT id FROM admissions WHERE student_id=s.id AND status='accepted'
      ORDER BY created_at DESC LIMIT 1)
   WHERE s.status='active' ORDER BY s.last_name,s.first_name LIMIT 1500`);
  return json({items});
 }
 if(path==='/api/compliance/policies'){
  requireRole(user,'admin','staff');
  if(method==='GET')return json({items:await all(db,'SELECT p.*,u.name AS recorded_by_name FROM compliance_policies p LEFT JOIN users u ON u.id=p.created_by ORDER BY CASE WHEN p.status=\'current\' THEN 0 WHEN p.status=\'draft\' THEN 1 ELSE 2 END,p.review_due,p.title LIMIT 300')});
  requireRole(user,'admin');
  if(method!=='POST'&&method!=='PATCH')error('Method not allowed',405);
  const b=await input(req),existing=method==='PATCH'
   ?await first(db,'SELECT id FROM compliance_policies WHERE id=?',short(b.id,100)):null;
  if(method==='PATCH'&&!existing)error('Policy record not found',404);
  const title=short(b.title,160),category=short(b.category,32),status=short(b.status,16);
  if(!title)error('Policy title required');
  if(!['safeguarding','data_protection','health_safety','education','other'].includes(category))error('Invalid policy category');
  if(!['draft','current','retired'].includes(status))error('Invalid policy status');
  if(b.review_due&&!isDate(b.review_due))error('Choose a valid next review date');
  if(typeof b.notes!=='string'||b.notes.length>1200)error('Review notes cannot exceed 1200 characters');
  const recordId=existing?.id||id();
  if(existing){
   await run(db,'UPDATE compliance_policies SET title=?,category=?,version=?,owner=?,review_due=?,status=?,notes=?,updated_at=? WHERE id=?',
    title,category,short(b.version,32)||'1.0',short(b.owner,120),b.review_due||null,status,short(b.notes,1200),iso(),recordId);
  }else{
   await run(db,'INSERT INTO compliance_policies(id,title,category,version,owner,review_due,status,notes,created_by) VALUES(?,?,?,?,?,?,?,?,?)',
    recordId,title,category,short(b.version,32)||'1.0',short(b.owner,120),b.review_due||null,status,short(b.notes,1200),user.id);
  }
  await audit(db,user,existing?'update':'create','compliance_policy',recordId,status);
  return json({ok:true,id:recordId});
 }
 if(path==='/api/compliance/concerns'){
  requireRole(user,'admin','staff');
  if(method==='GET'){
   const rows=user.role==='admin'
    ?await all(db,`SELECT c.*,u.name AS reported_by_name FROM compliance_concerns c LEFT JOIN users u ON u.id=c.reported_by ORDER BY c.created_at DESC LIMIT 300`)
    :await all(db,`SELECT c.*,u.name AS reported_by_name FROM compliance_concerns c LEFT JOIN users u ON u.id=c.reported_by WHERE c.reported_by=? ORDER BY c.created_at DESC LIMIT 100`,user.id);
   return json({items:rows});
  }
  if(method!=='POST'&&method!=='PATCH')error('Method not allowed',405);
  const b=await input(req),existing=method==='PATCH'
   ?await first(db,'SELECT * FROM compliance_concerns WHERE id=?',short(b.id,100)):null;
  if(method==='PATCH'){requireRole(user,'admin');if(!existing)error('Concern record not found',404);}
  const kind=existing?.kind||short(b.kind,40),title=existing?.title||short(b.title,180),occurred=existing?.occurred_on||short(b.occurred_on,10);
  if(!['privacy_request','possible_breach','access_review','operational'].includes(kind))error('Choose a concern category');
  if(!title||!isDate(occurred))error('Concern title and valid occurrence date required');
  if(typeof b.description!=='string'||b.description.length>2000
   ||typeof b.action_taken!=='string'||b.action_taken.length>2000)error('Description or action notes exceed 2000 characters');
  const status=method==='POST'?'open':short(b.status,20);
  if(!['open','in_review','closed'].includes(status))error('Invalid concern status');
  const recordId=existing?.id||id();
  if(existing){
   await run(db,'UPDATE compliance_concerns SET description=?,action_taken=?,status=?,updated_at=? WHERE id=?',
    short(b.description,2000),short(b.action_taken,2000),status,iso(),recordId);
  }else{
   await run(db,'INSERT INTO compliance_concerns(id,kind,title,occurred_on,description,action_taken,status,reported_by) VALUES(?,?,?,?,?,?,?,?)',
    recordId,kind,title,occurred,short(b.description,2000),short(b.action_taken,2000),'open',user.id);
  }
  await audit(db,user,existing?'update':'create','compliance_concern',recordId,kind+' '+status);
  return json({ok:true,id:recordId});
 }

 // Administrator-only DBS register. A DBS certificate has no statutory expiry date:
 // review_due is a school-defined renewal/recheck date, not a certificate expiry.
 if(path==='/api/compliance/dbs'){
  requireRole(user,'admin');
  if(method==='GET'){
   const rows=await all(db,`SELECT u.id AS staff_id,u.name AS staff_name,u.role,u.active,
     d.id AS check_id,d.check_level,d.issued_on,d.review_due,d.reference_last4,d.checked_on,
     d.document_uploaded_at,d.document_purge_after,d.document_received_at,d.updated_at
     FROM users u LEFT JOIN staff_dbs_checks d ON d.user_id=u.id
     WHERE u.role IN ('admin','staff','teacher') AND u.active=1
     ORDER BY u.role,u.name LIMIT 500`);
   const items=rows.map(x=>x.review_due?{...x,...dbsNotice(x.review_due)}:{...x,alert:'not_recorded',days_remaining:null});
   const warnings=items.filter(x=>['overdue','due_soon'].includes(x.alert));
   return json({items,warnings:warnings.length,overdue:items.filter(x=>x.alert==='overdue').length,window_days:60,storage_ready:!!env.DBS_FILES});
  }
  error('DBS metadata must be submitted through the certificate verification form',405);
 }
 // Create or revise a DBS check and upload its evidence as one protected operation.
 // A new check (or a previously unverified/legacy entry) cannot be saved without
 // a real certificate file being securely retained by the private R2 bucket.
 if(path==='/api/compliance/dbs/submit'&&method==='POST'){
  requireRole(user,'admin');
  if(Number(req.headers.get('content-length')||0)>DBS_MAX_FILE_BYTES+12000)
   error('DBS form exceeds permitted 3 MB file size',413);
  const type=String(req.headers.get('content-type')||'');
  if(!type.toLowerCase().startsWith('multipart/form-data;'))error('Submit a form with a DBS certificate file',415);
  const form=await req.formData();
  const staffId=short(form.get('staff_id'),100);
  const staff=await first(db,"SELECT id FROM users WHERE id=? AND active=1 AND role IN ('admin','staff','teacher')",staffId);
  if(!staff)error('Select an active staff account',404);
  const previous=await first(db,'SELECT * FROM staff_dbs_checks WHERE user_id=?',staff.id);
  const level=short(form.get('check_level'),30);
  const issued=short(form.get('issued_on'),10);
  const due=short(form.get('review_due'),10);
  const refSuffix=short(form.get('reference_last4'),4).toUpperCase();
  const checked=short(form.get('checked_on'),10);
  if(!['basic','standard','enhanced','enhanced_barred'].includes(level))error('Select a DBS check level');
  if(!isDbsDate(issued)||!isDbsDate(due)||issued>due||issued>schoolLocalDate())
   error('Choose a valid issue date and a later school recheck date');
  if(!/^[A-Z0-9]{0,4}$/.test(refSuffix))error('Reference suffix must contain at most four letters or digits');
  if(checked&&(!isDbsDate(checked)||checked>schoolLocalDate()))
   error('Choose a valid historical verification date');

  const upload=form.get('certificate');
  const hasUpload=upload instanceof Blob&&upload.size>0;
  const mustUpload=!previous||!previous.document_received_at||issued!==previous.issued_on;
  if(mustUpload&&!hasUpload)
   error('Upload the actual DBS certificate to save this check. Existing dates without an uploaded certificate are incomplete.');
  if(hasUpload&&!env.DBS_FILES)
   error('Private DBS storage is unavailable. The DBS check has NOT been saved. Verify the DBS_FILES R2 Worker binding.',503);
  if(mustUpload&&!env.DBS_FILES)
   error('Private DBS storage is unavailable. The DBS check has NOT been saved.',503);
  if(hasUpload&&form.get('retention_authorized')!=='YES')
   error('Confirm authorised temporary retention of the uploaded certificate',403);

  let fileData=null,mime=null,newKey=null;
  if(hasUpload){
   if(upload.size<8||upload.size>DBS_MAX_FILE_BYTES)
    error('Choose a PDF, PNG or JPEG certificate no larger than 3 MB');
   fileData=new Uint8Array(await upload.arrayBuffer());
   const pdf=fileData[0]===37&&fileData[1]===80&&fileData[2]===68&&fileData[3]===70&&fileData[4]===45;
   const png=fileData[0]===137&&fileData[1]===80&&fileData[2]===78&&fileData[3]===71&&fileData[4]===13&&fileData[5]===10;
   const jpg=fileData[0]===255&&fileData[1]===216&&fileData[2]===255;
   mime=pdf?'application/pdf':png?'image/png':jpg?'image/jpeg':null;
   if(!mime)error('Only a valid PDF, PNG or JPEG document can be uploaded',415);
   newKey='private/dbs/'+id();
  }

  const at=iso(),purgeAt=hasUpload?new Date(Date.now()+DBS_RETENTION_DAYS*86400000).toISOString():null;
  if(newKey)await env.DBS_FILES.put(newKey,fileData,{httpMetadata:{contentType:mime}});
  const checkId=previous?.id||id();
  try{
   if(previous){
    if(hasUpload){
     await run(db,`UPDATE staff_dbs_checks SET check_level=?,issued_on=?,review_due=?,reference_last4=?,checked_on=?,
      document_key=?,document_mime=?,document_uploaded_at=?,document_purge_after=?,document_received_at=?,updated_by=?,updated_at=? WHERE id=?`,
      level,issued,due,refSuffix,checked||null,newKey,mime,at,purgeAt,at,user.id,at,checkId);
    }else{
     await run(db,`UPDATE staff_dbs_checks SET check_level=?,issued_on=?,review_due=?,reference_last4=?,checked_on=?,updated_by=?,updated_at=? WHERE id=?`,
      level,issued,due,refSuffix,checked||null,user.id,at,checkId);
    }
   }else{
    await run(db,`INSERT INTO staff_dbs_checks(id,user_id,check_level,issued_on,review_due,reference_last4,checked_on,
      document_key,document_mime,document_uploaded_at,document_purge_after,document_received_at,updated_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      checkId,staff.id,level,issued,due,refSuffix,checked||null,newKey,mime,at,purgeAt,at,user.id);
   }
  }catch(err){
   if(newKey)try{await env.DBS_FILES.delete(newKey);}catch(e){console.error('DBS upload rollback cleanup failed',e);}
   throw err;
  }
  if(newKey&&previous?.document_key&&previous.document_key!==newKey){
   try{await env.DBS_FILES.delete(previous.document_key);}
   catch(e){console.error('Old private DBS copy could not be deleted; R2 lifecycle still applies',e);}
  }
  try{await audit(db,user,previous?'update':'create','staff_dbs_check',staff.id,
    hasUpload?'DBS review and certificate received':'DBS recheck date updated');}catch(e){console.error('DBS audit write failed',e);}
  return json({ok:true,id:checkId,certificate_received:hasUpload,
   document_purge_after:purgeAt||previous?.document_purge_after||null});
 }
 if(path==='/api/compliance/dbs/file'){
  requireRole(user,'admin');
  const sid=short(u.searchParams.get('staff_id'),100);
  const record=await first(db,'SELECT * FROM staff_dbs_checks WHERE user_id=?',sid);
  if(!record)error('Register a DBS review first',404);
  if(method==='GET'){
   if(!record.document_key)error('No DBS certificate copy is retained',404);
   if(record.document_purge_after && record.document_purge_after<=iso()){
    if(env.DBS_FILES)await env.DBS_FILES.delete(record.document_key);
    await run(db,'UPDATE staff_dbs_checks SET document_key=NULL,document_mime=NULL,document_uploaded_at=NULL,document_purge_after=NULL WHERE id=?',record.id);
    error('Retention period ended; the certificate copy was removed',410);
   }
   if(!env.DBS_FILES)error('Private DBS document storage is not configured',503);
   const file=await env.DBS_FILES.get(record.document_key);
   if(!file)error('Document not available',404);
   await audit(db,user,'view_file','staff_dbs_check',sid,'Private certificate download');
   return new Response(file.body,{headers:{
    'Content-Type':record.document_mime||'application/octet-stream',
    'Content-Disposition':`attachment; filename="dbs-certificate.${record.document_mime==='application/pdf'?'pdf':record.document_mime==='image/png'?'png':'jpg'}"`,
    'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"sandbox",'Referrer-Policy':'no-referrer'
   }});
  }
  if(method==='DELETE'){
   if(!record.document_key)error('No certificate copy is retained',404);
   if(!env.DBS_FILES)error('Private DBS document storage is not configured',503);
   await env.DBS_FILES.delete(record.document_key);
   await run(db,'UPDATE staff_dbs_checks SET document_key=NULL,document_mime=NULL,document_uploaded_at=NULL,document_purge_after=NULL WHERE id=?',record.id);
   await audit(db,user,'delete_file','staff_dbs_check',sid,'Retained certificate copy securely removed');
   return json({ok:true});
  }
  if(method!=='POST')error('Method not allowed',405);
  if(!env.DBS_FILES)error('Private DBS storage not configured. Set up a private Cloudflare R2 bucket before uploading.',503);
  if(record.document_key)error('Remove the existing certificate copy before uploading another',409);
  if(Number(req.headers.get('content-length')||0)>DBS_MAX_FILE_BYTES+10000)error('Certificate file exceeds 3 MB',413);
  if(!String(req.headers.get('content-type')||'').includes('multipart/form-data'))error('A multipart file upload is required');
  const form=await req.formData();
  if(form.get('retention_authorized')!=='YES')error('Confirm that temporary retention is authorised under the school’s DBS handling policy',403);
  const file=form.get('certificate');
  if(!(file instanceof Blob)||file.size<8||file.size>DBS_MAX_FILE_BYTES)error('Choose a PDF, PNG or JPEG certificate under 3 MB');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const pdf=bytes[0]===37&&bytes[1]===80&&bytes[2]===68&&bytes[3]===70&&bytes[4]===45;
  const png=bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71&&bytes[4]===13&&bytes[5]===10;
  const jpg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  const mime=pdf?'application/pdf':png?'image/png':jpg?'image/jpeg':null;
  if(!mime)error('Only real PDF, PNG or JPEG files are accepted',415);
  const key='private/dbs/'+id();
  await env.DBS_FILES.put(key,bytes,{httpMetadata:{contentType:mime}});
  const purgeAt=new Date(Date.now()+DBS_RETENTION_DAYS*86400000).toISOString();
  try{
   await run(db,'UPDATE staff_dbs_checks SET document_key=?,document_mime=?,document_uploaded_at=?,document_purge_after=?,document_received_at=?,updated_by=?,updated_at=? WHERE id=?',
    key,mime,iso(),purgeAt,iso(),user.id,iso(),record.id);
  }catch(err){await env.DBS_FILES.delete(key);throw err;}
  await audit(db,user,'upload_file','staff_dbs_check',sid,'Restricted certificate copy; automatic purge scheduled');
  return json({ok:true,document_purge_after:purgeAt});
 }

 if(path==='/api/email-log'&&method==='GET'){requireRole(user,'admin');return json({items:await all(db,'SELECT * FROM email_log ORDER BY created_at DESC LIMIT 100')});}
 if(path==='/api/audit'&&method==='GET'){requireRole(user,'admin');return json({items:await all(db,'SELECT a.*,u.name AS actor FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 150')});}
 if(path==='/api/automation/preview'&&method==='GET'){
  requireRole(user,'admin');const x=await first(db,"SELECT value FROM school_settings WHERE key='jumah_message'");const en=await first(db,"SELECT value FROM school_settings WHERE key='jumah_enabled'");const recipients=await first(db,"SELECT COUNT(*) AS n FROM users WHERE active=1 AND role IN ('parent','teacher','staff')");return json({enabled:en?.value==='true',recipient_count:recipients.n,subject:'Jumu’ah reminder — Madrasah At-Towfiq',body:x?.value||'Assalamu alaikum. Jumu’ah Mubarak. May Allah bless our families, teachers and students. Please remember the etiquettes of Jumu’ah and join us for prayer.'});
 }
 if(path==='/api/automation/send'&&method==='POST'){
  requireRole(user,'admin');if(!env.RESEND_API_KEY||!env.EMAIL_FROM||env.EMAIL_FROM.includes('example.org'))error('Configure a verified Resend sender and RESEND_API_KEY first');const b=await input(req);if(b.confirm!=='SEND_JUMAH')error('Confirmation required');const msg=await first(db,"SELECT value FROM school_settings WHERE key='jumah_message'");const recipients=await all(db,"SELECT email FROM users WHERE active=1 AND role IN ('parent','teacher','staff')");let sent=0;for(const r of recipients){const z=await mail(env,r.email,'Jumu’ah reminder — Madrasah At-Towfiq',`<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto"><h2>Madrasah At-Towfiq</h2><p>${escapeHtml(msg?.value||'Assalamu alaikum. Jumu’ah Mubarak. May Allah bless our community.')}</p><p>Masjid At-Towfiq, Bolton</p></div>`);if(z.sent)sent++;}await audit(db,user,'send','jumah','',`${sent} emails`);return json({ok:true,sent,total:recipients.length});
 }
 if(path==='/api/stats'&&method==='GET'){
  const s=studentScope(user);const rows=await all(db,`SELECT s.id FROM students s WHERE ${s.where}`,...s.args);const ids=rows.map(x=>x.id);
  const stats={students:ids.length,classes:(await all(db,'SELECT id FROM classes')).length,people:[],today_attendance:0,homework_pending:0,behaviour_points:0,balance_pence:0};
  if(ids.length){const clause=ids.map(()=>'?').join(',');const [att,home,beh,fees]=await Promise.all([first(db,`SELECT COUNT(*) AS n FROM attendance WHERE student_id IN (${clause}) AND date=? AND status='present'`,...ids,nowDate()),first(db,`SELECT COUNT(*) AS n FROM homework WHERE student_id IN (${clause}) AND status='incomplete'`,...ids),first(db,`SELECT COALESCE(SUM(points),0) AS n FROM behaviour WHERE student_id IN (${clause})`,...ids),first(db,`SELECT COALESCE(SUM(f.amount_pence),0) AS n FROM fee_invoices f WHERE f.student_id IN (${clause})`,...ids)]);const paid=await first(db,`SELECT COALESCE(SUM(amount_pence),0) AS n FROM payments WHERE student_id IN (${clause})`,...ids);Object.assign(stats,{today_attendance:att.n,homework_pending:home.n,behaviour_points:beh.n,balance_pence:fees.n-paid.n});}
  const a=await all(db,'SELECT id,title,created_at FROM announcements ORDER BY created_at DESC LIMIT 4');const upcoming=await all(db,'SELECT * FROM events WHERE event_date>=? ORDER BY event_date LIMIT 4',nowDate());return json({stats,announcements:a,upcoming});
 }
 // Draft progress reports are staff-only; parents see published reports for
 // their currently linked children. A dual-role user in Family view is a parent.
 if(path==='/api/progress-reports'){
  if(method==='GET'){
   const scope=studentScope(user);
   const visible=user.role==='parent'?" AND r.status='published'":'';
   const items=await all(db,`SELECT r.id,r.student_id,r.period,r.hifdh,r.murajaa,r.qaaidah,r.islamic_studies,
    r.summary,r.next_steps,r.status,r.published_at,r.created_at,r.updated_at,
    s.first_name,s.last_name,s.student_no,c.name AS class_name,u.name AS author_name
    FROM pupil_progress_reports r JOIN students s ON s.id=r.student_id
    LEFT JOIN classes c ON c.id=s.class_id
    LEFT JOIN users u ON u.id=r.author_id
    WHERE ${scope.where}${visible} ORDER BY r.period DESC,r.updated_at DESC LIMIT 500`,...scope.args);
   return json({items});
  }
  requireRole(user,'admin','staff','teacher');
  if(method!=='POST'&&method!=='PATCH')error('Method not allowed',405);
  const b=await input(req);
  const existing=method==='PATCH'
   ?await first(db,'SELECT * FROM pupil_progress_reports WHERE id=?',short(b.id,100))
   :null;
  if(method==='PATCH'&&!existing)error('Progress report not found',404);
  if(method==='POST'&&b.id)error('Create a new report without an existing report ID');
  const studentId=existing?.student_id||short(b.student_id,100);
  if(existing&&b.student_id&&b.student_id!==studentId)error('Cannot change the pupil on an existing report');
  const pupil=await permittedStudent(db,user,studentId);
  if(pupil.status!=='active')error('Progress reports can only be created or edited for active pupils');
  const period=existing?.period||short(b.period,7);
  if(!/^(19|20)\d{2}-(0[1-9]|1[0-2])$/.test(period))error('Choose a valid report month');
  if(existing&&b.period&&b.period!==period)error('Cannot change a report period after creation');
  const grades=['','developing','progressing','secure','excellent'];
  const fields=['hifdh','murajaa','qaaidah','islamic_studies'];
  const ratings=fields.map(field=>short(b[field],32));
  if(ratings.some(v=>!grades.includes(v)))error('Choose a valid subject progress level');
  if(typeof b.summary!=='string'||b.summary.length>1200||typeof b.next_steps!=='string'||b.next_steps.length>800)
   error('Report comments exceed the permitted length');
  const summary=short(b.summary,1200),nextSteps=short(b.next_steps,800);
  if(!['draft','published'].includes(b.status))error('Choose Draft or Publish');
  if(b.status==='published'&&(summary.length<10||!ratings.some(Boolean)))
   error('To publish, include a meaningful summary and at least one subject assessment');
  const publishedAt=b.status==='published'
   ?existing?.status==='published'&&existing.published_at||iso():null;
  let reportId=existing?.id;
  if(!existing){
   const duplicate=await first(db,'SELECT id FROM pupil_progress_reports WHERE student_id=? AND period=?',studentId,period);
   if(duplicate)error('A progress report already exists for this pupil and month. Edit the existing report.',409);
   reportId=id();
   await run(db,`INSERT INTO pupil_progress_reports
     (id,student_id,period,hifdh,murajaa,qaaidah,islamic_studies,summary,next_steps,status,author_id,published_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
     reportId,studentId,period,...ratings,summary,nextSteps,b.status,user.id,publishedAt);
  }else{
   await run(db,`UPDATE pupil_progress_reports
    SET hifdh=?,murajaa=?,qaaidah=?,islamic_studies=?,summary=?,next_steps=?,
     status=?,published_at=?,updated_at=?
    WHERE id=? AND student_id=?`,
    ...ratings,summary,nextSteps,b.status,publishedAt,iso(),reportId,studentId);
  }
  try{await audit(db,user,existing?'update':'create','progress_report',reportId,
    period+' '+b.status+(existing?.status!==b.status?' (visibility change)':''));}catch{}
  if(b.status==='published'&&existing?.status!=='published')
   await notifyLinkedGuardianInApp(db,studentId,'progress',reportId,'New progress report',
    'A new monthly progress report is available for {student}. Please sign in to read it.','progress');
  return json({ok:true,id:reportId,status:b.status,published:b.status==='published'});
 }
 // Reward stickers are private to scoped learners and require no external service.
 if(path==='/api/stickers/templates'){
  if(!['admin','staff','teacher','parent'].includes(user.role))error('Access not permitted',403);
  if(method==='GET')return json({items:await all(db,'SELECT * FROM reward_sticker_templates WHERE active=1 OR ?=1 ORDER BY category,title',user.role==='admin'?1:0)});
  requireRole(user,'admin');
  if(method!=='POST'&&method!=='PATCH')error('Method not allowed',405);
  const b=await input(req);
  const title=short(b.title,64).trim(),message=short(b.message,100).trim();
  const categories=['Achievement','Qur’an','Qaaidah','Islamic Studies','Homework','Attendance','Character','Effort'];
  const colours=['navy','gold','purple','green','red','sky','yellow','mint','pink','orange','blue'];
  const icons=['🏆','📖','📚','🌟','⭐','✅','📈','🤝','❤️','🌙','✨','💎','🥇','✏️','🎓','💐','🕌'];
  if(title.length<3||!categories.includes(b.category)||!colours.includes(b.colour)||!icons.includes(b.icon))
   error('Choose a valid sticker title, category, colour and icon',400);
  if(method==='POST'){
   const newId=id();
   await db.batch([
    db.prepare('INSERT INTO reward_sticker_templates(id,title,category,icon,colour,message,active) VALUES(?,?,?,?,?,?,1)')
     .bind(newId,title,b.category,b.icon,b.colour,message),
    db.prepare('INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
     .bind(id(),user.id,'create_sticker_template','reward_sticker_template',newId,title)
   ]);
   return json({ok:true,id:newId},201);
  }
  const tid=short(b.id,100);
  const old=await first(db,'SELECT id FROM reward_sticker_templates WHERE id=?',tid);
  if(!old)error('Sticker template not found',404);
  const active=b.active===false?0:1;
  await db.batch([
   db.prepare('UPDATE reward_sticker_templates SET title=?,category=?,icon=?,colour=?,message=?,active=? WHERE id=?')
    .bind(title,b.category,b.icon,b.colour,message,active,tid),
   db.prepare('INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
    .bind(id(),user.id,'edit_sticker_template','reward_sticker_template',tid,title+(active?'':' (disabled)'))
  ]);
  return json({ok:true});
 }
 if(path==='/api/stickers/awards'){
  if(!['admin','staff','teacher','parent'].includes(user.role))error('Access not permitted',403);
  if(method==='GET'){
   const scope=studentScope(user);
   const visible=user.role==='parent'?' AND a.visible_to_parent=1 AND a.revoked_at IS NULL':'';
   const rows=await all(db,'SELECT a.id,a.student_id,a.template_id,a.note,a.awarded_at,a.visible_to_parent,a.revoked_at,a.revoke_reason, s.first_name,s.last_name,s.student_no,t.title,t.category,t.icon,t.colour,t.message,u.name AS teacher_name FROM reward_sticker_awards a JOIN students s ON s.id=a.student_id JOIN reward_sticker_templates t ON t.id=a.template_id LEFT JOIN users u ON u.id=a.awarded_by WHERE '+scope.where+visible+' ORDER BY a.awarded_at DESC,a.id DESC LIMIT 500',...scope.args);
   return json({items:rows});
  }
  requireRole(user,'admin','staff','teacher');
  if(method==='POST'){
   const b=await input(req);
   const ids=Array.isArray(b.student_ids)?b.student_ids.map(x=>short(x,100)):[];
   if(!ids.length||ids.length>60||new Set(ids).size!==ids.length||ids.some(x=>!x))
    error('Choose between 1 and 60 distinct pupils',400);
   const template=await first(db,'SELECT id,title,active FROM reward_sticker_templates WHERE id=?',short(b.template_id,100));
   if(!template||!template.active)error('Choose an available sticker',400);
   const note=short(b.note,180).trim(),visible=b.visible_to_parent===false?0:1;
   const awards=[];
   for(const sid of ids){
    const pupil=await permittedStudent(db,user,sid);
    if(pupil.status!=='active')error('Only enrolled active pupils may receive stickers',409);
    awards.push({id:id(),sid});
   }
   const ops=awards.map(a=>db.prepare(
    'INSERT INTO reward_sticker_awards(id,student_id,template_id,awarded_by,note,visible_to_parent) VALUES(?,?,?,?,?,?)')
    .bind(a.id,a.sid,template.id,user.id,note,visible));
   ops.push(db.prepare('INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
    .bind(id(),user.id,'award_stickers','reward_sticker_awards','',
     JSON.stringify({template_id:template.id,student_ids:ids,visible_to_parent:!!visible})));
   await db.batch(ops);
   return json({ok:true,awarded:awards.length},201);
  }
  if(method==='PATCH'){
   requireRole(user,'admin');
   const b=await input(req),awardId=short(b.id,100),reason=short(b.reason,220).trim();
   if(reason.length<8)error('Enter a short reason for revoking the sticker',400);
   const award=await first(db,'SELECT id,revoked_at,student_id FROM reward_sticker_awards WHERE id=?',awardId);
   if(!award)error('Sticker award not found',404);
   if(award.revoked_at)error('This sticker was already revoked',409);
   await db.batch([
    db.prepare('UPDATE reward_sticker_awards SET revoked_at=?,revoked_by=?,revoke_reason=? WHERE id=? AND revoked_at IS NULL')
     .bind(iso(),user.id,reason,awardId),
    db.prepare('INSERT INTO audit_log(id,actor_id,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
     .bind(id(),user.id,'revoke_sticker','reward_sticker_awards',awardId,reason)
   ]);
   return json({ok:true});
  }
  error('Method not allowed',405);
 }
 if(path==='/api/reports'&&method==='GET'){
  requireRole(user,'admin','staff','teacher');const s=studentScope(user);const summary=await all(db,`SELECT s.id,s.student_no,s.first_name,s.last_name,c.name AS class_name,(SELECT COUNT(*) FROM attendance a WHERE a.student_id=s.id AND a.status='present') AS present,(SELECT COUNT(*) FROM attendance a WHERE a.student_id=s.id) AS attendance_total,(SELECT COUNT(*) FROM homework h WHERE h.student_id=s.id AND h.status='complete') AS homework_complete,(SELECT COUNT(*) FROM homework h WHERE h.student_id=s.id) AS homework_total,(SELECT COALESCE(SUM(b.points),0) FROM behaviour b WHERE b.student_id=s.id) AS behaviour_points FROM students s LEFT JOIN classes c ON c.id=s.class_id WHERE ${s.where} ORDER BY c.name,s.first_name`,...s.args);return json({items:summary});
 }
 if(path==='/api/demo-seed'&&method==='POST')error('New pupils must be enrolled through Admissions',403);
 error('Endpoint not found',404);
}
export default {
 async scheduled(event,env,ctx){
  ctx.waitUntil(purgeOldDbsDocuments(env).catch(err=>console.error('DBS retention purge failed',err)));
  ctx.waitUntil(purgeExpiredInAppNotifications(env).catch(err=>console.error('Notification retention cleanup failed',err)));
  ctx.waitUntil((async()=>{
   try{await dispatchLegacyMigrationNotices(env,30);}
   catch(err){console.error('Legacy notices dispatch failed',err);}
   try{await dispatchLegacyParentOnboarding(env,10);}
   catch(err){console.error('Legacy parent onboarding dispatch failed',err);}
   try{await dispatchFamilyInvoiceEmails(env,6);}
   catch(err){console.error('Family invoice email dispatch failed',err);}
  })());
  if(event.cron!=='0 8 * * 5')return;
  ctx.waitUntil((async()=>{if(!env.DB||!env.RESEND_API_KEY||!env.EMAIL_FROM||env.EMAIL_FROM.includes('example.org'))return;const v=await first(env.DB,"SELECT value FROM school_settings WHERE key='jumah_enabled'");if(v?.value!=='true')return;const m=await first(env.DB,"SELECT value FROM school_settings WHERE key='jumah_message'");const people=await all(env.DB,"SELECT email FROM users WHERE active=1 AND role IN ('parent','teacher','staff')");for(const p of people){await mail(env,p.email,'Jumu’ah reminder — Madrasah At-Towfiq',`<div style="font-family:Arial,sans-serif"><h2>Madrasah At-Towfiq</h2><p>${escapeHtml(m?.value||'Assalamu alaikum. Jumu’ah Mubarak.')}</p></div>`);}})());
 },
 async fetch(req,env,ctx){
  const url=new URL(req.url);
  if(!url.pathname.startsWith('/api/'))return env.ASSETS.fetch(req);
  const isPublicAdmission=url.pathname==='/api/public/admissions';
  const isPublicMasjidContact=url.pathname==='/api/public/masjid-enquiries';
  const origin=isPublicMasjidContact?publicMasjidContactOrigin(req):isPublicAdmission?publicAdmissionOrigin(req):'';
  if((isPublicAdmission||isPublicMasjidContact)&&req.method==='OPTIONS')
   return origin?new Response(null,{status:204,headers:{...publicAdmissionCors(origin),'X-Robots-Tag':'noindex'}}):new Response(null,{status:403,headers:{'X-Robots-Tag':'noindex'}});
  try{
   const result=await handle(req,env,ctx);
   if(origin)for(const [k,v] of Object.entries(publicAdmissionCors(origin)))result.headers.set(k,v);
   result.headers.set('X-Robots-Tag','noindex, nofollow');
   return result;
  }catch(err){
   const code=err.status||(/UNIQUE constraint failed/i.test(err.message)?409:500);
   if(code>=500)console.error(err);
   const result=json({error:code>=500?'Unexpected server error':err.message},code);
   if(origin)for(const [k,v] of Object.entries(publicAdmissionCors(origin)))result.headers.set(k,v);
   result.headers.set('X-Robots-Tag','noindex, nofollow');
   return result;
  }

 }
};