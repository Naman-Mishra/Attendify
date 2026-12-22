/* Attendify · Activity log — audit trail of every dashboard action */
import { get } from '../api.js';
import { icon } from '../icons.js';
import {
  esc,
  fmtDate,
  fmtDT,
  relTime,
  toast,
  emptyState,
  errorState,
  skeletonRows,
  errText,
  fmtNum,
} from '../ui.js';

const CATEGORIES = [
  { key: 'all', label: 'All activity' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'student', label: 'Students' },
  { key: 'auth', label: 'Sign-ins' },
  { key: 'terminal', label: 'Face terminal' },
  { key: 'report', label: 'Reports' },
  { key: 'settings', label: 'Settings' },
  { key: 'user', label: 'Users' },
  { key: 'profile', label: 'Profile' },
];

const CAT_META = {
  attendance: { icon: 'calendar-check' },
  student: { icon: 'user-plus' },
  auth: { icon: 'log-in' },
  report: { icon: 'download' },
  settings: { icon: 'settings' },
  user: { icon: 'shield' },
  terminal: { icon: 'terminal' },
  profile: { icon: 'circle-user' },
};

const ACTION_LABEL = {
  'auth.login': 'signed in',
  'auth.logout': 'signed out',
  'auth.setup': 'completed first-run setup',
  'profile.update': 'updated profile details',
  'profile.password': 'changed their password',
  'student.create': 'added a student',
  'student.update': 'updated a student',
  'student.delete': 'deleted a student',
  'attendance.mark': 'marked attendance',
  'attendance.bulk': 'bulk marked attendance',
  'attendance.reset': 'cleared attendance',
  'settings.update': 'updated settings',
  'user.create': 'created a user account',
  'user.update': 'updated a user account',
  'user.delete': 'deleted a user account',
  'terminal.enroll': 'started face enrollment',
  'terminal.recognize': 'started live recognition',
  'terminal.stop': 'stopped a terminal session',
  'report.export': 'exported a report',
};

function categoryOf(action) {
  const prefix = String(action || '').split('.')[0];
  return CAT_META[prefix] ? prefix : 'profile';
}

function labelOf(action) {
  if (ACTION_LABEL[action]) return ACTION_LABEL[action];
  const [, verb] = String(action || '').split('.');
  return verb ? verb.replace(/_/g, ' ') : String(action || 'activity');
}

const PAGE_SIZE = 25;

