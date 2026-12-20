import { CONFIG } from './config.js';
import * as DB from './db.js';

// =====================================================================
//  helpers
// =====================================================================
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const fmtDate = (s) => { if (!s) return ''; const d = new Date(String(s).length <= 10 ? s + 'T00:00' : s); return isNaN(d) ? s : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); };
const fmtWhen = (s) => { if (!s) return 'never'; const d = new Date(s); return isNaN(d) ? s : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const norm = (s) => String(s || '').trim().toLowerCase();
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const friendly = (e) => (e && e.friendly ? e.message : 'Something went wrong: ' + ((e && (e.message || e.code)) || e));

const STATUSES = ['In use', 'In stock', 'In repair', 'Lost', 'Retired'];
const STATUS_CLASS = { 'In use': 'st-inuse', 'In stock': 'st-stock', 'In repair': 'st-repair', 'Lost': 'st-lost', 'Retired': 'st-retired' };
const pill = (s) => `<span class="pill ${STATUS_CLASS[s] || 'st-retired'}">${esc(s || '—')}</span>`;
const rolePill = (r) => `<span class="pill role-${esc(r || 'custom')}">${esc((DB.ROLES[r] || DB.ROLES.custom).label)}</span>`;

function appBase() {
  let b = (CONFIG.publicUrl || '').trim();
  if (!b) b = location.origin + location.pathname.replace(/[^/]*$/, '');
  return b.replace(/\/+$/, '') + '/';
}
const publicLink = (cid, id) => `${appBase()}view.html?c=${encodeURIComponent(cid)}&id=${encodeURIComponent(id)}`;
const loginLink = (cid) => `${appBase()}index.html?c=${encodeURIComponent(cid)}`;

function makeQR(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q; }
const qrSvg = (text, margin = 2) => makeQR(text).createSvgTag({ cellSize: 1, margin, scalable: true });

function toast(msg) {
  $$('.toast').forEach((x) => x.remove());
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
}
async function copyText(text, msg = 'Copied') {
  try { await navigator.clipboard.writeText(text); toast(msg); } catch (e) { prompt('Copy this:', text); }
}

// =====================================================================
//  state
// =====================================================================
let session = null;      // signed-in user
let ctx = null;          // { cid, company } – the company being worked on
let tab = 'assets';
let lastPw = '';         // password typed at sign-in (for the first password change)
let assets = [];
let filter = 'all', typeFilter = '', search = '';
const selected = new Set();

const P = () => (session && session.isSuper ? Object.fromEntries(DB.PERMS.map(([k]) => [k, true])) : (session && session.perms) || {});
const tagPrefix = () => (ctx && ctx.company && ctx.company.tagPrefix) || 'AST-';
const companyName = () => (ctx && ctx.company && ctx.company.name) || CONFIG.appName;

// =====================================================================
//  modal
// =====================================================================
function openModal(html) {
  $('#sheet').innerHTML = html; $('#modal').classList.remove('hidden');
  document.body.style.overflow = 'hidden'; $('#sheet').scrollTop = 0;
}
function closeModal() { $('#modal').classList.add('hidden'); document.body.style.overflow = ''; }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
const head = (title) => `<div class="sheet-head"><h2>${title}</h2><button class="close" data-close aria-label="Close">✕</button></div>`;

// =====================================================================
//  branding
// =====================================================================
function setBrand(company) {
  const root = document.documentElement;
  const color = (company && company.color) || '#0f4c81';
  root.style.setProperty('--brand', color);
  const meta = $('meta[name=theme-color]'); if (meta) meta.content = color;
  const img = $('#topLogo');
  if (company && company.logo) { img.src = company.logo; img.classList.add('custom'); }
  else { img.src = 'icons/lass-favicon.svg'; img.classList.add('custom'); }
}
function applyBranding() {
  setBrand(ctx ? ctx.company : null);
  $('#topTitle').textContent = ctx ? ctx.company.name : CONFIG.appName;
  $('#topSub').textContent = (session.displayName || session.username || '').split(' ')[0] || 'Menu';
  $('#coChip').classList.toggle('hidden', false);
  document.title = `${ctx ? ctx.company.name + ' – ' : ''}${CONFIG.appName}`;
}

// ---------- dark mode ----------
function setDark(on) {
  document.body.classList.toggle('dark', on);
  $('#icMoon').classList.toggle('hidden', on); $('#icSun').classList.toggle('hidden', !on);
  try { localStorage.setItem('assetqr_dark', on ? '1' : '0'); } catch (e) {}
}
setDark(localStorage.getItem('assetqr_dark') === '1');
$('#btnTheme').addEventListener('click', () => setDark(!document.body.classList.contains('dark')));

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}
const todayLong = () => new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

// =====================================================================
//  boot & sign-in
// =====================================================================
(async function boot() {
  let s = null;
  try { s = await DB.currentSession(); } catch (e) { console.error(e); }
  await route(s);
  if (window.hideSplash) window.hideSplash();
})();

function route(s) {
  session = s;
  if (!s) return showLogin();
  if (!s.isSuper && (!s.active || !s.company || s.company.active === false)) { DB.signOut(); return showLogin('Your account or company is not active.'); }
  if (s.mustChangePassword) return showForcePw();
  enterApp();
}

function chrome(on) {
  $('#btnMenu').classList.toggle('hidden', !on);
  $('#tabs').classList.toggle('hidden', !on);
  $('#coChip').classList.toggle('hidden', !on);
  if (!on) $('#fab').classList.add('hidden');
}

