const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, options = {}) {
  const res = await fetch('/api' + path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function showView(loggedIn) {
  $('#login-view').classList.toggle('hidden', loggedIn);
  $('#app-view').classList.toggle('hidden', !loggedIn);
}

function badge(status) {
  const map = { draft_wp: ['ok', 'Draf'], published: ['ok', 'Terpublish'], failed: ['bad', 'Gagal'], generated: ['pending', 'Menunggu'] };
  const [cls, label] = map[status] || ['neutral', status];
  return `<span class="badge ${cls}">${label}</span>`;
}

function scoreBadge(v) {
  const cls = v >= 80 ? 'ok' : v >= 60 ? 'warn' : 'bad';
  return `<span class="badge ${cls}">${v ?? '-'}</span>`;
}

function resultActions(articleId, wpLink, extra = '') {
  return `<div class="row-actions">
    <button class="btn small" data-view-article="${articleId}">Lihat artikel</button>
    ${wpLink ? `<a class="btn small" href="${esc(wpLink)}" target="_blank" rel="noopener">Buka WordPress</a>` : ''}
    ${extra}
  </div>`;
}

function indexBadge(status, coverage) {
  const map = {
    indexed: ['ok', 'Terindex'],
    not_indexed: ['bad', 'Belum index'],
    unknown: ['neutral', 'Belum dicek'],
  };
  const [cls, label] = map[status] || ['neutral', 'Belum dicek'];
  const title = coverage ? ` title="${esc(coverage)}"` : '';
  return `<span class="badge ${cls}"${title}>${label}</span>`;
}

function formatSchedule(value) {
  return value
    ? `${new Date(value).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' })} WIB`
    : '-';
}

function tableSkeleton(columns, rows = 5) {
  return Array.from({ length: rows }, () => `
    <tr class="skeleton-row">
      ${Array.from({ length: columns }, () => '<td><span class="skeleton-line"></span></td>').join('')}
    </tr>`).join('');
}

function getArticleBulkElements() {
  return {
    rows: document.getElementById('article-rows'),
    selectAll: document.getElementById('articles-select-all'),
    bar: document.getElementById('articles-bulk-bar'),
    count: document.getElementById('articles-bulk-count'),
  };
}

function syncArticlesBulkBar() {
  const { rows, selectAll, bar, count } = getArticleBulkElements();
  if (!rows || !selectAll || !bar || !count) return;
  const boxes = Array.from(rows.querySelectorAll('input.row-check'));
  const checked = boxes.filter(box => box.checked);
  selectAll.disabled = boxes.length === 0;
  selectAll.checked = boxes.length > 0 && checked.length === boxes.length;
  selectAll.indeterminate = checked.length > 0 && checked.length < boxes.length;
  count.textContent = checked.length;
  bar.classList.toggle('hidden', checked.length === 0);
}

function clearArticlesBulkSelection() {
  const { rows } = getArticleBulkElements();
  if (!rows) return;
  rows.querySelectorAll('input.row-check').forEach(box => { box.checked = false; });
  syncArticlesBulkBar();
}

function kpiSkeleton() {
  ['stat-websites', 'stat-articles', 'stat-scheduled'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '<span class="skeleton-number"></span>';
  });
}

// ---------- Auth ----------
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').textContent = '';
  try {
    await api('/auth/login', { method: 'POST', body: { email: $('#login-email').value, password: $('#login-password').value } });
    await enterApp();
  } catch (err) {
    $('#login-error').textContent = err.message;
  }
});

$('#logout-btn').addEventListener('click', async () => {
  await api('/auth/logout', { method: 'POST' });
  showView(false);
});

$('#drawer-backdrop').addEventListener('click', closeArticleDrawer);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#dashboard-article-preview').classList.contains('hidden')) {
    closeArticleDrawer();
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'articles-select-all') {
    const { rows } = getArticleBulkElements();
    if (!rows) return;
    rows.querySelectorAll('input.row-check').forEach(box => { box.checked = e.target.checked; });
    syncArticlesBulkBar();
    return;
  }
  if (e.target.classList?.contains('row-check')) {
    syncArticlesBulkBar();
  }
});