export default async function activityPage(root, ctx) {
  let action = ctx.query.action || 'all';
  if (!CATEGORIES.some((c) => c.key === action)) action = 'all';
  let items = [];
  let total = 0;
  let loading = false;
  let loadingMore = false;
  let disposed = false;
  let seq = 0;
  let ac = null;

  ctx.onCleanup(() => {
    disposed = true;
    if (ac) ac.abort();
  });

  root.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div class="page-head-left">
          <h1 class="page-title">${icon('history', 24)}Activity log <span class="title-count" id="actTotal">—</span></h1>
          <p class="page-sub">A complete audit trail of attendance changes, roster edits, sign-ins, exports, settings and terminal sessions.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary btn-icon" type="button" id="actRefresh" aria-label="Refresh activity" title="Refresh activity">${icon('refresh', 17)}</button>
        </div>
      </div>

      <section class="card" style="margin-bottom:16px;padding:13px 16px">
        <div class="filter-chips" id="actChips" role="group" aria-label="Filter activity by type"></div>
      </section>

      <section class="card">
        <div class="activity-page-list" id="actList">${skeletonRows(7)}</div>
        <div class="table-foot" id="actFoot" hidden></div>
      </section>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const list = $('#actList');
  const foot = $('#actFoot');
  const chips = $('#actChips');

  function paintChips() {
    chips.innerHTML = CATEGORIES.map((c) => {
      const active = c.key === action;
      return `<button class="chip ${active ? 'active' : ''}" type="button" data-action="${c.key}" aria-pressed="${active}">${esc(c.label)}</button>`;
    }).join('');
  }

  function rowHTML(it) {
    const cat = categoryOf(it.action);
    const meta = CAT_META[cat];
    const when = relTime(it.ts);
    const abs = fmtDT(it.ts, { year: new Date(it.ts.slice(0, 4)).getFullYear() !== new Date().getFullYear() });
    const detail = it.detail || '';
    const hasLink = it.student_fk && cat === 'student' && it.action !== 'student.delete';
    return `<div class="log-row">
      <span class="log-ic cat-${cat}">${icon(meta.icon, 16)}</span>
      <div class="log-main">
        <div class="log-line">
          <b>${esc(it.actor || 'System')}</b>
          <span>${esc(labelOf(it.action))}</span>
          ${hasLink ? `<a class="link" href="/students/${it.student_fk}" style="font-size:12px">View student ${icon('arrow-up-right', 11)}</a>` : ''}
        </div>
        ${detail ? `<div class="log-detail">${esc(detail)}</div>` : ''}
      </div>
      <div class="log-when" title="${esc(abs)}">${esc(when)}<small>${esc(abs)}</small></div>
    </div>`;
  }

  function paintList({ append = false } = {}) {
    if (!items.length) {
      list.innerHTML = emptyState({
        iconName: 'history',
        title: action === 'all' ? 'No activity recorded yet' : 'No activity of this type yet',
        text: action === 'all' ? 'Actions like marking attendance, adding students, signing in and exporting reports will be logged here.' : 'Try another category or choose “All activity”.',
        compact: true,
        actions: action !== 'all' ? `<button class="btn btn-secondary btn-sm" type="button" data-action="all">${icon('list', 15)}Show all activity</button>` : '',
      });
      list.querySelector('[data-action="all"]')?.addEventListener('click', () => setAction('all'));
      foot.hidden = true;
      return;
    }
    if (append) {
      const tmp = document.createElement('div');
      tmp.innerHTML = items.slice(items.length - PAGE_SIZE).map(rowHTML).join('');
      while (tmp.firstElementChild) list.appendChild(tmp.firstElementChild);
    } else {
      list.innerHTML = items.map(rowHTML).join('');
    }
    $('#actTotal').textContent = fmtNum(total);
    foot.hidden = false;
    const shown = items.length;
    foot.innerHTML = `<span>Showing <b style="color:var(--ink-2)">${shown}</b> of ${total} activit${total === 1 ? 'y' : 'ies'}${action !== 'all' ? ` · filtered by <b style="color:var(--ink-2)">${esc(action)}</b>` : ''}</span>
      ${shown < total ? `<button class="btn btn-secondary btn-sm" type="button" id="actMore">${icon('chevron-down', 15)}Load ${Math.min(PAGE_SIZE, total - shown)} more</button>` : `<span class="cell-muted">End of log</span>`}`;
    const more = foot.querySelector('#actMore');
    if (more) more.addEventListener('click', loadMore);
  }

  async function load({ append = false } = {}) {
    if (append) {
      if (loadingMore || loading || items.length >= total) return;
      loadingMore = true;
      const more = foot.querySelector('#actMore');
      if (more) {
        more.disabled = true;
        more.classList.add('is-loading');
      }
    } else {
      loading = true;
      list.innerHTML = skeletonRows(7);
      foot.hidden = true;
    }
    if (ac) ac.abort();
    ac = new AbortController();
    const mySeq = ++seq;
    try {
      const offset = append ? items.length : 0;
      const res = await get('/activity', { limit: PAGE_SIZE, offset, action }, { signal: ac.signal });
      if (disposed || !ctx.isCurrent() || mySeq !== seq) return;
      total = res.total;
      if (append) {
        items = items.concat(res.items || []);
        paintList({ append: true });
      } else {
        items = res.items || [];
        paintList();
      }
    } catch (err) {
      if (err.name === 'AbortError' || disposed || mySeq !== seq) return;
      if (append) {
        toast(errText(err, 'Could not load more activity.'), 'error');
        const more = foot.querySelector('#actMore');
        if (more) {
          more.disabled = false;
          more.classList.remove('is-loading');
        }
      } else {
        list.innerHTML = errorState(errText(err, 'Could not load the activity log.'), { retry: true });
        list.querySelector('[data-retry]')?.addEventListener('click', () => load());
      }
    } finally {
      if (mySeq === seq) {
        loading = false;
        loadingMore = false;
      }
    }
  }

  function loadMore() {
    return load({ append: true });
  }

  function setAction(next) {
    if (next === action) return;
    action = next;
    items = [];
    total = 0;
    ctx.replaceQuery({ action: action !== 'all' ? action : '' });
    paintChips();
    load();
  }

  chips.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (btn) setAction(btn.dataset.action);
  });

  $('#actRefresh').addEventListener('click', async () => {
    const btn = $('#actRefresh');
    if (btn.classList.contains('is-loading')) return;
    btn.classList.add('is-loading');
    btn.disabled = true;
    await load();
    btn.classList.remove('is-loading');
    btn.disabled = false;
    if (!disposed) toast('Activity log refreshed', 'success', { duration: 1600 });
  });

  paintChips();
  load();
}
