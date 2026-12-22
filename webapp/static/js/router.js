/* Attendify · Minimal History-API router */

const routes = [];
let changeHandler = null;
let lastKey = '';
let curPath = '/';

function compile(pattern) {
  const keys = [];
  const src = pattern
    .replace(/\/+$/, '')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\\\//g, '/')
    .replace(/:([A-Za-z_]+)/g, (_, k) => {
      keys.push(k);
      return '([^/]+)';
    });
  return { re: new RegExp(`^${src || ''}/?$`), keys };
}

export function addRoute(pattern, handler, meta = {}) {
  const { re, keys } = compile(pattern);
  routes.push({ pattern, re, keys, handler, meta });
}

export function resolve(pathname) {
  const clean = pathname.replace(/\/+$/, '') || '/';
  for (const r of routes) {
    const m = r.re.exec(clean);
    if (m) {
      const params = {};
      r.keys.forEach((k, i) => {
        params[k] = decodeURIComponent(m[i + 1]);
      });
      return { route: r, params, path: clean };
    }
  }
  return null;
}

export function parseQuery(search = window.location.search) {
  const out = {};
  new URLSearchParams(search).forEach((v, k) => {
    out[k] = v;
  });
  return out;
}

export function buildUrl(path, query = {}) {
  const sp = new URLSearchParams();
  Object.entries(query).forEach(([k, v]) => {
    if (v === undefined || v === null || v === '') return;
    sp.set(k, v);
  });
  const s = sp.toString();
  return s ? `${path}?${s}` : path;
}

/** Navigate programmatically (pushes a history entry and triggers the router). */
export function navigate(to, { replace = false } = {}) {
  const url = new URL(to, window.location.origin);
  const next = url.pathname + url.search;
  const cur = window.location.pathname + window.location.search;
  if (next === cur) {
    // Same URL — re-emit so pages can refresh themselves
    emit(true);
    return;
  }
  if (replace) history.replaceState({}, '', next);
  else history.pushState({}, '', next);
  emit(false);
}

/** Update the query string of the current page without re-rendering it. */
export function replaceQuery(query) {
  const next = buildUrl(location.pathname, query);
  history.replaceState({}, '', next);
  lastKey = next;
}

function emit(force) {
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const key = path + location.search;
  curPath = path;
  if (!force && key === lastKey) return;
  lastKey = key;
  if (changeHandler) changeHandler({ path, query: parseQuery(), force });
}

export function initRouter(handler) {
  changeHandler = handler;
  window.addEventListener('popstate', () => emit(false));
  // Intercept internal link clicks
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!href || href.startsWith('http') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('#')) return;
    if (a.target === '_blank' || a.hasAttribute('download')) return;
    if (!href.startsWith('/')) return;
    e.preventDefault();
    navigate(href);
  });
  emit(true);
}

export function currentPath() {
  return curPath;
}
