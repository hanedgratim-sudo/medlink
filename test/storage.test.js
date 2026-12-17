const test=require('node:test'),assert=require('node:assert');
const {createStorage}=require('../lib/storage'),S=require('../lib/security');
const fake=()=>{const m=new Map();return{m,put:async(b,k,body)=>{m.set(b+'/'+k,Buffer.from(body))},get:async(b,k)=>{if(!m.has(b+'/'+k))throw new Error('NoSuchKey');return m.get(b+'/'+k)},del:async(b,k)=>{m.delete(b+'/'+k)}}};
const PID='123e4567-e89b-12d3-a456-426614174000';
test('db mode keeps the bytes in the row and never touches the bucket',async()=>{
 const f=fake(),st=createStorage({storageMode:'db',bucket:null},f),r=await st.save(PID,Buffer.from('img'),'image/png');
 assert.equal(r.file_data.toString(),'img');assert.equal(r.storage_key,null);assert.equal(f.m.size,0)});
test('bucket mode stores an object and keeps only its key, which holds no personal data',async()=>{
 const f=fake(),st=createStorage({storageMode:'bucket',bucket:'b'},f),r=await st.save(PID,Buffer.from('img'),'image/png');
 assert.equal(r.file_data,null);assert.match(r.storage_key,/^imaging\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);assert.equal(f.m.size,1)});
test('reading works for legacy rows and bucket rows in either mode',async()=>{
 const f=fake(),b=createStorage({storageMode:'bucket',bucket:'b'},f),d=createStorage({storageMode:'db',bucket:'b'},f);
 const s=await b.save(PID,Buffer.from('X'),'image/png');
 assert.equal((await b.load({storage_key:s.storage_key})).toString(),'X');
 assert.equal((await d.load({storage_key:s.storage_key})).toString(),'X');          // switched back to db: bucket images still readable
 assert.equal((await b.load({storage_key:null,file_data:Buffer.from('old')})).toString(),'old')});  // legacy row in bucket mode
test('remove deletes the object, and a missing object raises an error',async()=>{
 const f=fake(),st=createStorage({storageMode:'bucket',bucket:'b'},f),s=await st.save(PID,Buffer.from('X'),'image/png');
 await st.remove(s.storage_key);assert.equal(f.m.size,0);await assert.rejects(()=>st.load({storage_key:s.storage_key}))});
test('startup check writes and removes a probe object',async()=>{
 const f=fake(),st=createStorage({storageMode:'bucket',bucket:'b'},f);await st.check();assert.equal(f.m.size,0)});
test('bucket access without a configured bucket fails clearly',async()=>{
 await assert.rejects(()=>createStorage({storageMode:'db',bucket:null},fake()).load({storage_key:'k'}),/not configured/)});
test('configuration: db is the default, bucket mode needs its settings',()=>{
 const base={DATABASE_URL:'x',NODE_ENV:'test'};
 assert.equal(S.loadConfig(base).storageMode,'db');
 assert.throws(()=>S.loadConfig({...base,STORAGE_MODE:'bucket'}),/STORAGE_BUCKET/);
 assert.throws(()=>S.loadConfig({...base,STORAGE_MODE:'other'}),/STORAGE_MODE/);
 const ok=S.loadConfig({...base,STORAGE_MODE:'bucket',STORAGE_BUCKET:'b',AWS_ENDPOINT_URL_S3:'https://e',AWS_ACCESS_KEY_ID:'a',AWS_SECRET_ACCESS_KEY:'s'});
 assert.equal(ok.storageMode,'bucket');assert.equal(ok.bucket,'b')});