async function showLogin(msg = '') {
  session = null; ctx = null; chrome(false); setBrand(null); document.body.classList.add('login-mode');
  $('#topTitle').textContent = `${CONFIG.brandName || 'Lass'} ${CONFIG.appName}`;
  let companies = [];
  try { companies = (await DB.listCompanies()).filter((c) => c.active !== false).sort((a, b) => a.name.localeCompare(b.name)); }
  catch (e) { msg = msg || 'Could not load the company list. Check your connection.'; }
  const pre = new URLSearchParams(location.search).get('c') || localStorage.getItem('assetqr_lastc') || '';
  $('#view').innerHTML = `
  <form class="login" id="loginForm" autocomplete="on">
    <div class="lass-hero"><img src="icons/lass-wordmark-light-bg.svg" alt="LASS">
      <div class="lass-sub">Company assets, in one place</div></div>
    <div class="lass-welcome"><b>Welcome back!</b><span id="lgCoName">Sign in to manage your company assets.</span>
      <div class="logo-prev hidden" id="lgLogo"></div></div>
    <label class="f">Company<select id="lgCompany" required>
      <option value="">Choose your company…</option>
      ${companies.map((c) => `<option value="${esc(c.id)}" ${c.id === pre ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
      <option disabled>──────────</option>
      <option value="${DB.SUPER}" ${pre === DB.SUPER ? 'selected' : ''}>Platform owner</option>
    </select></label>
    <label class="f" style="margin-top:10px"><span id="lgUserLbl">Username</span><input id="lgUser" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
    <label class="f" style="margin-top:10px">Password<input type="password" id="lgPass" autocomplete="current-password" required></label>
    <button class="btn primary" type="submit" id="lgBtn">Sign in</button>
    <div class="err" id="lgErr">${esc(msg)}</div>
    ${DB.demoMode ? `<div class="demo-logins"><b>Demo mode</b> – data stays in this browser.<br>
      Alpha Arcades: <code>admin</code> / <code>admin123</code> · <code>sara</code> / <code>sara123</code> (view only) · <code>omar</code> / <code>omar123</code> (first login)<br>
      Beta Vending Co.: <code>admin</code> / <code>admin123</code><br>
      Platform owner: <code>owner@demo.com</code> / <code>owner123</code></div>` : ''}
  </form>
  <div class="lass-copy">© ${new Date().getFullYear()} ${esc(CONFIG.brandName || 'Lass')}</div>`;
  const sel = $('#lgCompany');
  const onSel = () => {
    const v = sel.value, sup = v === DB.SUPER;
    $('#lgUserLbl').textContent = sup ? 'Email' : 'Username';
    $('#lgUser').type = sup ? 'email' : 'text';
    const c = companies.find((x) => x.id === v);
    $('#lgLogo').classList.toggle('hidden', !(c && c.logo));
    $('#lgLogo').innerHTML = c && c.logo ? `<img src="${esc(c.logo)}" alt="">` : '';
    $('#lgCoName').textContent = c ? `Sign in to ${c.name}.` : (sup ? 'Platform owner sign-in.' : 'Sign in to manage your company assets.');
  };
  sel.addEventListener('change', onSel); onSel();
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cid = sel.value; if (!cid) { $('#lgErr').textContent = 'Choose your company.'; return; }
    const btn = $('#lgBtn'); btn.disabled = true; $('#lgErr').textContent = '';
    try {
      const pw = $('#lgPass').value;
      const s = await DB.signIn(cid, $('#lgUser').value, pw);
      lastPw = pw;
      localStorage.setItem('assetqr_lastc', cid);
      route(s);
    } catch (er) { $('#lgErr').textContent = friendly(er); btn.disabled = false; }
  });
}

function showForcePw() {
  chrome(false); document.body.classList.add('login-mode');
  if (session.company) setBrand(session.company);
  $('#view').innerHTML = `
  <form class="login" id="pwForm">
    <h2>Choose your own password</h2>
    <p>Hi ${esc(session.displayName || session.username)}, this is your first sign-in (or your password was reset). Please set a new password.</p>
    ${lastPw ? '' : '<label class="f">Current (temporary) password<input type="password" id="pwCur" autocomplete="current-password" required></label>'}
    <label class="f" style="margin-top:10px">New password<input type="password" id="pwNew" autocomplete="new-password" minlength="6" required></label>
    <label class="f" style="margin-top:10px">Repeat new password<input type="password" id="pwNew2" autocomplete="new-password" minlength="6" required></label>
    <button class="btn primary" type="submit" id="pwBtn">Save password</button>
    <button class="btn" type="button" id="pwOut">Sign out</button>
    <div class="err" id="pwErr"></div>
  </form>`;
  $('#pwOut').onclick = async () => { await DB.signOut(); showLogin(); };
  $('#pwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const n = $('#pwNew').value, n2 = $('#pwNew2').value, cur = lastPw || $('#pwCur').value;
    if (n.length < 6) { $('#pwErr').textContent = 'Use at least 6 characters.'; return; }
    if (n !== n2) { $('#pwErr').textContent = 'The two passwords are different.'; return; }
    if (n === cur) { $('#pwErr').textContent = 'Choose a password different from the temporary one.'; return; }
    $('#pwBtn').disabled = true;
    try { await DB.changePassword(cur, n); lastPw = ''; session.mustChangePassword = false; toast('Password saved'); enterApp(); }
    catch (er) { $('#pwErr').textContent = friendly(er); $('#pwBtn').disabled = false; }
  });
}

function enterApp() {
  if (session.isSuper) { ctx = null; tab = 'companies'; }
  else { ctx = { cid: session.cid, company: session.company }; tab = P().view ? 'assets' : (P().users ? 'users' : 'none'); }
  document.body.classList.remove('login-mode'); chrome(true); go(tab);
}

function openCompany(company) {
  ctx = { cid: company.id, company }; selected.clear(); filter = 'all'; typeFilter = ''; search = '';
  go('assets');
}

function tabsFor() {
  const t = [];
  if (session.isSuper && !ctx) return [['companies', 'Companies']];
  if (session.isSuper) t.push(['__back', '← All companies']);
  if (P().view) t.push(['assets', 'Assets']);
  if (P().users) { t.push(['users', 'Users & access']); t.push(['company', 'Company']); }
  return t;
}

function go(t) {
  if (t === '__back') { ctx = null; t = 'companies'; }
  tab = t; applyBranding();
  $('#tabs').innerHTML = tabsFor().map(([k, l]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('');
  $('#fab').classList.toggle('hidden', !(tab === 'assets' && P().add));
  window.scrollTo(0, 0);
  if (tab === 'assets') return assetsView();
  if (tab === 'users') return usersView();
  if (tab === 'company') return companyView();
  if (tab === 'companies') return companiesView();
  $('#view').innerHTML = '<div class="empty">Your account has no permissions yet. Ask your company admin to give you access.</div>';
}
$('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) go(b.dataset.tab); });

// ---------------- menu ----------------
$('#btnMenu').addEventListener('click', () => {
  const p = P(), inAssets = tab === 'assets' && ctx;
  openModal(`${head('Menu')}
  <div class="sheet-body" style="display:grid;gap:8px">
    <div class="hint" style="margin:0 0 4px">Signed in as <b>${esc(session.displayName || session.username)}</b> · ${session.isSuper ? 'Platform owner' : esc((DB.ROLES[session.role] || DB.ROLES.custom).label)}${session.isSuper ? '' : ` (<code>${esc(session.username)}</code>)`}${ctx ? ` · ${esc(ctx.company.name)}` : ''}</div>
    ${inAssets && p.labels ? `<button class="btn" id="mAll"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V2h12v7"/><rect x="6" y="14" width="12" height="8"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/></svg> Print labels for all assets (${assets.length})</button>` : ''}
    ${inAssets && p.export ? '<button class="btn" id="mExport"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg> Export to Excel (CSV)</button>' : ''}
    ${inAssets && p.export && p.add ? '<button class="btn" id="mImport"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M5 3h14"/></svg> Import from Excel (CSV)</button><button class="btn" id="mTpl"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg> Download import template</button>' : ''}
    <button class="btn" id="mPw"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3 21 2"/><path d="m16 7 3 3"/></svg> Change my password</button>
    ${DB.demoMode ? '<button class="btn danger" id="mReset"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg> Reset demo data</button>' : ''}
    <button class="btn" id="mOut">Sign out</button>
  </div>`);
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  on('#mAll', () => openLabels(assets));
  on('#mExport', exportCsv);
  on('#mImport', () => $('#csvFile').click());
  on('#mTpl', templateCsv);
  on('#mPw', changePwModal);
  on('#mReset', async () => { if (confirm('Delete all demo data and restore the samples?')) { DB.resetDemo(); closeModal(); showLogin(); } });
  on('#mOut', async () => { closeModal(); await DB.signOut(); showLogin(); });
});

function changePwModal() {
  openModal(`${head('Change my password')}
  <form class="sheet-body" id="cpForm">
    <label class="f">Current password<input type="password" id="cpCur" autocomplete="current-password" required></label>
    <label class="f" style="margin-top:10px">New password<input type="password" id="cpNew" autocomplete="new-password" minlength="6" required></label>
    <label class="f" style="margin-top:10px">Repeat new password<input type="password" id="cpNew2" autocomplete="new-password" minlength="6" required></label>
    <div class="err" id="cpErr"></div>
    <div class="actions"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-close>Cancel</button></div>
  </form>`);
  $('#cpForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('#cpNew').value !== $('#cpNew2').value) { $('#cpErr').textContent = 'The two passwords are different.'; return; }
    try { await DB.changePassword($('#cpCur').value, $('#cpNew').value); closeModal(); toast('Password changed'); }
    catch (er) { $('#cpErr').textContent = friendly(er); }
  });
}

// =====================================================================
//  ASSETS
// =====================================================================
async function assetsView() {
  const p = P();
  $('#view').innerHTML = `
  <div class="greet"><h1>${greeting()}, ${esc((session.displayName || session.username || '').split(' ')[0])}</h1>
    <div>${todayLong()} · ${esc(ctx.company.name)}</div></div>
  ${DB.demoMode ? '<div class="banner"><b>Demo mode:</b> data is saved only in this browser. Add your Firebase settings in <code>config.js</code> to go live.</div>' : ''}
  <div class="stats" id="stats"></div>
  <div class="toolbar">
    <div class="search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input id="q" type="search" placeholder="Search tag, name, owner, serial, location…" value="${esc(search)}"></div>
    <select id="typeFilter" class="btn" aria-label="Filter by type"><option value="">All types</option></select>
    ${p.labels ? '<button class="btn" id="btnSelectAll">Select all</button>' : ''}
  </div>
  <div class="selbar hidden" id="selbar"><span id="selCount">0 selected</span><div class="spacer"></div>
    <button class="btn small" id="btnPrintSel"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V2h12v7"/><rect x="6" y="14" width="12" height="8"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/></svg> Print labels</button><button class="btn small" id="btnClearSel">Clear</button></div>
  <div class="list" id="list"><div class="empty">Loading…</div></div>`;
  $('#q').addEventListener('input', (e) => { search = norm(e.target.value); renderAssets(); });
  $('#typeFilter').addEventListener('change', (e) => { typeFilter = e.target.value; renderAssets(); });
  $('#stats').addEventListener('click', (e) => { const s = e.target.closest('.stat'); if (!s) return; filter = s.dataset.f === filter ? 'all' : s.dataset.f; renderAssets(); });
  $('#list').addEventListener('click', (e) => {
    const cb = e.target.closest('[data-sel]');
    if (cb) { cb.checked ? selected.add(cb.dataset.sel) : selected.delete(cb.dataset.sel); updateSelbar(); e.stopPropagation(); return; }
    const it = e.target.closest('.item'); if (it) openDetail(it.dataset.id);
  });
  if ($('#btnSelectAll')) $('#btnSelectAll').onclick = () => {
    const vis = assets.filter(matches), all = vis.length && vis.every((a) => selected.has(a.id));
    vis.forEach((a) => (all ? selected.delete(a.id) : selected.add(a.id))); renderAssets();
  };
  $('#btnClearSel').onclick = () => { selected.clear(); renderAssets(); };
  $('#btnPrintSel').onclick = () => openLabels(assets.filter((a) => selected.has(a.id)));
  await refreshAssets();
}

async function refreshAssets() {
  try { assets = await DB.listAssets(ctx.cid); }
  catch (e) {
    console.error(e);
    if ($('#list')) $('#list').innerHTML = `<div class="empty">${String(e.code || e.message).includes('permission') ? 'You do not have permission to see the asset list.' : 'Could not load assets. Check your connection.'}</div>`;
    return;
  }
  assets.sort((a, b) => String(a.tag || '').localeCompare(String(b.tag || ''), undefined, { numeric: true }));
  for (const id of [...selected]) if (!assets.find((a) => a.id === id)) selected.delete(id);
  if (tab !== 'assets' || !$('#list')) return;
  const types = [...new Set(assets.map((a) => a.type).filter(Boolean))].sort();
  $('#typeFilter').innerHTML = '<option value="">All types</option>' + types.map((t) => `<option ${t === typeFilter ? 'selected' : ''}>${esc(t)}</option>`).join('');
  renderAssets();
}

function matches(a) {
  if (filter === 'In use' && a.status !== 'In use') return false;
  if (filter === 'In stock' && a.status !== 'In stock') return false;
  if (filter === 'attention' && !['In repair', 'Lost'].includes(a.status)) return false;
  if (typeFilter && a.type !== typeFilter) return false;
  if (!search) return true;
  const o = a.owner || {};
  const hay = [a.tag, a.name, a.type, a.serial, a.brand, a.model, a.location, a.status, o.name, o.empId, o.dept, o.phone, o.email].join(' ').toLowerCase();
  return search.split(/\s+/).every((w) => hay.includes(w));
}

function renderAssets() {
  const p = P();
  const n = (f) => assets.filter(f).length;
  $('#stats').innerHTML = [
    ['all', assets.length, 'All assets'], ['In use', n((a) => a.status === 'In use'), 'In use'],
    ['In stock', n((a) => a.status === 'In stock'), 'In stock'], ['attention', n((a) => ['In repair', 'Lost'].includes(a.status)), 'Repair / lost']
  ].map(([k, c, l]) => `<div class="stat ${filter === k ? 'on' : ''}" data-f="${k}"><b>${c}</b><span>${l}</span></div>`).join('');
  const rows = assets.filter(matches);
  $('#list').innerHTML = rows.length ? rows.map((a) => {
    const o = a.owner || {};
    const who = o.name ? `${esc(o.name)}${o.dept ? ' · ' + esc(o.dept) : ''}` : (o.dept ? esc(o.dept) : 'Not assigned');
    return `<div class="item" data-id="${esc(a.id)}" style="${p.labels ? '' : 'grid-template-columns:1fr auto'}">
      ${p.labels ? `<input type="checkbox" data-sel="${esc(a.id)}" ${selected.has(a.id) ? 'checked' : ''} aria-label="Select">` : ''}
      <div><div class="t"><span class="tag">${esc(a.tag)}</span>${esc(a.name)}</div>
        <div class="meta"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg> ${who}${a.location ? ' &nbsp;·&nbsp; <svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/></svg> ' + esc(a.location) : ''}</div></div>
      ${pill(a.status)}</div>`;
  }).join('') : `<div class="empty">${assets.length ? 'No assets match your search.' : (p.add ? 'No assets yet. Tap <b>＋ Add asset</b> to create the first one.' : 'No assets yet.')}</div>`;
  updateSelbar();
}
function updateSelbar() {
  if (!$('#selbar')) return;
  $('#selbar').classList.toggle('hidden', selected.size === 0);
  $('#selCount').textContent = `${selected.size} selected`;
}
$('#fab').addEventListener('click', () => openForm(null));

function openDetail(id) {
  const a = assets.find((x) => x.id === id); if (!a) return;
  const p = P(), o = a.owner || {}, link = publicLink(ctx.cid, a.id);
  const w = a.warrantyEnd && a.warrantyEnd < today() ? ' <span class="pill st-lost">expired</span>' : '';
  const row = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : '');
  openModal(`${head(`<span style="font:600 13px ui-monospace,monospace;color:var(--brand)">${esc(a.tag)}</span>&nbsp; ${esc(a.name)}`)}
  <div class="sheet-body">
    <div class="detail-top">
      <div class="qrbox">${qrSvg(link)}</div>
      <div><div style="margin-bottom:10px">${pill(a.status)}</div>
        <dl class="kv">
          ${row('Owner', esc(o.name) + (o.empId ? ` <small style="color:var(--muted)">#${esc(o.empId)}</small>` : ''))}
          ${row('Department', esc(o.dept))}
          ${row('Phone', o.phone ? `<a href="tel:${esc(o.phone)}">${esc(o.phone)}</a>` : '')}
          ${row('Email', o.email ? `<a href="mailto:${esc(o.email)}">${esc(o.email)}</a>` : '')}
          ${row('Assigned', fmtDate(a.assignedDate))}
        </dl></div>
    </div>
    <div class="section-h">Asset</div>
    <dl class="kv">
      ${row('Type', esc(a.type))}${row('Brand / model', esc([a.brand, a.model].filter(Boolean).join(' ')))}
      ${row('Serial no.', esc(a.serial))}${row('Location', esc(a.location))}
      ${row('Purchased', fmtDate(a.purchaseDate))}${row('Warranty until', fmtDate(a.warrantyEnd) + w)}
      ${row('Notes', esc(a.notes).replace(/\n/g, '<br>'))}
    </dl>
    <div class="section-h">Previous owners</div>
    ${(a.history || []).length ? `<div class="hist">${a.history.map((h) => `<div><b>${esc(h.name || '—')}</b>${h.empId ? ` #${esc(h.empId)}` : ''}${h.dept ? ' · ' + esc(h.dept) : ''}<br><small>${fmtDate(h.from) || '?'} → ${fmtDate(h.to) || '?'}</small></div>`).join('')}</div>` : '<div style="color:var(--muted);font-size:14px">No previous owners.</div>'}
    <div class="actions">
      ${p.edit ? '<button class="btn primary" id="dEdit"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg> Edit</button>' : ''}
      ${p.labels ? '<button class="btn" id="dPng"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg> QR image</button><button class="btn" id="dLabel"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V2h12v7"/><rect x="6" y="14" width="12" height="8"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/></svg> Print label</button>' : ''}
      <a class="btn" href="${esc(link)}" target="_blank" rel="noopener"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg> Open scan page</a>
      <button class="btn" id="dCopy"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy link</button>
      ${p.delete ? '<button class="btn danger" id="dDel"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg> Delete</button>' : ''}
    </div>
  </div>`);
  const on = (s, fn) => { const el = $(s); if (el) el.onclick = fn; };
  on('#dEdit', () => openForm(a.id));
  on('#dPng', () => downloadPng(a));
  on('#dLabel', () => openLabels([a]));
  on('#dCopy', () => copyText(link, 'Link copied'));
  on('#dDel', async () => {
    if (!confirm(`Delete ${a.tag} – ${a.name}? Its QR sticker will stop working.`)) return;
    try { await DB.deleteAsset(ctx.cid, a.id); selected.delete(a.id); closeModal(); toast('Asset deleted'); await refreshAssets(); }
    catch (e) { alert(friendly(e)); }
  });
}

function downloadPng(a) {
  const q = makeQR(publicLink(ctx.cid, a.id));
  const n = q.getModuleCount(), quiet = 4, scale = Math.max(4, Math.floor(560 / (n + quiet * 2)));
  const qrPx = (n + quiet * 2) * scale;
  const c = document.createElement('canvas'); c.width = qrPx; c.height = qrPx + 110;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (q.isDark(r, col)) g.fillRect((col + quiet) * scale, (r + quiet) * scale, scale, scale);
  g.textAlign = 'center';
  g.font = 'bold 40px "Courier New", monospace'; g.fillText(a.tag || '', c.width / 2, qrPx + 30);
  g.font = '26px Arial, sans-serif'; g.fillText((a.name || '').slice(0, 40), c.width / 2, qrPx + 68);
  g.font = '20px Arial, sans-serif'; g.fillStyle = '#555'; g.fillText(companyName(), c.width / 2, qrPx + 98);
  c.toBlob((blob) => downloadBlob(blob, `${(a.tag || 'asset').replace(/[^\w-]+/g, '_')}-qr.png`), 'image/png');
}
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob), l = document.createElement('a');
  l.href = url; l.download = name; document.body.appendChild(l); l.click(); l.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function nextTag(list = assets) {
  const pre = tagPrefix(); let max = 0;
  for (const a of list) { const t = String(a.tag || ''); if (t.startsWith(pre)) { const n = parseInt(t.slice(pre.length), 10); if (!isNaN(n)) max = Math.max(max, n); } }
  return pre + String(max + 1).padStart(4, '0');
}
const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort();

function openForm(id) {
  const a = id ? assets.find((x) => x.id === id) : null;
  const v = a || { tag: nextTag(), status: 'In use', owner: {}, assignedDate: today() };
  const o = v.owner || {};
  const inp = (name, label, val, type = 'text', extra = '') => `<label class="f">${label}<input name="${name}" type="${type}" value="${esc(val)}" ${extra}></label>`;
  openModal(`${head(a ? 'Edit asset' : 'New asset')}
  <form class="sheet-body" id="assetForm" autocomplete="off">
    <fieldset><legend>Asset</legend><div class="grid2">
      ${inp('tag', 'Asset tag / ID <span class="req">*</span>', v.tag, 'text', 'required')}
      ${inp('name', 'Asset name <span class="req">*</span>', v.name, 'text', 'required placeholder="e.g. Dell Latitude 5440"')}
      ${inp('type', 'Type', v.type, 'text', 'list="dlType" placeholder="Laptop, phone, printer…"')}
      <label class="f">Status<select name="status">${STATUSES.map((s) => `<option ${s === v.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      ${inp('serial', 'Serial number', v.serial)}${inp('brand', 'Brand', v.brand, 'text', 'list="dlBrand"')}${inp('model', 'Model', v.model)}
    </div></fieldset>
    <fieldset><legend>Owner</legend><div class="grid2">
      ${inp('o_name', 'Employee name', o.name)}${inp('o_empId', 'Employee ID', o.empId)}
      ${inp('o_dept', 'Department', o.dept, 'text', 'list="dlDept"')}${inp('o_phone', 'Phone', o.phone, 'tel')}
      ${inp('o_email', 'Email', o.email, 'email')}${inp('assignedDate', 'Date assigned', v.assignedDate, 'date')}
    </div>
    ${a && (o.name || o.empId) ? '<div class="hint">Changing the owner moves the current owner to “Previous owners” automatically.</div>' : ''}</fieldset>
    <fieldset><legend>Location &amp; dates</legend><div class="grid2">
      ${inp('location', 'Branch / location', v.location, 'text', 'list="dlLoc"')}${inp('purchaseDate', 'Purchase date', v.purchaseDate, 'date')}
      ${inp('warrantyEnd', 'Warranty ends', v.warrantyEnd, 'date')}
      <label class="f full">Notes<textarea name="notes">${esc(v.notes)}</textarea></label>
    </div></fieldset>
    <datalist id="dlType">${uniq(['Laptop', 'Desktop', 'Monitor', 'Mobile phone', 'Tablet', 'Printer', 'POS terminal', 'Vending machine', 'Arcade machine', 'Vehicle', 'Furniture', ...assets.map((x) => x.type)]).map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
    <datalist id="dlBrand">${uniq(assets.map((x) => x.brand)).map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
    <datalist id="dlDept">${uniq(assets.map((x) => (x.owner || {}).dept)).map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
    <datalist id="dlLoc">${uniq(assets.map((x) => x.location)).map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
    <div class="err" id="formErr"></div>
    <div class="actions" style="justify-content:flex-end"><button type="button" class="btn" data-close>Cancel</button>
      <button type="submit" class="btn primary" id="saveBtn">${a ? 'Save changes' : 'Create asset'}</button></div>
  </form>`);
  $('#assetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target), g = (k) => String(f.get(k) || '').trim();
    const data = {
      tag: g('tag'), name: g('name'), type: g('type'), status: g('status'), serial: g('serial'), brand: g('brand'), model: g('model'),
      owner: { name: g('o_name'), empId: g('o_empId'), dept: g('o_dept'), phone: g('o_phone'), email: g('o_email') },
      assignedDate: g('assignedDate'), location: g('location'), purchaseDate: g('purchaseDate'), warrantyEnd: g('warrantyEnd'), notes: g('notes'),
      history: a ? [...(a.history || [])] : []
    };
    const dup = assets.find((x) => norm(x.tag) === norm(data.tag) && x.id !== (a && a.id));
    if (dup) { $('#formErr').textContent = `Tag ${data.tag} is already used by “${dup.name}”.`; return; }
    if (a) applyOwnerHistory(a, data);
    $('#saveBtn').disabled = true;
    try { const nid = await DB.saveAsset(ctx.cid, a ? a.id : null, data); toast(a ? 'Saved' : 'Asset created'); await refreshAssets(); openDetail(nid); }
    catch (er) { $('#formErr').textContent = friendly(er); $('#saveBtn').disabled = false; }
  });
}

function applyOwnerHistory(prev, data) {
  const po = prev.owner || {}, no = data.owner || {};
  const changed = norm(po.name) !== norm(no.name) || norm(po.empId) !== norm(no.empId);
  if ((po.name || po.empId) && changed) {
    data.history = data.history || [];
    data.history.unshift({ name: po.name || '', empId: po.empId || '', dept: po.dept || '', from: prev.assignedDate || '', to: today(), note: '' });
    if (data.assignedDate === (prev.assignedDate || '')) data.assignedDate = (no.name || no.empId) ? today() : '';
  }
}

// ---------------- labels ----------------
const LAYOUTS = {
  'a4-24': { name: 'A4 – 24 labels (3×8, 70×37 mm)', cols: 3, rows: 8, w: 70, h: 37.125, top: 0, left: 0, gapX: 0, qr: 31 },
  'a4-21': { name: 'A4 – 21 labels (3×7, 70×42.4 mm)', cols: 3, rows: 7, w: 70, h: 42.4, top: 0, left: 0, gapX: 0, qr: 34 },
  'a4-10': { name: 'A4 – 10 big labels (2×5, 105×59.4 mm)', cols: 2, rows: 5, w: 105, h: 59.4, top: 0, left: 0, gapX: 0, qr: 48 },
  'a4-40': { name: 'A4 – 40 small labels (4×10, 52.5×29.7 mm)', cols: 4, rows: 10, w: 52.5, h: 29.7, top: 0, left: 0, gapX: 0, qr: 24, compact: true },
  'a4-65': { name: 'A4 – 65 mini labels (5×13, 38.1×21.2 mm)', cols: 5, rows: 13, w: 38.1, h: 21.2, top: 10.7, left: 4.65, gapX: 2.5, qr: 17, mini: true }
};
let labelOpts = { layout: 'a4-24', company: true, name: true, guides: false, start: 1, copies: 1 };
try { Object.assign(labelOpts, JSON.parse(localStorage.getItem('assetqr_labelopts') || '{}')); } catch (e) {}

function buildPages(list) {
  const L = LAYOUTS[labelOpts.layout] || LAYOUTS['a4-24'], per = L.cols * L.rows, cells = [];
  for (let i = 1; i < Math.min(Math.max(1, labelOpts.start | 0), per); i++) cells.push(null);
  for (const a of list) for (let c = 0; c < Math.max(1, labelOpts.copies | 0); c++) cells.push(a);
  const pages = [];
  for (let i = 0; i < cells.length; i += per) pages.push(cells.slice(i, i + per));
  const cn = esc(companyName());
  const gs = `grid-template-columns:repeat(${L.cols},${L.w}mm);grid-auto-rows:${L.h}mm;column-gap:${L.gapX}mm;padding:${L.top}mm 0 0 ${L.left}mm;align-content:start;width:210mm;height:297mm`;
  return pages.map((pg) => `<div class="page" style="${gs}">${pg.map((a) => {
    if (!a) return `<div class="lbl ${labelOpts.guides ? 'guide' : ''}"></div>`;
    const svg = qrSvg(publicLink(ctx.cid, a.id), 2).replace('<svg ', `<svg style="width:${L.qr}mm;height:${L.qr}mm" `);
    const text = L.mini
      ? `<div class="lt"><div class="ltag" style="font-size:8pt">${esc(a.tag)}</div>${labelOpts.company ? `<div class="lc" style="font-size:5pt">${cn}</div>` : ''}</div>`
      : `<div class="lt">${labelOpts.company ? `<div class="lc">${cn}</div>` : ''}<div class="ltag" ${L.compact ? 'style="font-size:9pt"' : ''}>${esc(a.tag)}</div>
         ${labelOpts.name ? `<div class="ln" ${L.compact ? 'style="font-size:6.5pt"' : ''}>${esc(a.name)}</div>` : ''}${L.compact ? '' : '<div class="ls">Scan for owner details</div>'}</div>`;
    return `<div class="lbl ${labelOpts.guides ? 'guide' : ''}" ${L.mini ? 'style="padding:1.5mm 2mm;gap:1.5mm"' : ''}>${svg}${text}</div>`;
  }).join('')}</div>`);
}

function openLabels(list) {
  if (!list.length) { toast('Select at least one asset'); return; }
  openModal(`${head(`Print QR labels <small style="font-weight:400;color:var(--muted)">(${list.length} asset${list.length > 1 ? 's' : ''})</small>`)}
  <div class="sheet-body">
    <div class="lab-opts">
      <label class="f full">Label sheet<select id="lLayout">${Object.entries(LAYOUTS).map(([k, v]) => `<option value="${k}" ${k === labelOpts.layout ? 'selected' : ''}>${v.name}</option>`).join('')}</select></label>
      <label class="f">Start at label #<input id="lStart" type="number" min="1" value="${labelOpts.start}"></label>
      <label class="f">Copies of each<input id="lCopies" type="number" min="1" max="20" value="${labelOpts.copies}"></label>
      <label><input type="checkbox" id="lCompany" ${labelOpts.company ? 'checked' : ''}> Show company name</label>
      <label><input type="checkbox" id="lName" ${labelOpts.name ? 'checked' : ''}> Show asset name</label>
      <label class="full"><input type="checkbox" id="lGuides" ${labelOpts.guides ? 'checked' : ''}> Cutting lines (for plain paper)</label>
    </div>
    <div class="section-h">Preview</div>
    <div id="lPrev" style="border:1px solid var(--line);border-radius:10px;overflow:hidden;background:#fff"></div>
    <div class="preview-note" id="lInfo"></div>
    <div class="preview-note">In the print dialog choose <b>A4</b>, scale <b>100%</b> (“Actual size”), and turn off headers/footers.</div>
    <div class="actions"><button class="btn primary" id="lPrint"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V2h12v7"/><rect x="6" y="14" width="12" height="8"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/></svg> Print</button><button class="btn" data-close>Close</button></div>
  </div>`);
  const update = () => {
    labelOpts = { layout: $('#lLayout').value, start: Math.max(1, parseInt($('#lStart').value, 10) || 1), copies: Math.min(20, Math.max(1, parseInt($('#lCopies').value, 10) || 1)),
      company: $('#lCompany').checked, name: $('#lName').checked, guides: $('#lGuides').checked };
    try { localStorage.setItem('assetqr_labelopts', JSON.stringify(labelOpts)); } catch (e) {}
    const pages = buildPages(list), box = $('#lPrev'), pxPerMm = 96 / 25.4, scale = box.clientWidth / (210 * pxPerMm);
    box.style.height = 297 * pxPerMm * scale + 'px';
    box.innerHTML = `<div style="transform:scale(${scale});transform-origin:0 0;width:210mm">${pages[0]}</div>`;
    box.querySelectorAll('.lbl').forEach((el) => { if (!el.classList.contains('guide')) el.style.outline = '0.2mm dashed #e3e3e3'; });
    $('#lInfo').textContent = `${pages.length} page${pages.length > 1 ? 's' : ''} · preview shows page 1 (grey dashes are only in the preview).`;
    return pages;
  };
  $$('input,select', $('#sheet')).forEach((el) => el.addEventListener('input', update));
  requestAnimationFrame(update);
  $('#lPrint').onclick = () => { $('#printArea').innerHTML = update().join(''); document.body.classList.add('printing'); setTimeout(() => window.print(), 50); };
}

// ---------------- CSV ----------------
const CSV_COLS = [
  ['tag', (a) => a.tag], ['name', (a) => a.name], ['type', (a) => a.type], ['status', (a) => a.status], ['serial', (a) => a.serial],
  ['brand', (a) => a.brand], ['model', (a) => a.model], ['owner_name', (a) => (a.owner || {}).name], ['owner_emp_id', (a) => (a.owner || {}).empId],
  ['owner_dept', (a) => (a.owner || {}).dept], ['owner_phone', (a) => (a.owner || {}).phone], ['owner_email', (a) => (a.owner || {}).email],
  ['location', (a) => a.location], ['assigned_date', (a) => a.assignedDate], ['purchase_date', (a) => a.purchaseDate],
  ['warranty_end', (a) => a.warrantyEnd], ['notes', (a) => a.notes],
  ['previous_owners', (a) => (a.history || []).map((h) => `${h.name} (${h.from || '?'}→${h.to || '?'})`).join('; ')],
  ['scan_link', (a) => (a.id ? publicLink(ctx.cid, a.id) : '')]
];
const csvCell = (v) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const downloadCsv = (name, text) => downloadBlob(new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' }), name);
function exportCsv() {
  const lines = [CSV_COLS.map((c) => c[0]).join(',')];
  for (const a of assets) lines.push(CSV_COLS.map((c) => csvCell(c[1](a))).join(','));
  downloadCsv(`${ctx.cid}-assets-${today()}.csv`, lines.join('\r\n'));
}
function templateCsv() {
  downloadCsv('assets-template.csv', CSV_COLS.slice(0, 17).map((c) => c[0]).join(',') + '\r\n' +
    `${tagPrefix()}0100,Lenovo ThinkPad E14,Laptop,In use,PF3ABC12,Lenovo,E14 Gen 5,Ali Saleh,10455,Operations,+9665xxxxxxxx,ali@company.com,Riyadh HQ,2026-01-05,2025-12-20,2028-12-20,`);
}
function parseCsv(text) {
  text = text.replace(/^\ufeff/, '');
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}
async function importCsv(file) {
  const rows = parseCsv(await file.text());
  if (rows.length < 2) { alert('The file has no data rows.'); return; }
  const hdr = rows[0].map((h) => norm(h).replace(/\s+/g, '_')), idx = (k) => hdr.indexOf(k);
  if (idx('name') < 0) { alert('The CSV needs at least a "name" column. Download the template from the menu to see the columns.'); return; }
  let created = 0, updated = 0; const pending = [...assets];
  for (const r of rows.slice(1)) {
    const g = (k) => { const i = idx(k); return i >= 0 ? String(r[i] || '').trim() : undefined; };
    const name = g('name'); if (!name) continue;
    let tag = g('tag');
    const existing = tag ? pending.find((a) => norm(a.tag) === norm(tag)) : null;
    if (existing && !P().edit) continue;
    if (!tag) tag = nextTag(pending);
    const status = STATUSES.find((s) => norm(s) === norm(g('status'))) || (existing ? existing.status : 'In use');
    const pick = (k, old) => { const v = g(k); return v === undefined || v === '' ? (old || '') : v; };
    const oldOwner = (existing && existing.owner) || {}, newName = g('owner_name');
    const eo = newName && norm(newName) !== norm(oldOwner.name) ? {} : oldOwner;
    const data = {
      tag, name, status, type: pick('type', existing?.type), serial: pick('serial', existing?.serial), brand: pick('brand', existing?.brand), model: pick('model', existing?.model),
      owner: { name: pick('owner_name', eo.name), empId: pick('owner_emp_id', eo.empId), dept: pick('owner_dept', eo.dept), phone: pick('owner_phone', eo.phone), email: pick('owner_email', eo.email) },
      location: pick('location', existing?.location), assignedDate: pick('assigned_date', existing?.assignedDate), purchaseDate: pick('purchase_date', existing?.purchaseDate),
      warrantyEnd: pick('warranty_end', existing?.warrantyEnd), notes: pick('notes', existing?.notes), history: existing ? [...(existing.history || [])] : []
    };
    if (existing) applyOwnerHistory(existing, data);
    const id = await DB.saveAsset(ctx.cid, existing ? existing.id : null, data);
    if (existing) { Object.assign(existing, data); updated++; } else { pending.push({ id, ...data }); created++; }
  }
  toast(`Import done: ${created} new, ${updated} updated`);
  await refreshAssets();
}
$('#csvFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  closeModal();
  try { await importCsv(f); } catch (er) { alert(friendly(er)); }
});

// =====================================================================
//  USERS & ACCESS
// =====================================================================
let members = [];
async function usersView() {
  $('#view').innerHTML = `
  <div class="page-h"><h2>Users &amp; access</h2><button class="btn primary" id="uAdd">＋ Add user</button></div>
  <div class="info-box">People sign in by choosing <b>${esc(ctx.company.name)}</b>, then their username and password.<br>
    Login link for your staff: <code>${esc(loginLink(ctx.cid))}</code> <button class="btn small" id="uCopyLink">Copy</button></div>
  <div class="list" id="uList"><div class="empty">Loading…</div></div>`;
  $('#uAdd').onclick = () => memberForm(null);
  $('#uCopyLink').onclick = () => copyText(loginLink(ctx.cid), 'Login link copied');
  $('#uList').addEventListener('click', (e) => { const r = e.target.closest('[data-uid]'); if (r) memberForm(members.find((m) => m.id === r.dataset.uid)); });
  await refreshMembers();
}
async function refreshMembers() {
  try { members = await DB.listMembers(ctx.cid); }
  catch (e) { $('#uList').innerHTML = `<div class="empty">${esc(friendly(e))}</div>`; return; }
  members.sort((a, b) => (a.displayName || a.username).localeCompare(b.displayName || b.username));
  if (!$('#uList')) return;
  $('#uList').innerHTML = members.length ? members.map((m) => `
    <div class="row" data-uid="${esc(m.id)}" style="${m.active ? '' : 'opacity:.6'}">
      <div class="avatar-s">${esc(initials(m.displayName || m.username))}</div>
      <div class="main"><div class="t">${esc(m.displayName || m.username)}${m.id === session.uid ? ' <small style="color:var(--muted)">(you)</small>' : ''}</div>
        <div class="meta"><code>${esc(m.username)}</code> · ${m.mustChangePassword ? '<span class="no-t">password not changed yet</span>' : '<span class="ok-t">password set ✓</span>'} · last login ${esc(fmtWhen(m.lastLogin))}</div></div>
      ${m.active ? rolePill(m.role) : '<span class="pill st-lost">Off</span>'}
    </div>`).join('') : '<div class="empty">No users yet.</div>';
}

function permBlock(perms, lockSelf) {
  const role = DB.roleFromPerms(perms);
  return `<div class="role-pick" id="rolePick">${Object.entries(DB.ROLES).map(([k, r]) => `<button type="button" data-role="${k}" class="${k === role ? 'on' : ''}">${r.label}</button>`).join('')}</div>
  <div class="hint" id="roleHint"></div>
  <div class="perm-grid">${DB.PERMS.map(([k, l]) => `<label><input type="checkbox" data-perm="${k}" ${perms[k] ? 'checked' : ''} ${lockSelf && k === 'users' ? 'disabled' : ''}> ${l}</label>`).join('')}</div>`;
}
const ROLE_HINT = { admin: 'Can do everything, including adding users and changing permissions.', editor: 'Can add and edit assets, print labels and export, but cannot delete assets or manage users.', viewer: 'Can only look at assets.', custom: 'Your own mix of permissions.' };
function wirePerms() {
  const sync = () => {
    const p = readPerms();
    if (['add', 'edit', 'delete', 'labels', 'export'].some((k) => p[k]) && !p.view) { $('[data-perm=view]').checked = true; }
    const r = DB.roleFromPerms(readPerms());
    $$('#rolePick button').forEach((b) => b.classList.toggle('on', b.dataset.role === r));
    $('#roleHint').textContent = ROLE_HINT[r];
  };
  $('#rolePick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-role]'); if (!b) return;
    const preset = DB.ROLES[b.dataset.role].perms;
    if (preset) $$('[data-perm]').forEach((c) => { if (!c.disabled) c.checked = !!preset[c.dataset.perm]; });
    else { $$('#rolePick button').forEach((x) => x.classList.toggle('on', x === b)); $('#roleHint').textContent = ROLE_HINT.custom; return; }
    sync();
  });
  $$('[data-perm]').forEach((c) => c.addEventListener('change', sync));
  sync();
}
const readPerms = () => Object.fromEntries($$('[data-perm]').map((c) => [c.dataset.perm, c.checked]));

