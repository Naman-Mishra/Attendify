/* Attendify · UI primitives: formatting, badges, toasts, modals, drawers, popovers */
import { icon } from './icons.js';

/* --------------------------------------------------------------------------
   Escaping
   -------------------------------------------------------------------------- */
export function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
export const escAttr = esc;

/* --------------------------------------------------------------------------
   Dates (all API dates are local naive strings — never use UTC parsing)
   -------------------------------------------------------------------------- */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_S = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOWS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DOWS_S = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function parseISO(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''));
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3]);
}
export function toISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function todayISO() {
  return toISO(new Date());
}
export function addDays(iso, n) {
  const d = parseISO(iso);
  if (!d) return iso;
  d.setDate(d.getDate() + n);
  return toISO(d);
}
export function parseDT(s) {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(s));
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
}
/** "2026-12-22" → "Tue, 22 Dec 2026" (or shorter variants) */
export function fmtDate(iso, { weekday = true, year = true, month = 'short' } = {}) {
  const d = typeof iso === 'string' ? parseISO(iso) : iso;
  if (!d || isNaN(d)) return '—';
  const m = month === 'long' ? MONTHS[d.getMonth()] : month === 'short' ? MONTHS_S[d.getMonth()] : String(d.getMonth() + 1).padStart(2, '0');
  const parts = [];
  if (weekday) parts.push(DOWS_S[d.getDay()] + ',');
  parts.push(String(d.getDate()), m);
  if (year) parts.push(String(d.getFullYear()));
  return parts.join(' ');
}
export function fmtDateNum(iso) {
  const d = parseISO(iso);
  if (!d) return '—';
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS_S[d.getMonth()]} ${d.getFullYear()}`;
}
export function fmtDateLong(iso) {
  const d = parseISO(iso);
  if (!d) return '—';
  return `${DOWS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
export function fmtMonth(key, { long = true } = {}) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  if (!m) return key || '—';
  return `${(long ? MONTHS : MONTHS_S)[+m[2] - 1]} ${m[1]}`;
}
export function dowShort(iso) {
  const d = parseISO(iso);
  return d ? DOWS_S[d.getDay()] : '';
}
export function dowName(iso) {
  const d = parseISO(iso);
  return d ? DOWS[d.getDay()] : '';
}
/** "09:14:22" → "9:14 AM" */
export function fmtTime(t) {
  if (!t) return '—';
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t));
  if (!m) return String(t);
  let h = +m[1];
  const mm = m[2];
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${mm} ${ap}`;
}
export function fmtDT(s, { year = false } = {}) {
  const d = parseDT(s);
  if (!d) return '—';
  const time = fmtTime(`${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`);
  return `${d.getDate()} ${MONTHS_S[d.getMonth()]}${year ? ' ' + d.getFullYear() : ''}, ${time}`;
}
export function relTime(s) {
  const d = parseDT(s);
  if (!d) return '—';
  const diff = Date.now() - d.getTime();
  if (diff < 45 * 1000) return 'just now';
  if (diff < 60 * 60 * 1000) return `${Math.max(1, Math.round(diff / 60000))} min ago`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.round(diff / 3600000)} hr ago`;
  const days = Math.floor(diff / 86400000);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return fmtDT(s, { year: d.getFullYear() !== new Date().getFullYear() });
}
export function dayGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}
export function nowTimeLabel() {
  return fmtTime(`${new Date().getHours()}:${String(new Date().getMinutes()).padStart(2, '0')}`);
}

/* --------------------------------------------------------------------------
   Numbers
   -------------------------------------------------------------------------- */
