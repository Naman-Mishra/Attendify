/* Attendify · Application shell, router bootstrap, command palette, notifications */
import { get, post, download, onUnauthorized } from './api.js';
import { icon } from './icons.js';
import { state, setUser, setMeta, setAlerts, applyTheme, toggleTheme, resolvedTheme, themePref, emit, on } from './state.js';
import { initRouter, navigate, parseQuery, replaceQuery, buildUrl } from './router.js';
import {
  esc,
  toast,
  popmenu,
  closePopmenu,
  confirmDialog,
  avatar,
  fmtDate,
  todayISO,
  emptyState,
  errorState,
  debounce as debounceFn,
} from './ui.js';

import authPage from './pages/auth.js';
import dashboardPage from './pages/dashboard.js';
import attendancePage from './pages/attendance.js';
import studentsPage from './pages/students.js';
import studentPage from './pages/student.js';
import calendarPage from './pages/calendar.js';
import reportsPage from './pages/reports.js';
import terminalPage from './pages/terminal.js';
import activityPage from './pages/activity.js';
import usersPage from './pages/users.js';
import settingsPage from './pages/settings.js';
import profilePage from './pages/profile.js';
import notFoundPage from './pages/notfound.js';

const root = document.getElementById('app');
let shellMounted = false;
let currentCleanup = null;
let routeSeq = 0;

/* --------------------------------------------------------------------------
   Navigation model
   -------------------------------------------------------------------------- */
const NAV = [
  {
    section: 'Overview',
    items: [
      { path: '/', label: 'Dashboard', icon: 'dashboard', title: 'Dashboard' },
      { path: '/attendance', label: 'Attendance', icon: 'calendar-check', title: 'Attendance' },
      { path: '/students', label: 'Students', icon: 'users', title: 'Students' },
      { path: '/calendar', label: 'Calendar', icon: 'calendar-days', title: 'Calendar' },
    ],
  },
  {
    section: 'Insights',
    items: [
      { path: '/reports', label: 'Reports', icon: 'bar-chart', title: 'Reports & analytics' },
      { path: '/terminal', label: 'Face terminal', icon: 'scan-face', title: 'Face terminal' },
      { path: '/activity', label: 'Activity log', icon: 'history', title: 'Activity log' },
    ],
  },
  {
    section: 'Administration',
    admin: true,
    items: [
      { path: '/admin/users', label: 'Users', icon: 'shield', title: 'User management' },
      { path: '/settings', label: 'Settings', icon: 'settings', title: 'Settings' },
    ],
  },
];

function navItemHTML(it) {
  return `<a class="nav-item" href="${it.path}" data-nav="${it.path}" title="${esc(it.label)}">
    ${icon(it.icon, 18)}<span class="nav-label">${esc(it.label)}</span>
    ${it.path === '/' ? '<span class="nav-pill alert hide" data-alert-pill></span>' : ''}
  </a>`;
}

/* --------------------------------------------------------------------------
   Shell
   -------------------------------------------------------------------------- */
