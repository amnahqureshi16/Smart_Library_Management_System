// ---------------- Shared helpers (admin + student) ----------------

const PAGE_TITLES = {
  overview: 'Dashboard Overview',
  books: 'Book Management',
  issues: 'Issue & Return',
  students: 'Students',
  reports: 'Reports',
  browse: 'Browse Library',
  mybooks: 'My Books',
  history: 'Borrowing History',
  profile: 'My Profile'
};

async function api(url, options = {}) {
  const opts = { headers: { 'Content-Type': 'application/json' }, ...options };
  if (opts.body && typeof opts.body !== 'string') opts.body = JSON.stringify(opts.body);
  const res = await fetch(url, opts);
  let data = null;
  try { data = await res.json(); } catch (_) {}
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      // Session expired or wrong role: back to sign-in
      if (location.pathname !== '/' && location.pathname !== '/index.html') location.href = '/';
    }
    throw new Error((data && data.error) || `Request failed (${res.status})`);
  }
  return data;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function formatDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

function toast(msg, type = 'success') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const icons = { success: 'check-circle', error: 'alert-circle', warn: 'alert-triangle' };
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.innerHTML = `<i data-lucide="${icons[type] || 'info'}" style="width:18px;height:18px"></i><span>${escapeHtml(msg)}</span>`;
  container.appendChild(el);
  if (window.lucide) lucide.createIcons();
  setTimeout(() => {
    el.style.transition = 'opacity .3s, transform .3s';
    el.style.opacity = '0';
    el.style.transform = 'translateX(24px)';
    setTimeout(() => el.remove(), 320);
  }, 3500);
}

function navigate(page) {
  document.querySelectorAll('.nav-item[data-page]').forEach(n =>
    n.classList.toggle('active', n.dataset.page === page));
  document.querySelectorAll('.page').forEach(p =>
    p.classList.toggle('active', p.id === 'page-' + page));
  const title = document.getElementById('page-title');
  if (title) title.textContent = PAGE_TITLES[page] || '';
  closeSidebar();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  window.dispatchEvent(new CustomEvent('page:navigate', { detail: page }));
  if (window.lucide) lucide.createIcons();
}

async function logout() {
  try { await api('/api/logout', { method: 'POST' }); } catch (_) {}
  sessionStorage.clear();
  location.href = '/';
}

// ---------- Mobile sidebar ----------
function openSidebar() {
  document.querySelector('.sidebar')?.classList.add('open');
  document.querySelector('.sidebar-backdrop')?.classList.add('open');
}
function closeSidebar() {
  document.querySelector('.sidebar')?.classList.remove('open');
  document.querySelector('.sidebar-backdrop')?.classList.remove('open');
}

// ---------- Count-up animation for stat numbers ----------
function animateCount(el, target, duration = 900) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.dataset.last = String(target); el.textContent = target; return; }
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    const v = String(Math.round(target * eased));
    el.dataset.last = v;
    el.textContent = v;
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function watchStatValues() {
  const obs = new MutationObserver((mutations) => {
    for (const m of mutations) {
      const el = m.target.nodeType === 3 ? m.target.parentElement : m.target;
      if (!el || !el.classList?.contains('stat-value') || el.textContent === el.dataset.last) continue;
      const n = Number(el.textContent);
      if (Number.isFinite(n) && el.textContent.trim() !== '') animateCount(el, n);
    }
  });
  document.querySelectorAll('.stat-value').forEach(el =>
    obs.observe(el, { childList: true, characterData: true, subtree: true }));
}

document.addEventListener('DOMContentLoaded', () => {
  watchStatValues();
  document.querySelector('.menu-toggle')?.addEventListener('click', openSidebar);
  document.querySelector('.sidebar-backdrop')?.addEventListener('click', closeSidebar);
  // Clicking the modal backdrop (but not the dialog) closes it
  const modal = document.getElementById('modal');
  modal?.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
});