function memberForm(m) {
  const isNew = !m, self = m && m.id === session.uid;
  const perms = m ? { ...m.perms } : { ...DB.ROLES.editor.perms };
  openModal(`${head(isNew ? 'Add user' : 'Edit user')}
  <form class="sheet-body" id="mForm" autocomplete="off">
    <fieldset><legend>Person</legend><div class="grid2">
      <label class="f">Full name <span class="req">*</span><input name="displayName" value="${esc(m ? m.displayName : '')}" required></label>
      <label class="f">Username <span class="req">*</span><input name="username" value="${esc(m ? m.username : '')}" ${isNew ? 'required' : 'disabled'} autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="e.g. ahmed.ali"></label>
      ${isNew ? '<label class="f">Temporary password <span class="req">*</span><input name="password" type="text" minlength="6" required autocomplete="off"></label><div class="hint" style="align-self:end">They must change it at first sign-in.</div>' : ''}
    </div>
    ${isNew ? '<div class="hint">Username: 3–30 characters, small letters, numbers, dot, dash or underscore.</div>' : ''}
    <label class="switch"><input type="checkbox" name="active" ${!m || m.active ? 'checked' : ''} ${self ? 'disabled' : ''}> Account is active (can sign in)</label>
    </fieldset>
    <fieldset><legend>Access</legend>${permBlock(perms, self)}
      ${self ? '<div class="hint">You can’t remove your own “Manage users” permission or turn yourself off.</div>' : ''}</fieldset>
    ${!isNew && !self ? `<fieldset><legend>Password</legend>
      <div class="grid2"><label class="f">New temporary password<input id="rpPw" type="text" minlength="6" autocomplete="off"></label>
      <div style="align-self:end"><button type="button" class="btn" id="rpBtn">Reset password</button></div></div>
      <div class="hint">The user will have to choose a new password at their next sign-in.</div></fieldset>` : ''}
    <div class="err" id="mErr"></div>
    <div class="actions" style="justify-content:space-between">
      <div>${!isNew && !self ? '<button type="button" class="btn danger" id="mDel"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg> Delete user</button>' : ''}</div>
      <div style="display:flex;gap:8px"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit" id="mSave">${isNew ? 'Create user' : 'Save'}</button></div>
    </div>
  </form>`);
  wirePerms();
  $('#mForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target), err = (t) => { $('#mErr').textContent = t; };
    const displayName = String(f.get('displayName') || '').trim();
    const p = readPerms(); if (self) p.users = true;
    if (!Object.values(p).some(Boolean)) return err('Give at least one permission.');
    $('#mSave').disabled = true;
    try {
      if (isNew) {
        const username = DB.normUser(f.get('username')), password = String(f.get('password') || '');
        if (!DB.validUser(username)) { $('#mSave').disabled = false; return err('Username: 3–30 characters, small letters, numbers, dot, dash or underscore.'); }
        if (password.length < 6) { $('#mSave').disabled = false; return err('Temporary password needs at least 6 characters.'); }
        await DB.createMember(ctx.cid, { username, displayName, password, perms: p, active: !!f.get('active') }, session.uid);
        await refreshMembers();
        shareLogin(ctx.company, username, password, displayName);
      } else {
        const patch = { displayName, perms: p };
        if (!self) patch.active = !!f.get('active');
        await DB.updateMember(m.id, patch);
        if (self) { session.perms = p; session.displayName = displayName; session.role = DB.roleFromPerms(p); applyBranding(); }
        closeModal(); toast('Saved'); await refreshMembers();
      }
    } catch (er) { err(friendly(er)); $('#mSave').disabled = false; }
  });
  if ($('#rpBtn')) $('#rpBtn').onclick = async () => {
    const pw = $('#rpPw').value;
    if (pw.length < 6) { $('#mErr').textContent = 'Temporary password needs at least 6 characters.'; return; }
    if (!confirm(`Reset the password for ${m.displayName}?`)) return;
    try { await DB.resetMemberPassword(m, pw); await refreshMembers(); shareLogin(ctx.company, m.username, pw, m.displayName); }
    catch (er) { $('#mErr').textContent = friendly(er); }
  };
  if ($('#mDel')) $('#mDel').onclick = async () => {
    if (!confirm(`Delete user ${m.displayName} (${m.username})? They will not be able to sign in any more.`)) return;
    try { await DB.deleteMember(m); closeModal(); toast('User deleted'); await refreshMembers(); }
    catch (er) { $('#mErr').textContent = friendly(er); }
  };
}

