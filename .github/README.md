🌐 **Language:**

English | [Bahasa Indonesia](README-ID.md)

# Artikelin — SEO & GEO Automation Studio

**Artikelin** is a full-stack web application designed to automate AI article generation with **Google Gemini**, evaluate content against **SEO (Search Engine Optimization)** and **GEO (Generative Engine Optimization)** heuristics, schedule automated publishing queues, and publish drafts or live posts directly to **WordPress** with Yoast SEO metadata synchronization.

---

## Table of Contents

- [Overview & Key Features](#overview--key-features)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Prerequisites](#prerequisites)
- [Getting Started (Local)](#getting-started-local)
- [Environment Variables](#environment-variables)
- [Database Setup (SQLite & Supabase/PostgreSQL)](#database-setup-sqlite--supabasepostgresql)
- [Auto-Indexing (IndexNow & Google Search Console)](#auto-indexing-indexnow--google-search-console)
- [Deployment & Automated Scheduling](#deployment--automated-scheduling)
- [Companion n8n Workflow](#companion-n8n-workflow)
- [Security Notes](#security-notes)

---

## Overview & Key Features

- **AI-Powered Article Generation:** Generates structured, human-toned, answer-first articles using the Google Gemini API (`gemini-3.5-flash-lite` by default), complete with H2/H3 hierarchy, internal/external links, and FAQ sections.
- **SEO & GEO Scoring Engine:** Evaluates every generated or edited article against an 18-point weighted heuristic checklist (meta title/description length, keyword placement, density, word count, FAQs, local context, internal/external links) to produce clear SEO and GEO scores.
- **Automated Smart Scheduling:** Supports bulk keyword input per WordPress website with duplicate keyphrase protection. Automatically schedules posts with randomized **2–4 hour intervals** between **06:00–23:00 WIB**, capped at **3 articles per day per website**.
- **WordPress & Yoast SEO Integration:** Connects to multiple WordPress sites via REST API using Application Passwords, verifies posting permissions, pushes drafts or live posts, syncs Yoast SEO fields (focus keyword, meta title, meta description), and automatically cleans up records deleted or trashed in WordPress.
- **Real-Time Dashboard:** Tracks connected websites, published articles, and queued jobs with live updates via Supabase Realtime (plus automatic polling fallback) and an in-app article preview drawer.
- **Dual Database Support:** Works out of the box locally with built-in Node.js SQLite (`node:sqlite`) and scales seamlessly to PostgreSQL/Supabase when `DATABASE_URL` is configured.
- **Auto-Indexing & Index Monitoring:** Every published article is queued for monitoring, pushed to IndexNow (Bing/Yandex) and/or has its sitemap re-submitted to Google Search Console, then periodically inspected through the URL Inspection API. Articles stuck at *Crawled – currently not indexed* are flagged as **needs refresh**.
- **Near-Duplicate Detection:** Each article gets a 5-word shingle fingerprint compared against other articles using Jaccard similarity before publishing, so overly similar mass-generated content is stopped early.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Runtime** | Node.js `>= 22.13.0` |
| **Backend** | Express.js (`^4.21.2`), `bcryptjs`, HMAC-SHA256 `HttpOnly` session cookies |
| **Database** | SQLite (`node:sqlite` for local) / PostgreSQL & Supabase (`pg`) |
| **AI Engine** | Google Gemini REST API |
| **CMS Integration** | WordPress REST API (`wp/v2`) + Yoast SEO meta sync |
| **Frontend** | Vanilla HTML5, CSS3 (Light/Dark theme), ES JavaScript, Supabase Realtime JS |
| **Deployment & Cron** | Vercel Serverless (`vercel.json`) + GitHub Actions (5-minute cron) |

---

## Project Structure

```text
artikelin-website/
├── api/
│   └── index.js                          # Vercel serverless entrypoint
├── backend/
│   ├── server.js                         # Express server, security headers & admin seeding
│   ├── authCookie.js                     # Signed HttpOnly session cookie helper
│   ├── db.js                             # Dual adapter (PostgreSQL/Supabase or SQLite)
│   ├── postgres-schema.sql               # PostgreSQL/Supabase schema
│   ├── sqlite-schema.sql                 # Local SQLite schema
│   ├── routes/
│   │   └── api.js                        # REST API endpoints, scheduler & WP sync
│   └── services/
│       ├── geminiService.js              # Gemini API prompt & JSON generation
│       ├── seoGeoEngine.js               # 18-point SEO & GEO scoring engine
│       ├── similarityService.js          # Shingle fingerprint & near-duplicate detection
│       ├── cryptoVault.js                # AES-256-GCM encryption for stored credentials
│       ├── settingsStore.js              # GSC credential resolution (database → env fallback)
│       ├── googleSearchConsole.js        # GSC URL Inspection & Sitemaps API (service account)
│       ├── indexNowService.js            # IndexNow push client (Bing/Yandex)
│       ├── indexMonitorService.js        # Index queue, push & periodic status checks
│       └── wordpressService.js           # WordPress REST API & Yoast sync client
├── frontend/
│   ├── index.html                        # Single-page application markup
│   ├── css/style.css                     # Theme tokens, layout & component styles
│   └── js/app.js                         # Frontend state, API calls & Realtime client
├── scripts/
│   └── migrate-supabase.js               # PostgreSQL/Supabase migration script
├── supabase/
│   ├── config.jsonc                      # Supabase CLI configuration
│   └── migrations/                       # Incremental SQL migrations & Realtime setup
├── .github/workflows/
│   └── process-scheduled-articles.yml    # Automated 5-minute cron workflow
├── SEO and GEO system/
│   ├── seo-geo-auto-content-plan.md      # Strategic SEO + GEO content plan
│   └── n8n/                              # Companion n8n MVP workflow & sample brief
├── .env.example                          # Environment variable template
├── package.json
└── vercel.json                           # Vercel routing configuration
```

---

## Prerequisites

- **Node.js 22.13.0 or newer** (required for built-in `node:sqlite` and `fetch`)
- **Google Gemini API Key**
- *(Optional)* A **WordPress** site with an **Application Password** enabled
- *(Optional)* A **Supabase / PostgreSQL** database for production deployment and Realtime updates

---

## Getting Started (Local)

1. **Install dependencies:**
   ```bash
   # macOS / Linux
   npm install

   # Windows (PowerShell)
   npm.cmd install
   ```

2. **Create your environment file:**
   ```bash
   # macOS / Linux
   cp .env.example .env

   # Windows (PowerShell)
   Copy-Item .env.example .env
   ```

3. **Configure `.env`:**
   Open `.env` and fill in at least `GEMINI_API_KEY`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `SESSION_SECRET`.

4. **Start the application:**
   ```bash
   # macOS / Linux
   npm start

   # Windows (PowerShell)
   npm.cmd start
   ```

5. **Open in your browser:**
   Navigate to [http://localhost:3000](http://localhost:3000) and log in using the `ADMIN_EMAIL` and `ADMIN_PASSWORD` you configured.

---

## Environment Variables

| Variable | Required | Description |
| :--- | :---: | :--- |
| `PORT` | No | Local server port (default: `3000`). |
| `SESSION_SECRET` | Yes | Long random string used to sign `studio_auth` session cookies. |
| `ADMIN_EMAIL` | Yes | Admin login email seeded automatically on startup. |
| `ADMIN_PASSWORD` | Yes | Admin login password (hashed with bcrypt on startup). |
| `GEMINI_API_KEY` | Yes | Google Gemini API key (used strictly on the backend). |
| `GEMINI_MODEL` | No | Gemini model ID (default: `gemini-3.5-flash-lite`). |
| `CRON_SECRET` | Prod | Bearer token used to authorize `/api/cron/process-scheduled`. |
| `DATABASE_URL` | Optional | PostgreSQL/Supabase connection string. If omitted, SQLite is used locally. |
| `DATABASE_SSL` | Optional | Set to `false` to disable SSL when connecting to a local PostgreSQL instance. |
| `SUPABASE_URL` | Optional | Supabase project URL for frontend Realtime updates. |
| `SUPABASE_ANON_KEY` | Optional | Supabase anon key for frontend Realtime updates. |
| `INDEXNOW_KEY` | Optional | Global IndexNow key (8–128 chars of `a-z`, `A-Z`, `0-9`, `-`). Fallback for websites without their own key — usually set from the **Pengaturan Index** tab or the website form. |
| `INDEXNOW_KEY_LOCATION` | Optional | Override the key file URL (default: `https://{host}/{key}.txt`). |
| `GSC_SERVICE_ACCOUNT_JSON` | Optional | Full service account JSON on one line (or base64). Alternative: `GSC_CLIENT_EMAIL` + `GSC_PRIVATE_KEY`. Fallback when credentials are not stored through the UI. |
| `GSC_CLIENT_EMAIL` | Optional | Service account `client_email` when not using the full JSON. |
| `GSC_PRIVATE_KEY` | Optional | Service account `private_key` (`\n` escapes are accepted). |
| `GSC_SITEMAP_URL` | Optional | Sitemap URL re-submitted to GSC (default: `https://{host}/sitemap_index.xml`). |
| `SIMILARITY_THRESHOLD` | Optional | Near-duplicate detection threshold (default `0.6`). |

---

## Database Setup (SQLite & Supabase/PostgreSQL)

- **Local Development (SQLite):** No extra setup is needed. When `DATABASE_URL` is not set, the app automatically initializes `data/studio.db` using `backend/sqlite-schema.sql`.
- **Production (Supabase / PostgreSQL):**
  1. Set `DATABASE_URL` in your `.env` file.
  2. Run the migration script to create all required tables:
     ```bash
     npm run migrate:supabase
     ```
  3. *(Optional)* If using Supabase Realtime, apply the migrations in `supabase/migrations/` so `article_jobs` and `articles` are added to the `supabase_realtime` publication.

---

## Auto-Indexing (IndexNow & Google Search Console)

> **Note:** Google provides **no API to force** a regular article into its index. The official Indexing API only accepts `JobPosting` and `BroadcastEvent`. What can be automated is **signaling** (sitemap + IndexNow) and **monitoring** (URL Inspection API). Google's sitemap `ping` endpoint was also retired in 2023.

Pipeline used by this app:

```mermaid
flowchart LR
  A[Publish to WordPress] --> B[Near-duplicate fingerprint check]
  B --> C[Queue row in index_submissions]
  C --> D[Push: IndexNow + GSC sitemap submit]
  D --> E[Cron every 5 min: URL Inspection API]
  E --> F{Indexed?}
  F -->|Indexed| G[Indexed badge]
  F -->|Crawled - currently not indexed| H[Flag as needs refresh]
```

1. **On publish** (`POST /articles/:id/draft` or the cron job) the article is queued in `index_submissions`, pushed to IndexNow (when the channel is enabled), and its sitemap is re-submitted to GSC (when GSC credentials are available). A failing channel never fails the WordPress publish.
2. **Each cron tick** also inspects up to 2 due URLs via the URL Inspection API.
3. **Article table actions:** `Cek index` (inspect one URL) and `Kirim ulang` (re-push IndexNow + sitemap).
4. **Monitoring endpoints:** `GET /api/index/status` and `GET /api/index/submissions`.

### Configuring through the UI (recommended)

Index channel credentials can be entered inside the app — no `.env` edits required:

| Where | What you configure |
| --- | --- |
| **Pengaturan Index** tab (sidebar) | Global GSC service account (`client_email` + `private_key`, or the whole JSON), default sitemap URL, a **Test** button for property access, and **Hapus kredensial** to clear it |
| **Website** form → *Kanal Index* fieldset | Per-website `IndexNow key` (with a **Generate** button), `GSC site URL`, and `GSC sitemap URL` |
| **Website** table | **Test IndexNow** (fetches and compares `{key}.txt` on the domain) and **Test GSC** (verifies access to the property) |

Security notes:

- The GSC private key is stored **encrypted with AES-256-GCM** in the `settings` table, using a key derived from `SESSION_SECRET`. Changing `SESSION_SECRET` makes stored secrets undecryptable, so they must be saved again.
- Secrets are never returned to the frontend; `GET /api/settings/gsc` only exposes `configured`, the email, and `has_private_key`.
- The IndexNow key **is** shown in the UI on purpose — it is public by design (it must live in `{key}.txt` on the domain).
- Environment variables remain a **fallback**: values from the UI win, and the app reads the env var when a field is empty.

### IndexNow setup (Bing, Yandex, Seznam, Naver)
1. In the website form click **Generate** next to *IndexNow key* (or type 8–128 chars of `a-z`, `A-Z`, `0-9`, `-`) and save.
2. Upload `{key}.txt` containing that same key to the **root of that WordPress domain**, reachable at `https://your-domain.com/{key}.txt`.
3. Click **Test IndexNow** in the website table — it downloads that file and compares it with the stored key.

Without the UI: set `INDEXNOW_KEY` in `.env` / Vercel environment variables (applies to every website).

### Google Search Console API setup
1. In Google Cloud Console create a service account and enable the **Google Search Console API**.
2. Create a JSON key for that service account.
3. Add the service account email (`...@....iam.gserviceaccount.com`) as a **user** on your Search Console property (Full or Restricted is enough for inspection).
4. Open the **Pengaturan Index** tab, paste the email + private key (or the whole JSON), save, then click **Test** to confirm the property is reachable.
5. In the website form fill **GSC site URL** exactly as shown in Search Console (e.g. `sc-domain:your-domain.com` or `https://your-domain.com/`) and optionally **GSC sitemap URL** when the sitemap is not `https://domain/sitemap_index.xml` (Yoast/RankMath).

Without the UI: set `GSC_SERVICE_ACCOUNT_JSON` (one line, or base64) **or** `GSC_CLIENT_EMAIL` + `GSC_PRIVATE_KEY`, plus `GSC_SITEMAP_URL` when needed.

With every channel left empty the app still runs: URLs stay queued with status `unavailable` and the check action replies "GSC belum dikonfigurasi".

---

## Deployment & Automated Scheduling

### Deploying to Vercel
This repository includes `vercel.json` and `api/index.js` for zero-config deployment to Vercel:
1. Import the repository into Vercel.
2. Add all production environment variables (`DATABASE_URL`, `GEMINI_API_KEY`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `CRON_SECRET`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`).
3. Deploy the project.

### Automated Publishing Cron (GitHub Actions)
The workflow in `.github/workflows/process-scheduled-articles.yml` triggers `POST /api/cron/process-scheduled` every **5 minutes** to publish due articles. To enable it:
1. Go to your GitHub repository **Settings → Secrets and variables → Actions**.
2. Add the following repository secrets:
   - `VERCEL_CRON_URL`: Your deployed app URL (e.g., `https://your-app.vercel.app`) without a trailing slash.
   - `CRON_SECRET`: The same secret configured in your Vercel environment variables.

---

## Companion n8n Workflow

The `SEO and GEO system/` directory contains a strategic SEO + GEO content plan (`seo-geo-auto-content-plan.md`) and a standalone n8n MVP workflow (`SEO and GEO system/n8n/`) for generating articles and social media derivatives as WordPress drafts. See `SEO and GEO system/n8n/README.md` for setup instructions.

---

## Security Notes

- **Never commit `.env`** or expose API keys in client-side code.
- **Never commit `data/` or `node_modules/`** (already excluded in `.gitignore`).
- **Use WordPress Application Passwords** instead of your primary WordPress login password.
- Use strong, unique random strings for `SESSION_SECRET` and `CRON_SECRET` in production.
- **GSC credentials saved through the UI are encrypted with AES-256-GCM** using a key derived from `SESSION_SECRET`. Rotating `SESSION_SECRET` makes stored credentials undecryptable — reopen the **Pengaturan Index** tab and save them again.
