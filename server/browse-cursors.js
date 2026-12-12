// A transaction that changes items also changes its affected library counters.
// This includes deletes, restores and bulk operations that don't emit per-item events.
export function installBrowseCursors(db) {
  const bump = (row, where = '') => `
    INSERT INTO browse_cursors(scope,revision)
    SELECT coalesce(${row}.collection_id,'unfiled'), 1 WHERE ${where || 'true'}
    ON CONFLICT(scope) DO UPDATE SET revision=revision+1;`;
  db.exec('SAVEPOINT install_browse_cursors');
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS browse_cursors (scope TEXT PRIMARY KEY, revision INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TRIGGER IF NOT EXISTS browse_cursor_insert AFTER INSERT ON items
      BEGIN ${bump('NEW')} END;
      CREATE TRIGGER IF NOT EXISTS browse_cursor_update AFTER UPDATE ON items
      BEGIN ${bump('NEW')} ${bump('OLD', 'OLD.collection_id IS NOT NEW.collection_id')} END;
      CREATE TRIGGER IF NOT EXISTS browse_cursor_delete AFTER DELETE ON items
      BEGIN ${bump('OLD')} END;
      RELEASE install_browse_cursors;`);
  } catch (error) {
    db.exec('ROLLBACK TO install_browse_cursors; RELEASE install_browse_cursors');
    throw error;
  }
  const query = db.prepare('SELECT revision FROM browse_cursors WHERE scope=?');
  return collection => collection ? (query.get(collection)?.revision ?? 0) : undefined;
}
