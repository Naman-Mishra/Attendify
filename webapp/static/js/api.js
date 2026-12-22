/* Attendify · API client — fetch wrapper with CSRF, error normalisation and 401 handling */

export class ApiError extends Error {
  constructor(message, { status = 0, code = '', fields = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields || {};
  }
}

let csrfToken = '';
const listeners = { unauthorized: new Set() };

export function setCsrf(token) {
  csrfToken = token || '';
}

export function getCsrf() {
  return csrfToken;
}

export function onUnauthorized(fn) {
  listeners.unauthorized.add(fn);
  return () => listeners.unauthorized.delete(fn);
}

function qs(params) {
  if (!params) return '';
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v === undefined || v === null || v === '') return;
    sp.set(k, v);
  });
  const s = sp.toString();
  return s ? `?${s}` : '';
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Low-level request. Returns parsed JSON (or null for 204).
 * Throws ApiError for non-2xx responses.
 */
export async function api(path, { method = 'GET', body, params, signal, raw = false, silent401 = false } = {}) {
  const url = path.startsWith('/api') ? path + qs(params) : `/api${path}${qs(params)}`;
  const headers = { Accept: 'application/json' };
  const opts = { method, headers, credentials: 'same-origin', signal };
  if (MUTATING.has(method)) {
    headers['X-CSRF-Token'] = csrfToken;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
  }
  let res;
  try {
    res = await fetch(url, opts);
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new ApiError('Network error — could not reach the Attendify server. Check that it is still running.', { code: 'network' });
  }

  if (res.status === 204) return null;

  let data = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  } else if (raw) {
    data = await res.text();
  }

  if (!res.ok) {
    const msg = (data && (data.error || data.message)) || defaultMessage(res.status);
    const err = new ApiError(msg, { status: res.status, code: (data && data.code) || '', fields: data && data.fields });
    if (res.status === 401 && !silent401 && !path.startsWith('/auth/')) {
      listeners.unauthorized.forEach((fn) => {
        try {
          fn(err);
        } catch {
          /* ignore listener errors */
        }
      });
    }
    throw err;
  }
  return data;
}

function defaultMessage(status) {
  if (status === 401) return 'Your session has expired. Please sign in again.';
  if (status === 403) return 'You do not have permission to perform this action.';
  if (status === 404) return 'The requested resource was not found.';
  if (status === 429) return 'Too many requests — please slow down and try again shortly.';
  if (status >= 500) return 'The server ran into an unexpected error. Please try again.';
  return `Request failed (${status}).`;
}

export const get = (path, params, opts = {}) => api(path, { ...opts, params });
export const post = (path, body, opts = {}) => api(path, { ...opts, method: 'POST', body: body ?? {} });
export const patch = (path, body, opts = {}) => api(path, { ...opts, method: 'PATCH', body: body ?? {} });
export const put = (path, body, opts = {}) => api(path, { ...opts, method: 'PUT', body: body ?? {} });
export const del = (path, body, opts = {}) => api(path, { ...opts, method: 'DELETE', body });

/**
 * Download a file from an authenticated endpoint. Parses JSON error payloads
 * so failures surface as ApiError instead of navigating away.
 */
export async function download(path, params) {
  const url = `${path}${qs(params)}`;
  let res;
  try {
    res = await fetch(url, { credentials: 'same-origin', headers: { Accept: '*/*' } });
  } catch {
    throw new ApiError('Network error while preparing the download.', { code: 'network' });
  }
  const ct = res.headers.get('content-type') || '';
  if (!res.ok) {
    let data = null;
    if (ct.includes('application/json')) {
      try {
        data = await res.json();
      } catch {
        /* ignore */
      }
    }
    throw new ApiError((data && data.error) || defaultMessage(res.status), { status: res.status, code: (data && data.code) || '' });
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') || '';
  let filename = 'attendify-export';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  const plain = /filename="?([^";]+)"?/i.exec(cd);
  if (star) filename = decodeURIComponent(star[1]);
  else if (plain) filename = plain[1];
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 4000);
  return filename;
}
