const test=require('node:test'),assert=require('node:assert');
const S=require('../lib/security');
test('config refuses to start without DATABASE_URL or a strong JWT_SECRET',()=>{
 assert.throws(()=>S.loadConfig({}));
 assert.throws(()=>S.loadConfig({DATABASE_URL:'x',JWT_SECRET:'short'}));
 assert.equal(S.loadConfig({DATABASE_URL:'x',JWT_SECRET:'a'.repeat(32)}).port,3000)});
test('limiter blocks after max attempts and recovers after the window',()=>{
 let t=0;const l=S.makeLimiter({windowMs:1000,max:3},()=>t);
 for(let i=0;i<3;i++){assert.ok(l.allowed('k'));l.hit('k')}
 assert.equal(l.allowed('k'),false);t=1500;assert.ok(l.allowed('k'));
 l.hit('k');l.reset('k');assert.ok(l.allowed('k'))});
test('password policy',()=>{
 assert.equal(S.passwordOk('Pass1234'),false);assert.equal(S.passwordOk('short1'),false);
 assert.equal(S.passwordOk('onlyletterslong'),false);assert.equal(S.passwordOk('doctor_zliten2026','doctor_zliten'),false);
 assert.ok(S.passwordOk('Blue-Harbor-4821'))});
test('emergency justification must be meaningful',()=>{
 assert.equal(S.emergencyOk('urgent'),false);assert.equal(S.emergencyOk('aaaaaaaaaaaaaaaaaaaaaaaa'),false);
 assert.ok(S.emergencyOk('Unconscious patient brought to ER, no relatives'))});
test('image type is detected from real bytes',()=>{
 const png=Buffer.concat([Buffer.from([0x89,0x50,0x4E,0x47]),Buffer.alloc(12)]);
 assert.equal(S.imageType(png),'image/png');
 assert.equal(S.imageType(Buffer.from('<script>alert(1)</script>')),null)});
test('uuid check',()=>{assert.ok(S.isUuid('123e4567-e89b-12d3-a456-426614174000'));assert.equal(S.isUuid("1'; DROP TABLE"),false)});
test('audit chain detects tampering',()=>{
 const mk=(id,prev,reason)=>{const r={id,user_id:1,center_id:1,patient_id:null,permission:'p',decision:'ALLOW',reason,emergency:false,at:'2026-01-01T00:00:00.000Z'};
  return{...r,prev_hash:prev,row_hash:S.auditHash(prev,r)}};
 const a=mk(1,'GENESIS','x'),b=mk(2,a.row_hash,'y');
 assert.deepEqual(S.verifyChain([a,b]),{ok:true,checked:2});
 assert.equal(S.verifyChain([a,{...b,reason:'edited'}]).ok,false)});