function shareLogin(company, username, password, name) {
  const text = `Hi ${name}, here is your ${CONFIG.appName} login:\nCompany: ${company.name}\nUsername: ${username}\nTemporary password: ${password}\nLink: ${loginLink(company.id || ctx.cid)}\nYou will choose your own password at first sign-in.`;
  openModal(`${head('✅ User ready')}
  <div class="sheet-body">
    <p style="margin-top:0">Send these login details to <b>${esc(name)}</b>:</p>
    <pre style="white-space:pre-wrap;background:var(--bg);border-radius:12px;padding:12px;font:14px/1.5 ui-monospace,Menlo,monospace">${esc(text)}</pre>
    <div class="actions">
      <button class="btn primary" id="shCopy"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy</button>
      <a class="btn" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener"><svg class="ic" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.8 7L3 21l2-6A8 8 0 1 1 21 12z"/></svg> Send on WhatsApp</a>
      <button class="btn" data-close>Done</button>
    </div>
  </div>`);
  $('#shCopy').onclick = () => copyText(text, 'Login details copied');
}

// =====================================================================
//  COMPANY SETTINGS (company admin)  &  COMPANIES (platform owner)
// =====================================================================

// ---------- theme colour from logo ----------
const hex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hslToHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return hex(f(0) * 255, f(8) * 255, f(4) * 255);
}
// Make a colour usable as a header background with white text.
function themeSafe(h) {
  const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); if (!m) return '#0f4c81';
  const n = parseInt(m[1], 16); let [hu, sa, li] = rgbToHsl(n >> 16, (n >> 8) & 255, n & 255);
  if (li > 0.45) li = 0.42; if (li < 0.18) li = 0.22;
  return hslToHex(hu, sa, li);
}
// Main colours of a logo, most important first (ignores white, black, grey and transparent pixels).
function logoColors(canvas) {
  const w = canvas.width, h = canvas.height, data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const buckets = new Map(), greys = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
    if (a < 128) continue;
    const [hu, sa, li] = rgbToHsl(r, g, b);
    if (li > 0.92 || li < 0.06) continue;                      // background white / pure black
    const target = sa < 0.18 ? greys : buckets;
    const key = sa < 0.18 ? Math.round(li * 8) : Math.round(hu / 15) % 24 + '-' + Math.round(li * 4);
    const e = target.get(key) || { n: 0, r: 0, g: 0, b: 0, w: 0 };
    const wt = sa < 0.18 ? 1 : 0.4 + sa;                      // favour vivid colours
    e.n++; e.w += wt; e.r += r; e.g += g; e.b += b; target.set(key, e);
  }
  const total = [...buckets.values(), ...greys.values()].reduce((t, e) => t + e.n, 0);
  const pick = (m) => [...m.values()].filter((e) => e.n >= Math.max(4, total * 0.03)).sort((a, b) => b.w - a.w).map((e) => hex(e.r / e.n, e.g / e.n, e.b / e.n));
  const out = [];
  for (const c of [...pick(buckets), ...pick(greys)]) {
    const t = themeSafe(c);
    if (!out.some((o) => colourDist(o, t) < 60)) out.push(t);
    if (out.length >= 5) break;
  }
  return out;
}
function colourDist(a, b) {
  const p = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
  const [r1, g1, b1] = p(a), [r2, g2, b2] = p(b);
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
}

