const path = require('path');
const os = require('os');
const fs = require('fs');

if (process.env.DATABASE_URL) {
  const { Pool } = require('pg');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
  });

  let position = 0;
  function toPostgres(sql) {
    position = 0;
    return sql.replace(/\?/g, () => `$${++position}`);
  }

  // Tabel tanpa kolom `id` (mis. settings) tidak boleh diberi RETURNING id.
  const idColumnCache = new Map();
  async function hasIdColumn(table) {
    if (!table) return true;
    if (idColumnCache.has(table)) return idColumnCache.get(table);
    const { rows } = await pool.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = $1 AND column_name = 'id'`,
      [table]
    );
    const has = rows.length > 0;
    idColumnCache.set(table, has);
    return has;
  }

  module.exports = {
    kind: 'postgres',
    pool,
    async get(sql, params = []) {
      const result = await pool.query(toPostgres(sql), params);
      return result.rows[0] || null;
    },
    async all(sql, params = []) {
      const result = await pool.query(toPostgres(sql), params);
      return result.rows;
    },
    async run(sql, params = []) {
      const pgSql = toPostgres(sql);
      const insert = /^\s*INSERT\s+INTO\s+["']?([\w.]+)["']?/i.exec(pgSql);
      const eligible = insert
        && !/\bRETURNING\b/i.test(pgSql)
        && !/\bON\s+CONFLICT\b/i.test(pgSql)
        && await hasIdColumn(insert[1].split('.').pop());
      const result = await pool.query(eligible ? `${pgSql} RETURNING id` : pgSql, params);
      return { changes: result.rowCount, lastInsertRowid: result.rows[0]?.id };
    },
  };
} else {
  const { DatabaseSync } = require('node:sqlite');
  const dataDir = process.env.VERCEL
    ? path.join(os.tmpdir(), 'seo-geo-studio')
    : path.join(__dirname, '..', 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const sqlite = new DatabaseSync(path.join(dataDir, 'studio.db'));
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec(fs.existsSync(path.join(__dirname, 'sqlite-schema.sql'))
    ? fs.readFileSync(path.join(__dirname, 'sqlite-schema.sql'), 'utf8')
    : '');
  // Migrasi aditif untuk database SQLite yang sudah ada sebelum kolom baru
  // ditambahkan ke sqlite-schema.sql.
  for (const statement of [
    'ALTER TABLE articles ADD COLUMN content_fp TEXT',
    'ALTER TABLE articles ADD COLUMN needs_refresh INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE websites ADD COLUMN indexnow_key TEXT',
    'ALTER TABLE websites ADD COLUMN gsc_site_url TEXT',
    'ALTER TABLE websites ADD COLUMN gsc_sitemap_url TEXT',
    'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)',
  ]) {
    try { sqlite.exec(statement); } catch { /* sudah ada */ }
  }


  module.exports = {
    kind: 'sqlite',
    async get(sql, params = []) {
      return sqlite.prepare(sql).get(...params);
    },
    async all(sql, params = []) {
      return sqlite.prepare(sql).all(...params);
    },
    async run(sql, params = []) {
      const result = sqlite.prepare(sql).run(...params);
      return { changes: result.changes, lastInsertRowid: result.lastInsertRowid };
    },
  };
}
