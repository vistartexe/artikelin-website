const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { generateArticle } = require('../services/geminiService');
const { testConnection, createDraft, getPost, syncYoast, isMissingPost } = require('../services/wordpressService');
const { checkArticle } = require('../services/seoGeoEngine');
const { findDuplicate, fingerprint } = require('../services/similarityService');
const indexMonitor = require('../services/indexMonitorService');
const gsc = require('../services/googleSearchConsole');
const indexNow = require('../services/indexNowService');
const settingsStore = require('../services/settingsStore');
const vault = require('../services/cryptoVault');
const { createAuthCookie, clearAuthCookie, readUserId } = require('../authCookie');

const router = express.Router();

function requireAuth(req, res, next) {
  if (readUserId(req)) return next();
  return res.status(401).json({ error: 'Belum login' });
}

function handle(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  };
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function validateGeneratedArticle(article) {
  if (!article?.title || !article?.slug || !article?.content_html) {
    throw new Error('Artikel belum siap: title, slug, atau content_html kosong');
  }
  if (String(article.content_html).replace(/<[^>]+>/g, '').trim().length < 300) {
    throw new Error('Artikel belum siap: konten terlalu pendek');
  }
}

function buildMetaDescription({ keyword, contactName, contactPhone }, target = 150) {
  const kw = String(keyword || '').trim();
  const contact = [String(contactName || '').trim(), String(contactPhone || '').trim()].filter(Boolean).join(' ').trim();
  const candidates = contact
    ? [
      `Cari ${kw}? Hubungi ${contact} untuk konsultasi, informasi harga, dan layanan yang tepat. Tim kami siap membantu kebutuhan Anda dengan respon cepat.`,
      `Butuh ${kw}? Hubungi ${contact} untuk mendapatkan informasi lengkap, konsultasi langsung, dan penawaran sesuai kebutuhan Anda hari ini.`,
    ]
    : [
      `Temukan panduan ${kw} untuk memahami kecerdasan buatan, meningkatkan produktivitas, dan memperkuat strategi pemasaran bisnis Anda.`,
      `Panduan ${kw} untuk memahami kecerdasan buatan dan menerapkan strategi pemasaran yang efektif bagi bisnis Anda.`,
    ];
  const complete = candidates.find(text =>
    text.length >= 50 &&
    text.length <= target &&
    text.toLowerCase().includes(kw.toLowerCase())
  );
  if (complete) return complete;
  return `Panduan ${kw} untuk memahami kecerdasan buatan dan strategi pemasaran bisnis.`
    .slice(0, target)
    .replace(/\s+\S*$/, '')
    .trim();
}

async function generateAndSave({ keyword, audience, location, websiteId, contactName, contactPhone, metaDescriptionOverride }) {
  const kw = String(keyword).trim();
  const site = websiteId ? await db.get('SELECT * FROM websites WHERE id = ?', [websiteId]) : null;
  let siteHost = '';
  try { if (site) siteHost = new URL(site.url).host; } catch {}

  let ai;
  try {
    ai = await generateArticle({ keyword: kw, audience, location, siteUrl: site?.url });
  } catch (err) {
    err.aiGenerationFailure = true;
    throw err;
  }
  const article = {
    title: ai.title || kw,
    meta_title: ai.meta_title || '',
    meta_description: ai.meta_description || '',
    slug: ai.slug || kw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    content_html: ai.content_html || '',
    faq: Array.isArray(ai.faq) ? ai.faq : [],
  };
  const customMeta = buildMetaDescription({ keyword: kw, contactName, contactPhone }, 150);
  article.meta_description = String(metaDescriptionOverride || customMeta || article.meta_description || '')
    .replace(/\s+/g, ' ')
    .replace(/\.{3,}|…/g, '')
    .trim();
  if (!article.content_html) {
    const err = new Error('Gemini tidak mengembalikan content_html');
    err.status = 502;
    err.aiGenerationFailure = true;
    throw err;
  }

  const report = checkArticle({ ...article, site_host: siteHost }, kw);
  const faqHtml = article.faq.map(f => `<h3>${escapeHtml(f.q)}</h3><p>${escapeHtml(f.a)}</p>`).join('');
  article.content_html += faqHtml ? `\n<h2>FAQ</h2>\n${faqHtml}` : '';

  const info = await db.run(`INSERT INTO articles
    (website_id, keyword, title, meta_title, meta_description, slug, content_html, seo_score, geo_score, seo_report, status, content_fp)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'generated', ?)`,
    [websiteId || null, kw, article.title, article.meta_title, article.meta_description,
      article.slug, article.content_html, report.seoScore, report.geoScore, JSON.stringify(report),
      fingerprint(article.content_html)]);
  return await getArticle(info.lastInsertRowid);
}

const POSTS_PER_DAY_LIMIT = 3;

function randomPostGapHours() {
  return [2, 3, 4][crypto.randomInt(3)];
}