function readLogo(file) {
  return new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 160, s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const colors = logoColors(c);
      let d = c.toDataURL('image/png');
      if (d.length > 80000) { const g = c.getContext('2d'); g.globalCompositeOperation = 'destination-over'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); d = c.toDataURL('image/jpeg', 0.85); }
      resolve({ logo: d, colors });
    };
    img.onerror = () => reject(new Error('Could not read that image.'));
    img.src = url;
  });
}
function companyFields(c, { isNew = false, forSuper = false } = {}) {
  return `<fieldset><legend>Company</legend><div class="grid2">
    <label class="f">Company name <span class="req">*</span><input name="name" value="${esc(c.name)}" required></label>
    ${isNew ? `<label class="f">Company code <span class="req">*</span><input name="cid" value="" required placeholder="e.g. alpha-arcades" autocapitalize="none"></label>`
      : `<label class="f">Company code<input value="${esc(c.id)}" disabled></label>`}
    <label class="f">Asset tag prefix<input name="tagPrefix" value="${esc(c.tagPrefix || 'AST-')}" maxlength="8"></label>
  </div>
  <div class="logo-edit" style="margin-top:12px"><div class="logo-prev" id="cfLogo">${c.logo ? `<img src="${esc(c.logo)}" alt="">` : '<span style="color:var(--muted);font-size:12px">No logo</span>'}</div>
    <button type="button" class="btn" id="cfLogoBtn">Upload logo</button><button type="button" class="btn" id="cfLogoDel">Remove</button></div>
  <div style="margin-top:12px;max-width:320px"><label class="f">Theme colour<input name="color" type="color" value="${esc(c.color || '#0f4c81')}"></label></div>
  <div id="cfSwatchWrap" class="hidden"><div class="hint" style="margin:10px 0 6px">Colours from your logo – tap one to use it:</div><div class="swatches" id="cfSwatches"></div></div>
  
  ${isNew ? '<div class="hint">The code is part of the QR links and login link. It can’t be changed later.</div>' : ''}
  ${forSuper && !isNew ? `<label class="switch"><input type="checkbox" name="active" ${c.active !== false ? 'checked' : ''}> Company is active (its users can sign in)</label>` : ''}
  </fieldset>`;
}
function wireLogo(state, preview) {
  const colorI = $('[name=color]');
  const setColor = (c) => {
    colorI.value = c;
    $$('#cfSwatches button').forEach((b) => b.classList.toggle('on', b.dataset.c === c));
    if (preview) preview(c, state.logo);
  };
  const showSwatches = (colors) => {
    $('#cfSwatchWrap').classList.toggle('hidden', !colors.length);
    $('#cfSwatches').innerHTML = colors.map((c) => `<button type="button" data-c="${c}" style="background:${c}" title="${c}" aria-label="Use colour ${c}"></button>`).join('');
  };
  $('#cfSwatches').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) setColor(b.dataset.c); });
  colorI.addEventListener('input', () => { $$('#cfSwatches button').forEach((b) => b.classList.remove('on')); if (preview) preview(colorI.value, state.logo); });
  const inp = $('#logoFile');
  $('#cfLogoBtn').onclick = () => inp.click();
  {
    inp.onchange = async () => {
      const f = inp.files[0]; inp.value = ''; if (!f) return;
      try {
        const r = await readLogo(f);
        state.logo = r.logo;
        $('#cfLogo').innerHTML = `<img src="${state.logo}" alt="">`;
        showSwatches(r.colors);
        if (r.colors.length) { setColor(r.colors[0]); toast('Theme colour taken from your logo'); }
        else if (preview) preview(colorI.value, state.logo);
      } catch (e) { alert(e.message); }
    };
  }
  $('#cfLogoDel').onclick = () => {
    state.logo = ''; $('#cfLogo').innerHTML = '<span style="color:var(--muted);font-size:12px">No logo</span>';
    showSwatches([]); if (preview) preview(colorI.value, '');
  };
}

