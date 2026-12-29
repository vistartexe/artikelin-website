-- Auto-indexing: fingerprint konten untuk deteksi duplikat + antrian pemantauan index.
ALTER TABLE public.articles
  ADD COLUMN IF NOT EXISTS content_fp TEXT,
  ADD COLUMN IF NOT EXISTS needs_refresh INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.index_submissions (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  url TEXT UNIQUE NOT NULL,
  host TEXT NOT NULL,
  site_url TEXT NOT NULL,
  website_id BIGINT REFERENCES public.websites(id) ON DELETE SET NULL,
  article_id BIGINT REFERENCES public.articles(id) ON DELETE CASCADE,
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

CREATE INDEX IF NOT EXISTS idx_index_submissions_due ON public.index_submissions (next_check_at);
CREATE INDEX IF NOT EXISTS idx_articles_needs_refresh ON public.articles (website_id, needs_refresh);
