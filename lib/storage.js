// Storage for medical images. WRITING follows STORAGE_MODE ('db' = bytes in the database row, 'bucket' = object in S3-compatible storage).
// READING works for both kinds of rows in either mode, so switching never makes old images unreadable.
const crypto=require('crypto');
function makeS3Client(){                                          // loaded only when the bucket is actually used
 const {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand}=require('@aws-sdk/client-s3');
 const c=new S3Client({region:process.env.AWS_REGION||'us-east-1',endpoint:process.env.AWS_ENDPOINT_URL_S3,
  forcePathStyle:process.env.S3_FORCE_PATH_STYLE!=='0',                       // Neon Storage requires path-style addressing (set S3_FORCE_PATH_STYLE=0 to turn off)
  requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED'});   // newer SDK versions add checksums that some S3-compatible services reject
 return{put:(Bucket,Key,Body,ContentType)=>c.send(new PutObjectCommand({Bucket,Key,Body,ContentType})),
  get:async(Bucket,Key)=>Buffer.from(await (await c.send(new GetObjectCommand({Bucket,Key}))).Body.transformToByteArray()),
  del:(Bucket,Key)=>c.send(new DeleteObjectCommand({Bucket,Key}))}}
function createStorage(cfg,s3=null){
 let client=s3;
 const need=()=>{if(!cfg.bucket)throw new Error('Object storage is not configured (STORAGE_BUCKET is missing)');return client||(client=makeS3Client())};
 return{mode:cfg.storageMode,
  // Called BEFORE the database row is written. Returns the two values to store in the row.
  async save(patientId,buffer,type){
   if(cfg.storageMode!=='bucket')return{file_data:buffer,storage_key:null};
   const key=`imaging/${patientId}/${crypto.randomUUID()}`;       // key holds the internal patient id and a random id, never a name
   await need().put(cfg.bucket,key,buffer,type);return{file_data:null,storage_key:key}},
  async load(row){return row.storage_key?need().get(cfg.bucket,row.storage_key):row.file_data},
  async remove(key){return need().del(cfg.bucket,key)},
  async check(){const k=`healthcheck/startup-${crypto.randomUUID()}`,c=need();await c.put(cfg.bucket,k,Buffer.from('ok'),'text/plain');await c.del(cfg.bucket,k)}}}
module.exports={createStorage};