export function fmtPct(v, digits = 1) {
  if (v === null || v === undefined || isNaN(v)) return '—';
  return `${Number(v).toFixed(digits).replace(/\.0+$/, '')}%`;
}
export function fmtRate(v) {
  return v === null || v === undefined || isNaN(v) ? '—' : `${Number(v).toFixed(1)}%`;
}
export function fmtNum(v) {
  if (v === null || v === undefined || isNaN(v)) return '—';
  return Number(v).toLocaleString();
}
export function fmtDelta(v, suffix = ' pts') {
  if (v === null || v === undefined || isNaN(v)) return null;
  const n = Number(v);
  return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1).replace(/\.0$/, '')}${suffix}`;
}
export function fmtCompact(v) {
  const n = Number(v) || 0;
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 10000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}
export function plural(n, one, many) {
  return `${fmtNum(n)} ${n === 1 ? one : many || one + 's'}`;
}

/* --------------------------------------------------------------------------
   Status
   -------------------------------------------------------------------------- */
const STATUS = {
  present: { label: 'Present', cls: 'st-present', icon: 'check-circle', color: 'var(--st-present)' },
  late: { label: 'Late', cls: 'st-late', icon: 'clock', color: 'var(--st-late)' },
  leave: { label: 'On leave', cls: 'st-leave', icon: 'ticket', color: 'var(--st-leave)' },
  absent: { label: 'Absent', cls: 'st-absent', icon: 'x-circle', color: 'var(--st-absent)' },
  unmarked: { label: 'Not marked', cls: 'st-upcoming', icon: 'circle-dot', color: 'var(--st-upcoming)' },
};
export function statusMeta(status) {
  return STATUS[status] || STATUS.unmarked;
}
/** A day entry with status absent and no source is simply "not marked yet". */
export function entryStatus(e) {
  if (!e) return 'unmarked';
  if (e.status === 'absent' && !e.source) return 'unmarked';
  return e.status;
}
export function statusBadge(status, { lg = false, dot = false, label = null } = {}) {
  const m = statusMeta(status);
  return `<span class="badge ${m.cls}${lg ? ' lg' : ''}">${dot ? '<i class="dot"></i>' : icon(m.icon, lg ? 14 : 13)}${esc(label || m.label)}</span>`;
}
export function sourceTag(source, autoLate = false) {
  if (source === 'face') return `<span class="src-tag" title="Marked automatically by face recognition">${icon('scan-face', 14)}Face scan</span>`;
  if (source === 'manual') return `<span class="src-tag" title="Marked manually in the dashboard">${icon('edit', 13)}Manual</span>`;
  return '<span class="faint">—</span>';
}

/* --------------------------------------------------------------------------
   Avatars
   -------------------------------------------------------------------------- */
export function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
export function avClass(name) {
  const s = String(name || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return `av-${(h % 7) + 1}`;
}
export function avatar(name, size = 'md', cls = '') {
  return `<span class="avatar avatar-${size} ${avClass(name)} ${cls}" aria-hidden="true">${esc(initials(name))}</span>`;
}

/* --------------------------------------------------------------------------
   Toasts
   -------------------------------------------------------------------------- */
const TOAST_ICONS = { success: 'check-circle', error: 'alert-circle', info: 'info', warning: 'alert-triangle' };
export function toast(message, type = 'info', { title = '', duration = 4200 } = {}) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.style.setProperty('--toast-dur', `${duration}ms`);
  el.innerHTML = `
    <span class="toast-ic">${icon(TOAST_ICONS[type] || 'info', 16)}</span>
    <div class="toast-msg">${title ? `<b>${esc(title)}</b> — ` : ''}${esc(message)}</div>
    <button class="toast-close" type="button" aria-label="Dismiss notification">${icon('x', 14)}</button>`;
  let timer = null;
  const dismiss = () => {
    if (!el.isConnected || el.classList.contains('out')) return;
    clearTimeout(timer);
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
  };
  el.querySelector('.toast-close').addEventListener('click', dismiss);
  host.appendChild(el);
  while (host.children.length > 5) host.firstElementChild.remove();
  timer = setTimeout(dismiss, duration);
  el.addEventListener('mouseenter', () => clearTimeout(timer));
  el.addEventListener('mouseleave', () => {
    timer = setTimeout(dismiss, 1800);
  });
  return dismiss;
}

/* --------------------------------------------------------------------------
   Overlay stack (modal / drawer / palette) — shared Esc + scroll lock + focus
   -------------------------------------------------------------------------- */
const overlayStack = [];
let lastFocused = null;

function lockScroll() {
  if (overlayStack.length === 1) {
    lastFocused = document.activeElement;
    document.documentElement.style.overflow = 'hidden';
  }
}
function unlockScroll() {
  if (!overlayStack.length) {
    document.documentElement.style.overflow = '';
    if (lastFocused && typeof lastFocused.focus === 'function' && document.contains(lastFocused)) {
      try {
        lastFocused.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
    lastFocused = null;
  }
}
function pushOverlay(entry) {
  overlayStack.push(entry);
  lockScroll();
}
function popOverlay(entry) {
  const i = overlayStack.indexOf(entry);
  if (i >= 0) overlayStack.splice(i, 1);
  unlockScroll();
}
export function hasOpenOverlay() {
  return overlayStack.length > 0;
}
export function closeTopOverlay() {
  const top = overlayStack[overlayStack.length - 1];
  if (top && top.dismissible) {
    top.close();
    return true;
  }
  return false;
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (closePopmenu()) {
      e.preventDefault();
      return;
    }
    if (overlayStack.length) {
      e.preventDefault();
      closeTopOverlay();
    }
    return;
  }
  if (e.key === 'Tab' && overlayStack.length) {
    const top = overlayStack[overlayStack.length - 1];
    const root = top.focusRoot;
    if (!root) return;
    const focusables = Array.from(
      root.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
    ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
});

function autofocus(root, preferred) {
  setTimeout(() => {
    let target = null;
    if (preferred) target = root.querySelector(preferred);
    if (!target) target = root.querySelector('[autofocus]');
    if (!target) {
      target = Array.from(root.querySelectorAll('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])')).find((el) => el.offsetParent !== null);
    }
    if (!target) target = root.querySelector('.modal, .drawer, .cmdk');
    if (target) {
      try {
        target.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
  }, 40);
}

/* --------------------------------------------------------------------------
   Modal
   -------------------------------------------------------------------------- */
export function modal({
  title = '',
  sub = '',
  iconName = '',
  iconTone = '',
  size = '',
  body = '',
  footer = '',
  dismissible = true,
  onMount = null,
  focus = null,
  className = '',
} = {}) {
  const root = document.getElementById('overlay-root') || document.body;
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <div class="modal ${size} ${className}" role="dialog" aria-modal="true" tabindex="-1" aria-label="${escAttr(title || 'Dialog')}">
      ${title ? `<div class="modal-head">
        ${iconName ? `<span class="modal-head-ic ${iconTone}">${icon(iconName, 19)}</span>` : ''}
        <div class="grow"><div class="modal-title">${esc(title)}</div>${sub ? `<div class="modal-sub">${esc(sub)}</div>` : ''}</div>
        ${dismissible ? `<button class="modal-close" type="button" data-close aria-label="Close dialog">${icon('x', 18)}</button>` : ''}
      </div>` : ''}
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div>`;
  root.appendChild(wrap);
  const dialog = wrap.querySelector('.modal');
  let closed = false;
  let resolveClosed;
  const closedPromise = new Promise((res) => {
    resolveClosed = res;
  });

  const ctrl = {
    el: wrap,
    dialog,
    body: wrap.querySelector('.modal-body'),
    foot: wrap.querySelector('.modal-foot'),
    dismissible,
    focusRoot: dialog,
    result: undefined,
    close(result) {
      if (closed) return;
      closed = true;
      ctrl.result = result;
      wrap.classList.add('closing');
      popOverlay(ctrl);
      setTimeout(() => wrap.remove(), 170);
      resolveClosed(result);
    },
    closed: closedPromise,
  };
  wrap.addEventListener('mousedown', (e) => {
    if (e.target === wrap && dismissible) ctrl.close();
  });
  wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => ctrl.close()));
  wrap.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', () => ctrl.close()));
  pushOverlay(ctrl);
  if (onMount) onMount(ctrl);
  autofocus(dialog, focus);
  return ctrl;
}