function shellHTML() {
  const u = state.user;
  const today = todayISO();
  return `
  <div class="app-shell">
    <aside class="sidebar" id="sidebar" aria-label="Primary navigation">
      <div class="sidebar-top">
        <a class="brand" href="/" aria-label="Attendify home">
          <span class="brand-mark">${icon('scan-face', 21, '', 2.1)}</span>
          <span class="brand-text">
            <span class="brand-name">Attendify</span>
            <span class="brand-org" data-org-name>${esc(state.org_name)}</span>
          </span>
        </a>
      </div>
      <button class="sidebar-collapse" type="button" id="sideCollapse" aria-label="Collapse sidebar" title="Collapse sidebar">${icon('chevron-left', 14)}</button>
      <nav class="nav" id="sideNav">
        ${NAV.filter((g) => !g.admin || state.isAdmin)
          .map((g) => `<div class="nav-section">${esc(g.section)}</div>${g.items.map(navItemHTML).join('')}`)
          .join('')}
      </nav>
      <div class="sidebar-foot">
        ${state.demo ? `<div class="side-note"><span class="demo-chip"><i></i>Demo workspace</span><span>sample data</span></div>` : ''}
        <div class="side-user">
          ${avatar(u.display_name || u.username, 'md')}
          <div class="side-user-info">
            <div class="side-user-name">${esc(u.display_name || u.username)}</div>
            <div class="side-user-role">${u.role === 'admin' ? 'Administrator' : 'Operator'} · @${esc(u.username)}</div>
          </div>
          <button class="icon-btn-soft" type="button" id="sideLogout" aria-label="Sign out" title="Sign out">${icon('logout', 16)}</button>
        </div>
      </div>
    </aside>
    <div class="sidebar-backdrop" id="sidebarBackdrop"></div>
    <div class="main">
      <header class="topbar">
        <div class="topbar-left">
          <button class="topbar-icon mobile-menu" type="button" id="mobileMenu" aria-label="Open navigation">${icon('menu', 20)}</button>
          <div class="topbar-titles">
            <div class="topbar-title" id="topbarTitle">Dashboard</div>
            <div class="topbar-sub" id="topbarSub">${esc(state.org_name)} · ${esc(fmtDate(today, { weekday: true, year: true }))}</div>
          </div>
        </div>
        <div class="topbar-right">
          <button class="search-trigger" type="button" id="searchTrigger" aria-label="Search and jump to (Ctrl+K)">
            ${icon('search', 16)}<span>Search or jump to…</span><kbd>Ctrl K</kbd>
          </button>
          <span class="date-chip" title="Today">${icon('calendar', 15)}${esc(fmtDate(today, { weekday: true, year: true }))}</span>
          <button class="topbar-icon" type="button" id="themeToggle" aria-label="Toggle colour theme" title="Toggle light / dark theme">${icon(resolvedTheme() === 'dark' ? 'sun' : 'moon', 18)}</button>
          <button class="topbar-icon" type="button" id="bellBtn" aria-label="Alerts" title="Alerts">
            ${icon('bell', 18)}<span class="bell-dot hide" id="bellDot"></span>
          </button>
          <button class="user-btn" type="button" id="userBtn" aria-label="Account menu" aria-haspopup="menu">
            ${avatar(u.display_name || u.username, 'sm')}${icon('chevron-down', 14)}
          </button>
        </div>
      </header>
      <main class="view" id="view" tabindex="-1"></main>
    </div>
  </div>`;
}

function buildShell() {
  root.innerHTML = shellHTML();
  shellMounted = true;
  bindShell();
  refreshAlertsBadge();
}

function bindShell() {
  const $ = (s) => root.querySelector(s);

  $('#mobileMenu')?.addEventListener('click', () => {
    document.body.classList.toggle('sidebar-open');
  });
  $('#sidebarBackdrop')?.addEventListener('click', closeMobileSidebar);
  $('#sideCollapse')?.addEventListener('click', () => {
    const collapsed = document.body.classList.toggle('side-collapsed');
    try {
      localStorage.setItem('attendify.sidebar', collapsed ? 'collapsed' : 'open');
    } catch {
      /* ignore */
    }
  });
  try {
    if (localStorage.getItem('attendify.sidebar') === 'collapsed' && window.innerWidth > 1024) document.body.classList.add('side-collapsed');
  } catch {
    /* ignore */
  }
  $('#sideLogout')?.addEventListener('click', signOut);
  $('#searchTrigger')?.addEventListener('click', openCommandPalette);
  $('#themeToggle')?.addEventListener('click', () => {
    const next = toggleTheme();
    const btn = $('#themeToggle');
    if (btn) btn.innerHTML = icon(next === 'dark' ? 'sun' : 'moon', 18);
    toast(`Switched to ${next} theme`, 'info', { duration: 1800 });
  });
  $('#bellBtn')?.addEventListener('click', (e) => openNotifications(e.currentTarget));
  $('#userBtn')?.addEventListener('click', (e) => openUserMenu(e.currentTarget));
}

function closeMobileSidebar() {
  document.body.classList.remove('sidebar-open');
}

