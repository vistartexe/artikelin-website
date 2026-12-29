// IndexNow: protokol push URL instan untuk Bing, Yandex, Seznam, Naver, dan mesin
// pencari lain yang ikut. Google TIDAK memakai IndexNow, jadi ini pelengkap sitemap.
// Key divalidasi lewat file {key}.txt di root domain website.
//
// Key diambil dari kolom websites.indexnow_key (input lewat UI) bila ada, lalu
// jatuh ke process.env.INDEXNOW_KEY sebagai fallback.
function normalizeHost(url) {
  try {
    const parsed = new URL(url);
    return parsed.host;
  } catch {
    return '';
  }
}

function resolveKey(site) {
  const fromSite = String(site?.indexnow_key || '').trim();
  if (fromSite) return fromSite;
  return String(process.env.INDEXNOW_KEY || '').trim();
}

function isConfigured(site = null) {
  return Boolean(resolveKey(site));
}

function endpointFor() {
  const custom = String(process.env.INDEXNOW_ENDPOINT || '').trim();
  if (custom) return custom.replace(/\/+$/, '');
  return 'https://api.indexnow.org/indexnow';
}

function keyFileUrl(host, key) {
  return `https://${host}/${key}.txt`;
}

function keyLocation(host, key) {
  const custom = String(process.env.INDEXNOW_KEY_LOCATION || '').trim();
  if (custom) return custom;
  return keyFileUrl(host, key);
}

function generateKey() {
  return require('crypto').randomBytes(16).toString('hex');
}

async function submitUrls(urls, site = null) {
  const list = (urls || []).filter(Boolean);
  const key = resolveKey(site);
  const host = normalizeHost(list[0]);
  if (!key) return { ok: false, status: 0, message: 'INDEXNOW_KEY belum diset di website maupun .env' };
  if (!host) return { ok: false, status: 0, message: 'URL tidak valid' };

  const sameHost = list.filter(u => normalizeHost(u) === host);
  if (!sameHost.length) return { ok: false, status: 0, message: 'URL tidak satu host' };

  try {
    const res = await fetch(endpointFor(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host,
        key,
        keyLocation: keyLocation(host, key),
        urlList: sameHost.slice(0, 10000),
      }),
    });
    if (res.ok || res.status === 202) {
      return { ok: true, status: res.status, submitted: sameHost.length };
    }
    return { ok: false, status: res.status, message: `IndexNow menolak (${res.status}). Pastikan ${keyFileUrl(host, key)} dapat diakses publik.` };
  } catch (err) {
    return { ok: false, status: 0, message: `IndexNow tidak terjangkau: ${err.message}` };
  }
}

// Memverifikasi setup IndexNow tanpa memanggil API: file {key}.txt harus ada di
// root domain dan isinya persis sama dengan key.
async function verifyKey(url, site = null) {
  const key = resolveKey(site);
  const host = normalizeHost(url);
  if (!key) return { ok: false, message: 'IndexNow key belum diisi untuk website ini' };
  if (!host) return { ok: false, message: 'URL website tidak valid' };
  if (!/^[a-zA-Z0-9-]{8,128}$/.test(key)) {
    return { ok: false, message: 'Key IndexNow harus 8-128 karakter huruf/angka/tanda hubung' };
  }

  const fileUrl = keyFileUrl(host, key);
  try {
    const res = await fetch(fileUrl, { headers: { 'Cache-Control': 'no-cache' } });
    if (!res.ok) {
      return {
        ok: false,
        keyFileUrl: fileUrl,
        message: `File key tidak dapat diakses (HTTP ${res.status}). Unggah ${key}.txt ke root ${host}.`,
      };
    }
    const body = (await res.text()).trim();
    if (body !== key) {
      return {
        ok: false,
        keyFileUrl: fileUrl,
        message: `Isi file key tidak sama dengan key yang disimpan (ditemukan "${body.slice(0, 40)}").`,
      };
    }
    return { ok: true, keyFileUrl: fileUrl, message: 'File key valid dan cocok.' };
  } catch (err) {
    return { ok: false, keyFileUrl: fileUrl, message: `File key tidak terjangkau: ${err.message}` };
  }
}

module.exports = { isConfigured, submitUrls, verifyKey, normalizeHost, resolveKey, keyFileUrl, generateKey };