document.addEventListener('click', async (e) => {
  if (e.target.closest?.('[data-bulk-clear]')) {
    clearArticlesBulkSelection();
    return;
  }

  const bulkDeleteBtn = e.target.closest?.('[data-bulk-delete]');
  if (bulkDeleteBtn) {
    const { rows } = getArticleBulkElements();
    const ids = Array.from(rows?.querySelectorAll('input.row-check:checked') || [])
      .map(box => Number(box.dataset.selectArticle))
      .filter(Boolean);
    if (!ids.length) return;
    if (!confirm(`Hapus ${ids.length} artikel terpilih dari antrean?`)) return;
    bulkDeleteBtn.disabled = true;
    try {
      const r = await api('/articles/bulk-delete', { method: 'POST', body: { ids } });
      const deletedCount = r.deleted?.length || 0;
      const skippedCount = r.skipped?.length || 0;
      toast(skippedCount
        ? `${deletedCount} artikel dihapus, ${skippedCount} dilewati`
        : `${deletedCount} artikel berhasil dihapus dari antrean`);
      await loadArticles();
    } catch (err) {
      toast(err.message);
    } finally {
      bulkDeleteBtn.disabled = false;
    }
    return;
  }

  const deleteBtn = e.target.closest?.('[data-delete-article]');
  if (deleteBtn) {
    const deleteId = deleteBtn.dataset.deleteArticle;
    const keyword = deleteBtn.dataset.deleteKeyword || '';
    const promptText = keyword
      ? `Hapus artikel "${keyword}" dari antrean?`
      : 'Hapus artikel ini dari antrean?';
    if (!confirm(promptText)) return;
    deleteBtn.disabled = true;
    try {
      await api(`/articles/${deleteId}`, { method: 'DELETE' });
      toast('Artikel berhasil dihapus dari antrean');
      await loadArticles();
    } catch (err) {
      toast(err.message);
      deleteBtn.disabled = false;
    }
    return;
  }

  const articleId = e.target.dataset?.viewArticle;
  if (!articleId) return;
  try {
    const article = await api(`/articles/${articleId}`);
    const box = $('#dashboard-article-preview');
    const backdrop = $('#drawer-backdrop');
    box.classList.remove('hidden');
    backdrop.classList.remove('hidden');
    box.innerHTML = `
      <div class="drawer-head">
        <div>
          <p class="eyebrow">Pratinjau artikel</p>
          <h2>${esc(article.title)}</h2>
        </div>
        <button type="button" class="btn drawer-close" data-close-drawer aria-label="Tutup pratinjau">Tutup</button>
      </div>
      <p class="muted">Keyword: ${esc(article.keyword)} · SEO ${scoreBadge(article.seo_score)} · GEO ${scoreBadge(article.geo_score)} · ${badge(article.status)}</p>
      <p><strong>Meta title:</strong> ${esc(article.meta_title)} (${(article.meta_title || '').length}/60)<br>
      <strong>Meta description:</strong> ${esc(article.meta_description)} (${(article.meta_description || '').length}/155)<br>
      <strong>Slug:</strong> ${esc(article.slug)}</p>
      <div class="preview-body">${article.content_html}</div>
      ${article.wp_link ? `<p class="drawer-wordpress-link"><a class="btn primary" href="${esc(article.wp_link)}" target="_blank" rel="noopener">Buka artikel di WordPress</a></p>` : ''}`;
    box.querySelector('[data-close-drawer]').addEventListener('click', closeArticleDrawer);
    document.body.style.overflow = 'hidden';
  } catch (err) {
    toast(err.message);
  }
});

function closeArticleDrawer() {
  $('#dashboard-article-preview').classList.add('hidden');
  $('#drawer-backdrop').classList.add('hidden');
  document.body.style.overflow = '';
}

// ---------- Tabs ----------
document.querySelectorAll('.tab').forEach(btn => btn.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b === btn));
  document.querySelectorAll('main .panel').forEach(p => p.classList.add('hidden'));
  const tab = btn.dataset.tab;
  const labels = { dashboard: 'Dashboard', websites: 'Website', generate: 'Generate Artikel', articles: 'Artikel', settings: 'Pengaturan Index' };
  $('#topbar-section').textContent = labels[tab] || 'Dashboard';
  $('#tab-' + tab).classList.remove('hidden');
  loaders[tab]?.();
}));