function companyView() {
  const c = { id: ctx.cid, ...ctx.company }, state = { logo: c.logo || '' };
  $('#view').innerHTML = `
  <div class="page-h"><h2>Company settings</h2></div>
  <form class="card" id="cForm" style="background:#fff;border-radius:var(--r);box-shadow:var(--shadow);padding:16px">
    ${companyFields(c)}
    <div class="info-box">Login link: <code>${esc(loginLink(ctx.cid))}</code><br>QR codes point to: <code>${esc(appBase())}view.html?c=${esc(ctx.cid)}&amp;id=…</code></div>
    <div class="err" id="cErr"></div>
    <div class="hint">Upload a logo and the app's colours change to match it. Press <b>Save</b> to keep the new look for everyone in the company.</div>
    <div class="actions"><button class="btn primary" type="submit">Save</button></div>
  </form>`;
  wireLogo(state, (color, logo) => setBrand({ ...ctx.company, color, logo }));
  $('#cForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const patch = { name: String(f.get('name')).trim(), tagPrefix: String(f.get('tagPrefix') || '').trim(), color: String(f.get('color')), logo: state.logo };
    try { await DB.updateCompany(ctx.cid, patch); ctx.company = { ...ctx.company, ...patch }; if (session.company) session.company = ctx.company; applyBranding(); toast('Company saved'); }
    catch (er) { $('#cErr').textContent = friendly(er); }
  });
}