function refreshShell() {
  if (!shellMounted) return;
  const org = root.querySelector('[data-org-name]');
  if (org) org.textContent = state.org_name;
  const u = state.user;
  const sideName = root.querySelector('.side-user-name');
  const sideRole = root.querySelector('.side-user-role');
  if (sideName && u) sideName.textContent = u.display_name || u.username;
  if (sideRole && u) sideRole.textContent = `${u.role === 'admin' ? 'Administrator' : 'Operator'} · @${u.username}`;
  refreshAlertsBadge();
}

function setActiveNav(path) {
  if (!shellMounted) return;
  root.querySelectorAll('[data-nav]').forEach((a) => {
    const p = a.dataset.nav;
    const active = p === '/' ? path === '/' : path === p || path.startsWith(p + '/');
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function setTopbar(title, sub) {
  if (!shellMounted) return;
  const t = root.querySelector('#topbarTitle');
  const s = root.querySelector('#topbarSub');
  if (t) t.textContent = title;
  if (s) s.textContent = sub || `${state.org_name} · ${fmtDate(todayISO(), { weekday: true, year: true })}`;
  document.title = `${title} · Attendify`;
}

function refreshAlertsBadge() {
  if (!shellMounted) return;
  const n = state.alerts.filter((a) => a.level !== 'success' && a.level !== 'info').length || state.alerts.length;
  const pill = root.querySelector('[data-alert-pill]');
  const dot = root.querySelector('#bellDot');
  if (pill) {
    if (state.alertsLoaded && state.alerts.length) {
      pill.textContent = String(state.alerts.length);
      pill.classList.remove('hide');
    } else pill.classList.add('hide');
  }
  if (dot) {
    if (state.alertsLoaded && n > 0) {
      dot.textContent = n > 9 ? '9+' : String(n);
      dot.classList.remove('hide');
    } else dot.classList.add('hide');
  }
}

/* --------------------------------------------------------------------------
   User menu + notifications
   -------------------------------------------------------------------------- */
function openUserMenu(anchor) {
  const u = state.user;
  popmenu(
    anchor,
    [
      { heading: `${u.display_name || u.username} · ${u.role === 'admin' ? 'Administrator' : 'Operator'}` },
      { label: 'My profile', icon: 'circle-user', onClick: () => navigate('/profile') },
      { label: 'Activity log', icon: 'history', onClick: () => navigate('/activity') },
      ...(state.isAdmin ? [{ label: 'Settings', icon: 'settings', onClick: () => navigate('/settings') }] : []),
      { sep: true },
      { label: `Theme: ${themePref() === 'system' ? 'System' : themePref() === 'dark' ? 'Dark' : 'Light'}`, icon: resolvedTheme() === 'dark' ? 'sun' : 'moon', sub: 'Switch', onClick: () => {
          const next = toggleTheme();
          const btn = root.querySelector('#themeToggle');
          if (btn) btn.innerHTML = icon(next === 'dark' ? 'sun' : 'moon', 18);
        } },
      { sep: true },
      { label: 'Sign out', icon: 'logout', danger: true, onClick: signOut },
    ],
    { align: 'end', width: 224 }
  );
}

let notifOutside = null;
function closeNotifications() {
  const p = document.getElementById('notifPanel');
  if (p) {
    p.remove();
    const bell = root.querySelector('#bellBtn');
    if (bell) bell.setAttribute('aria-expanded', 'false');
  }
  if (notifOutside) {
    document.removeEventListener('mousedown', notifOutside, true);
    notifOutside = null;
  }
}

async function openNotifications(anchor) {
  closePopmenu();
  if (document.getElementById('notifPanel')) {
    closeNotifications();
    return;
  }
  anchor.setAttribute('aria-expanded', 'true');
  const panel = document.createElement('div');
  panel.className = 'notif-panel';
  panel.id = 'notifPanel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Alerts');
  panel.innerHTML = `
    <div class="notif-head"><h3>Alerts</h3><button class="icon-btn-soft" type="button" data-refresh aria-label="Refresh alerts">${icon('refresh', 15)}</button></div>
    <div class="notif-list" id="notifList"><div class="sk-row"><div class="sk sk-circle" style="width:32px;height:32px"></div><div class="grow"><div class="sk sk-text" style="width:60%"></div><div class="sk sk-text" style="width:85%"></div></div></div></div>
    <div class="notif-foot">${icon('info', 13)}<span>Alerts are computed live from today's attendance.</span></div>`;
  document.body.appendChild(panel);
  const r = anchor.getBoundingClientRect();
  panel.style.top = `${r.bottom + 8}px`;
  panel.style.right = `${Math.max(10, window.innerWidth - r.right - 6)}px`;
  const list = panel.querySelector('#notifList');

  const renderAlerts = () => {
    const alerts = state.alerts;
    if (!alerts.length) {
      list.innerHTML = `<div style="padding:8px">${emptyState({ iconName: 'check-circle', title: 'You’re all caught up', text: 'No alerts for today.', compact: true })}</div>`;
      return;
    }
    const icMap = { warning: 'alert-triangle', danger: 'alert-circle', info: 'info', success: 'check-circle' };
    list.innerHTML = alerts
      .map(
        (a) => `<button class="notif-item" type="button" data-link="${esc(a.link || '/')}">
          <span class="notif-ic ${esc(a.level || 'info')}">${icon(icMap[a.level] || 'info', 16)}</span>
          <span class="notif-body">
            <span class="notif-title">${esc(a.title)}</span>
            <span class="notif-text">${esc(a.message || '')}</span>
            ${a.action ? `<span class="notif-action">${esc(a.action)} ${icon('arrow-right', 12)}</span>` : ''}
          </span>
        </button>`
      )
      .join('');
  };

  const load = async () => {
    try {
      const res = await get('/dashboard');
      setAlerts(res.dashboard.alerts || []);
      renderAlerts();
    } catch (err) {
      list.innerHTML = `<div style="padding:10px">${emptyState({ iconName: 'alert-triangle', title: 'Could not load alerts', text: err.message || '', compact: true })}</div>`;
    }
  };

  panel.querySelector('[data-refresh]').addEventListener('click', () => {
    list.innerHTML = `<div class="sk-row"><div class="sk sk-circle" style="width:32px;height:32px"></div><div class="grow"><div class="sk sk-text" style="width:60%"></div><div class="sk sk-text" style="width:85%"></div></div></div>`;
    load();
  });
  list.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-link]');
    if (!btn) return;
    closeNotifications();
    navigate(btn.dataset.link);
  });

  if (state.alertsLoaded) renderAlerts();
  else load();
  // Always refresh in background so the panel is never stale
  if (state.alertsLoaded) load();

  notifOutside = (e) => {
    if (!panel.contains(e.target) && !anchor.contains(e.target)) closeNotifications();
  };
  setTimeout(() => document.addEventListener('mousedown', notifOutside, true), 0);
}

