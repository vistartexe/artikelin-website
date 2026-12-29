🌐 **Bahasa:**

[English](README.md) | Bahasa Indonesia

# Artikelin — SEO & GEO Automation Studio

**Artikelin** adalah aplikasi web full-stack untuk mengotomatisasi pembuatan artikel menggunakan **Google Gemini**, melakukan evaluasi kualitas **SEO (Search Engine Optimization)** dan **GEO (Generative Engine Optimization)**, menjadwalkan antrean publikasi otomatis, serta mengirim draf atau menerbitkan artikel langsung ke **WordPress** lengkap dengan sinkronisasi metadata Yoast SEO.

---

## Daftar Isi

- [Ringkasan & Fitur Utama](#ringkasan--fitur-utama)
- [Teknologi yang Digunakan](#teknologi-yang-digunakan)
- [Struktur Proyek](#struktur-proyek)
- [Persyaratan](#persyaratan)
- [Menjalankan Secara Lokal](#menjalankan-secara-lokal)
- [Variabel Lingkungan (.env)](#variabel-lingkungan-env)
- [Pengaturan Database (SQLite & Supabase/PostgreSQL)](#pengaturan-database-sqlite--supabasepostgresql)
- [Auto-Indexing (IndexNow & Google Search Console)](#auto-indexing-indexnow--google-search-console)
- [Deployment & Penjadwalan Otomatis](#deployment--penjadwalan-otomatis)
- [Workflow n8n Pendamping](#workflow-n8n-pendamping)
- [Catatan Keamanan](#catatan-keamanan)

---

## Ringkasan & Fitur Utama

- **Pembuatan Artikel Berbasis AI:** Menghasilkan artikel Bahasa Indonesia yang terstruktur, natural, dan *answer-first* menggunakan Google Gemini API (default `gemini-3.5-flash-lite`), lengkap dengan heading H2/H3, tautan internal/eksternal, dan bagian FAQ.
- **Mesin Penilaian SEO & GEO:** Memeriksa setiap artikel yang dibuat atau diedit terhadap 18 poin heuristik berbobot (panjang meta title/description, penempatan & kepadatan keyword, jumlah kata, FAQ, konteks lokal, tautan internal/eksternal) untuk menghasilkan skor SEO dan GEO.
- **Penjadwalan Otomatis Cerdas:** Mendukung input banyak keyword (*bulk*) per website WordPress dengan deteksi duplikasi keyphrase. Sistem otomatis menjadwalkan publikasi dengan jeda acak **2–4 jam** pada pukul **06.00–23.00 WIB**, maksimal **3 artikel per hari per website**.
- **Integrasi WordPress & Yoast SEO:** Menghubungkan banyak website WordPress melalui REST API menggunakan *Application Password*, memverifikasi izin posting, mengirim draf atau langsung publish, menyinkronkan metadata Yoast SEO (*focus keyword*, *meta title*, *meta description*), serta otomatis menghapus data artikel yang sudah dihapus atau masuk *trash* di WordPress.
- **Dashboard Real-Time:** Memantau jumlah website, artikel terpublish, dan antrean keyword secara langsung melalui Supabase Realtime (dengan *fallback polling* otomatis) serta fitur pratinjau artikel di dalam aplikasi.
- **Auto-Indexing & Pemantauan Index:** Setiap artikel yang tayang otomatis masuk antrean pemantauan, dikirim ke IndexNow (Bing/Yandex) dan/atau di-*ping* sitemapnya ke Google Search Console, lalu status index-nya diperiksa berkala lewat URL Inspection API. Artikel yang tertahan di status *Crawled – currently not indexed* ditandai **Perlu refresh**.
- **Deteksi Artikel Nyaris Duplikat:** Setiap artikel diberi *fingerprint* 5-kata (shingle) dan dibandingkan dengan artikel lain lewat Jaccard similarity sebelum publish, sehingga konten massal yang terlalu mirip tertahan lebih awal.
- **Dukungan Database Ganda:** Langsung berjalan secara lokal menggunakan SQLite bawaan Node.js (`node:sqlite`) dan siap untuk produksi dengan PostgreSQL/Supabase saat `DATABASE_URL` dikonfigurasi.

---

## Teknologi yang Digunakan

| Lapisan | Teknologi |
| :--- | :--- |
| **Runtime** | Node.js `>= 22.13.0` |
| **Backend** | Express.js (`^4.21.2`), `bcryptjs`, cookie sesi `HttpOnly` bertanda tangan HMAC-SHA256 |
| **Database** | SQLite (`node:sqlite` untuk lokal) / PostgreSQL & Supabase (`pg`) |
| **Mesin AI** | Google Gemini REST API |
| **Integrasi CMS** | WordPress REST API (`wp/v2`) + sinkronisasi meta Yoast SEO |
| **Frontend** | Vanilla HTML5, CSS3 (mode Terang/Gelap), ES JavaScript, Supabase Realtime JS |
| **Deployment & Cron** | Vercel Serverless (`vercel.json`) + GitHub Actions (cron tiap 5 menit) |

---

## Struktur Proyek

```text
artikelin-website/
├── api/
│   └── index.js                          # Entrypoint serverless Vercel
├── backend/
│   ├── server.js                         # Server Express, header keamanan & seed admin
│   ├── authCookie.js                     # Helper cookie sesi HttpOnly bertanda tangan
│   ├── db.js                             # Adapter database ganda (PostgreSQL/Supabase atau SQLite)
│   ├── postgres-schema.sql               # Skema tabel PostgreSQL/Supabase
│   ├── sqlite-schema.sql                 # Skema tabel SQLite lokal
│   ├── routes/
│   │   └── api.js                        # Endpoint REST API, penjadwal & sinkronisasi WP
│   └── services/
│       ├── geminiService.js              # Prompt & generasi JSON Gemini API
│       ├── seoGeoEngine.js               # Mesin penilaian SEO & GEO (18 kriteria)
│       ├── similarityService.js          # Fingerprint shingle & deteksi artikel nyaris duplikat
│       ├── googleSearchConsole.js        # GSC URL Inspection & Sitemaps API (service account)
│       ├── indexNowService.js            # Klien push IndexNow (Bing/Yandex)
│       ├── indexMonitorService.js        # Antrean index, push & cek status berkala
│       └── wordpressService.js           # Klien WordPress REST API & sinkronisasi Yoast
├── frontend/
│   ├── index.html                        # Markup aplikasi satu halaman (SPA)
│   ├── css/style.css                     # Token tema, tata letak & gaya komponen
│   └── js/app.js                         # State frontend, pemanggilan API & klien Realtime
├── scripts/
│   └── migrate-supabase.js               # Script migrasi PostgreSQL/Supabase
├── supabase/
│   ├── config.jsonc                      # Konfigurasi Supabase CLI
│   └── migrations/                       # Migrasi SQL bertahap & aktivasi Realtime
├── .github/workflows/
│   └── process-scheduled-articles.yml    # Workflow cron otomatis tiap 5 menit
├── SEO and GEO system/
│   ├── seo-geo-auto-content-plan.md      # Rencana strategis sistem konten SEO + GEO
│   └── n8n/                              # Workflow MVP n8n pendamping & contoh brief
├── .env.example                          # Template variabel lingkungan
├── package.json
└── vercel.json                           # Konfigurasi routing Vercel
```

---

## Persyaratan

- **Node.js 22.13.0 atau lebih baru** (dibutuhkan untuk `node:sqlite` dan `fetch` bawaan)
- **Google Gemini API Key**
- *(Opsional)* Website **WordPress** dengan **Application Password**
- *(Opsional)* Database **Supabase / PostgreSQL** untuk deployment produksi dan fitur Realtime

---

## Menjalankan Secara Lokal

1. **Instal dependensi:**
   ```bash
   # macOS / Linux
   npm install

   # Windows (PowerShell)
   npm.cmd install
   ```

2. **Salin file konfigurasi lingkungan:**
   ```bash
   # macOS / Linux
   cp .env.example .env

   # Windows (PowerShell)
   Copy-Item .env.example .env
   ```

3. **Isi file `.env`:**
   Buka `.env` dan isi minimal `GEMINI_API_KEY`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, serta `SESSION_SECRET`.

4. **Jalankan aplikasi:**
   ```bash
   # macOS / Linux
   npm start

   # Windows (PowerShell)
   npm.cmd start
   ```

5. **Buka di browser:**
   Akses [http://localhost:3000](http://localhost:3000) lalu login menggunakan `ADMIN_EMAIL` dan `ADMIN_PASSWORD` yang telah diatur.

---

## Variabel Lingkungan (.env)

| Variabel | Wajib | Deskripsi |
| :--- | :---: | :--- |
| `PORT` | Tidak | Port server lokal (default: `3000`). |
| `SESSION_SECRET` | Ya | String acak panjang untuk menandatangani cookie sesi `studio_auth`. |
| `ADMIN_EMAIL` | Ya | Email admin yang otomatis dibuat saat server pertama kali dijalankan. |
| `ADMIN_PASSWORD` | Ya | Password admin (di-hash menggunakan bcrypt saat startup). |
| `GEMINI_API_KEY` | Ya | API key Google Gemini (hanya dibaca di sisi backend). |
| `GEMINI_MODEL` | Tidak | ID model Gemini (default: `gemini-3.5-flash-lite`). |
| `CRON_SECRET` | Prod | Bearer token untuk otorisasi endpoint `/api/cron/process-scheduled`. |
| `DATABASE_URL` | Opsional | Connection string PostgreSQL/Supabase. Jika kosong, aplikasi memakai SQLite lokal. |
| `DATABASE_SSL` | Opsional | Setel ke `false` untuk menonaktifkan SSL pada PostgreSQL lokal. |
| `SUPABASE_URL` | Opsional | URL proyek Supabase untuk pembaruan Realtime di frontend. |
| `SUPABASE_ANON_KEY` | Opsional | Anon key Supabase untuk pembaruan Realtime di frontend. |
| `INDEXNOW_KEY` | Opsional | Kunci IndexNow (8–128 karakter heksadesimal). Aktifkan push instan ke Bing/Yandex. |
| `GSC_SERVICE_ACCOUNT_JSON` | Opsional | Isi file JSON service account Google (satu baris). Alternatif: `GSC_CLIENT_EMAIL` + `GSC_PRIVATE_KEY`. |
| `GSC_CLIENT_EMAIL` | Opsional | `client_email` service account jika tidak memakai JSON utuh. |
| `GSC_PRIVATE_KEY` | Opsional | `private_key` service account (baris baru boleh ditulis `\n`). |
| `GSC_SITEMAP_URL` | Opsional | URL sitemap yang dikirim ke GSC (default: `https://{host}/sitemap_index.xml`). |
| `SIMILARITY_THRESHOLD` | Opsional | Ambang deteksi artikel nyaris duplikat (default `0.6`). |

---

## Pengaturan Database (SQLite & Supabase/PostgreSQL)

- **Pengembangan Lokal (SQLite):** Tidak perlu pengaturan tambahan. Jika `DATABASE_URL` tidak diisi, aplikasi otomatis membuat `data/studio.db` dari `backend/sqlite-schema.sql`.
- **Produksi (Supabase / PostgreSQL):**
  1. Isi `DATABASE_URL` di file `.env`.
  2. Jalankan script migrasi untuk membuat seluruh tabel:
     ```bash
     npm run migrate:supabase
     ```
  3. *(Opsional)* Jika menggunakan Supabase Realtime, terapkan migrasi di folder `supabase/migrations/` agar tabel `article_jobs` dan `articles` terdaftar pada publikasi `supabase_realtime`.

---

## Auto-Indexing (IndexNow & Google Search Console)

> **Penting:** Google **tidak** menyediakan API untuk memaksa artikel biasa masuk index. Indexing API resmi Google hanya untuk `JobPosting` dan `BroadcastEvent`. Yang bisa diotomasi adalah **sinyal** (sitemap + IndexNow) dan **pemantauan** (URL Inspection API). Endpoint `sitemap ping` Google juga sudah dihentikan sejak 2023.

Alur otomatis di aplikasi ini:

```mermaid
flowchart LR
  A[Artikel publish ke WordPress] --> B[Cek fingerprint duplikat]
  B --> C[Masuk antrean index_submissions]
  C --> D[Push: IndexNow + submit sitemap ke GSC]
  D --> E[Cron tiap 5 menit: URL Inspection API]
  E --> F{Status index?}
  F -->|Terindex| G[Badge Indexed]
  F -->|Crawled - currently not indexed| H[Tandai Perlu refresh]
```

1. **Saat publish** (`POST /articles/:id/draft` atau cron): artikel masuk tabel `index_submissions`, lalu dikirim ke IndexNow (jika `INDEXNOW_KEY` diisi) dan sitemap-nya di-*submit* ke GSC (jika kredensial GSC diisi). Kegagalan kanal tidak menggagalkan publish.
2. **Setiap cron** `POST /api/cron/process-scheduled` juga memproses maksimal 2 URL yang jatuh tempo lewat URL Inspection API.
3. **Di tabel artikel** tersedia tombol **Cek index** (inspeksi satu URL) dan **Kirim ulang** (push ulang IndexNow + sitemap).
4. **Endpoint monitoring:** `GET /api/index/status` (ringkasan) dan `GET /api/index/submissions` (daftar antrean).

### Menyiapkan IndexNow (Bing, Yandex, Seznam, Naver)
1. Buat kunci acak 8–128 karakter heksadesimal.
2. Unggah file `{kunci}.txt` berisi kunci yang sama ke **root domain website WordPress** Anda, sehingga bisa diakses di `https://domain-anda.com/{kunci}.txt`.
3. Isi `INDEXNOW_KEY` di `.env` / environment Vercel.

### Menyiapkan Google Search Console API
1. Di Google Cloud Console, buat *service account* dan aktifkan **Google Search Console API**.
2. Buat *key* JSON untuk service account tersebut.
3. Tambahkan email service account (`...@....iam.gserviceaccount.com`) sebagai **user** pada property Search Console Anda (Full atau Restricted, cukup untuk inspeksi).
4. Isi `GSC_SERVICE_ACCOUNT_JSON` (seluruh isi JSON dalam satu baris/base64) **atau** `GSC_CLIENT_EMAIL` + `GSC_PRIVATE_KEY`.
5. Opsional: set `GSC_SITEMAP_URL` jika sitemap bukan `https://domain/sitemap_index.xml` (Yoast/RankMath).

Jika semua variabel kosong, aplikasi tetap berjalan normal: artikel hanya masuk antrean dengan status `unavailable`, dan tombol Cek index akan menjawab "GSC belum dikonfigurasi".

---

## Deployment & Penjadwalan Otomatis

### Deploy ke Vercel
Proyek ini sudah menyertakan `vercel.json` dan `api/index.js` untuk deployment langsung ke Vercel:
1. Impor repositori ke Vercel.
2. Tambahkan seluruh variabel lingkungan produksi (`DATABASE_URL`, `GEMINI_API_KEY`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `CRON_SECRET`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`).
3. Jalankan proses deploy.

### Cron Publikasi Otomatis (GitHub Actions)
Workflow pada `.github/workflows/process-scheduled-articles.yml` memanggil `POST /api/cron/process-scheduled` setiap **5 menit** untuk menerbitkan artikel yang sudah masuk jadwal. Cara mengaktifkannya:
1. Buka **Settings → Secrets and variables → Actions** di repositori GitHub Anda.
2. Tambahkan *repository secrets* berikut:
   - `VERCEL_CRON_URL`: URL aplikasi yang sudah di-deploy (misalnya `https://aplikasi-anda.vercel.app`) tanpa garis miring di akhir.
   - `CRON_SECRET`: Nilai secret yang sama dengan yang diatur di Vercel.

---

## Workflow n8n Pendamping

Folder `SEO and GEO system/` berisi dokumen rencana strategis konten SEO + GEO (`seo-geo-auto-content-plan.md`) serta workflow MVP n8n terpisah (`SEO and GEO system/n8n/`) untuk membuat artikel dan turunan konten media sosial sebagai draf WordPress. Lihat `SEO and GEO system/n8n/README.md` untuk panduan instalasinya.

---

## Catatan Keamanan

- **Jangan commit file `.env`** dan jangan pernah mengekspos API key di sisi frontend.
- **Jangan commit folder `data/` atau `node_modules/`** (sudah dikecualikan di `.gitignore`).
- **Gunakan Application Password WordPress**, bukan password login utama WordPress Anda.
- Gunakan string acak yang kuat dan unik untuk `SESSION_SECRET` dan `CRON_SECRET` pada lingkungan produksi.
