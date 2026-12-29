CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS websites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  username TEXT NOT NULL,
  app_password TEXT NOT NULL,
  last_status TEXT,
  indexnow_key TEXT,
  gsc_site_url TEXT,
  gsc_sitemap_url TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  website_id INTEGER REFERENCES websites(id) ON DELETE SET NULL,
  keyword TEXT NOT NULL,
  title TEXT,
  meta_title TEXT,
  meta_description TEXT,
  slug TEXT,
  content_html TEXT,
  seo_score INTEGER,
  geo_score INTEGER,
  seo_report TEXT,
  status TEXT NOT NULL DEFAULT 'generated',
  wp_post_id INTEGER,
  wp_link TEXT,
  error TEXT,
  content_fp TEXT,
  needs_refresh INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS article_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  website_id INTEGER REFERENCES websites(id) ON DELETE SET NULL,
  keyword TEXT NOT NULL,
  audience TEXT,
  location TEXT,
  scheduled_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  generated_article_id INTEGER REFERENCES articles(id) ON DELETE SET NULL,
  published_article_id INTEGER,
  published_at TEXT,
  error TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS index_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT UNIQUE NOT NULL,
  host TEXT NOT NULL,
  site_url TEXT NOT NULL,
  website_id INTEGER REFERENCES websites(id) ON DELETE SET NULL,
  article_id INTEGER REFERENCES articles(id) ON DELETE CASCADE,
  status TEXT,
  submit_state TEXT NOT NULL DEFAULT 'queued',
  verdict TEXT,
  coverage_state TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  last_submitted_at TEXT,
  last_checked_at TEXT,
  last_crawl_at TEXT,
  next_check_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_index_submissions_due ON index_submissions (next_check_at);