// ---------- Theme ----------
function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  document.querySelectorAll('.theme-toggle').forEach(button => {
    button.setAttribute('aria-label', isDark ? 'Aktifkan mode terang' : 'Aktifkan mode gelap');
    button.setAttribute('aria-pressed', String(isDark));
  });
}

applyTheme(localStorage.getItem('theme') || 'light');

document.querySelectorAll('.theme-toggle').forEach(button => {
  button.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('theme', next);
    applyTheme(next);
  });
});

// ---------- Sidebar ----------
const appView = $('#app-view');
const sidebarToggle = $('#sidebar-toggle');
const sidebarExpand = $('#sidebar-expand');

function applySidebar(collapsed) {
  appView.classList.toggle('sidebar-collapsed', collapsed);
  const label = collapsed ? 'Tampilkan sidebar' : 'Sembunyikan sidebar';
  [sidebarToggle, sidebarExpand].forEach(button => {
    button.setAttribute('aria-expanded', String(!collapsed));
    button.setAttribute('aria-label', label);
    button.title = label;
  });
}

applySidebar(localStorage.getItem('sidebarCollapsed') === 'true');

function toggleSidebar() {
  const collapsed = !appView.classList.contains('sidebar-collapsed');
  localStorage.setItem('sidebarCollapsed', String(collapsed));
  applySidebar(collapsed);
}

sidebarToggle.addEventListener('click', toggleSidebar);
sidebarExpand.addEventListener('click', toggleSidebar);

