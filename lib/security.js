// Pure helper functions (no database, no web server) so they can be unit-tested.
const crypto=require('crypto');
function loadConfig(env){const e=[],mode=env.STORAGE_MODE||'db';
 if(!env.DATABASE_URL)e.push('DATABASE_URL is required');
 if(env.NODE_ENV!=='test'&&(!env.JWT_SECRET||env.JWT_SECRET.length<32))e.push('JWT_SECRET must be set and at least 32 characters');
 if(!['db','bucket'].includes(mode))e.push('STORAGE_MODE must be db or bucket');
 if(mode==='bucket'){if(!env.STORAGE_BUCKET)e.push('STORAGE_BUCKET is required when STORAGE_MODE=bucket');if(!env.AWS_ENDPOINT_URL_S3)e.push('AWS_ENDPOINT_URL_S3 is required when STORAGE_MODE=bucket');if(!env.AWS_ACCESS_KEY_ID||!env.AWS_SECRET_ACCESS_KEY)e.push('AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are required when STORAGE_MODE=bucket')}
 if(e.length)throw new Error('Invalid configuration: '+e.join('; '));
 return{port:+env.PORT||3000,jwtSecret:env.JWT_SECRET||'test-only-secret-test-only-secret-1234',visitTtlHours:+env.VISIT_TTL_HOURS||48,dbInsecure:env.DB_SSL_INSECURE==='1',storageMode:mode,bucket:env.STORAGE_BUCKET||null}}
// Sliding-window limiter: allowed(key) says whether the key may act now; hit(key) records an attempt.
function makeLimiter({windowMs,max},now=()=>Date.now()){const m=new Map();
 const live=k=>{const t=now()-windowMs,a=(m.get(k)||[]).filter(x=>x>t);a.length?m.set(k,a):m.delete(k);return a};
 return{allowed:k=>live(k).length<max,hit:k=>{const a=live(k);a.push(now());m.set(k,a)},reset:k=>m.delete(k)}}
const COMMON=['password','pass1234','12345678','123456789','qwerty123','admin123','letmein123'];
const passwordOk=(p,username='')=>typeof p==='string'&&p.length>=10&&/[A-Za-z]/.test(p)&&/\d/.test(p)&&!COMMON.some(c=>p.toLowerCase().includes(c))&&!(username&&p.toLowerCase().includes(String(username).toLowerCase()));
const emergencyOk=s=>{s=(s||'').trim();return s.length>=20&&s.split(/\s+/).length>=3&&new Set(s.replace(/\s/g,'')).size>=6};
// Identify the image by its real bytes, never by the name or type the browser claims.
function imageType(b){if(!b||b.length<12)return null;
 if(b[0]===0x89&&b[1]===0x50&&b[2]===0x4E&&b[3]===0x47)return'image/png';
 if(b[0]===0xFF&&b[1]===0xD8&&b[2]===0xFF)return'image/jpeg';
 if(b.slice(0,4).toString()==='RIFF'&&b.slice(8,12).toString()==='WEBP')return'image/webp';return null}
const isUuid=s=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s||'');
// Tamper-evident audit log: every row stores a hash that covers the previous row's hash.
const auditHash=(prev,r)=>crypto.createHash('sha256').update([prev,r.user_id,r.center_id,r.patient_id,r.permission,r.decision,r.reason,r.emergency?1:0,r.at].join('|')).digest('hex');
function verifyChain(rows){let prev='GENESIS',n=0;
 for(const r of rows){if(!r.row_hash)continue;
  if(r.prev_hash!==prev||auditHash(r.prev_hash,{...r,at:new Date(r.at).toISOString()})!==r.row_hash)return{ok:false,checked:n,brokenAtId:r.id};
  prev=r.row_hash;n++}return{ok:true,checked:n}}
module.exports={loadConfig,makeLimiter,passwordOk,emergencyOk,imageType,isUuid,auditHash,verifyChain};