function wibDateTime(isoOrDate) {
  return new Date(isoOrDate);
}

function wibDateKey(isoOrDate) {
  const d = wibDateTime(isoOrDate);
  return new Date(d.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function nextAvailableSlot(websiteId) {
  const lastRow = await db.get(
    "SELECT scheduled_at FROM article_jobs WHERE website_id=? AND status IN ('queued','processing') ORDER BY scheduled_at DESC LIMIT 1",
    [websiteId]
  );

  let candidate;
  if (lastRow?.scheduled_at) {
    const last = new Date(lastRow.scheduled_at);
    const afterLast = new Date(last.getTime() + randomPostGapHours() * 60 * 60 * 1000);
    candidate = afterLast;
  } else {
    candidate = new Date();
  }

  candidate = clampToPublishingHours(candidate);

  for (let i = 0; i < 366 * 24; i++) {
    const dateKey = wibDateKey(candidate);
    const jobsOnDay = await db.all(
      "SELECT scheduled_at FROM article_jobs WHERE website_id=? AND status IN ('queued','processing','published')",
      [websiteId]
    );
    const dayCount = jobsOnDay.filter(row => wibDateKey(row.scheduled_at) === dateKey).length;
    if (dayCount < POSTS_PER_DAY_LIMIT) {
      return { slot: candidate.toISOString(), date: dateKey };
    }
    candidate = clampToPublishingHours(
      new Date(candidate.getTime() + randomPostGapHours() * 60 * 60 * 1000)
    );
  }

  throw new Error('Tidak ada slot publish tersedia dalam 1 tahun');
}

function clampToPublishingHours(candidate) {
  const wib = new Date(candidate.getTime() + 7 * 60 * 60 * 1000);
  const minuteOfDay = wib.getUTCHours() * 60 + wib.getUTCMinutes();
  if (minuteOfDay < 360) {
    wib.setUTCHours(6, 0, 0, 0);
  } else if (minuteOfDay > 1380) {
    wib.setUTCDate(wib.getUTCDate() + 1);
    wib.setUTCHours(6, 0, 0, 0);
  }
  return new Date(wib.getTime() - 7 * 60 * 60 * 1000);
}

router.post('/auth/login', handle(async (req, res) => {
  const { email, password } = req.body || {};
  const user = await db.get('SELECT * FROM users WHERE email = ?', [String(email || '')]);
  if (!user || !bcrypt.compareSync(String(password || ''), user.password_hash)) {
    return res.status(401).json({ error: 'Email atau password salah' });
  }
  res.setHeader('Set-Cookie', createAuthCookie(user.id));
  res.json({ ok: true });
}));

router.post('/auth/logout', (req, res) => {
  res.setHeader('Set-Cookie', clearAuthCookie());
  res.json({ ok: true });
});

router.get('/auth/me', async (req, res) => {
  const userId = readUserId(req);
  if (!userId) return res.status(401).json({ error: 'Belum login' });
  const user = await db.get('SELECT id, email FROM users WHERE id = ?', [userId]);
  res.json(user);
});

router.get('/realtime/config', (req, res) => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) {
    return res.status(503).json({ error: 'Realtime belum dikonfigurasi' });
  }
  res.json({
    url: process.env.SUPABASE_URL,
    anonKey: process.env.SUPABASE_ANON_KEY,
  });
});

router.get('/dashboard', requireAuth, handle(async (req, res) => {
  const count = async sql => Number((await db.get(sql))?.n || 0);
  res.json({
    websites: await count('SELECT COUNT(*) n FROM websites'),
    articles: await count('SELECT COUNT(*) n FROM articles'),
    drafts: await count("SELECT COUNT(*) n FROM articles WHERE status = 'draft_wp'"),
    published: await count("SELECT COUNT(*) n FROM articles WHERE status='published'"),
    scheduled: await count("SELECT COUNT(*) n FROM article_jobs WHERE status='queued'"),
    failed: await count("SELECT COUNT(*) n FROM articles WHERE status = 'failed'"),
  });
}));

// IndexNow mensyaratkan key 8-128 karakter [a-zA-Z0-9-] agar bisa jadi nama file.
const INDEXNOW_KEY_RE = /^[a-zA-Z0-9-]{8,128}$/;
function invalidIndexNowKey(value) {
  const key = String(value || '').trim();
  return key && !INDEXNOW_KEY_RE.test(key)
    ? 'IndexNow key harus 8-128 karakter, hanya huruf, angka, dan tanda hubung'
    : null;
}

router.get('/websites', requireAuth, handle(async (req, res) => {
  const rows = await db.all(`SELECT id, name, url, username, last_status, created_at,
      indexnow_key, gsc_site_url, gsc_sitemap_url
    FROM websites ORDER BY id DESC`);
  // Secret tidak pernah dikirim ke browser: cukup penanda terisi/belum.
  res.json(rows.map(({ indexnow_key, ...rest }) => ({
    ...rest,
    has_indexnow_key: Boolean(String(indexnow_key || '').trim()),
  })));
}));

