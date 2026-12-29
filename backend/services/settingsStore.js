// Penyimpanan konfigurasi global (service account Search Console) di tabel settings.
// Nilai dari database diprioritaskan; .env tetap dipakai sebagai fallback supaya
// deployment yang sudah berjalan tidak perlu diubah.
const db = require('../db');
const vault = require('./cryptoVault');

const GSC_KEYS = ['gsc_service_account_json', 'gsc_client_email', 'gsc_private_key', 'gsc_sitemap_url'];
const SECRET_KEYS = new Set(['gsc_private_key', 'gsc_service_account_json']);

async function readAll(keys) {
  const placeholders = keys.map(() => '?').join(', ');
  const rows = await db.all(`SELECT key, value FROM settings WHERE key IN (${placeholders})`, keys);
  const map = {};
  for (const row of rows) map[row.key] = SECRET_KEYS.has(row.key) ? vault.decrypt(row.value) : row.value;
  return map;
}

async function write(key, value) {
  const stored = SECRET_KEYS.has(key) ? vault.encrypt(value || '') : String(value || '');
  const existing = await db.get('SELECT key FROM settings WHERE key = ?', [key]);
  if (existing) {
    await db.run('UPDATE settings SET value = ?, updated_at = ? WHERE key = ?', [stored, new Date().toISOString(), key]);
  } else {
    await db.run('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)', [key, stored, new Date().toISOString()]);
  }
}

// Konfigurasi efektif: nilai DB menang, lalu .env.
// fieldSource menandai asal tiap field agar UI bisa menampilkan status.
async function gscConfig() {
  let stored = {};
  try { stored = await readAll(GSC_KEYS); } catch { stored = {}; }

  const pick = (dbKey, envKey) => {
    const fromDb = String(stored[dbKey] || '').trim();
    if (fromDb) return { value: fromDb, source: 'database' };
    const fromEnv = String(process.env[envKey] || '').trim();
    if (fromEnv) return { value: fromEnv, source: 'env' };
    return { value: '', source: null };
  };

  const json = pick('gsc_service_account_json', 'GSC_SERVICE_ACCOUNT_JSON');
  const email = pick('gsc_client_email', 'GSC_CLIENT_EMAIL');
  const key = pick('gsc_private_key', 'GSC_PRIVATE_KEY');
  const sitemap = pick('gsc_sitemap_url', 'GSC_SITEMAP_URL');

  return {
    json: json.value,
    email: email.value,
    key: key.value,
    sitemapUrl: sitemap.value,
    source: {
      json: json.source,
      email: email.source,
      key: key.source,
      sitemapUrl: sitemap.source,
    },
  };
}

async function saveGscConfig({ service_account_json, client_email, private_key, sitemap_url }) {
  if (typeof service_account_json === 'string') await write('gsc_service_account_json', service_account_json.trim());
  if (typeof client_email === 'string') await write('gsc_client_email', client_email.trim());
  if (typeof private_key === 'string') await write('gsc_private_key', private_key.trim());
  if (typeof sitemap_url === 'string') await write('gsc_sitemap_url', sitemap_url.trim());
}

async function clearGscConfig() {
  await db.run(`DELETE FROM settings WHERE key IN (${GSC_KEYS.map(() => '?').join(', ')})`, GSC_KEYS);
}

module.exports = { gscConfig, saveGscConfig, clearGscConfig, maskHint: vault.maskHint };