let companies = [];
async function companiesView() {
  $('#view').innerHTML = `
  <div class="greet"><h1>${greeting()}, ${esc((session.displayName || 'owner').split(' ')[0])}</h1><div>${todayLong()} · Platform owner</div></div>
  ${DB.demoMode ? '<div class="banner"><b>Demo mode:</b> data is saved only in this browser.</div>' : ''}
  <div class="page-h"><h2>Companies</h2><button class="btn primary" id="coAdd">＋ Add company</button></div>
  <div class="list" id="coList"><div class="empty">Loading…</div></div>`;
  $('#coAdd').onclick = () => companyForm(null);
  $('#coList').addEventListener('click', (e) => {
    const r = e.target.closest('[data-cid]'); if (!r) return;
    const c = companies.find((x) => x.id === r.dataset.cid);
    if (e.target.closest('[data-open]')) openCompany(c); else companyForm(c);
  });
  await refreshCompanies();
}
async function refreshCompanies() {
  try { companies = await DB.listCompanies(); } catch (e) { $('#coList').innerHTML = `<div class="empty">${esc(friendly(e))}</div>`; return; }
  companies.sort((a, b) => a.name.localeCompare(b.name));
  if (!$('#coList')) return;
  $('#coList').innerHTML = companies.length ? companies.map((c) => `
    <div class="row" data-cid="${esc(c.id)}" style="${c.active === false ? 'opacity:.6' : ''}">
      <div class="avatar-s" style="background:${esc(c.color || '#0f4c81')}">${c.logo ? `<img src="${esc(c.logo)}" alt="">` : esc(initials(c.name))}</div>
      <div class="main"><div class="t">${esc(c.name)}</div><div class="meta"><code>${esc(c.id)}</code> · tags ${esc(c.tagPrefix || 'AST-')}0001 · since ${esc(fmtDate((c.createdAt || '').slice(0, 10)))}</div></div>
      ${c.active === false ? '<span class="pill st-lost">Off</span>' : '<span class="pill st-inuse">Active</span>'}
      <button class="btn small" data-open>Open →</button>
    </div>`).join('') : '<div class="empty">No companies yet. Tap <b>＋ Add company</b>.</div>';
}

