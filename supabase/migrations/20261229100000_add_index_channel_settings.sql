-- Konfigurasi kanal index yang bisa diisi lewat UI:
--   * websites.indexnow_key / gsc_site_url / gsc_sitemap_url  -> per website
--   * settings (key-value)                                    -> service account GSC global
CREATE TABLE IF NOT EXISTS public.settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.websites
  ADD COLUMN IF NOT EXISTS indexnow_key TEXT,
  ADD COLUMN IF NOT EXISTS gsc_site_url TEXT,
  ADD COLUMN IF NOT EXISTS gsc_sitemap_url TEXT;
