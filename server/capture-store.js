import { randomUUID } from 'node:crypto';
import { captureSourceKey } from '../shared/source-identity.js';

// Keep durable records in settings so existing snapshots and restores include
// them. The small lookup table belongs to this connection and is rebuildable.
const legacy='mobile_captures_v1', prefix='capture-history:', progress='capture-progress:';
export function captureStore(db){
  const one=db.prepare('SELECT value FROM settings WHERE key=?');
  const put=db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const del=db.prepare('DELETE FROM settings WHERE key=?');
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS capture_lookup(
    id TEXT PRIMARY KEY, source TEXT, active INTEGER, activity INTEGER, seq INTEGER);
    CREATE INDEX IF NOT EXISTS temp.capture_sources ON capture_lookup(source);
    CREATE INDEX IF NOT EXISTS temp.capture_recent ON capture_lookup(active DESC,activity DESC,seq DESC);
    CREATE TEMP TABLE IF NOT EXISTS capture_dirty(key TEXT PRIMARY KEY);
    CREATE TEMP TRIGGER IF NOT EXISTS capture_insert AFTER INSERT ON main.settings
      WHEN new.key GLOB 'capture-history:*' BEGIN INSERT OR REPLACE INTO capture_dirty VALUES(new.key); END;
    CREATE TEMP TRIGGER IF NOT EXISTS capture_update AFTER UPDATE OF value ON main.settings
      WHEN new.key GLOB 'capture-history:*' BEGIN INSERT OR REPLACE INTO capture_dirty VALUES(new.key); END;
    CREATE TEMP TRIGGER IF NOT EXISTS capture_delete AFTER DELETE ON main.settings
      WHEN old.key GLOB 'capture-history:*' BEGIN INSERT OR REPLACE INTO capture_dirty VALUES(old.key); END;`);
  const index=db.prepare('INSERT OR REPLACE INTO capture_lookup VALUES(?,?,?,?,?)');
  const forget=db.prepare('DELETE FROM capture_lookup WHERE id=?');
  const dirty=db.prepare('SELECT key FROM capture_dirty');
  let seq=0,epoch=randomUUID(),revision=0;
  const updates=new Map();
  function changed(id){
    updates.set(id,++revision);
    if(updates.size>512){updates.clear();epoch=randomUUID();revision=0;}
  }
  function migrate(){
    const old=one.get(legacy);
    if(!old)return;
    db.exec('SAVEPOINT capture_migration');
    try{
      for(const job of JSON.parse(old.value)){
        if(typeof job.id!=='string'||!job.id||!job.input)throw Error('采集记录格式无效，保留原记录');
        const existing=one.get(prefix+job.id);
        if(existing&&existing.value!==JSON.stringify(job))throw Error('存在同编号的不同采集任务，已保留原记录');
        if(!existing)put.run(prefix+job.id,JSON.stringify(job));
      }
      del.run(legacy);
      db.exec('RELEASE capture_migration');
    }catch(error){db.exec('ROLLBACK TO capture_migration; RELEASE capture_migration');throw error;}
  }
  function sync(){
    migrate();
    const pending=dirty.all();
    if(!pending.length)return;
    for(const {key} of pending){
      const id=key.slice(prefix.length),row=one.get(key);
      if(row){
        const job=JSON.parse(row.value);
        index.run(id,captureSourceKey(job.source_url||'')||'',Number(['queued','running'].includes(job.status)),
          Date.parse(job.finished_at||job.last_attempt_at||job.created_at)||0,++seq);
      }else forget.run(id);
      changed(id);
    }
    db.exec('DELETE FROM capture_dirty');
  }
  function rebuild(){
    db.exec("DELETE FROM capture_lookup; INSERT OR IGNORE INTO capture_dirty SELECT key FROM settings WHERE key GLOB 'capture-history:*'");
    sync();epoch=randomUUID();revision=0;updates.clear();
  }
  rebuild();
  function load(id){
    const record=one.get(prefix+id);
    if(!record)return null;
    const job=JSON.parse(record.value);
    if(job.status==='running')Object.assign(job,JSON.parse(one.get(progress+id)?.value||'{}'));
    return job;
  }
  function save(job){
    const text=JSON.stringify(job);
    if(text.length>16*1024*1024)throw Object.assign(Error('单个采集任务数据过大'),{status:413});
    db.exec('SAVEPOINT capture_save');
    try{
      put.run(prefix+job.id,text);
      del.run(progress+job.id);
      db.exec('RELEASE capture_save');
    }catch(error){
      db.exec('ROLLBACK TO capture_save; RELEASE capture_save');
      throw error;
    }
  }
  function checkpoint(id,fields){
    const key=progress+id;
    const delta=JSON.parse(one.get(key)?.value||'{}');
    put.run(key,JSON.stringify(Object.assign(delta,fields)));
    changed(id);
  }
  function rows(sql,...args){
    sync();
    return db.prepare('SELECT id FROM capture_lookup '+sql).all(...args).map(row=>load(row.id));
  }
  const order='ORDER BY active DESC,activity DESC,seq DESC';
  function page(cursor,after,limit,expose){
    sync();
    const version=epoch+':'+revision;
    const [key,rev]=String(cursor||'').split(':');
    if(key===epoch && /^\d+$/.test(rev) && Number(rev)<=revision){
      const jobs=[],removed=[];
      for(const [id,at] of updates)if(at>Number(rev)){
        const job=load(id);if(job)jobs.push(expose(job));else removed.push(id);
      }
      return {jobs,removed,delta:true,version};
    }
    const jobs=rows('WHERE id>? ORDER BY id LIMIT ?',after,limit+1);
    return {jobs:jobs.slice(0,limit).map(expose),version,next:jobs.length>limit?jobs[limit-1].id:null};
  }
  return {save,checkpoint,rebuild,page,
    get(id){sync();return load(id);},
    remove(id){del.run(prefix+id);del.run(progress+id);},
    matching:key=>rows('WHERE source=? '+order,key),
    active:()=>rows('WHERE active=1 ORDER BY activity,seq'),
    recent:(all=false)=>rows(order+(all?'':' LIMIT 100')),
  };
}