/* --------------------------------------------------------------------------
   Command palette (Ctrl/Cmd + K)
   -------------------------------------------------------------------------- */
const palette = { el: null, items: [], index: 0, seq: 0 };

function closePalette() {
  if (!palette.el) return;
  palette.el.remove();
  palette.el = null;
  palette.items = [];
  document.documentElement.style.overflow = '';
  document.removeEventListener('keydown', paletteKeydown, true);
}

function paletteKeydown(e) {
  if (!palette.el) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closePalette();
    return;
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    movePalette(1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    movePalette(-1);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const it = palette.items[palette.index];
    if (it) runPaletteItem(it);
  }
}

function movePalette(delta) {
  const selectable = palette.items.filter((i) => !i.heading);
  if (!selectable.length) return;
  let idx = selectable.findIndex((i) => i === palette.items[palette.index]);
  idx = (idx + delta + selectable.length) % selectable.length;
  palette.index = palette.items.indexOf(selectable[idx]);
  paintPaletteActive();
}

function paintPaletteActive() {
  if (!palette.el) return;
  const rows = Array.from(palette.el.querySelectorAll('[data-pidx]'));
  rows.forEach((r) => {
    const active = +r.dataset.pidx === palette.index;
    r.classList.toggle('active', active);
    if (active) r.scrollIntoView({ block: 'nearest' });
  });
}

