// Entry point: validate configuration, connect, migrate, start, and shut down cleanly.
const {Pool}=require('pg'),{loadConfig}=require('./lib/security'),{migrate,bootstrap}=require('./db'),createApp=require('./app');
const cfg=loadConfig(process.env);                       // refuses to start with missing or weak settings
const db=new Pool({connectionString:process.env.DATABASE_URL,max:10,idleTimeoutMillis:30000,connectionTimeoutMillis:10000,
 ssl:process.env.DB_SSL==='off'?false:{rejectUnauthorized:!cfg.dbInsecure}});             // certificate is verified unless DB_SSL_INSECURE=1
db.on('error',e=>console.error(JSON.stringify({event:'db_pool_error',msg:e.message})));
process.on('unhandledRejection',e=>console.error(JSON.stringify({event:'unhandled_rejection',msg:String(e&&e.message||e)})));
(async()=>{await migrate(db);await bootstrap(db);
 const app=createApp(db,cfg);
 if(cfg.storageMode==='bucket'){await app.locals.storage.check();console.log(JSON.stringify({event:'storage_ready',mode:'bucket'}))}   // fail fast on wrong bucket settings
 const server=app.listen(cfg.port,()=>console.log(JSON.stringify({event:'listening',port:cfg.port,storage:cfg.storageMode})));
 const stop=sig=>{console.log(JSON.stringify({event:'shutdown',sig}));server.close(async()=>{await db.end().catch(()=>{});process.exit(0)});setTimeout(()=>process.exit(1),10000).unref()};
 process.on('SIGTERM',()=>stop('SIGTERM'));process.on('SIGINT',()=>stop('SIGINT'))})()
 .catch(e=>{console.error(JSON.stringify({event:'startup_failed',msg:e.message}));process.exit(1)});