const loaders = {
  dashboard: async () => {
    kpiSkeleton();
    $('#job-rows').innerHTML = tableSkeleton(6, 5);
    try {
      await api('/cron/process-scheduled', { method: 'POST', body: {} });
    } catch (err) {
      if (err.status !== 401) console.warn(err.message);
    }
    const d = await api('/dashboard');
    $('#stat-websites').textContent = d.websites;
    $('#stat-articles').textContent = d.published;
    $('#stat-scheduled').textContent = d.scheduled;
    try {
      const ix = await api('/index/status');
      $('#stat-indexed').textContent = ix.indexed;
      $('#stat-not-indexed').textContent = ix.notIndexed;
      const indexNowLabel = ix.configured.indexnowSites > 0
        ? `${ix.configured.indexnowSites} website`
        : (ix.configured.indexnowEnv ? 'via .env' : 'belum diset');
      $('#index-config').textContent = `IndexNow: ${indexNowLabel} · Search Console: ${ix.configured.gsc ? 'aktif' : 'belum diset'}`
        + (ix.needsRefresh ? ` · ${ix.needsRefresh} artikel perlu refresh` : '');
    } catch (err) {
      if (err.status !== 401) console.warn(err.message);
    }
    const jobs = await api('/jobs');
    const statusLabel = {
      pending: ['neutral', 'Belum di-generate'],
      queued: ['pending', 'Menunggu'],
      processing: ['warn', 'Diproses'],
      published: ['ok', 'Terpublish'],
      failed: ['bad', 'Gagal'],
    };
    window.__currentJobs = jobs;
    const activeFilter = document.querySelector('.filter-btn.active')?.dataset.jobFilter || 'all';
    const visibleJobs = activeFilter === 'all'
      ? jobs
      : jobs.filter(j => (statusLabel[j.status]?.[1] || j.status) === activeFilter);
    $('#job-rows').innerHTML = visibleJobs.map(j => {
      const [cls, label] = statusLabel[j.status] || ['neutral', j.status];
      const previewId = j.generated_article_id || j.published_article_id;
      const result = previewId
        ? resultActions(previewId, j.article_wp_link)
        : j.status === 'failed'
          ? `<span title="${esc(j.error || '')}">Gagal: ${esc(j.error || '-')}</span>`
          : esc(j.error || '-');
      const retryButton = j.status === 'failed'
        ? previewId
          ? `<button type="button" class="btn small" data-retry-publish-job="${j.id}">Kirim ulang</button>`
          : `<button type="button" class="btn small" data-regenerate-job="${j.id}">Re-generate</button>`
        : '';
      const statusCell = `<span class="badge ${cls}">${label}</span>${retryButton ? ` ${retryButton}` : ''}`;
      return `<tr>
        <td>${previewId || '-'}</td>
        <td>${esc(j.keyword)}</td>
        <td>${esc(j.website_name || '-')}</td>
        <td>${esc(formatSchedule(j.scheduled_at))}</td>
        <td>${statusCell}</td>
        <td>${result}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="6" class="empty-row">Tidak ada keyword pada filter ini</td></tr>';
  },
  websites: loadWebsites,
  generate: loadWebsiteOptions,
  articles: loadArticles,
  settings: loadGscSettings,
};

document.addEventListener('click', async (e) => {
  const retryButton = e.target.closest?.('[data-retry-publish-job]');
  if (retryButton) {
    const jobId = Number(retryButton.dataset.retryPublishJob);
    if (!jobId) return;
    retryButton.disabled = true;
    retryButton.textContent = 'Mengirim...';
    try {
      await api(`/jobs/${jobId}/retry-publish`, { method: 'POST', body: {} });
      toast('Artikel berhasil dikirim ke WordPress');
      await loaders.dashboard();
    } catch (err) {
      toast(err.message);
      retryButton.disabled = false;
      retryButton.textContent = 'Kirim ulang';
    }
    return;
  }

  const button = e.target.closest?.('[data-regenerate-job]');
  if (!button) return;

  const jobId = Number(button.dataset.regenerateJob);
  if (!jobId) return;
  button.disabled = true;
  button.textContent = 'Memproses...';
  try {
    await api(`/jobs/${jobId}/regenerate`, { method: 'POST', body: {} });
    toast('Keyword berhasil di-generate ulang');
    await loaders.dashboard();
  } catch (err) {
    toast(err.message);
    button.disabled = false;
    button.textContent = 'Re-generate';
  }
});

document.querySelectorAll('.filter-btn').forEach(button => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.filter-btn').forEach(btn => btn.classList.remove('active'));
    button.classList.add('active');
    loaders.dashboard().catch(() => {});
  });
});

// ---------- Websites ----------
async function loadWebsites() {
  $('#website-rows').innerHTML = tableSkeleton(6, 4);
  const rows = await api('/websites');
  $('#website-rows').innerHTML = rows.map(w => `
    <tr>
      <td>${esc(w.name)}</td><td>${esc(w.url)}</td><td>${esc(w.username)}</td>
      <td>${w.last_status === 'connected' ? '<span class="badge ok">Connected</span>' : w.last_status === 'failed' ? '<span class="badge bad">Failed</span>' : '<span class="badge neutral">Belum dites</span>'}</td>
      <td>${w.has_indexnow_key ? '<span class="badge ok">Key diset</span>' : '<span class="badge neutral">Belum</span>'}${w.gsc_site_url ? `<div class="muted small">${esc(w.gsc_site_url)}</div>` : ''}</td>
      <td>
        <div class="row-actions">
          <button class="btn small" data-test="${w.id}">Test WP</button>
          <button class="btn small" data-test-indexnow="${w.id}">Test IndexNow</button>
          <button class="btn small" data-test-gsc="${w.id}">Test GSC</button>
          <button class="btn small" data-edit-index="${w.id}">Kanal</button>
          <button class="btn small" data-del="${w.id}">Hapus</button>
        </div>
      </td>
    </tr>`).join('') || '<tr><td colspan="6" class="empty-row">Belum ada website</td></tr>';
}

$('#gen-indexnow-key').addEventListener('click', () => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const key = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  $('#website-form').elements.indexnow_key.value = key;
  toast('Key dibuat. Unggah file ' + key + '.txt ke root domain.');
});

$('#website-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = Object.fromEntries(new FormData(e.target));
  try {
    await api('/websites', { method: 'POST', body: f });
    e.target.reset();
    $('#website-msg').textContent = 'Website disimpan. Jalankan Test WP, Test IndexNow, dan Test GSC untuk verifikasi.';
    loadWebsites();
  } catch (err) {
    $('#website-msg').textContent = err.message;
  }
});

$('#website-rows').addEventListener('click', async (e) => {
  const test = e.target.dataset.test;
  const testIndexNow = e.target.dataset.testIndexnow;
  const testGsc = e.target.dataset.testGsc;
  const editIndex = e.target.dataset.editIndex;
  const del = e.target.dataset.del;

  if (test) {
    e.target.disabled = true;
    try {
      const r = await api(`/websites/${test}/test`, { method: 'POST' });
      toast(r.ok ? `Terhubung sebagai ${r.user}` : r.message);
    } catch (err) {
      toast(err.message);
    }
    loadWebsites();
  }

  if (testIndexNow) {
    e.target.disabled = true;
    try {
      const r = await api(`/websites/${testIndexNow}/test-indexnow`, { method: 'POST' });
      toast(r.ok ? `IndexNow siap: ${r.keyFileUrl}` : r.message || 'IndexNow gagal diverifikasi');
    } catch (err) {
      toast(err.message);
    }
    e.target.disabled = false;
  }

  if (testGsc) {
    e.target.disabled = true;
    try {
      const r = await api(`/websites/${testGsc}/test-gsc`, { method: 'POST' });
      toast(r.ok ? `GSC siap: ${r.message}` : r.message || 'GSC gagal diverifikasi');
    } catch (err) {
      toast(err.message);
    }
    e.target.disabled = false;
  }

  if (editIndex) {
    const rows = await api('/websites');
    const site = rows.find(w => String(w.id) === String(editIndex));
    if (!site) return;
    const indexnowKey = prompt(`IndexNow key untuk ${site.name} (kosongkan untuk menghapus):`, '');
    const gscSiteUrl = prompt(`Search Console Site URL untuk ${site.name}:`, site.gsc_site_url || `${site.url.replace(/\/$/, '')}/`);
    const gscSitemap = prompt('Sitemap URL (kosongkan untuk default):', site.gsc_sitemap_url || '');
    const body = {};
    if (indexnowKey !== null) body.indexnow_key = indexnowKey;
    if (gscSiteUrl !== null) body.gsc_site_url = gscSiteUrl;
    if (gscSitemap !== null) body.gsc_sitemap_url = gscSitemap;
    if (!Object.keys(body).length) return;
    await api(`/websites/${editIndex}/index-config`, { method: 'PUT', body });
    toast('Konfigurasi kanal index diperbarui');
    loadWebsites();
  }

  if (del && confirm('Hapus website ini?')) {
    await api(`/websites/${del}`, { method: 'DELETE' });
    loadWebsites();
  }
});

// ---------- Pengaturan Index ----------
async function loadGscSettings() {
  const status = $('#gsc-status');
  try {
    const s = await api('/settings/gsc');
    if (s.configured) {
      status.className = 'badge ok';
      status.textContent = `Aktif · ${s.email}`;
    } else {
      status.className = 'badge bad';
      status.textContent = 'Belum dikonfigurasi';
    }
    $('#gsc-form').elements.sitemap_url.value = s.sitemap_url || '';
    $('#gsc-msg').textContent = s.configured
      ? `Sumber kredensial: ${s.source?.json || s.source?.email || s.source?.key || 'database'}. Penyimpanan: ${s.encryption === 'aes-256-gcm' ? 'terenkripsi AES-256-GCM' : 'plaintext (SESSION_SECRET belum diset)'}.`
      : 'Belum ada kredensial tersimpan.';
  } catch (err) {
    status.className = 'badge neutral';
    status.textContent = 'Gagal memuat';
    $('#gsc-msg').textContent = err.message;
  }
}

$('#gsc-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector('button[type=submit]');
  const f = Object.fromEntries(new FormData(e.target));
  btn.disabled = true;
  try {
    const r = await api('/settings/gsc', { method: 'PUT', body: f });
    $('#gsc-msg').textContent = r.configured
      ? `Tersimpan. Service account: ${r.email}. Jalankan Test GSC di tab Website.`
      : 'Tersimpan, tetapi kredensial belum lengkap.';
    e.target.elements.service_account_json.value = '';
    e.target.elements.private_key.value = '';
    loadGscSettings();
  } catch (err) {
    $('#gsc-msg').textContent = err.message;
  }
  btn.disabled = false;
});

$('#gsc-clear').addEventListener('click', async () => {
  if (!confirm('Hapus kredensial Search Console yang tersimpan di database?')) return;
  await api('/settings/gsc', { method: 'DELETE' });
  $('#gsc-form').reset();
  $('#gsc-msg').textContent = 'Kredensial tersimpan dihapus.';
  loadGscSettings();
});

async function loadWebsiteOptions() {
  const rows = await api('/websites');
  $('#generate-website').innerHTML = rows.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join('')
    || '<option value="">(belum ada website)</option>';
}

// ---------- Generate ----------
const GENERATION_BATCH_SIZE = 5;
const GENERATION_BATCH_GAP_MS = 30 * 1000;

function splitIntoBatches(items, size) {
  const batches = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
}

function waitWithCountdown(ms, message) {
  return new Promise(resolve => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const remainingSeconds = Math.max(0, Math.ceil((ms - (Date.now() - startedAt)) / 1000));
      $('#generate-msg').textContent = `${message} Jeda ${remainingSeconds} detik...`;
      if (remainingSeconds === 0) {
        clearInterval(timer);
        resolve();
      }
    }, 250);
  });
}

$('#generate-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector('button[type=submit]');
  const f = Object.fromEntries(new FormData(e.target));
  const keywords = String(f.keywords || '')
    .split(/\r?\n|,/)
    .map(k => k.trim())
    .filter(Boolean);
  const batches = splitIntoBatches(keywords, GENERATION_BATCH_SIZE);
  btn.disabled = true;
  $('#generate-msg').textContent = 'Menyiapkan batch keyword...';

  let processed = 0;
  let failed = 0;
  try {
    const nowWib = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    for (let i = 0; i < batches.length; i++) {
      const batchNumber = i + 1;
      $('#generate-msg').textContent = `Memproses batch ${batchNumber}/${batches.length} (${batches[i].length} keyword)...`;
      const r = await api('/articles/generate-bulk', {
        method: 'POST',
        body: {
          keywords: batches[i].join('\n'),
          contact_name: f.contact_name,
          contact_phone: f.contact_phone,
          audience: f.audience,
          location: f.location,
          website_id: Number(f.website_id) || null,
          mode: f.mode,
          date: nowWib,
        },
      });
      const jobs = r.jobs || [];
      processed += jobs.length;
      failed += jobs.filter(job => job.status === 'failed').length;

      if (i < batches.length - 1) {
        await waitWithCountdown(GENERATION_BATCH_GAP_MS, `Batch ${batchNumber}/${batches.length} selesai.`);
      }
    }

    $('#generate-msg').textContent =
      `Selesai: ${processed} keyword diproses${failed ? `, ${failed} gagal` : ''}. ` +
      'Jadwal posting menggunakan gap acak 2–4 jam, maksimal 3 artikel/hari.';
    await loaders.dashboard();
    loadArticles();
  } catch (err) {
    $('#generate-msg').textContent =
      `Berhenti setelah ${processed} keyword diproses: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
});

function renderPreview(a) {
  const report = a.seo_report || {};
  const checks = (report.checks || []).map(c => `<li class="${c.pass ? 'pass' : 'fail'}">${c.pass ? '✔' : '✖'} ${esc(c.name)}</li>`).join('');
  const box = $('#article-preview');
  box.classList.remove('hidden');
  box.innerHTML = `
    <h2>${esc(a.title)}</h2>
    <p class="muted">Keyword: ${esc(a.keyword)} · SEO ${scoreBadge(a.seo_score)} · GEO ${scoreBadge(a.geo_score)} · ${badge(a.status)}</p>
    <p><strong>Meta title:</strong> ${esc(a.meta_title)} (${(a.meta_title || '').length}/60)<br>
       <strong>Meta description:</strong> ${esc(a.meta_description)} (${(a.meta_description || '').length}/155)<br>
       <strong>Slug:</strong> ${esc(a.slug)}</p>
    <details><summary>Cek SEO/GEO</summary><ul class="checks">${checks}</ul></details>
    <div class="preview-body">${a.content_html}</div>`;
}

// ---------- Articles ----------
async function loadArticles() {
  $('#article-rows').innerHTML = tableSkeleton(10, 5);
  syncArticlesBulkBar();
  const rows = await api('/articles');
  $('#article-rows').innerHTML = rows.map(a => {
    const isQueued = a.status === 'generated';
    const checkCell = isQueued
      ? `<input type="checkbox" class="row-check" data-select-article="${a.id}" aria-label="Pilih ${esc(a.keyword)}">`
      : '';
    const refreshMetaButton = a.status === 'failed'
      ? `<button type="button" class="btn small" data-refresh-meta="${a.id}">Perbarui meta</button>`
      : '';
    return `
    <tr>
      <td class="col-check">${checkCell}</td>
      <td>${a.id}</td><td>${esc(a.keyword)}</td>
      <td>${esc(a.website_name || '-')}</td><td>${esc(formatSchedule(a.scheduled_at))}</td>
      <td>${scoreBadge(a.seo_score)}</td><td>${scoreBadge(a.geo_score)}</td>
      <td>${badge(a.status)}${a.needs_refresh ? ' <span class="badge warn" title="Konten stuck: perlu di-refresh & internal link baru">Perlu refresh</span>' : ''}</td>
      <td>${a.wp_link ? indexBadge(a.index_status, a.index_coverage) : '-'}</td>
      <td>${resultActions(a.id, a.wp_link, a.wp_link
        ? `<button class="btn small" data-check-index="${a.id}">Cek index</button>
           <button class="btn small" data-resubmit-index="${a.id}">Kirim ulang</button>`
        : (isQueued
          ? `<button type="button" class="btn small danger" data-delete-article="${a.id}" data-delete-keyword="${esc(a.keyword)}">Hapus</button>`
          : refreshMetaButton))}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="10" class="empty-row">Belum ada artikel</td></tr>';
  syncArticlesBulkBar();
}

$('#article-rows').addEventListener('click', async (e) => {
  const checkId = e.target.dataset?.checkIndex;
  const resubmitId = e.target.dataset?.resubmitIndex;
  if (!checkId && !resubmitId) return;
  const btn = e.target;
  btn.disabled = true;
  try {
    if (checkId) {
      const r = await api(`/articles/${checkId}/check-index`, { method: 'POST' });
      toast(r.ok ? `Status: ${r.status === 'indexed' ? 'terindex' : 'belum index'}${r.coverageState ? ` (${r.coverageState})` : ''}` : (r.error || 'Gagal cek index'));
    } else {
      const r = await api(`/articles/${resubmitId}/resubmit-index`, { method: 'POST' });
      const parts = [];
      if (r.results?.indexNow) parts.push(`IndexNow ${r.results.indexNow.ok ? 'terkirim' : `gagal: ${r.results.indexNow.message || r.results.indexNow.status}`}`);
      if (r.results?.sitemap) parts.push(`Sitemap ${r.results.sitemap.ok ? 'terkirim' : `gagal: ${r.results.sitemap.message || r.results.sitemap.status}`}`);
      toast(parts.join(' · ') || 'Tidak ada kanal index yang aktif');
    }
  } catch (err) {
    toast(err.message);
  }
  btn.disabled = false;
  loadArticles();
});

document.addEventListener('click', async (e) => {
  const button = e.target.closest?.('[data-refresh-meta]');
  if (!button) return;
  const articleId = Number(button.dataset.refreshMeta);
  if (!articleId) return;
  button.disabled = true;
  button.textContent = 'Memperbarui...';
  try {
    await api(`/articles/${articleId}/refresh-meta`, { method: 'POST', body: {} });
    toast('Meta description berhasil diperbarui');
    await loadArticles();
  } catch (err) {
    toast(err.message);
    button.disabled = false;
    button.textContent = 'Perbarui meta';
  }
});

// ---------- Startup ----------
let realtimeChannel = null;
let realtimeRefreshTimer = null;

async function setupRealtime() {
  if (realtimeChannel || !window.supabase) return;
  const config = await api('/realtime/config');
  const client = window.supabase.createClient(config.url, config.anonKey, {
    realtime: { params: { eventsPerSecond: 5 } },
  });
  const refresh = () => {
    clearTimeout(realtimeRefreshTimer);
    realtimeRefreshTimer = setTimeout(() => {
      const dashboardTab = document.querySelector('.tab[data-tab="dashboard"]');
      if (dashboardTab?.classList.contains('active')) {
        loaders.dashboard().catch(() => {});
      }
    }, 250);
  };
  realtimeChannel = client.channel('seo-geo-jobs-live')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'article_jobs' }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'articles' }, refresh)
    .subscribe();
}

async function enterApp() {
  showView(true);
  document.querySelector('.tab[data-tab="dashboard"]').click();
  setupRealtime().catch(() => {});
  if (!window.__schedulePolling) {
    window.__schedulePolling = setInterval(() => {
      if (!document.querySelector('.tab[data-tab="dashboard"]').classList.contains('active')) return;
      loaders.dashboard().catch(() => {});
    }, 60 * 1000);
  }
}

(async function init() {
  try {
    await api('/auth/me');
    await enterApp();
  } catch {
    showView(false);
  }
})();
