// Klien Google Search Console API (URL Inspection + Sitemaps) memakai service account.
// Tidak perlu dependency tambahan: JWT RS256 ditandatangani dengan crypto bawaan Node.
//
// Kredensial dibaca dari tabel settings (input lewat UI) dan .env sebagai fallback.
// Token OAuth di-cache terpisah per email service account.
const crypto = require('crypto');
const settingsStore = require('./settingsStore');

const SCOPE = 'https://www.googleapis.com/auth/webmasters';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const INSPECT_URL = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const WEBMASTERS_BASE = 'https://www.googleapis.com/webmasters/v3';

const tokenCache = new Map();

function normalizePrivateKey(value) {
  return String(value || '').replace(/\\n/g, '\n').trim();
}

function parseCredentials(config) {
  const raw = String(config?.json || '').trim();
  if (raw) {
    let json = raw;
    if (!json.startsWith('{')) {
      try { json = Buffer.from(json, 'base64').toString('utf8'); } catch { return null; }
    }
    try {
      const parsed = JSON.parse(json);
      if (parsed.client_email && parsed.private_key) {
        return { email: parsed.client_email, key: normalizePrivateKey(parsed.private_key) };
      }
    } catch {
      return null;
    }
  }
  const email = String(config?.email || '').trim();
  const key = normalizePrivateKey(config?.key);
  if (email && key) return { email, key };
  return null;
}

// Konfigurasi efektif (database > .env). Dipakai juga oleh UI status.
function config() {
  return settingsStore.gscConfig();
}

async function loadCredentials() {
  return parseCredentials(await config());
}

async function isConfigured() {
  return Boolean(await loadCredentials());
}

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function getAccessToken() {
  const creds = await loadCredentials();
  if (!creds) throw new Error('Service account Google belum dikonfigurasi. Isi di tab Pengaturan atau lewat GSC_SERVICE_ACCOUNT_JSON / GSC_CLIENT_EMAIL + GSC_PRIVATE_KEY.');

  const cached = tokenCache.get(creds.email);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.value;

  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64url(JSON.stringify({
    iss: creds.email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  }));
  const signature = crypto.createSign('RSA-SHA256').update(`${header}.${claim}`).sign(creds.key);
  const assertion = `${header}.${claim}.${base64url(signature)}`;

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error_description || data.error || `OAuth Google gagal (${res.status})`);
  tokenCache.set(creds.email, { value: data.access_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 });
  return data.access_token;
}

async function apiFetch(url, options = {}) {
  const token = await getAccessToken();
  const res = await fetch(url, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

function describeError(result, email = '') {
  const detail = result?.data && typeof result.data === 'object'
    ? result.data.error?.message || result.data.message
    : '';
  if (result.status === 401 || result.status === 403) {
    return `Akses Search Console ditolak (${result.status}). Tambahkan ${email || 'service account'} sebagai user property di Search Console. ${detail || ''}`.trim();
  }
  return `Google API ${result.status}. ${detail || ''}`.trim();
}

// Mengembalikan status index satu URL. Read-only; tidak mempercepat index.
async function inspectUrl(siteUrl, inspectionUrl) {
  const creds = await loadCredentials();
  if (!creds) return { ok: false, status: 0, message: 'Service account Search Console belum dikonfigurasi' };
  let result;
  try {
    result = await apiFetch(INSPECT_URL, {
      method: 'POST',
      body: JSON.stringify({ inspectionUrl, siteUrl, languageCode: 'id' }),
    });
  } catch (err) {
    return { ok: false, status: 0, message: err.message };
  }
  if (!result.ok) return { ok: false, status: result.status, message: describeError(result, creds.email), data: result.data };
  const r = result.data?.inspectionResult?.indexStatusResult || {};
  return {
    ok: true,
    status: result.status,
    verdict: r.verdict || 'VERDICT_UNSPECIFIED',
    coverageState: r.coverageState || '',
    indexingState: r.indexingState || '',
    pageFetchState: r.pageFetchState || '',
    robotsTxtState: r.robotsTxtState || '',
    googleCanonical: r.googleCanonical || '',
    userCanonical: r.userCanonical || '',
    lastCrawlTime: r.lastCrawlTime || null,
    indexed: r.verdict === 'PASS',
  };
}

async function submitSitemap(siteUrl, sitemapUrl) {
  const creds = await loadCredentials();
  if (!creds) return { ok: false, status: 0, message: 'Service account Search Console belum dikonfigurasi' };
  const url = `${WEBMASTERS_BASE}/sites/${encodeURIComponent(siteUrl)}/sitemaps/${encodeURIComponent(sitemapUrl)}`;
  try {
    const result = await apiFetch(url, { method: 'PUT' });
    if (!result.ok) return { ok: false, status: result.status, message: describeError(result, creds.email) };
    return { ok: true, status: result.status, message: 'Sitemap dikirim ke Search Console' };
  } catch (err) {
    return { ok: false, status: 0, message: err.message };
  }
}

// Uji kredensial: pastikan token bisa dibuat dan property dapat diakses.
async function verifyAccess(siteUrl) {
  const creds = await loadCredentials();
  if (!creds) return { ok: false, message: 'Service account Search Console belum dikonfigurasi' };
  let token;
  try {
    token = await getAccessToken();
  } catch (err) {
    return { ok: false, message: err.message };
  }
  const url = `${WEBMASTERS_BASE}/sites/${encodeURIComponent(siteUrl)}`;
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return { ok: false, email: creds.email, message: describeError({ status: res.status, data }, creds.email) };
    }
    const data = await res.json().catch(() => ({}));
    return {
      ok: true,
      email: creds.email,
      permissionLevel: data.permissionLevel || 'unknown',
      message: `${creds.email} punya akses ${data.permissionLevel || 'unknown'} ke ${siteUrl}`,
    };
  } catch (err) {
    return { ok: false, email: creds.email, message: `Google API tidak terjangkau: ${err.message}` };
  }
}

module.exports = {
  config,
  loadCredentials,
  isConfigured,
  getAccessToken,
  inspectUrl,
  submitSitemap,
  verifyAccess,
  parseCredentials,
};