function runPaletteItem(it) {
  if (!it || it.heading) return;
  closePalette();
  if (it.run) it.run();
}

function openCommandPalette() {
  if (palette.el) return;
  closePopmenu();
  closeNotifications();
  const u = state.user;
  const base = [];
  NAV.filter((g) => !g.admin || state.isAdmin).forEach((g) => {
    g.items.forEach((it) => {
      base.push({ group: 'Pages', title: it.label, sub: `Go to ${it.title}`, icon: it.icon, keywords: `${it.label} ${it.title} ${it.path}`, run: () => navigate(it.path) });
    });
  });
  base.push({ group: 'Pages', title: 'My profile', sub: 'Account details & password', icon: 'circle-user', keywords: 'profile account password me', run: () => navigate('/profile') });
  const actions = [
    { title: 'Mark today’s attendance', sub: 'Open the daily attendance register', icon: 'calendar-check', keywords: 'mark attendance register today present absent', run: () => navigate('/attendance') },
    { title: 'Take me to unmarked students', sub: 'Filter the register to students not yet marked', icon: 'circle-dot', keywords: 'unmarked pending absent not marked', run: () => navigate('/attendance?filter=unmarked') },
    { title: 'Students below target', sub: 'Low attendance watchlist', icon: 'alert-triangle', keywords: 'low attendance below target watchlist risk', run: () => navigate('/students?filter=low') },
    { title: 'Students without face samples', sub: 'Not enrolled for face recognition', icon: 'scan-face', keywords: 'no face not enrolled samples face', run: () => navigate('/students?filter=no_face') },
    { title: 'Open face terminal', sub: 'Run enroll.py / recognize.py', icon: 'terminal', keywords: 'terminal face recognition camera enroll recognize', run: () => navigate('/terminal') },
    { title: `Switch to ${resolvedTheme() === 'dark' ? 'light' : 'dark'} theme`, sub: 'Toggle colour theme', icon: resolvedTheme() === 'dark' ? 'sun' : 'moon', keywords: 'theme dark light mode appearance', run: () => {
        const next = toggleTheme();
        const btn = root.querySelector('#themeToggle');
        if (btn) btn.innerHTML = icon(next === 'dark' ? 'sun' : 'moon', 18);
      } },
    { title: 'Export attendance log (CSV)', sub: 'Download all check-in records', icon: 'download', keywords: 'export download csv log report', run: async () => {
        try {
          const name = await download('/reports/export', { type: 'log' });
          toast(`Downloaded ${name}`, 'success');
        } catch (err) {
          toast(err.message || 'Export failed', 'error');
        }
      } },
    { title: 'Sign out', sub: `Signed in as ${u.display_name || u.username}`, icon: 'logout', keywords: 'logout sign out exit', run: signOut },
  ].map((a) => ({ ...a, group: 'Actions', action: true }));

  const wrap = document.createElement('div');
  wrap.className = 'cmdk-backdrop';
  wrap.innerHTML = `
    <div class="cmdk" role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="cmdk-input-row">${icon('search', 19)}<input class="cmdk-input" id="cmdkInput" type="text" placeholder="Search pages, actions, students…" autocomplete="off" spellcheck="false" aria-label="Search"><kbd>Esc</kbd></div>
      <div class="cmdk-list" id="cmdkList" role="listbox"></div>
      <div class="cmdk-foot"><span>${icon('arrow-up', 12)}${icon('arrow-down', 12)} Navigate</span><span><kbd>↵</kbd> Open</span><span><kbd>Esc</kbd> Close</span></div>
    </div>`;
  document.body.appendChild(wrap);
  document.documentElement.style.overflow = 'hidden';
  palette.el = wrap;
  const input = wrap.querySelector('#cmdkInput');
  const list = wrap.querySelector('#cmdkList');

  const paint = (studentItems) => {
    const q = input.value.trim().toLowerCase();
    const match = (it) => !q || it.keywords.toLowerCase().includes(q) || it.title.toLowerCase().includes(q) || (it.sub || '').toLowerCase().includes(q);
    const pages = base.filter(match);
    const acts = actions.filter(match);
    const students = (studentItems || []).filter((s) => !q || true);
    const items = [];
    if (pages.length) {
      items.push({ heading: 'Pages' });
      pages.forEach((p) => items.push(p));
    }
    if (acts.length) {
      items.push({ heading: 'Actions' });
      acts.forEach((a) => items.push(a));
    }
    if (students.length) {
      items.push({ heading: q ? 'Students' : 'Students — recently added' });
      students.forEach((s) => items.push(s));
    }
    if (!items.length) {
      list.innerHTML = `<div class="cmdk-empty">No results for “${esc(input.value.trim())}”.<br><span class="faint" style="font-size:12px">Try a student name, ID, or a page like “reports”.</span></div>`;
      palette.items = [];
      return;
    }
    palette.items = items;
    const selectable = items.filter((i) => !i.heading);
    if (!selectable[palette.index] && !items[palette.index]) palette.index = 0;
    // ensure the active index points at a selectable item
    if (!items[palette.index] || items[palette.index].heading) palette.index = items.findIndex((i) => !i.heading);
    list.innerHTML = items
      .map((it, i) => {
        if (it.heading) return `<div class="cmdk-group">${esc(it.heading)}</div>`;
        return `<button class="cmdk-item ${i === palette.index ? 'active' : ''}" type="button" role="option" data-pidx="${i}">
          <span class="cmdk-item-ic">${icon(it.icon || 'user', 16)}</span>
          <span class="cmdk-item-text"><span class="cmdk-item-title">${esc(it.title)}</span><span class="cmdk-item-sub">${esc(it.sub || '')}</span></span>
          ${it.badge ? `<span class="badge neutral">${esc(it.badge)}</span>` : ''}
        </button>`;
      })
      .join('');
    list.querySelectorAll('[data-pidx]').forEach((row) => {
      row.addEventListener('mousemove', () => {
        const i = +row.dataset.pidx;
        if (palette.index !== i) {
          palette.index = i;
          paintPaletteActive();
        }
      });
      row.addEventListener('click', () => runPaletteItem(palette.items[+row.dataset.pidx]));
    });
  };

  const searchStudents = debounceFn(async (q) => {
    const seq = ++palette.seq;
    try {
      const res = await get('/students', { q, per_page: 6, sort: 'name' });
      if (seq !== palette.seq || !palette.el) return;
      const items = (res.items || []).map((s) => ({
        group: 'Students',
        title: s.name,
        sub: `${s.student_id} · ${s.enrolled ? s.samples + ' face samples' : 'no face samples'} · ${s.rate === null ? 'no history' : s.rate + '% attendance'}`,
        icon: 'user',
        badge: s.today_status === 'absent' ? 'Not marked' : s.today_status,
        run: () => navigate(`/students/${s.fk}`),
      }));
      paint(items);
    } catch {
      /* silent — palette still shows pages/actions */
    }
  }, 180);

  input.addEventListener('input', () => {
    palette.index = 0;
    paint([]);
    const q = input.value.trim();
    if (q.length >= 1) searchStudents(q);
  });

  wrap.addEventListener('mousedown', (e) => {
    if (e.target === wrap) closePalette();
  });
  document.addEventListener('keydown', paletteKeydown, true);
  palette.index = 0;
  paint([]);
  setTimeout(() => input.focus(), 20);
  // Preload students so the palette is useful before typing
  get('/students', { per_page: 6, sort: 'name' })
    .then((res) => {
      if (!palette.el || input.value.trim()) return;
      paint(
        (res.items || []).map((s) => ({
          group: 'Students',
          title: s.name,
          sub: `${s.student_id} · ${s.enrolled ? s.samples + ' face samples' : 'no face samples'} · ${s.rate === null ? 'no history' : s.rate + '% attendance'}`,
          icon: 'user',
          badge: s.today_status === 'absent' ? 'Not marked' : s.today_status,
          run: () => navigate(`/students/${s.fk}`),
        }))
      );
    })
    .catch(() => {});
}

