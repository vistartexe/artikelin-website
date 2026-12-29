// Klien Google Search Console API (URL Inspection + Sitemaps) memakai service account.
// Tidak perlu dependency tambahan: JWT RS256 ditandatangani dengan crypto bawaan Node.
const crypto = require('crypto');

const SCOPE = 'https://www.googleapis.com/auth/webmasters';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const INSPECT_URL = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const WEBMASTERS_BASE = 'https://www.googleapis.com/webmasters/v3';

let cachedToken = { value: '', expiresAt: 0 };

function normalizePrivateKey(value) {
  return String(value || '').replace(/\\n/g, '\n').trim();
}

function loadCredentials() {
  const raw = process.env.GSC_SERVICE_ACCOUNT_JSON || '';
  if (raw.trim()) {
    let json = raw.trim();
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
  const email = process.env.GSC_CLIENT_EMAIL;
  const key = normalizePrivateKey(process.env.GSC_PRIVATE_KEY);
  if (email && key) return { email, key };
  return null;
}

function isConfigured() {
  return Boolean(loadCredentials());
}

function base64url(input) {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function getAccessToken() {
  if (cachedToken.value && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const creds = loadCredentials();
  if (!creds) throw new Error('Service account Google belum dikonfigurasi (GSC_SERVICE_ACCOUNT_JSON / GSC_CLIENT_EMAIL + GSC_PRIVATE_KEY)');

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
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 };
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

function describeError(result) {
  const detail = result?.data && typeof result.data === 'object' ? result.data.error?.message || result.data.message : '';
  if (result.status === 401 || result.status === 403) {
    return `Akses Search Console ditolak (${result.status}). Tambahkan ${loadCredentials()?.email || 'service account'} sebagai user property di Search Console. ${detail || ''}`.trim();
  }
  return `Google API ${result.status}. ${detail || ''}`.trim();
}

// Mengembalikan status index satu URL. Read-only; tidak mempercepat index.
async function inspectUrl(siteUrl, inspectionUrl) {
  if (!isConfigured()) return { ok: false, status: 0, message: 'GSC_SERVICE_ACCOUNT belum diset' };
  const result = await apiFetch(INSPECT_URL, {
    method: 'POST',
    body: JSON.stringify({ inspectionUrl, siteUrl, languageCode: 'id' }),
  });
  if (!result.ok) return { ok: false, status: result.status, message: describeError(result), data: result.data };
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
  if (!isConfigured()) return { ok: false, status: 0, message: 'GSC_SERVICE_ACCOUNT belum diset' };
  const url = `${WEBMASTERS_BASE}/sites/${encodeURIComponent(siteUrl)}/sitemaps/${encodeURIComponent(sitemapUrl)}`;
  const result = await apiFetch(url, { method: 'PUT' });
  if (!result.ok) return { ok: false, status: result.status, message: describeError(result) };
  return { ok: true, status: result.status, message: 'Sitemap dikirim ke Search Console' };
}

module.exports = { isConfigured, inspectUrl, submitSitemap, loadCredentials, getAccessToken };
