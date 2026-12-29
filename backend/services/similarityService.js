// Deteksi konten nyaris duplikat antar artikel dalam satu website.
// Dipakai sebelum publish: artikel yang terlalu mirip ditahan agar tidak
// memicu "Crawled - currently not indexed" massal di Google.
const db = require('../db');

const SHINGLE_SIZE = 5;
const MAX_SHINGLES = 900;
const STOPWORDS = new Set((
  'dan atau yang untuk pada dengan dari di ke ini itu adalah akan tidak juga dalam sebagai oleh karena agar bagi para serta lebih dapat sudah belum telah kita kami anda mereka saya dia nya pun sih deh kah lah the and for with from this that will not are was you your our they have has had but'
).split(/\s+/));

const NEGATIVE_STATUSES = ['generated', 'draft_wp', 'published'];

function toTokens(html) {
  const text = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ');
  return text
    .split(' ')
    .filter(word => word.length > 2 && !STOPWORDS.has(word) && !/^\d+$/.test(word));
}

function fnv1a(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0;
  }
  return hash.toString(16);
}

// Fingerprint disimpan sebagai JSON array hash shingle (5 kata) agar hemat ruang.
function fingerprint(html) {
  const tokens = toTokens(html);
  const hashes = new Set();
  for (let i = 0; i + SHINGLE_SIZE <= tokens.length && hashes.size < MAX_SHINGLES; i++) {
    hashes.add(fnv1a(tokens.slice(i, i + SHINGLE_SIZE).join(' ')));
  }
  return JSON.stringify([...hashes]);
}

function parse(value) {
  if (!value) return new Set();
  try {
    const list = typeof value === 'string' ? JSON.parse(value) : value;
    return new Set(Array.isArray(list) ? list : []);
  } catch {
    return new Set();
  }
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) if (large.has(item)) intersection++;
  const union = a.size + b.size - intersection;
  return union ? intersection / union : 0;
}

async function backfillFingerprints(websiteId, excludeArticleId, limit = 100) {
  const rows = await db.all(
    `SELECT id, content_html FROM articles
      WHERE website_id = ? AND id <> ? AND content_fp IS NULL AND content_html IS NOT NULL
      LIMIT ?`,
    [websiteId, excludeArticleId, limit]
  );
  for (const row of rows) {
    await db.run('UPDATE articles SET content_fp = ? WHERE id = ?', [fingerprint(row.content_html), row.id]);
  }
}

// Mengembalikan { id, keyword, similarity } artikel paling mirip bila melewati threshold.
async function findDuplicate(article, options = {}) {
  if (!article?.website_id || !article?.content_html) return null;
  const threshold = Number(options.threshold ?? process.env.SIMILARITY_THRESHOLD ?? 0.6);
  if (!Number.isFinite(threshold) || threshold <= 0) return null;

  await backfillFingerprints(article.website_id, article.id);

  const placeholders = NEGATIVE_STATUSES.map(() => '?').join(',');
  const rows = await db.all(
    `SELECT id, keyword, title, content_fp FROM articles
      WHERE website_id = ? AND id <> ? AND content_fp IS NOT NULL AND status IN (${placeholders})`,
    [article.website_id, article.id, ...NEGATIVE_STATUSES]
  );

  const target = parse(fingerprint(article.content_html));
  let best = null;
  for (const row of rows) {
    const score = jaccard(target, parse(row.content_fp));
    if (!best || score > best.similarity) best = { id: row.id, keyword: row.keyword, title: row.title, similarity: score };
  }
  if (!best || best.similarity < threshold) return null;
  return { ...best, threshold, percent: Math.round(best.similarity * 100) };
}

module.exports = { fingerprint, jaccard, findDuplicate, backfillFingerprints, toTokens };