/* --------------------------------------------------------------------------
   Confirm dialog → Promise<boolean>
   -------------------------------------------------------------------------- */
export function confirmDialog({
  title = 'Are you sure?',
  message = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  iconName = null,
  iconTone = '',
} = {}) {
  return new Promise((resolve) => {
    let decided = false;
    const ctrl = modal({
      title,
      iconName: iconName || (danger ? 'alert-triangle' : 'help'),
      iconTone: iconTone || (danger ? 'danger' : ''),
      size: 'sm',
      dismissible: true,
      body: `<div class="confirm-body">${message}</div>`,
      footer: `
        <button class="btn btn-secondary" type="button" data-modal-close>${esc(cancelLabel)}</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button" data-confirm>${esc(confirmLabel)}</button>`,
      onMount(c) {
        const btn = c.dialog.querySelector('[data-confirm]');
        btn.addEventListener('click', () => {
          decided = true;
          c.close(true);
        });
        c.dialog.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && (e.target.tagName === 'INPUT' || e.target === btn)) {
            e.preventDefault();
            decided = true;
            c.close(true);
          }
        });
      },
    });
    ctrl.closed.then((v) => resolve(decided ? v === true : false));
  });
}

/* --------------------------------------------------------------------------
   Drawer
   -------------------------------------------------------------------------- */
