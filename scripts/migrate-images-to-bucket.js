// OPTIONAL one-time script: copy images that are stored in the database into the bucket.
// Dry run by default. --apply uploads and verifies by reading back. --clear also empties the database copy after verification.
// Needs Node, the project's libraries, and the same environment variables as the server (DATABASE_URL and the bucket settings).
const {Pool}=require('pg'),{loadConfig}=require('../lib/security'),{createStorage}=require('../lib/storage');
(async()=>{const apply=process.argv.includes('--apply'),clear=process.argv.includes('--clear');
 const cfg=loadConfig({...process.env,NODE_ENV:'test',STORAGE_MODE:'bucket'});
 const db=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.DB_SSL==='off'?false:{rejectUnauthorized:!cfg.dbInsecure}});
 const st=createStorage(cfg);
 const{rows}=await db.query('SELECT id,patient_id,mime_type,file_data FROM imaging_records WHERE file_data IS NOT NULL AND storage_key IS NULL ORDER BY id');
 console.log(rows.length+' image(s) to move'+(apply?'':' (dry run: add --apply to do it)'));
 for(const r of rows){if(!apply)continue;
  const s=await st.save(r.patient_id,r.file_data,r.mime_type),back=await st.load({storage_key:s.storage_key});
  if(!back.equals(r.file_data)){await st.remove(s.storage_key);console.error('verification failed for #'+r.id+', left unchanged');continue}
  await db.query('UPDATE imaging_records SET storage_key=$2'+(clear?', file_data=NULL':'')+' WHERE id=$1',[r.id,s.storage_key]);console.log('moved #'+r.id)}
 await db.end()})().catch(e=>{console.error(e.message);process.exit(1)});
