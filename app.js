const express=require('express'),os=require('os'),path=require('path'),crypto=require('crypto'),bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken');
const S=require('./lib/security'),{createStorage}=require('./lib/storage');
module.exports=function createApp(db,cfg){
 const app=express(),storage=createStorage(cfg),stats={started:Date.now(),requests:0,errors5xx:0,denied403:0,loginFailures:0};
 app.locals.storage=storage;app.set('trust proxy',1);app.disable('x-powered-by');
 const loginL=S.makeLimiter({windowMs:15*60e3,max:8}),searchL=S.makeLimiter({windowMs:5*60e3,max:40}),apiL=S.makeLimiter({windowMs:60e3,max:400});
 const w=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);          // async errors reach the error handler

 // ---- 1. Security headers, request id, structured JSON access log (one line per request) ----
 app.use((req,res,next)=>{const t0=Date.now();req.id=crypto.randomUUID();
  res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','X-Request-Id':req.id,'X-Served-By':os.hostname(),
   'Strict-Transport-Security':'max-age=31536000; includeSubDomains','Permissions-Policy':'camera=(), microphone=(), geolocation=()',
   'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"});
  res.on('finish',()=>{stats.requests++;if(res.statusCode>=500)stats.errors5xx++;if(res.statusCode===403)stats.denied403++;
   if(req.path!=='/healthz')console.log(JSON.stringify({t:new Date().toISOString(),id:req.id,method:req.method,route:req.route?req.route.path:req.path,status:res.statusCode,ms:Date.now()-t0,user:req.user&&req.user.id,ip:req.ip}))});next()});

 // ---- 2. Health endpoints (used by Render, Docker and uptime monitors) ----
 app.get('/healthz',(q,r)=>r.json({ok:true}));                                          // liveness: the process is running
 const ready=async(q,r)=>{const t=Date.now();try{await db.query('SELECT 1');r.set('Access-Control-Allow-Origin','*').json({ok:true,instance:os.hostname(),storage:cfg.storageMode,db_ms:Date.now()-t})}catch{r.status(503).set('Access-Control-Allow-Origin','*').json({ok:false})}};
 app.get('/readyz',ready);app.get('/api/ping',ready);                                    // readiness: the database answers

 app.use(express.json({limit:'5mb'}));
 app.use(express.static(path.join(__dirname,'public')));
 app.use('/api',(req,res,next)=>{if(!apiL.allowed(req.ip))return res.status(429).json({error:'Too many requests, slow down'});apiL.hit(req.ip);next()});

 // ---- 3. Audit log with a tamper-evident hash chain ----
 async function log(u,patient,permission,decision,reason,emergency,req){
  const c=await db.connect();
  try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(7001)');
   const{rows:[l]}=await c.query('SELECT row_hash FROM audit_logs ORDER BY id DESC LIMIT 1');const prev=(l&&l.row_hash)||'GENESIS';
   const r={user_id:u.id||null,center_id:u.center||null,patient_id:patient||null,permission,decision,reason:reason||null,emergency:!!emergency,at:new Date().toISOString()};
   await c.query('INSERT INTO audit_logs(user_id,center_id,patient_id,action,permission,decision,reason,emergency,ip,at,prev_hash,row_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
    [r.user_id,r.center_id,r.patient_id,req.method+' '+(req.route?req.route.path:req.path),permission,decision,r.reason,r.emergency,req.ip,r.at,prev,S.auditHash(prev,r)]);
   await c.query('COMMIT')}
  catch(e){await c.query('ROLLBACK').catch(()=>{});console.error(JSON.stringify({event:'audit_write_failed',msg:e.message}))}finally{c.release()}}

 // ---- 4. Authentication ----
 const DUMMY=bcrypt.hashSync('not-a-real-password',10);
 app.post('/api/auth/login',w(async(req,res)=>{const username=String(req.body.username||'').slice(0,60),key=req.ip+'|'+username.toLowerCase();
  if(!loginL.allowed(key))return res.status(429).json({error:'Too many failed attempts. Try again in 15 minutes.'});
  const{rows:[u]}=await db.query('SELECT u.*,r.name role FROM users u JOIN roles r ON r.id=u.role_id WHERE username=$1 AND active',[username]);
  const ok=await bcrypt.compare(String(req.body.password||''),u?u.password_hash:DUMMY);          // same work whether or not the user exists
  if(!u||!ok){loginL.hit(key);stats.loginFailures++;await log({id:u&&u.id,center:u&&u.center_id},null,'auth.login','DENY','bad credentials for '+username,false,req);return res.status(401).json({error:'Invalid credentials'})}
  loginL.reset(key);await log({id:u.id,center:u.center_id},null,'auth.login','ALLOW','login',false,req);
  res.json({token:jwt.sign({id:u.id,role:u.role,center:u.center_id,name:u.full_name},cfg.jwtSecret,{expiresIn:'4h'}),role:u.role,name:u.full_name,center:u.center_id})}));
 const auth=(req,res,next)=>{try{req.user=jwt.verify((req.headers.authorization||'').slice(7),cfg.jwtSecret);next()}catch{res.status(401).json({error:'Login required'})}};
 app.post('/api/auth/change-password',auth,w(async(req,res)=>{const{rows:[u]}=await db.query('SELECT username,password_hash FROM users WHERE id=$1',[req.user.id]);
  if(!await bcrypt.compare(String(req.body.old_password||''),u.password_hash))return res.status(403).json({error:'Current password is wrong'});
  if(!S.passwordOk(req.body.new_password,u.username))return res.status(400).json({error:'New password needs at least 10 characters with letters and digits, and must not be a common password or contain your username'});
  await db.query('UPDATE users SET password_hash=$2 WHERE id=$1',[req.user.id,await bcrypt.hash(req.body.new_password,10)]);
  await log(req.user,null,'auth.change_password','ALLOW','password changed',false,req);res.json({ok:true})}));

 // ---- 5. Authorization: RBAC + licensed-professional check + ABAC (treatment relationship / break-glass) ----
 const can=async(u,perm)=>(await db.query('SELECT 1 FROM role_permissions rp JOIN roles r ON r.id=rp.role_id JOIN permissions p ON p.id=rp.permission_id WHERE r.name=$1 AND p.code=$2',[u.role,perm])).rowCount>0;
 async function guard(req,res,perm,pid,{emergency}={}){const u=req.user;
  const deny=async(why,msg)=>{await log(u,pid,perm,'DENY',why,false,req);res.status(403).json({error:msg});return false};
  const{rows:[a]}=await db.query('SELECT active,license_status,(license_expiry>=CURRENT_DATE) AS lic_ok FROM users WHERE id=$1',[u.id]);   // checked on every request: suspension is instant
  if(!a||!a.active||(['doctor','nurse'].includes(u.role)&&(a.license_status!=='verified'||!a.lic_ok)))return deny('license not valid or account disabled','Access refused: your account is disabled, or your professional license is not verified or has expired. Contact the administrator.');
  if(!await can(u,perm))return deny('role lacks permission','Role not permitted');
  if(!pid)return true;
  if((await db.query("SELECT 1 FROM patient_visits WHERE patient_id=$1 AND center_id=$2 AND status='open' AND created_at>now()-make_interval(hours=>$5::int) AND (doctor_id=$3 OR $4<>'doctor')",[pid,u.center,u.id,u.role,cfg.visitTtlHours])).rowCount){
   await log(u,pid,perm,'ALLOW','treatment relationship',false,req);return true}
  if(S.emergencyOk(emergency)){await log(u,pid,perm,'ALLOW',emergency.trim(),true,req);return true}       // break-glass: allowed, flagged, reviewed later
  return deny('no treatment relationship','No treatment relationship. For a genuine emergency, enter a justification (at least 20 characters, 3 words). It is logged and reviewed by a privacy officer.')}
 const bad=(res,m)=>res.status(400).json({error:m});
 const needUuid=(req,res)=>S.isUuid(req.params.id)?true:(bad(res,'Invalid patient id'),false);

 app.get('/api/centers',w(async(q,r)=>r.json((await db.query('SELECT id,slug,name,city,theme_color FROM medical_centers ORDER BY id')).rows)));
 app.get('/api/centers/:slug',w(async(q,r)=>r.json((await db.query('SELECT id,slug,name,city,theme_color FROM medical_centers WHERE slug=$1',[String(q.params.slug).slice(0,30)])).rows[0]||{})));

 // ---- 6. Reception ----
 app.post('/api/patients',auth,w(async(req,res)=>{if(!await guard(req,res,'patient.register'))return;const b=req.body;
  if(!/^\d{10,14}$/.test(b.national_id||''))return bad(res,'National ID must be 10 to 14 digits');if(!(b.full_name||'').trim())return bad(res,'Full name is required');
  try{const{rows:[p]}=await db.query('INSERT INTO patients(national_id,full_name,birth_date,gender,phone,registered_at_center) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[b.national_id,b.full_name.trim().slice(0,120),b.birth_date||null,b.gender||null,(b.phone||'').slice(0,20)||null,req.user.center]);
   await log(req.user,p.id,'patient.register','ALLOW','registered',false,req);res.json(p)}
  catch(e){res.status(409).json({error:'National ID already registered in the central system: search for the patient instead'})}}));
 app.get('/api/patients/search',auth,w(async(req,res)=>{if(!await guard(req,res,'patient.search'))return;
  if(!searchL.allowed(req.user.id))return res.status(429).json({error:'Too many searches. This limit prevents browsing of patient identities.'});searchL.hit(req.user.id);
  const q=String(req.query.q||'').trim();if(!/^[A-Za-z0-9-]{6,20}$/.test(q))return bad(res,'Enter a full national ID or patient code');
  const{rows}=await db.query('SELECT id,patient_code,national_id,full_name,birth_date,gender FROM patients WHERE national_id=$1 OR patient_code=$1',[q]);
  await log(req.user,rows[0]&&rows[0].id,'patient.search','ALLOW','search '+(rows.length?'found':'no match'),false,req);res.json(rows)}));
 app.get('/api/doctors',auth,w(async(q,r)=>r.json((await db.query("SELECT u.id,u.full_name FROM users u JOIN roles ro ON ro.id=u.role_id WHERE ro.name='doctor' AND u.center_id=$1 AND u.active AND u.license_status='verified'",[q.user.center])).rows)));
 app.post('/api/visits',auth,w(async(req,res)=>{if(!await guard(req,res,'visit.manage'))return;const b=req.body;
  if(!S.isUuid(b.patient_id))return bad(res,'Invalid patient');
  const d=await db.query("SELECT 1 FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=$1 AND r.name='doctor' AND u.center_id=$2 AND u.active",[+b.doctor_id||0,req.user.center]);
  if(!d.rowCount)return bad(res,'Choose a doctor from this hospital: a visit must be assigned to a doctor');
  const{rows:[v]}=await db.query("INSERT INTO patient_visits(patient_id,center_id,doctor_id,reason,status) VALUES($1,$2,$3,$4,'open') RETURNING *",[b.patient_id,req.user.center,+b.doctor_id,String(b.reason||'').slice(0,200)]);
  await log(req.user,b.patient_id,'visit.manage','ALLOW','visit #'+v.id+' opened',false,req);res.json(v)}));
 app.post('/api/visits/:vid/close',auth,w(async(req,res)=>{const perm=req.user.role==='doctor'?'visit.close':'visit.manage';if(!await guard(req,res,perm))return;
  const{rows:[v]}=await db.query("UPDATE patient_visits SET status='closed' WHERE id=$1 AND center_id=$2 AND status='open' AND (doctor_id=$3 OR $4<>'doctor') RETURNING patient_id",[+req.params.vid||0,req.user.center,req.user.id,req.user.role]);
  if(!v)return bad(res,'No open visit of yours with that number');await log(req.user,v.patient_id,perm,'ALLOW','visit #'+req.params.vid+' closed',false,req);res.json({ok:true})}));

 // ---- 7. Clinical record (all hospitals share the same rows) ----
 app.get('/api/patients/:id/record',auth,w(async(req,res)=>{if(!needUuid(req,res))return;const id=req.params.id;
  if(!await guard(req,res,'record.read',id,{emergency:req.query.emergency_reason}))return;
  const q=t=>db.query(`SELECT t.*,c.name center_name FROM ${t} t LEFT JOIN medical_centers c ON c.id=(SELECT center_id FROM patient_visits v WHERE v.id=t.visit_id) WHERE t.patient_id=$1 ORDER BY t.created_at DESC LIMIT 100`,[id]);
  const[p,v,d,rx,lr,im,n,vs,lq]=await Promise.all([db.query('SELECT * FROM patients WHERE id=$1',[id]),
   db.query('SELECT v.*,c.name center_name FROM patient_visits v JOIN medical_centers c ON c.id=v.center_id WHERE patient_id=$1 ORDER BY created_at DESC LIMIT 100',[id]),q('diagnoses'),q('prescriptions'),
   db.query('SELECT r.*,q.test_name,c.name center_name FROM lab_results r JOIN lab_requests q ON q.id=r.request_id LEFT JOIN medical_centers c ON c.id=r.performed_at_center WHERE r.patient_id=$1 ORDER BY r.created_at DESC LIMIT 100',[id]),
   db.query('SELECT t.id,t.visit_id,t.patient_id,t.modality,t.file_url,t.file_name,t.mime_type,t.report,t.created_at,c.name center_name FROM imaging_records t LEFT JOIN medical_centers c ON c.id=t.performed_at_center WHERE t.patient_id=$1 ORDER BY t.created_at DESC LIMIT 100',[id]),
   q('medical_notes'),q('vital_signs'),q('lab_requests')]);
  res.json({patient:p.rows[0],visits:v.rows,lab_requests:lq.rows,diagnoses:d.rows,prescriptions:rx.rows,lab_results:lr.rows,imaging:im.rows,notes:n.rows,vitals:vs.rows})}));
 const visitOk=async(req,res,pid,vid)=>{const ok=Number.isInteger(+vid)&&(await db.query("SELECT 1 FROM patient_visits WHERE id=$1 AND patient_id=$2 AND center_id=$3 AND status='open' AND created_at>now()-make_interval(hours=>$4::int) AND (doctor_id=$5 OR $6<>'doctor')",[+vid,pid,req.user.center,cfg.visitTtlHours,req.user.id,req.user.role])).rowCount>0;
  if(!ok)bad(res,'You need an open visit of your own at this hospital (visits expire after '+cfg.visitTtlHours+' hours)');return ok};
 app.post('/api/patients/:id/save-all',auth,w(async(req,res)=>{if(!needUuid(req,res))return;const pid=req.params.id,b=req.body,u=req.user;
  const parts=[['diagnoses','diagnosis.write','doctor_id',b.diagnosis,['icd_code','description'],'description'],['prescriptions','prescription.write','doctor_id',b.prescription,['drug','dose','duration'],'drug'],
   ['lab_requests','lab.request','doctor_id',b.lab_request,['test_name'],'test_name'],['medical_notes','note.write','author_id',b.note,['body'],'body'],['vital_signs','vitals.write','nurse_id',b.vitals,['bp','pulse','temp','spo2'],'bp']].filter(p=>p[3]&&p[3][p[5]]);
  if(!parts.length)return bad(res,'Nothing to save: fill in at least one section.');
  for(const p of parts)if(!await guard(req,res,p[1],pid))return;if(!await visitOk(req,res,pid,b.visit_id))return;
  const cl=await db.connect();
  try{await cl.query('BEGIN');for(const[t,,who,data,cols] of parts){const f=['visit_id','patient_id',who,...cols];
    await cl.query(`INSERT INTO ${t}(${f}) VALUES(${f.map((_,i)=>'$'+(i+1))})`,[b.visit_id,pid,u.id,...cols.map(c=>data[c]===''||data[c]==null?null:String(data[c]).slice(0,2000))])}
   await cl.query('COMMIT');res.json({saved:parts.map(p=>p[0])})}
  catch(e){await cl.query('ROLLBACK').catch(()=>{});console.error(JSON.stringify({event:'save_failed',id:req.id,msg:e.message}));res.status(400).json({error:'Could not save: please check the values entered (for example numbers in pulse and SpO2).'})}finally{cl.release()}}));
 app.post('/api/patients/:id/start-visit',auth,w(async(req,res)=>{if(!needUuid(req,res))return;
  if(req.user.role!=='doctor')return res.status(403).json({error:'Only doctors can start a visit'});
  if(!await guard(req,res,'record.read',req.params.id,{emergency:req.body.emergency_reason}))return;
  res.json((await db.query("INSERT INTO patient_visits(patient_id,center_id,doctor_id,reason,status) VALUES($1,$2,$3,$4,'open') RETURNING *",[req.params.id,req.user.center,req.user.id,String(req.body.reason||'Doctor-started visit').slice(0,200)])).rows[0])}));

 // ---- 8. Medical images (validated by real bytes, served only through the guarded API) ----
 app.post('/api/patients/:id/imaging',auth,w(async(req,res)=>{if(!needUuid(req,res))return;const pid=req.params.id,b=req.body;
  if(!await guard(req,res,'imaging.upload',pid))return;if(!await visitOk(req,res,pid,b.visit_id))return;
  const buf=Buffer.from(String(b.data_base64||''),'base64'),type=S.imageType(buf);
  if(!type)return bad(res,'The file is not a valid PNG, JPG or WEBP image');if(buf.length>3*1024*1024)return bad(res,'Image must be smaller than 3 MB');
  let stored;try{stored=await storage.save(pid,buf,type)}catch(e){console.error(JSON.stringify({event:'storage_put_failed',id:req.id,msg:e.message}));return res.status(502).json({error:'The image store is temporarily unavailable. Nothing was saved.'})}
  try{const{rows:[r]}=await db.query('INSERT INTO imaging_records(visit_id,patient_id,modality,file_name,mime_type,file_data,storage_key,report,performed_at_center) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',
   [b.visit_id,pid,String(b.modality||'Other').slice(0,30),String(b.file_name||'image').slice(0,120),type,stored.file_data,stored.storage_key,String(b.report||'').slice(0,2000)||null,req.user.center]);res.json({id:r.id})}
  catch(e){if(stored.storage_key)await storage.remove(stored.storage_key).catch(()=>{});throw e}}));       // no orphan object if the database write fails
 app.get('/api/imaging/:iid/file',auth,w(async(req,res)=>{if(!/^\d+$/.test(req.params.iid))return res.status(404).json({error:'Image not found'});
  const{rows:[r]}=await db.query('SELECT patient_id,mime_type,file_data,storage_key FROM imaging_records WHERE id=$1 AND (file_data IS NOT NULL OR storage_key IS NOT NULL)',[req.params.iid]);
  if(!r)return res.status(404).json({error:'Image not found'});
  if(!await guard(req,res,'record.read',r.patient_id,{emergency:req.query.emergency_reason}))return;
  let buf;try{buf=await storage.load(r)}catch(e){console.error(JSON.stringify({event:'storage_get_failed',id:req.id,msg:e.message}));return res.status(502).json({error:'The image store is temporarily unavailable. Try again shortly.'})}
  res.set({'Content-Type':r.mime_type,'Cache-Control':'private, no-store'}).send(buf)}));

 // ---- 9. Administration: staff, licenses, emergency review, audit, health ----
 app.get('/api/admin/users',auth,w(async(req,res)=>{if(!await guard(req,res,'user.manage'))return;
  res.json((await db.query('SELECT u.id,u.full_name,u.username,u.active,r.name role,c.name center,u.license_number,u.license_status,u.license_expiry,u.specialty FROM users u JOIN roles r ON r.id=u.role_id JOIN medical_centers c ON c.id=u.center_id ORDER BY c.id,r.name,u.id')).rows)}));
 app.post('/api/admin/users',auth,w(async(req,res)=>{if(!await guard(req,res,'user.manage'))return;const b=req.body,cl=['doctor','nurse'].includes(b.role);
  if(!['doctor','nurse','receptionist','admin'].includes(b.role))return bad(res,'Unknown role');
  if(!(b.full_name||'').trim()||!/^[a-z0-9_.]{3,40}$/.test(b.username||''))return bad(res,'Full name and a username (3-40 letters, digits, _ or .) are required');
  if(!S.passwordOk(b.password,b.username))return bad(res,'Password needs at least 10 characters with letters and digits, and must not be a common password');
  if(cl&&!(b.license_number||'').trim())return bad(res,'Doctors and nurses need a medical license number');
  try{const{rows:[n]}=await db.query('INSERT INTO users(full_name,username,password_hash,role_id,center_id,license_number,license_status,specialty) VALUES($1,$2,$3,(SELECT id FROM roles WHERE name=$4),$5,$6,$7,$8) RETURNING id',
    [b.full_name.trim(),b.username,await bcrypt.hash(b.password,10),b.role,+b.center_id,cl?b.license_number.trim():null,cl?'pending':'n/a',b.specialty||null]);
   await log(req.user,null,'user.manage','ALLOW','created account #'+n.id+' ('+b.role+')',false,req);res.json({id:n.id})}
  catch(e){res.status(409).json({error:'That username already exists, or the hospital is invalid'})}}));
 app.post('/api/admin/users/:uid/license',auth,w(async(req,res)=>{if(!await guard(req,res,'user.manage'))return;const uid=+req.params.uid||0,a=req.body.action;
  if(a==='verify'){if(!/^\d{4}-\d{2}-\d{2}$/.test(req.body.expiry||''))return bad(res,'Enter the license expiry date as YYYY-MM-DD');
   await db.query("UPDATE users SET license_status='verified',license_expiry=$2,verified_by=$3,verified_at=now() WHERE id=$1 AND role_id IN(SELECT id FROM roles WHERE name IN('doctor','nurse'))",[uid,req.body.expiry,req.user.id])}
  else if(a==='suspend')await db.query("UPDATE users SET license_status='suspended' WHERE id=$1",[uid]);else return bad(res,'Unknown action');
  await log(req.user,null,'user.manage','ALLOW',a+' license of user #'+uid,false,req);res.json({ok:true})}));
 app.post('/api/admin/users/:uid/active',auth,w(async(req,res)=>{if(!await guard(req,res,'user.manage'))return;
  if(+req.params.uid===req.user.id)return bad(res,'You cannot disable your own account');
  await db.query('UPDATE users SET active=$2 WHERE id=$1',[+req.params.uid||0,!!req.body.active]);
  await log(req.user,null,'user.manage','ALLOW',(req.body.active?'enabled':'disabled')+' user #'+req.params.uid,false,req);res.json({ok:true})}));
 app.get('/api/admin/flagged',auth,w(async(req,res)=>{if(!await guard(req,res,'audit.read'))return;
  res.json((await db.query('SELECT a.id,a.at,u.username,c.name hospital,p.full_name patient,a.reason,r.outcome,r.note FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id LEFT JOIN medical_centers c ON c.id=a.center_id LEFT JOIN patients p ON p.id=a.patient_id LEFT JOIN emergency_reviews r ON r.audit_id=a.id WHERE a.emergency ORDER BY a.at DESC LIMIT 100')).rows)}));
 app.post('/api/admin/flagged/:aid/review',auth,w(async(req,res)=>{if(!await guard(req,res,'audit.read'))return;
  if(!['justified','not_justified'].includes(req.body.outcome))return bad(res,'Choose an outcome');
  await db.query('INSERT INTO emergency_reviews(audit_id,reviewer_id,outcome,note) VALUES($1,$2,$3,$4) ON CONFLICT(audit_id) DO UPDATE SET reviewer_id=$2,outcome=$3,note=$4,reviewed_at=now()',[+req.params.aid||0,req.user.id,req.body.outcome,String(req.body.note||'').slice(0,500)||null]);res.json({ok:true})}));
 app.get('/api/audit',auth,w(async(req,res)=>{if(!await guard(req,res,'audit.read'))return;
  res.json((await db.query('SELECT a.id,a.at,a.permission,a.decision,a.reason,a.emergency,u.username FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200')).rows)}));
 app.get('/api/admin/audit-verify',auth,w(async(req,res)=>{if(!await guard(req,res,'audit.read'))return;
  res.json(S.verifyChain((await db.query('SELECT id,user_id,center_id,patient_id,permission,decision,reason,emergency,at,prev_hash,row_hash FROM audit_logs ORDER BY id')).rows))}));
 app.get('/api/admin/metrics',auth,w(async(req,res)=>{if(!await guard(req,res,'audit.read'))return;const t=Date.now();
  const[a,p]=await Promise.all([db.query('SELECT count(*)::int n FROM audit_logs'),db.query('SELECT count(*)::int n FROM audit_logs a LEFT JOIN emergency_reviews r ON r.audit_id=a.id WHERE a.emergency AND r.audit_id IS NULL')]);
  res.json({uptime_s:Math.round((Date.now()-stats.started)/1000),requests:stats.requests,errors_5xx:stats.errors5xx,denied_403:stats.denied403,login_failures:stats.loginFailures,
   db_ms:Date.now()-t,audit_rows:a.rows[0].n,emergency_unreviewed:p.rows[0].n,pool:{total:db.totalCount,idle:db.idleCount,waiting:db.waitingCount}})}));

 app.get('/h/:slug',(q,r)=>r.sendFile(path.join(__dirname,'public','index.html')));
 // ---- 10. Error handling: no crash, no stack traces to the client, a reference id for the logs ----
 app.use((req,res)=>res.status(404).json({error:'Not found'}));
 app.use((err,req,res,next)=>{const code=err.status&&err.status<500?err.status:500;if(code===500)console.error(JSON.stringify({event:'unhandled_error',id:req.id,msg:err.message}));
  res.status(code).json({error:code===500?'Internal error':'Bad request',ref:req.id})});
 return app};
