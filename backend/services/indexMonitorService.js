// Antrian pemantauan status index Google per URL.
// Catatan: tidak ada API resmi untuk "memaksa" index artikel biasa. Yang bisa
// diotomasi adalah: ping sitemap, IndexNow (Bing/Yandex), lalu pantau hasilnya
// lewat URL Inspection API dan tandai artikel yang perlu di-refresh.
const db = require('../db');
const gsc = require('./googleSearchConsole');
const indexNow = require('./indexNowService');

const DAY = 24 * 60 * 60 * 1000;

function isoNow() {
  return new Date().toISOString();
}

async function enqueue(url, { websiteId = null, articleId = null } = {}) {
  if (!url) return null;
  let host = '';
  try { host = new URL(url).host; } catch { return null; }
  const siteUrl = `https://${host}/`;

  const existing = await db.get('SELECT * FROM index_submissions WHERE url = ?', [url]);
  if (existing) {
    await db.run('UPDATE index_submissions SET last_submitted_at=?, next_check_at=?, updated_at=? WHERE id=?',
      [isoNow(), new Date(Date.now() + DAY).toISOString(), isoNow(), existing.id]);
    return existing.id;
  }
  const info = await db.run(`INSERT INTO index_submissions
    (url, host, site_url, website_id, article_id, status, submit_state, attempts, next_check_at)
    VALUES (?, ?, ?, ?, ?, 'pending', 'queued', 0, ?)`,
    [url, host, siteUrl, websiteId, articleId, new Date(Date.now() + DAY).toISOString()]);
  return info.lastInsertRowid;
}

// Kirim URL ke kanal yang tersedia. IndexNow instan; sitemap untuk Google.
async function push(url) {
  const results = { indexNow: null, sitemap: null };
  if (indexNow.isConfigured()) results.indexNow = await indexNow.submitUrls([url]);

  if (gsc.isConfigured()) {
    let sitemapUrl = '';
    try {
      const host = new URL(url).host;
      sitemapUrl = process.env.GSC_SITEMAP_URL || `https://${host}/sitemap_index.xml`;
    } catch {}
    if (sitemapUrl) results.sitemap = await gsc.submitSitemap(new URL(url).origin + '/', sitemapUrl);
  }

  const okAny = results.indexNow?.ok || results.sitemap?.ok;
  const anyChannel = Boolean(results.indexNow || results.sitemap);
  const state = okAny ? 'sent' : anyChannel ? 'failed' : 'no_channel';
  await db.run(`UPDATE index_submissions
    SET submit_state=?, last_submitted_at=?, updated_at=?,
        error=CASE WHEN ? THEN NULL ELSE error END
    WHERE url=?`,
    [
      state,
      isoNow(),
      isoNow(),
      okAny ? 1 : 0,
      url,
    ]);
  return results;
}

// Cek status index URL ke GSC. Read-only.
async function check(row) {
  if (!gsc.isConfigured()) {
    await db.run("UPDATE index_submissions SET status='unavailable', next_check_at=NULL, updated_at=? WHERE id=?",
      [isoNow(), row.id]);
    return { skipped: true, reason: 'GSC belum dikonfigurasi' };
  }
  const result = await gsc.inspectUrl(row.site_url, row.url);
  const attempts = Number(row.attempts || 0) + 1;

  if (!result.ok) {
    await db.run(`UPDATE index_submissions
      SET attempts=?, status='unknown', error=?, last_checked_at=?, next_check_at=?, updated_at=?
      WHERE id=?`,
      [attempts, result.message, isoNow(), new Date(Date.now() + 3 * DAY).toISOString(), isoNow(), row.id]);
    return { ok: false, error: result.message };
  }

  const verdict = result.verdict; // PASS | PARTIAL | FAIL | NEUTRAL
  const indexed = result.indexed;
  const resolved = indexed || result.coverageState === 'Excluded by ‘noindex’ tag'
    || result.indexingState === 'BLOCKED_BY_META_TAG'
    || attempts >= 5;

  const status = indexed ? 'indexed' : 'not_indexed';
  const needsRefresh = !indexed && attempts >= 2 && result.coverageState === 'Crawled - currently not indexed';

  await db.run(`UPDATE index_submissions
    SET status=?, last_checked_at=?, next_check_at=?, attempts=?, verdict=?, coverage_state=?,
        last_crawl_at=?, error=NULL, updated_at=?
    WHERE id=?`,
    [
      status,
      isoNow(),
      resolved ? null : new Date(Date.now() + 2 * DAY * Math.min(attempts + 1, 4)).toISOString(),
      attempts,
      verdict,
      result.coverageState || '',
      result.lastCrawlTime,
      isoNow(),
      row.id,
    ]);

  if (needsRefresh && row.article_id) {
    await db.run("UPDATE articles SET needs_refresh=1 WHERE id=?", [row.article_id]);
  }
  if (indexed && row.article_id) {
    await db.run("UPDATE articles SET needs_refresh=0 WHERE id=?", [row.article_id]);
  }
  return { ok: true, status, coverageState: result.coverageState, indexed };
}

// Dipanggil oleh cron: ambil submission yang jatuh tempo.
async function processDue(limit = 2) {
  const due = await db.all(
    `SELECT * FROM index_submissions
      WHERE (status IS NULL OR status NOT IN ('indexed')) AND next_check_at IS NOT NULL AND next_check_at <= ?
      ORDER BY next_check_at ASC LIMIT ?`,
    [isoNow(), limit]
  );
  const processed = [];
  for (const row of due) {
    try {
      processed.push({ url: row.url, ...(await check(row)) });
    } catch (err) {
      processed.push({ url: row.url, ok: false, error: err.message });
    }
  }
  return processed;
}

async function stats() {
  const count = async (sql, params = []) => Number((await db.get(sql, params))?.n || 0);
  return {
    total: await count('SELECT COUNT(*) n FROM index_submissions'),
    indexed: await count("SELECT COUNT(*) n FROM index_submissions WHERE status='indexed'"),
    notIndexed: await count("SELECT COUNT(*) n FROM index_submissions WHERE status='not_indexed'"),
    pending: await count("SELECT COUNT(*) n FROM index_submissions WHERE status IS NULL OR status IN ('pending','unknown')"),
    needsRefresh: await count('SELECT COUNT(*) n FROM articles WHERE needs_refresh=1'),
    configured: { gsc: gsc.isConfigured(), indexnow: indexNow.isConfigured() },
  };
}

// Bungkus publish: daftarkan ke antrian, lalu push ke kanal yang tersedia.
// Kegagalan push tidak boleh menggagalkan publish WordPress yang sudah berhasil.
async function afterPublish(article) {
  if (!article?.wp_link) return { skipped: true };
  const url = article.wp_link;
  try {
    const id = await enqueue(url, { websiteId: article.website_id, articleId: article.id });
    const results = await push(url);
    return { ok: true, id, results };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = { enqueue, push, check, processDue, stats, afterPublish };
