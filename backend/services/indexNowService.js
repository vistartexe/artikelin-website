// IndexNow: protokol push URL instan untuk Bing, Yandex, Seznam, Naver, dan mesin
// pencari lain yang ikut. Google TIDAK memakai IndexNow, jadi ini pelengkap sitemap.
// Key divalidasi lewat file {key}.txt di root domain website.
function normalizeHost(url) {
  try {
    const parsed = new URL(url);
    return parsed.host;
  } catch {
    return '';
  }
}

function isConfigured() {
  return Boolean(String(process.env.INDEXNOW_KEY || '').trim());
}

function endpointFor(url) {
  const custom = String(process.env.INDEXNOW_ENDPOINT || '').trim();
  if (custom) return custom.replace(/\/+$/, '');
  return 'https://api.indexnow.org/indexnow';
}

function keyLocation(host) {
  const key = String(process.env.INDEXNOW_KEY || '').trim();
  return `https://${host}/${key}.txt`;
}

async function submitUrls(urls) {
  const key = String(process.env.INDEXNOW_KEY || '').trim();
  const host = normalizeHost(urls[0]);
  if (!key || !host) return { ok: false, status: 0, message: 'INDEXNOW_KEY belum diset atau URL tidak valid' };

  const list = urls.filter(u => normalizeHost(u) === host);
  if (!list.length) return { ok: false, status: 0, message: 'URL tidak satu host' };

  const endpoint = endpointFor(list[0]);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host,
        key,
        keyLocation: String(process.env.INDEXNOW_KEY_LOCATION || '').trim() || keyLocation(host),
        urlList: list.slice(0, 10000),
      }),
    });
    if (res.ok || res.status === 202) {
      return { ok: true, status: res.status, submitted: list.length };
    }
    return { ok: false, status: res.status, message: `IndexNow menolak (${res.status}). Pastikan file ${key}.txt ada di https://${host}/` };
  } catch (err) {
    return { ok: false, status: 0, message: `IndexNow tidak terjangkau: ${err.message}` };
  }
}

module.exports = { isConfigured, submitUrls, normalizeHost };
