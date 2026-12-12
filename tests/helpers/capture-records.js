// Read-only diagnostic tools must work both before and after the migration.
export function captureRecords(db){
  const old=JSON.parse(db.prepare("SELECT value FROM settings WHERE key='mobile_captures_v1'").get()?.value||'[]');
  const rows=db.prepare("SELECT value FROM settings WHERE key GLOB 'capture-history:*'").all();
  return [...old,...rows.map(row=>JSON.parse(row.value))];
}
export function seedCaptures(db,jobs){
  const put=db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)');
  for(const job of jobs)put.run('capture-history:'+job.id,JSON.stringify(job));
}