export function drawer({ title = '', sub = '', body = '', footer = '', width = '', onMount = null, dismissible = true, focus = null } = {}) {
  const root = document.getElementById('overlay-root') || document.body;
  const wrap = document.createElement('div');
  wrap.className = 'drawer-backdrop';
  wrap.innerHTML = `
    <aside class="drawer" role="dialog" aria-modal="true" tabindex="-1" aria-label="${escAttr(title || 'Panel')}" ${width ? `style="--drawer-w:${width}"` : ''}>
      <div class="drawer-head">
        <div class="grow"><div class="drawer-title">${esc(title)}</div>${sub ? `<div class="drawer-sub">${esc(sub)}</div>` : ''}</div>
        ${dismissible ? `<button class="modal-close" type="button" data-close aria-label="Close panel">${icon('x', 18)}</button>` : ''}
      </div>
      <div class="drawer-body">${body}</div>
      ${footer ? `<div class="drawer-foot">${footer}</div>` : ''}
    </aside>`;
  root.appendChild(wrap);
  const panel = wrap.querySelector('.drawer');
  let closed = false;
  const ctrl = {
    el: wrap,
    panel,
    body: wrap.querySelector('.drawer-body'),
    foot: wrap.querySelector('.drawer-foot'),
    dismissible,
    focusRoot: panel,
    close() {
      if (closed) return;
      closed = true;
      wrap.classList.add('closing');
      popOverlay(ctrl);
      setTimeout(() => wrap.remove(), 190);
    },
  };
  wrap.addEventListener('mousedown', (e) => {
    if (e.target === wrap && dismissible) ctrl.close();
  });
  wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => ctrl.close()));
  pushOverlay(ctrl);
  if (onMount) onMount(ctrl);
  autofocus(panel, focus);
  return ctrl;
}

/* --------------------------------------------------------------------------
   Popover menu
   -------------------------------------------------------------------------- */
let activeMenu = null;

export function closePopmenu() {
  if (!activeMenu) return false;
  const m = activeMenu;
  activeMenu = null;
  m.destroy();
  return true;
}

/**
 * items: [{ label, icon, onClick, danger, active, sub, disabled, sep, heading }]
 * opts: { align: 'start'|'end', width, matchWidth }
 */
export function popmenu(anchor, items, opts = {}) {
  const wasSame = activeMenu && activeMenu.anchor === anchor;
  closePopmenu();
  if (wasSame) return null;
  const menu = document.createElement('div');
  menu.className = 'popmenu';
  menu.setAttribute('role', 'menu');
  if (opts.width) menu.style.minWidth = `${opts.width}px`;
  const html = items
    .map((it, i) => {
      if (it.sep) return '<div class="popmenu-sep"></div>';
      if (it.heading) return `<div class="popmenu-label">${esc(it.heading)}</div>`;
      return `<button type="button" class="popmenu-item ${it.danger ? 'danger' : ''} ${it.active ? 'active' : ''}" role="menuitem" data-i="${i}" ${it.disabled ? 'disabled' : ''}>
        ${it.icon ? icon(it.icon, 16) : ''}<span class="grow">${esc(it.label)}</span>${it.sub ? `<span class="pm-sub">${esc(it.sub)}</span>` : ''}</button>`;
    })
    .join('');
  menu.innerHTML = html;
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  let left = opts.align === 'end' ? r.right - mw : r.left;
  left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  const onDocDown = (e) => {
    if (!menu.contains(e.target) && !anchor.contains(e.target)) closePopmenu();
  };
  const onScroll = (e) => {
    if (menu.contains(e.target)) return;
    closePopmenu();
  };
  const onResize = () => closePopmenu();
  setTimeout(() => {
    document.addEventListener('mousedown', onDocDown, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
  }, 0);
  menu.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-i]');
    if (!btn || btn.disabled) return;
    const it = items[+btn.dataset.i];
    closePopmenu();
    if (it && it.onClick) it.onClick();
  });
  const onKey = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const btns = Array.from(menu.querySelectorAll('.popmenu-item:not([disabled])'));
      if (!btns.length) return;
      const idx = btns.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown' ? (idx + 1) % btns.length : (idx - 1 + btns.length) % btns.length;
      btns[next].focus();
    }
  };
  menu.addEventListener('keydown', onKey);
  activeMenu = {
    anchor,
    destroy() {
      document.removeEventListener('mousedown', onDocDown, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
      menu.remove();
    },
  };
  const firstBtn = menu.querySelector('.popmenu-item:not([disabled])');
  if (firstBtn) setTimeout(() => firstBtn.focus({ preventScroll: true }), 20);
  return activeMenu;
}

/* --------------------------------------------------------------------------
   State templates
   -------------------------------------------------------------------------- */
export function emptyState({ iconName = 'folder', title = 'Nothing here yet', text = '', actions = '', compact = false } = {}) {
  return `<div class="empty ${compact ? 'compact' : ''}">
    <div class="empty-ic">${icon(iconName, compact ? 20 : 24)}</div>
    <div class="empty-title">${esc(title)}</div>
    ${text ? `<div class="empty-text">${esc(text)}</div>` : ''}
    ${actions ? `<div class="empty-actions">${actions}</div>` : ''}
  </div>`;
}

