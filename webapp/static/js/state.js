/* Attendify · Client-side app state + theme management */
import { setCsrf } from './api.js';

export const state = {
  user: null,
  org_name: 'Attendify',
  demo: false,
  version: '',
  meta: null,
  alerts: [],
  alertsLoaded: false,
  pendingPath: null,
  isAdmin: false,
};

export function setUser(user) {
  state.user = user || null;
  state.isAdmin = !!(user && user.role === 'admin');
  setCsrf(user ? user.csrf : '');
}

export function setMeta(meta) {
  state.meta = meta || null;
  if (meta) {
    state.demo = !!meta.demo;
    state.org_name = meta.org_name || state.org_name;
    state.version = meta.version || state.version;
  }
}

export function setAlerts(alerts) {
  state.alerts = Array.isArray(alerts) ? alerts : [];
  state.alertsLoaded = true;
  window.dispatchEvent(new CustomEvent('attendify:alerts'));
}

/* --------------------------------------------------------------------------
   Theme: 'light' | 'dark' | 'system'
   -------------------------------------------------------------------------- */
const THEME_KEY = 'attendify.theme';
const mql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

export function themePref() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function resolvedTheme() {
  const pref = themePref();
  if (pref === 'system') return mql && mql.matches ? 'dark' : 'light';
  return pref;
}

export function applyTheme(pref = themePref()) {
  const dark = pref === 'dark' || (pref === 'system' && mql && mql.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#08090d' : '#f4f5f9');
  window.dispatchEvent(new CustomEvent('attendify:theme', { detail: { pref, resolved: dark ? 'dark' : 'light' } }));
}

export function setThemePref(pref) {
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* storage may be unavailable */
  }
  applyTheme(pref);
}

export function toggleTheme() {
  const next = resolvedTheme() === 'dark' ? 'light' : 'dark';
  setThemePref(next);
  return next;
}

if (mql) {
  const onChange = () => {
    if (themePref() === 'system') applyTheme('system');
  };
  if (mql.addEventListener) mql.addEventListener('change', onChange);
  else if (mql.addListener) mql.addListener(onChange);
}

/* --------------------------------------------------------------------------
   Tiny event bus for cross-component updates
   -------------------------------------------------------------------------- */
export function emit(name, detail) {
  window.dispatchEvent(new CustomEvent(`attendify:${name}`, { detail }));
}
export function on(name, fn) {
  const h = (e) => fn(e.detail);
  window.addEventListener(`attendify:${name}`, h);
  return () => window.removeEventListener(`attendify:${name}`, h);
}