router.post('/websites', requireAuth, handle(async (req, res) => {
  const {
    name, url, username, app_password,
    indexnow_key, gsc_site_url, gsc_sitemap_url,
  } = req.body || {};
  if (!name || !url || !username || !app_password) {
    return res.status(400).json({ error: 'name, url, username, app_password wajib diisi' });
  }
  if (!/^https?:\/\//i.test(url)) {
    return res.status(400).json({ error: 'URL harus diawali http:// atau https://' });
  }
  const keyError = invalidIndexNowKey(indexnow_key);
  if (keyError) return res.status(400).json({ error: keyError });
  const info = await db.run(`INSERT INTO websites
    (name, url, username, app_password, indexnow_key, gsc_site_url, gsc_sitemap_url)
    VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [name, url, username, app_password,
      String(indexnow_key || '').trim() || null,
      String(gsc_site_url || '').trim() || null,
      String(gsc_sitemap_url || '').trim() || null]);
  res.status(201).json({ id: info.lastInsertRowid });
}));

// Perbarui kredensial kanal index tanpa menyentuh data WordPress.
router.put('/websites/:id/index-config', requireAuth, handle(async (req, res) => {
  const site = await db.get('SELECT * FROM websites WHERE id = ?', [req.params.id]);
  if (!site) return res.status(404).json({ error: 'Website tidak ditemukan' });
  const { indexnow_key, gsc_site_url, gsc_sitemap_url } = req.body || {};
  const keyError = invalidIndexNowKey(indexnow_key);
  if (keyError) return res.status(400).json({ error: keyError });

  await db.run(`UPDATE websites SET
      indexnow_key = ?, gsc_site_url = ?, gsc_sitemap_url = ?
    WHERE id = ?`,
    [
      typeof indexnow_key === 'string' ? indexnow_key.trim() || null : site.indexnow_key,
      typeof gsc_site_url === 'string' ? gsc_site_url.trim() || null : site.gsc_site_url,
      typeof gsc_sitemap_url === 'string' ? gsc_sitemap_url.trim() || null : site.gsc_sitemap_url,
      site.id,
    ]);
  res.json({ ok: true });
}));

// Verifikasi file {key}.txt di root domain. Tidak memanggil IndexNow API.
router.post('/websites/:id/test-indexnow', requireAuth, handle(async (req, res) => {
  const site = await db.get('SELECT * FROM websites WHERE id = ?', [req.params.id]);
  if (!site) return res.status(404).json({ error: 'Website tidak ditemukan' });
  res.json(await indexNow.verifyKey(site.url, site));
}));

// Verifikasi service account punya akses ke property Search Console website ini.
router.post('/websites/:id/test-gsc', requireAuth, handle(async (req, res) => {
  const site = await db.get('SELECT * FROM websites WHERE id = ?', [req.params.id]);
  if (!site) return res.status(404).json({ error: 'Website tidak ditemukan' });
  if (!(await gsc.isConfigured())) {
    return res.json({ ok: false, message: 'Service account Search Console belum dikonfigurasi. Simpan dulu di tab Pengaturan.' });
  }
  const siteUrl = String(site.gsc_site_url || '').trim() || (() => {
    try { return new URL(site.url).origin + '/'; } catch { return ''; }
  })();
  if (!siteUrl) return res.status(400).json({ error: 'URL website tidak valid' });
  res.json(await gsc.verifyAccess(siteUrl));
}));

// ---------- Pengaturan global (service account Search Console) ----------
router.get('/settings/gsc', requireAuth, handle(async (req, res) => {
  const cfg = await gsc.config();
  const creds = gsc.parseCredentials(cfg);
  res.json({
    configured: Boolean(creds),
    email: creds?.email || '',
    source: cfg.source,
    has_json: Boolean(cfg.json),
    has_private_key: Boolean(cfg.key),
    sitemap_url: cfg.sitemapUrl || '',
    encryption: vault.isAvailable() ? 'aes-256-gcm' : 'plain',
  });
}));

router.put('/settings/gsc', requireAuth, handle(async (req, res) => {
  const { service_account_json, client_email, private_key, sitemap_url } = req.body || {};

  if (service_account_json !== undefined && String(service_account_json).trim()) {
    const raw = String(service_account_json).trim();
    const parsed = gsc.parseCredentials({ json: raw });
    if (!parsed) {
      return res.status(400).json({ error: 'JSON service account tidak valid. Pastikan berisi client_email dan private_key.' });
    }
  } else if (private_key !== undefined && String(private_key).trim()) {
    const email = String(client_email || '').trim();
    if (!email) return res.status(400).json({ error: 'client_email wajib diisi bersama private_key' });
    if (!gsc.parseCredentials({ email, key: private_key })) {
      return res.status(400).json({ error: 'private_key tidak terbaca sebagai kunci RSA' });
    }
  }

  await settingsStore.saveGscConfig({
    service_account_json,
    client_email,
    private_key,
    sitemap_url,
  });
  const cfg = await gsc.config();
  const creds = gsc.parseCredentials(cfg);
  res.json({ ok: true, configured: Boolean(creds), email: creds?.email || '', source: cfg.source });
}));

router.delete('/settings/gsc', requireAuth, handle(async (req, res) => {
  await settingsStore.clearGscConfig();
  res.json({ ok: true });
}));


router.post('/websites/:id/test', requireAuth, handle(async (req, res) => {
  const site = await db.get('SELECT * FROM websites WHERE id = ?', [req.params.id]);
  if (!site) return res.status(404).json({ error: 'Website tidak ditemukan' });
  const result = await testConnection(site);
  await db.run('UPDATE websites SET last_status = ? WHERE id = ?',
    [result.ok ? 'connected' : 'failed', site.id]);
  res.json(result);
}));

router.delete('/websites/:id', requireAuth, handle(async (req, res) => {
  await db.run('DELETE FROM websites WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
}));

router.post('/articles/generate', requireAuth, handle(async (req, res) => {
  const { keyword, audience, location, website_id, contact_name, contact_phone } = req.body || {};
  if (!keyword || !String(keyword).trim()) {
    return res.status(400).json({ error: 'Keyword wajib diisi' });
  }
  const article = await generateAndSave({ keyword, audience, location, websiteId: website_id, contactName: contact_name, contactPhone: contact_phone });
  res.status(201).json(article);
}));

router.post('/articles/generate-bulk', requireAuth, handle(async (req, res) => {
  const { keywords, audience, location, website_id, mode = 'scheduled', date, times, contact_name, contact_phone } = req.body || {};
  const list = String(keywords || '')
    .split(/\r?\n|,/)
    .map(k => k.trim())
    .filter(Boolean)
    .filter((k, i, arr) => arr.findIndex(v => v.toLowerCase().replace(/\s+/g, ' ') === k.toLowerCase().replace(/\s+/g, ' ')) === i);
  if (!list.length) return res.status(400).json({ error: 'Masukkan minimal satu kata kunci' });
  if (list.length > 5) {
    return res.status(400).json({ error: 'Satu batch maksimal 5 keyword' });
  }
  if (!website_id) return res.status(400).json({ error: 'Pilih website tujuan' });

  const normalized = k => k.toLowerCase().replace(/\s+/g, ' ').trim();
  const knownArticles = await db.all('SELECT keyword FROM articles WHERE website_id=?', [website_id]);
  const knownJobs = await db.all("SELECT keyword FROM article_jobs WHERE website_id=? AND status!='cancelled'", [website_id]);
  const used = new Set([...knownArticles, ...knownJobs].map(r => normalized(r.keyword)));
  const duplicateKeywords = list.filter(k => used.has(normalized(k)));
  if (duplicateKeywords.length) {
    return res.status(409).json({
      error: `Keyphrase sudah pernah dipakai: ${duplicateKeywords.join(', ')}. Gunakan keyphrase yang berbeda untuk setiap artikel.`,
    });
  }

  const site = await db.get('SELECT * FROM websites WHERE id = ?', [website_id]);
  if (!site) return res.status(404).json({ error: 'Website tidak ditemukan' });

  const jobs = [];

  for (const keyword of list) {
    const next = await nextAvailableSlot(website_id);
    const iso = next.slot;

    const pending = await db.run(`INSERT INTO article_jobs
      (website_id, keyword, audience, location, scheduled_at, status)
      VALUES (?, ?, ?, ?, ?, 'pending')`,
      [website_id, keyword, audience || null, location || null, iso]);
    const jobId = pending.lastInsertRowid;

    let article;
    try {
      await db.run("UPDATE article_jobs SET status='processing', error=NULL, updated_at=NOW() WHERE id=?", [jobId]);
      article = await generateAndSave({ keyword, audience, location, websiteId: website_id, contactName: contact_name, contactPhone: contact_phone });
      validateGeneratedArticle(article);
    } catch (err) {
      await db.run("UPDATE article_jobs SET status='failed', error=?, updated_at=NOW() WHERE id=?", [err.message, jobId]);
      jobs.push({ id: jobId, keyword, scheduled_at: iso, status: 'failed', error: err.message });
      continue;
    }

    await db.run("UPDATE article_jobs SET status='queued', generated_article_id=?, error=NULL, updated_at=NOW() WHERE id=?", [article.id, jobId]);
    jobs.push({ id: jobId, keyword, scheduled_at: iso, status: 'queued', article_id: article.id });
  }

  res.status(201).json({ ok: true, jobs });
}));

router.post('/jobs/:id/regenerate', requireAuth, handle(async (req, res) => {
  const job = await db.get('SELECT * FROM article_jobs WHERE id=?', [req.params.id]);
  if (!job) return res.status(404).json({ error: 'Keyword tidak ditemukan' });
  if (!['pending', 'failed'].includes(job.status)) {
    return res.status(409).json({ error: 'Hanya keyword yang belum di-generate atau gagal yang dapat di-generate ulang' });
  }

  await db.run("UPDATE article_jobs SET status='processing', error=NULL, updated_at=NOW() WHERE id=?", [job.id]);
  try {
    const previousArticle = job.generated_article_id
      ? await getArticle(job.generated_article_id)
      : null;
    const article = await generateAndSave({
      keyword: job.keyword,
      audience: job.audience,
      location: job.location,
      websiteId: job.website_id,
      metaDescriptionOverride: previousArticle?.meta_description,
    });
    validateGeneratedArticle(article);
    await db.run("UPDATE article_jobs SET status='queued', generated_article_id=?, error=NULL, updated_at=NOW() WHERE id=?", [article.id, job.id]);
    res.status(201).json({ ok: true, job_id: job.id, article_id: article.id, status: 'queued' });
  } catch (err) {
    await db.run("UPDATE article_jobs SET status='failed', error=?, updated_at=NOW() WHERE id=?", [err.message, job.id]);
    return res.status(err.status || 502).json({ error: err.message, job_id: job.id, status: 'failed' });
  }
}));

router.post('/jobs/:id/retry-publish', requireAuth, handle(async (req, res) => {
  const job = await db.get('SELECT * FROM article_jobs WHERE id=?', [req.params.id]);
  if (!job) return res.status(404).json({ error: 'Keyword tidak ditemukan' });
  if (job.status !== 'failed' || !job.generated_article_id) {
    return res.status(409).json({ error: 'Hanya artikel yang gagal dikirim ke WordPress yang dapat dikirim ulang' });
  }

  const article = await getArticle(job.generated_article_id);
  const site = await db.get('SELECT * FROM websites WHERE id=?', [job.website_id]);
  if (!article || !site) return res.status(404).json({ error: 'Artikel atau website tidak ditemukan' });

  await db.run("UPDATE article_jobs SET status='processing', error=NULL, updated_at=NOW() WHERE id=?", [job.id]);
  try {
    await assertNotDuplicate(article, false);
    const result = await createDraft(site, article, 'publish');
    if (!result.ok) throw Object.assign(new Error(result.message), { status: result.status });

    await db.run("UPDATE articles SET status='published', wp_post_id=?, wp_link=?, error=NULL, updated_at=NOW() WHERE id=?",
      [result.id, result.link, article.id]);
    await db.run("UPDATE article_jobs SET status='published', published_article_id=?, published_at=?, error=NULL, updated_at=NOW() WHERE id=?",
      [article.id, new Date().toISOString(), job.id]);
    await indexMonitor.afterPublish({ ...article, website_id: site.id, wp_link: result.link });
    res.json({ ok: true, job_id: job.id, article_id: article.id, status: 'published' });
  } catch (err) {
    await db.run("UPDATE article_jobs SET status='failed', error=?, updated_at=NOW() WHERE id=?", [err.message, job.id]);
    await db.run("UPDATE articles SET status='failed', error=?, updated_at=NOW() WHERE id=?", [err.message, article.id]);
    return res.status(err.status || 502).json({ error: err.message, job_id: job.id, status: 'failed' });
  }
}));

router.post('/cron/process-scheduled', handle(async (req, res) => {
  const loggedIn = Boolean(readUserId(req));
  if (process.env.CRON_SECRET && !loggedIn) {
    const auth = req.get('authorization') || '';
    if (auth !== `Bearer ${process.env.CRON_SECRET}`) {
      return res.status(401).json({ error: 'CRON_SECRET tidak cocok' });
    }
  }
  await syncMissingWordPressArticles();

  const now = new Date();
  const due = await db.all(
    "SELECT * FROM article_jobs WHERE status='queued' AND scheduled_at<=? ORDER BY scheduled_at ASC",
    [now.toISOString()]);
  const processed = [];

  for (const job of due) {
    try {
      await db.run("UPDATE article_jobs SET status='processing', updated_at=NOW() WHERE id=?", [job.id]);
      let article = job.generated_article_id
        ? await getArticle(job.generated_article_id)
        : null;
      if (!article) {
        article = await generateAndSave({
          keyword: job.keyword,
          audience: job.audience,
          location: job.location,
          websiteId: job.website_id,
        });
        await db.run("UPDATE article_jobs SET generated_article_id=? WHERE id=?", [article.id, job.id]);
      }
      validateGeneratedArticle(article);
      const site = await db.get('SELECT * FROM websites WHERE id = ?', [job.website_id]);
      if (!site) throw new Error('Website tujuan tidak ditemukan');
      await wait(10 * 1000);
      await assertNotDuplicate(article, false);
      const result = await createDraft(site, article, 'publish');
      if (!result.ok) throw new Error(result.message);

      await db.run("UPDATE articles SET status='published', wp_post_id=?, wp_link=?, error=NULL, updated_at=NOW() WHERE id=?",
        [result.id, result.link, article.id]);
      await db.run("UPDATE article_jobs SET status='published', published_article_id=?, published_at=?, updated_at=NOW() WHERE id=?",
        [article.id, now.toISOString(), job.id]);
      await indexMonitor.afterPublish({ ...article, website_id: site.id, wp_link: result.link });
      processed.push({ id: job.id, keyword: job.keyword, published: result.link });
    } catch (err) {
      if (err.aiGenerationFailure) {
        // Generate gagal (mis. AI high demand): hapus job & artikel terkait dari Supabase.
        if (job.generated_article_id) await deleteArticleAndLinkedJobs(job.generated_article_id);
        await db.run('DELETE FROM article_jobs WHERE id=?', [job.id]);
        processed.push({ id: job.id, keyword: job.keyword, failed: err.message, deleted: true });
      } else {
        await db.run("UPDATE article_jobs SET status='failed', error=?, updated_at=NOW() WHERE id=?",
          [err.message, job.id]);
        processed.push({ id: job.id, keyword: job.keyword, failed: err.message });
      }
    }
  }

  // Pantau status index URL yang sudah tayang (read-only, tidak memaksa index).
  let index = [];
  try {
    index = await indexMonitor.processDue(2);
  } catch (err) {
    index = [{ ok: false, error: err.message }];
  }
  res.json({ ok: true, processed, index });
}));

router.get('/articles', requireAuth, handle(async (req, res) => {
  await syncMissingWordPressArticles();
  const rows = await db.all(`SELECT a.id, a.keyword, a.title, a.seo_score, a.geo_score, a.status, a.wp_link, a.created_at,
    a.needs_refresh,
    w.name AS website_name,
    ix.status AS index_status, ix.coverage_state AS index_coverage,
    (SELECT j.scheduled_at FROM article_jobs j
      WHERE j.generated_article_id = a.id OR j.published_article_id = a.id
      ORDER BY j.id DESC LIMIT 1) AS scheduled_at
    FROM articles a
    LEFT JOIN websites w ON w.id = a.website_id
    LEFT JOIN index_submissions ix ON ix.article_id = a.id
    ORDER BY a.id ASC LIMIT 100`);
  res.json(rows);
}));

router.get('/jobs', requireAuth, handle(async (req, res) => {
  await syncMissingWordPressArticles();
  const rows = await db.all(`SELECT j.id, j.website_id, w.name AS website_name,
    j.keyword, j.scheduled_at, j.status, j.generated_article_id, j.published_article_id, j.published_at, j.error, j.created_at
    ,a.title AS article_title, a.meta_description AS article_meta_description,
    a.seo_score AS article_seo_score, a.geo_score AS article_geo_score,
    a.status AS article_status, a.wp_link AS article_wp_link
    FROM article_jobs j
    LEFT JOIN websites w ON w.id = j.website_id
    LEFT JOIN articles a ON a.id = COALESCE(j.generated_article_id, j.published_article_id)
    ORDER BY j.id ASC`);
  res.json(rows);
}));

router.get('/articles/:id', requireAuth, handle(async (req, res) => {
  const row = await getArticle(req.params.id);
  if (!row) return res.status(404).json({ error: 'Artikel tidak ditemukan' });
  const sync = await syncWordPressDeletion(row);
  if (sync.deleted) return res.status(404).json({ error: 'Artikel sudah dihapus di WordPress dan dihapus dari sistem.' });
  res.json(await getArticle(req.params.id));
}));

router.put('/articles/:id', requireAuth, handle(async (req, res) => {
  const row = await getArticle(req.params.id);
  if (!row) return res.status(404).json({ error: 'Artikel tidak ditemukan' });
  const b = req.body || {};
  const next = {
    title: b.title ?? row.title,
    meta_title: b.meta_title ?? row.meta_title,
    meta_description: (b.meta_description ?? row.meta_description ?? '').toString().replace(/\s+/g, ' ').replace(/\.{3,}|…/g, '').trim(),
    slug: b.slug ?? row.slug,
    content_html: b.content_html ?? row.content_html,
    faq: [],
  };
  const report = checkArticle(next, row.keyword);
  await db.run(`UPDATE articles SET title=?, meta_title=?, meta_description=?, slug=?, content_html=?,
    seo_score=?, geo_score=?, seo_report=?, content_fp=?, status='generated', updated_at=NOW() WHERE id=?`,
    [next.title, next.meta_title, next.meta_description, next.slug, next.content_html,
      report.seoScore, report.geoScore, JSON.stringify(report), fingerprint(next.content_html), row.id]);
  res.json(await getArticle(row.id));
}));

router.post('/articles/bulk-delete', requireAuth, handle(async (req, res) => {
  const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
  const ids = [...new Set(rawIds.map(v => Number(v)).filter(n => Number.isInteger(n) && n > 0))];
  if (!ids.length) {
    return res.status(400).json({ error: 'Pilih minimal satu artikel untuk dihapus.' });
  }

  const deleted = [];
  const skipped = [];

  for (const id of ids) {
    const row = await getArticle(id);
    if (!row) {
      skipped.push({ id, reason: 'Artikel tidak ditemukan' });
      continue;
    }
    if (row.status !== 'generated' || row.wp_post_id) {
      skipped.push({ id, reason: 'Bukan artikel mengantre' });
      continue;
    }
    const activeJob = await db.get(
      `SELECT id FROM article_jobs
        WHERE (generated_article_id = ? OR published_article_id = ?)
          AND status IN ('processing', 'published')
        LIMIT 1`,
      [id, id]
    );
    if (activeJob) {
      skipped.push({ id, reason: 'Sedang diproses atau sudah terpublish' });
      continue;
    }
    const ok = await deleteArticleAndLinkedJobs(id);
    if (ok) deleted.push(id);
    else skipped.push({ id, reason: 'Gagal menghapus artikel' });
  }

  res.json({ ok: true, deleted, skipped });
}));

router.delete('/articles/:id', requireAuth, handle(async (req, res) => {
  const row = await getArticle(req.params.id);
  if (!row) return res.status(404).json({ error: 'Artikel tidak ditemukan' });
  if (row.status !== 'generated' || row.wp_post_id) {
    return res.status(409).json({ error: 'Hanya artikel yang masih mengantre (Menunggu) yang dapat dihapus.' });
  }
  const activeJob = await db.get(
    `SELECT id, status FROM article_jobs
      WHERE (generated_article_id = ? OR published_article_id = ?)
        AND status IN ('processing', 'published')
      LIMIT 1`,
    [row.id, row.id]
  );
  if (activeJob) {
    return res.status(409).json({ error: 'Artikel sedang diproses atau sudah terpublish dan tidak dapat dihapus.' });
  }
  const deleted = await deleteArticleAndLinkedJobs(row.id);
  if (!deleted) return res.status(404).json({ error: 'Artikel tidak ditemukan' });
  res.json({ ok: true, id: row.id });
}));

// Tahan publish bila isi artikel terlalu mirip artikel lain di website yang sama.
// Near-duplicate adalah penyebab utama status "Crawled - currently not indexed".
async function assertNotDuplicate(article, override) {
  if (override === true) return null;
  const dup = await findDuplicate(article);
  if (!dup) return null;
  const err = new Error(
    `Artikel mirip ${dup.percent}% dengan artikel #${dup.id} ("${dup.keyword}"). ` +
    'Perbaiki agar unik dulu, atau kirim { "allow_duplicate": true } bila memang disengaja.'
  );
  err.status = 409;
  err.duplicate = dup;
  throw err;
}

router.post('/articles/:id/draft', requireAuth, handle(async (req, res) => {
  const row = await getArticle(req.params.id);
  if (!row) return res.status(404).json({ error: 'Artikel tidak ditemukan' });
  const websiteId = req.body?.website_id || row.website_id;
  const site = websiteId ? await db.get('SELECT * FROM websites WHERE id = ?', [websiteId]) : null;
  if (!site) return res.status(400).json({ error: 'Pilih website WordPress dulu' });

  const publish = req.body?.publish === true;
  const wpStatus = publish ? 'publish' : 'draft';
  if (publish) await assertNotDuplicate(row, req.body?.allow_duplicate === true);
  const result = await createDraft(site, row, wpStatus);
  if (!result.ok) {
    await db.run("UPDATE articles SET status='failed', error=?, updated_at=NOW() WHERE id=?",
      [result.message, row.id]);
    return res.status(result.status || 502).json({ error: result.message });
  }
  const newStatus = publish ? 'published' : 'draft_wp';
  await db.run(`UPDATE articles SET status=?, wp_post_id=?, wp_link=?, error=NULL, website_id=?,
    updated_at=NOW() WHERE id=?`,
    [newStatus, result.id, result.link, site.id, row.id]);
  if (publish) await indexMonitor.afterPublish({ ...row, website_id: site.id, wp_link: result.link });
  res.json(await getArticle(row.id));
}));

router.post('/articles/:id/refresh-meta', requireAuth, handle(async (req, res) => {
  const row = await getArticle(req.params.id);
  if (!row) return res.status(404).json({ error: 'Artikel tidak ditemukan' });

  const metaDescription = buildMetaDescription({
    keyword: row.keyword,
  }, 150);
  const report = checkArticle({ ...row, meta_description: metaDescription }, row.keyword);
  await db.run(
    "UPDATE articles SET meta_description=?, seo_report=?, updated_at=NOW() WHERE id=?",
    [metaDescription, JSON.stringify(report), row.id]
  );
  res.json(await getArticle(row.id));
}));

router.post('/articles/:id/sync-yoast', requireAuth, handle(async (req, res) => {
  const row = await getArticle(req.params.id);
  if (!row) return res.status(404).json({ error: 'Artikel tidak ditemukan' });
  const websiteId = row.website_id;
  const site = websiteId ? await db.get('SELECT * FROM websites WHERE id = ?', [websiteId]) : null;
  if (!site) return res.status(400).json({ error: 'Website WordPress artikel ini tidak ditemukan' });

  const result = await syncYoast(site, row);
  if (!result.ok) {
    return res.status(result.status || 502).json({ error: result.message });
  }
  res.json({ ok: true, id: result.id, link: result.link });
}));

// ---------- Pemantauan index (IndexNow + URL Inspection GSC) ----------
router.get('/index/status', requireAuth, handle(async (req, res) => {
  res.json(await indexMonitor.stats());
}));

router.get('/index/submissions', requireAuth, handle(async (req, res) => {
  const rows = await db.all(`SELECT ix.*, a.keyword, w.name AS website_name
    FROM index_submissions ix
    LEFT JOIN articles a ON a.id = ix.article_id
    LEFT JOIN websites w ON w.id = ix.website_id
    ORDER BY ix.id DESC LIMIT 200`);
  res.json(rows);
}));

router.post('/articles/:id/check-index', requireAuth, handle(async (req, res) => {
  const article = await getArticle(req.params.id);
  if (!article) return res.status(404).json({ error: 'Artikel tidak ditemukan' });
  if (!article.wp_link) return res.status(400).json({ error: 'Artikel belum punya URL WordPress' });

  const submissionId = await indexMonitor.enqueue(article.wp_link, {
    websiteId: article.website_id,
    articleId: article.id,
  });
  const row = await db.get('SELECT * FROM index_submissions WHERE id = ?', [submissionId]);
  const result = await indexMonitor.check(row);
  if (result.status === 'indexed') {
    await db.run('UPDATE articles SET needs_refresh=0 WHERE id=?', [article.id]);
  }
  res.json({ ok: true, ...result });
}));

// Kirim ulang URL ke IndexNow + sitemap. Tidak menjamin Google langsung crawl.
router.post('/articles/:id/resubmit-index', requireAuth, handle(async (req, res) => {
  const article = await getArticle(req.params.id);
  if (!article) return res.status(404).json({ error: 'Artikel tidak ditemukan' });
  if (!article.wp_link) return res.status(400).json({ error: 'Artikel belum punya URL WordPress' });
  await indexMonitor.enqueue(article.wp_link, { websiteId: article.website_id, articleId: article.id });
  const results = await indexMonitor.push(article.wp_link, article.website_id);
  res.json({ ok: true, url: article.wp_link, results });
}));

async function getArticle(id) {
  const row = await db.get('SELECT * FROM articles WHERE id = ?', [id]);
  if (row && row.seo_report) row.seo_report = JSON.parse(row.seo_report);
  return row;
}

async function deleteArticleAndLinkedJobs(articleId) {
  await db.run('DELETE FROM article_jobs WHERE generated_article_id=? OR published_article_id=?', [articleId, articleId]);
  const result = await db.run('DELETE FROM articles WHERE id=?', [articleId]);
  return result.changes > 0;
}

async function syncWordPressDeletion(article) {
  if (!article?.wp_post_id) return { deleted: false, checked: false };
  const site = article.website_id ? await db.get('SELECT * FROM websites WHERE id = ?', [article.website_id]) : null;
  if (!site) return { deleted: false, checked: false, reason: 'website_not_found' };

  const post = await getPost(site, article.wp_post_id);
  if (post.ok) {
    if (post.post?.status === 'trash') {
      await deleteArticleAndLinkedJobs(article.id);
      return { deleted: true, checked: true, reason: 'wordpress_post_trashed' };
    }
    return { deleted: false, checked: true, status: post.post?.status || null };
  }

  if (isMissingPost(post)) {
    await deleteArticleAndLinkedJobs(article.id);
    return { deleted: true, checked: true, reason: post.message };
  }

  return { deleted: false, checked: true, error: post.message, status: post.status };
}

async function syncMissingWordPressArticles(limit = 100) {
  const rows = await db.all(
    "SELECT id, website_id, wp_post_id FROM articles WHERE wp_post_id IS NOT NULL AND website_id IS NOT NULL ORDER BY updated_at DESC LIMIT ?",
    [limit]
  );
  let deleted = 0;
  let checked = 0;
  for (const row of rows) {
    const result = await syncWordPressDeletion(row);
    if (result.checked) checked++;
    if (result.deleted) deleted++;
  }
  return { checked, deleted };
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

module.exports = router;