/* --------------------------------------------------------------------------
   Auth transitions
   -------------------------------------------------------------------------- */
function teardownShell() {
  if (currentCleanup) {
    try {
      currentCleanup();
    } catch {
      /* ignore */
    }
    currentCleanup = null;
  }
  closePalette();
  closeNotifications();
  closePopmenu();
  document.body.classList.remove('sidebar-open');
  shellMounted = false;
  root.innerHTML = '';
}

async function showAuth(mode, status) {
  teardownShell();
  setUser(null);
  state.alerts = [];
  state.alertsLoaded = false;
  document.body.classList.remove('side-collapsed');
  const authState = {
    mode,
    setup_required: mode === 'setup',
    org_name: status?.org_name || state.org_name || 'Attendify',
    demo: !!status?.demo,
    demo_credentials: status?.demo_credentials || null,
    version: status?.version || '',
  };
  state.org_name = authState.org_name;
  await authPage(root, {
    authState,
    onSuccess: (res) => enterApp(res),
  });
}

async function enterApp(status) {
  setUser(status.user);
  state.org_name = status.org_name || state.org_name;
  state.demo = !!status.demo;
  state.version = status.version || state.version;
  try {
    const meta = await get('/meta');
    setMeta(meta);
  } catch {
    /* meta is optional */
  }
  buildShell();
  const target = state.pendingPath && state.pendingPath !== '/login' && state.pendingPath !== '/setup' ? state.pendingPath : '/';
  state.pendingPath = null;
  const cur = location.pathname.replace(/\/+$/, '') || '/';
  if (!routerInited) {
    if (cur === '/login' || cur === '/setup' || cur === '/') history.replaceState({}, '', target);
    initRouterOnce(); // initial emit renders the current location
  } else {
    if (cur === '/login' || cur === '/setup') history.replaceState({}, '', target);
    renderRoute(location.pathname.replace(/\/+$/, '') || '/', parseQuery());
  }
}

