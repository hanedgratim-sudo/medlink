// Database setup: versioned migrations (replace hand-run SQL) and idempotent bootstrap data.
const fs=require('fs'),path=require('path'),bcrypt=require('bcryptjs'),crypto=require('crypto');
const {passwordOk}=require('./lib/security');
async function migrate(db){
 const c=await db.connect();
 try{await c.query('SELECT pg_advisory_lock(7000)');            // only one instance migrates at a time
  await c.query('CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now())');
  const dir=path.join(__dirname,'migrations');
  for(const f of fs.readdirSync(dir).filter(x=>x.endsWith('.sql')).sort()){
   if((await c.query('SELECT 1 FROM schema_migrations WHERE version=$1',[f])).rowCount)continue;
   try{await c.query('BEGIN');await c.query(fs.readFileSync(path.join(dir,f),'utf8'));
    await c.query('INSERT INTO schema_migrations(version) VALUES($1)',[f]);await c.query('COMMIT');console.log(JSON.stringify({event:'migration_applied',file:f}))}
   catch(e){await c.query('ROLLBACK');throw e}}}
 finally{await c.query('SELECT pg_advisory_unlock(7000)').catch(()=>{});c.release()}}
const CENTERS=[['zliten','Zliten Hospital','Zliten','#0b7285'],['tripoli','Tripoli Medical Center','Tripoli','#c2255c'],['misurata','Misurata Hospital','Misurata','#2b8a3e'],['zawia','Zawia Hospital','Zawia','#e8590c']];
const PERMS={doctor:['patient.search','imaging.upload','record.read','diagnosis.write','prescription.write','lab.request','note.write','visit.close'],
 nurse:['patient.search','record.read','vitals.write','note.write'],
 receptionist:['patient.register','patient.search','visit.manage'],admin:['user.manage','audit.read']};
// Bootstrap runs under a database lock so several instances starting together cannot create duplicate users.
async function bootstrap(db,env=process.env){
 const lk=await db.connect();
 try{await lk.query('SELECT pg_advisory_lock(7002)');await bootstrapInner(db,env)}
 finally{await lk.query('SELECT pg_advisory_unlock(7002)').catch(()=>{});lk.release()}}
async function bootstrapInner(db,env){
 for(const c of CENTERS)await db.query('INSERT INTO medical_centers(slug,name,city,theme_color) VALUES($1,$2,$3,$4) ON CONFLICT(slug) DO NOTHING',c);
 for(const r in PERMS){const{rows:[ro]}=await db.query('INSERT INTO roles(name) VALUES($1) ON CONFLICT(name) DO UPDATE SET name=EXCLUDED.name RETURNING id',[r]);
  for(const p of PERMS[r]){const{rows:[pe]}=await db.query('INSERT INTO permissions(code) VALUES($1) ON CONFLICT(code) DO UPDATE SET code=EXCLUDED.code RETURNING id',[p]);
   await db.query('INSERT INTO role_permissions VALUES($1,$2) ON CONFLICT DO NOTHING',[ro.id,pe.id])}}
 if(!(await db.query('SELECT 1 FROM users LIMIT 1')).rowCount){                 // first start only: demo accounts
  const pw=env.SEED_PASSWORD||crypto.randomBytes(9).toString('base64url')+'7a';
  if(!passwordOk(pw))throw new Error('SEED_PASSWORD is too weak (min 10 characters, letters and digits)');
  const h=await bcrypt.hash(pw,10);
  const{rows:cs}=await db.query('SELECT id,slug FROM medical_centers ORDER BY id');
  for(const c of cs)for(const r of Object.keys(PERMS)){const cl=r==='doctor'||r==='nurse';
   await db.query('INSERT INTO users(full_name,username,password_hash,role_id,center_id,license_number,license_status,license_expiry) VALUES($1,$2,$3,(SELECT id FROM roles WHERE name=$4),$5,$6,$7,$8)',
    [`${r} ${c.slug}`,`${r}_${c.slug}`,h,r,c.id,cl?`DEMO-${r}-${c.id}`:null,cl?'verified':'n/a',cl?new Date(Date.now()+730*864e5):null])}
  console.log(JSON.stringify({event:'demo_users_created',note:env.SEED_PASSWORD?'password taken from SEED_PASSWORD':'generated password: '+pw}))}
 if(env.RESET_PASSWORDS_TO){                                                    // one-time reset of all existing accounts; remove the variable afterwards
  if(!passwordOk(env.RESET_PASSWORDS_TO))throw new Error('RESET_PASSWORDS_TO is too weak');
  await db.query('UPDATE users SET password_hash=$1',[await bcrypt.hash(env.RESET_PASSWORDS_TO,10)]);
  console.log(JSON.stringify({event:'all_passwords_reset',warning:'remove RESET_PASSWORDS_TO from the environment now'}))}}
module.exports={migrate,bootstrap};
