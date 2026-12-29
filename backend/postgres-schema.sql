CREATE TABLE IF NOT EXISTS users (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS websites (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  username TEXT NOT NULL,
  app_password TEXT NOT NULL,
  last_status TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS articles (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  website_id BIGINT REFERENCES websites(id) ON DELETE SET NULL,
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
  wp_post_id BIGINT,
  wp_link TEXT,
  error TEXT,
  content_fp TEXT,
  needs_refresh INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS article_jobs (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  website_id BIGINT REFERENCES websites(id) ON DELETE SET NULL,
  keyword TEXT NOT NULL,
  audience TEXT,
  location TEXT,
  scheduled_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  generated_article_id BIGINT REFERENCES articles(id) ON DELETE SET NULL,
  published_article_id BIGINT,
  published_at TIMESTAMPTZ,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE article_jobs
  ADD COLUMN IF NOT EXISTS generated_article_id BIGINT REFERENCES articles(id) ON DELETE SET NULL;

ALTER TABLE articles
  ADD COLUMN IF NOT EXISTS content_fp TEXT,
  ADD COLUMN IF NOT EXISTS needs_refresh INTEGER NOT NULL DEFAULT 0;

ALTER TABLE websites
  ADD COLUMN IF NOT EXISTS indexnow_key TEXT,
  ADD COLUMN IF NOT EXISTS gsc_site_url TEXT,
  ADD COLUMN IF NOT EXISTS gsc_sitemap_url TEXT;

-- Antrian pemantauan status index Google / IndexNow per URL yang sudah tayang.
CREATE TABLE IF NOT EXISTS index_submissions (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  url TEXT UNIQUE NOT NULL,
  host TEXT NOT NULL,
  site_url TEXT NOT NULL,
  website_id BIGINT REFERENCES websites(id) ON DELETE SET NULL,
  article_id BIGINT REFERENCES articles(id) ON DELETE CASCADE,
  status TEXT,
  submit_state TEXT NOT NULL DEFAULT 'queued',
  verdict TEXT,
  coverage_state TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  last_submitted_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,
  last_crawl_at TIMESTAMPTZ,
  next_check_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_index_submissions_due ON index_submissions (next_check_at);
CREATE INDEX IF NOT EXISTS idx_articles_needs_refresh ON articles (website_id, needs_refresh);