export function errorState(message, { retry = true, title = 'Something went wrong' } = {}) {
  return `<div class="error-state">
    <div class="empty-ic">${icon('alert-triangle', 24)}</div>
    <div class="empty-title">${esc(title)}</div>
    <div class="empty-text">${esc(message || 'An unexpected error occurred.')}</div>
    ${retry ? `<div class="empty-actions"><button class="btn btn-secondary btn-sm" type="button" data-retry>${icon('refresh', 15)}Try again</button></div>` : ''}
  </div>`;
}

export function skeletonStats(n = 5) {
  return `<div class="stats-grid">${Array.from({ length: n }, () => '<div class="sk sk-card" style="height:132px"></div>').join('')}</div>`;
}
export function skeletonCard(height = 300) {
  return `<div class="sk" style="height:${height}px;border-radius:var(--radius)"></div>`;
}
export function skeletonRows(n = 6) {
  return Array.from(
    { length: n },
    () => `<div class="sk-row"><div class="sk sk-circle"></div><div class="grow"><div class="sk sk-text"></div><div class="sk sk-text"></div></div><div class="sk sk-text" style="width:70px;margin:0"></div></div>`
  ).join('');
}
export function skeletonLines(n = 3) {
  const widths = ['92%', '78%', '64%', '84%', '56%'];
  return Array.from({ length: n }, (_, i) => `<div class="sk sk-text" style="width:${widths[i % widths.length]};height:12px"></div>`).join('');
}

/* --------------------------------------------------------------------------
   Misc utilities
   -------------------------------------------------------------------------- */
export function debounce(fn, ms = 250) {
  let t = null;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(t);
  wrapped.flush = (...args) => {
    clearTimeout(t);
    fn(...args);
  };
  return wrapped;
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Smoothly animate a number from 0 → target inside an element (tabular nums). */
export function countUp(el, target, { decimals = 0, duration = 650, suffix = '' } = {}) {
  if (!el) return;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !isFinite(target)) {
    el.textContent = isFinite(target) ? Number(target).toFixed(decimals) + suffix : '—';
    return;
  }
  const start = performance.now();
  const from = 0;
  const step = (now) => {
    const p = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    const val = from + (target - from) * eased;
    el.textContent = val.toFixed(decimals) + suffix;
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function setLoading(btn, loading) {
  if (!btn) return;
  btn.classList.toggle('is-loading', !!loading);
  btn.disabled = !!loading;
}

export function formValues(form) {
  const out = {};
  new FormData(form).forEach((v, k) => {
    out[k] = typeof v === 'string' ? v : v;
  });
  form.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    if (cb.name) out[cb.name] = cb.checked;
  });
  return out;
}

export function showFormError(host, message) {
  if (!host) return;
  host.innerHTML = `<div class="form-error">${icon('alert-circle', 16)}<span>${esc(message)}</span></div>`;
  host.hidden = false;
}
export function clearFormError(host) {
  if (!host) return;
  host.innerHTML = '';
  host.hidden = true;
}

export function passwordScore(pw) {
  const v = String(pw || '');
  let s = 0;
  if (v.length >= 8) s++;
  if (v.length >= 12) s++;
  if (/[a-z]/.test(v) && /[A-Z]/.test(v)) s++;
  if (/\d/.test(v)) s++;
  if (/[^A-Za-z0-9]/.test(v)) s++;
  if (v.length < 6) return { score: 1, label: 'Too short', cls: 'weak', pct: 25 };
  if (s <= 2) return { score: 2, label: 'Weak', cls: 'weak', pct: 40 };
  if (s === 3) return { score: 3, label: 'Fair', cls: 'fair', pct: 65 };
  if (s === 4) return { score: 4, label: 'Good', cls: 'good', pct: 85 };
  return { score: 5, label: 'Strong', cls: 'good', pct: 100 };
}
export function pwMeterHTML(pw) {
  const s = passwordScore(pw);
  const bars = [1, 2, 3, 4]
    .map((i) => `<i class="${i <= Math.ceil(s.pct / 25) ? 'on-' + s.cls : ''}"></i>`)
    .join('');
  return `<div class="pw-meter">${bars}</div><div class="pw-hint">Password strength: <b>${s.label}</b> · use at least 6 characters with a letter and a number</div>`;
}

/** Returns a short human sentence for an API error to show inline. */
export function errText(err, fallback = 'Something went wrong. Please try again.') {
  if (!err) return fallback;
  if (err.name === 'AbortError') return '';
  return err.message || fallback;
}