function companyForm(c) {
  const isNew = !c, state = { logo: (c && c.logo) || '' };
  openModal(`${head(isNew ? 'Add company' : 'Edit company')}
  <form class="sheet-body" id="coForm" autocomplete="off">
    ${companyFields(c || { color: '#0f4c81', tagPrefix: '' }, { isNew, forSuper: true })}
    ${isNew ? `<fieldset><legend>First admin of this company</legend><div class="grid2">
      <label class="f">Full name <span class="req">*</span><input name="aName" required></label>
      <label class="f">Username <span class="req">*</span><input name="aUser" value="admin" required autocapitalize="none" autocorrect="off" spellcheck="false"></label>
      <label class="f">Temporary password <span class="req">*</span><input name="aPw" type="text" minlength="6" required></label>
    </div><div class="hint">This admin can then add their own users and give them access.</div></fieldset>` : ''}
    <div class="err" id="coErr"></div>
    <div class="actions" style="justify-content:flex-end">
      ${!isNew ? '<button type="button" class="btn" id="coOpen">Open company →</button>' : ''}
      <button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit" id="coSave">${isNew ? 'Create company' : 'Save'}</button></div>
  </form>`);
  wireLogo(state);
  if (isNew) {
    const nameI = $('[name=name]'), cidI = $('[name=cid]'), preI = $('[name=tagPrefix]');
    let cidTouched = false, preTouched = false;
    cidI.addEventListener('input', () => (cidTouched = true));
    preI.addEventListener('input', () => (preTouched = true));
    nameI.addEventListener('input', () => {
      if (!cidTouched) cidI.value = DB.slug(nameI.value);
      if (!preTouched) preI.value = (nameI.value.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'AST') + '-';
    });
  }
  if ($('#coOpen')) $('#coOpen').onclick = () => { closeModal(); openCompany(c); };
  $('#coForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target), err = (t) => { $('#coErr').textContent = t; $('#coSave').disabled = false; };
    const data = { name: String(f.get('name')).trim(), tagPrefix: String(f.get('tagPrefix') || '').trim() || 'AST-', color: String(f.get('color')), logo: state.logo };
    $('#coSave').disabled = true;
    try {
      if (isNew) {
        const cid = DB.slug(f.get('cid'));
        if (!DB.validCid(cid)) return err('Company code: 2–30 small letters, numbers or dashes.');
        const admin = { displayName: String(f.get('aName')).trim(), username: DB.normUser(f.get('aUser')), password: String(f.get('aPw')) };
        if (!DB.validUser(admin.username)) return err('Admin username: 3–30 small letters, numbers, dot, dash or underscore.');
        if (admin.password.length < 6) return err('Temporary password needs at least 6 characters.');
        await DB.createCompany(cid, data, admin, session.uid);
        await refreshCompanies();
        shareLogin({ id: cid, ...data }, admin.username, admin.password, admin.displayName);
      } else {
        data.active = !!f.get('active');
        await DB.updateCompany(c.id, data); closeModal(); toast('Company saved'); await refreshCompanies();
      }
    } catch (er) { err(friendly(er)); }
  });
}