let routerInited = false;
function initRouterOnce() {
  if (routerInited) return;
  routerInited = true;
  initRouter(({ path, query }) => {
    if (!shellMounted) return;
    renderRoute(path, query);
  });
}

async function signOut() {
  try {
    await post('/auth/logout');
  } catch {
    /* even if the request fails, clear the local session UI */
  }
  toast('You have been signed out.', 'info', { duration: 2400 });
  history.replaceState({}, '', '/login');
  showAuth('login', { org_name: state.org_name, demo: state.demo, version: state.version });
}

/* --------------------------------------------------------------------------
   Route rendering
   -------------------------------------------------------------------------- */
const ROUTES = [
  { pattern: '/', page: dashboardPage, title: 'Dashboard', meta: {} },
  { pattern: '/attendance', page: attendancePage, title: 'Attendance', meta: {} },
  { pattern: '/students', page: studentsPage, title: 'Students', meta: {} },
  { pattern: '/students/:fk', page: studentPage, title: 'Student profile', meta: {} },
  { pattern: '/calendar', page: calendarPage, title: 'Calendar', meta: {} },
  { pattern: '/reports', page: reportsPage, title: 'Reports & analytics', meta: {} },
  { pattern: '/terminal', page: terminalPage, title: 'Face terminal', meta: {} },
  { pattern: '/activity', page: activityPage, title: 'Activity log', meta: {} },
  { pattern: '/admin/users', page: usersPage, title: 'User management', meta: { admin: true } },
  { pattern: '/settings', page: settingsPage, title: 'Settings', meta: { admin: true } },
  { pattern: '/profile', page: profilePage, title: 'My profile', meta: {} },
];

function matchRoute(path) {
  for (const r of ROUTES) {
    const keys = [];
    const src = r.pattern
      .replace(/\/+$/, '')
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\\\//g, '/')
      .replace(/:([A-Za-z_]+)/g, (_, k) => {
        keys.push(k);
        return '([^/]+)';
      });
    const m = new RegExp(`^${src || ''}/?$`).exec(path);
    if (m) {
      const params = {};
      keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      return { route: r, params };
    }
  }
  return null;
}

