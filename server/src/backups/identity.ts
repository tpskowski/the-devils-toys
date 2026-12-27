import type { DatabaseSync } from "node:sqlite";

/**
 * An INTEGER PRIMARY KEY can be reused after deletion, even in the very
 * same second. Keep identity outside application rows so a restore can check
 * who will inherit private content without relying on names or timestamps.
 * Install these after any table rebuilds and fill only missing identities.
 */
export function ensureRecoveryIdentities(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS backup_identity(
    kind TEXT NOT NULL, entity_id INTEGER NOT NULL, token TEXT NOT NULL UNIQUE,
    PRIMARY KEY(kind,entity_id)
  );
  INSERT OR IGNORE INTO backup_identity VALUES ('server',0,lower(hex(randomblob(16))))`);
  for (const table of ["rooms", "accounts", "characters"]) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS backup_new_${table} AFTER INSERT ON ${table}
      BEGIN
        INSERT INTO backup_identity VALUES ('${table}',NEW.id,lower(hex(randomblob(16))))
        ON CONFLICT(kind,entity_id) DO UPDATE SET token=excluded.token;
      END;
      CREATE TRIGGER IF NOT EXISTS backup_drop_${table} AFTER DELETE ON ${table}
      BEGIN DELETE FROM backup_identity WHERE kind='${table}' AND entity_id=OLD.id; END;
      INSERT INTO backup_identity
        SELECT '${table}',id,lower(hex(randomblob(16))) FROM ${table} e
        WHERE NOT EXISTS(SELECT 1 FROM backup_identity WHERE kind='${table}' AND entity_id=e.id);`);
  }
}
export function instance(db: DatabaseSync) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='backup_identity'").get()) return null;
  return (
    String(db.prepare("SELECT token FROM backup_identity WHERE kind='server' AND entity_id=0").get()?.token ?? "") ||
    null
  );
}