function renderRoute(path, query) {
  if (!shellMounted) return;
  closeMobileSidebar();
  closePopmenu();
  closeNotifications();
  if (path === '/login' || path === '/setup') {
    history.replaceState({}, '', '/');
    path = '/';
  }
  const seq = ++routeSeq;
  if (currentCleanup) {
    try {
      currentCleanup();
    } catch {
      /* ignore */
    }
    currentCleanup = null;
  }
  setActiveNav(path);
  const view = root.querySelector('#view');
  if (!view) return;
  const matched = matchRoute(path);
  view.innerHTML = '';
  const container = document.createElement('div');
  container.className = 'route-root';
  view.appendChild(container);

  const cleanups = [];
  const ctx = {
    params: matched ? matched.params : {},
    query,
    path,
    navigate,
    replaceQuery,
    buildUrl,
    refreshShell,
    setAlerts,
    onCleanup: (fn) => {
      if (typeof fn === 'function') cleanups.push(fn);
    },
    setTitle: (title, sub) => setTopbar(title, sub),
    isCurrent: () => seq === routeSeq,
    toast,
    confirm: confirmDialog,
  };
  currentCleanup = () => {
    cleanups.forEach((fn) => {
      try {
        fn();
      } catch {
        /* ignore */
      }
    });
  };

  window.scrollTo({ top: 0, behavior: 'auto' });
  if (!matched) {
    setTopbar('Page not found');
    notFoundPage(container, ctx);
    return;
  }
  if (matched.route.meta.admin && !state.isAdmin) {
    setTopbar('Access restricted');
    container.innerHTML = `<div class="page"><div class="card" style="padding:8px">${emptyState({
      iconName: 'shield',
      title: 'Administrator access required',
      text: 'This area is limited to administrators. Ask an admin to change your role if you need access.',
      actions: `<a class="btn btn-primary btn-sm" href="/">${icon('dashboard', 15)}Back to dashboard</a>`,
    })}</div></div>`;
    return;
  }
  setTopbar(matched.route.title);
  Promise.resolve()
    .then(() => matched.route.page(container, ctx))
    .then((cleanup) => {
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    })
    .catch((err) => {
      if (!ctx.isCurrent()) return;
      if (err && (err.name === 'AbortError' || err.code === 'unauthenticated')) return;
      console.error('[Attendify] page error', err);
      container.innerHTML = `<div class="page">${errorState(err && err.message ? err.message : 'The page failed to load.', {
        retry: true,
        title: 'Couldn’t load this page',
      })}</div>`;
      container.querySelector('[data-retry]')?.addEventListener('click', () => renderRoute(path, query));
    });
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */
function bootError(err) {
  root.innerHTML = `<div class="boot-screen" style="padding:24px">
    <div class="boot-mark">${icon('alert-triangle', 26)}</div>
    <div class="boot-name">Attendify could not start</div>
    <p class="muted" style="max-width:420px;text-align:center;font-size:13px;line-height:1.6">${esc(err && err.message ? err.message : 'Could not reach the server.')}</p>
    <button class="btn btn-primary" type="button" id="bootRetry">${icon('refresh', 16)}Try again</button>
  </div>`;
  root.querySelector('#bootRetry')?.addEventListener('click', boot);
}

async function boot() {
  applyTheme();
  onUnauthorized(() => {
    if (!shellMounted) return;
    state.pendingPath = location.pathname + location.search;
    toast('Your session expired. Please sign in again.', 'warning');
    history.replaceState({}, '', '/login');
    showAuth('login', { org_name: state.org_name, demo: state.demo, version: state.version });
  });
  on('alerts', refreshAlertsBadge);
  try {
    const status = await get('/auth/status', null, { silent401: true });
    if (status.setup_required) {
      state.pendingPath = location.pathname !== '/setup' ? location.pathname + location.search : null;
      history.replaceState({}, '', '/setup');
      await showAuth('setup', status);
    } else if (!status.authenticated) {
      state.pendingPath = location.pathname !== '/login' && location.pathname !== '/' ? location.pathname + location.search : null;
      if (location.pathname !== '/login') history.replaceState({}, '', '/login');
      await showAuth('login', status);
    } else {
      await enterApp(status);
    }
  } catch (err) {
    bootError(err);
  }
}

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (shellMounted) openCommandPalette();
  }
});

boot();
