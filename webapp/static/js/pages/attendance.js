/* Attendify · Attendance register — daily records, search/filter, quick mark, bulk actions */
import { get, post } from '../api.js';
import { icon } from '../icons.js';
import {
  esc,
  fmtDate,
  fmtDateLong,
  fmtTime,
  fmtRate,
  todayISO,
  addDays,
  parseISO,
  statusBadge,
  statusMeta,
  entryStatus,
  sourceTag,
  avatar,
  toast,
  popmenu,
  drawer,
  confirmDialog,
  emptyState,
  errorState,
  skeletonRows,
  errText,
  fmtNum,
} from '../ui.js';

const STATUSES = ['present', 'late', 'leave', 'absent'];
const STATUS_LABEL = { present: 'Present', late: 'Late', leave: 'On leave', absent: 'Absent', reset: 'Not marked' };
const STATUS_ICON = { present: 'check-circle', late: 'clock', leave: 'ticket', absent: 'x-circle' };

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'present', label: 'Present', tone: 'present' },
  { key: 'late', label: 'Late', tone: 'late' },
  { key: 'leave', label: 'On leave', tone: 'leave' },
  { key: 'absent', label: 'Absent', tone: 'absent' },
  { key: 'unmarked', label: 'Not marked' },
];

function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return null;
  const d = parseISO(s);
  if (!d) return null;
  return d.getFullYear() === +s.slice(0, 4) && d.getMonth() === +s.slice(5, 7) - 1 && d.getDate() === +s.slice(8, 10) ? s : null;
}

function relativeDay(date, today) {
  if (date === today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  if (date === addDays(today, 1)) return 'Tomorrow';
  const diff = Math.round((parseISO(today) - parseISO(date)) / 86400000);
  if (diff > 1 && diff < 7) return `${diff} days ago`;
  return '';
}

const tableSkeleton = (n = 6) =>
  `<tr><td colspan="7" style="padding:0"><div class="sk-rows">${skeletonRows(n)}</div></td></tr>`;

export default async function attendancePage(root, ctx) {
  const today = todayISO();
  let date = validDate(ctx.query.date) || today;
  if (date > today) date = today;
  let statusFilter = ctx.query.status || ctx.query.filter || 'all';
  if (statusFilter === 'not-marked' || statusFilter === 'pending') statusFilter = 'unmarked';
  if (!FILTERS.some((f) => f.key === statusFilter)) statusFilter = 'all';
  let q = '';
  let day = null;
  let selected = new Set();
  let busy = false;
  let ac = null;
  let disposed = false;
  let openDrawerFor = null;
  let drawerDetail = null;
  let drawerCtrl = null;

  ctx.onCleanup(() => {
    disposed = true;
    if (ac) ac.abort();
    if (drawerCtrl) drawerCtrl.close();
  });

  root.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div class="page-head-left">
          <h1 class="page-title">${icon('calendar-check', 24)}Attendance</h1>
          <p class="page-sub">Daily register — mark students present, late, on leave or absent, and add notes for the record.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary btn-icon" type="button" id="attRefresh" aria-label="Refresh register" title="Refresh register">${icon('refresh', 17)}</button>
          <a class="btn btn-secondary" href="/terminal">${icon('scan-face', 16)}Face terminal</a>
          <a class="btn btn-primary" href="/calendar">${icon('calendar-days', 16)}Calendar view</a>
        </div>
      </div>

      <section class="card att-toolbar" aria-label="Date navigation">
        <div class="date-nav">
          <button class="btn btn-secondary btn-icon btn-sm" type="button" id="attPrev" aria-label="Previous day" title="Previous day">${icon('chevron-left', 17)}</button>
          <div class="date-display">
            ${icon('calendar', 20)}
            <div><b id="attDateLabel">—</b><span id="attDateSub">Loading…</span></div>
          </div>
          <button class="btn btn-secondary btn-icon btn-sm" type="button" id="attNext" aria-label="Next day" title="Next day">${icon('chevron-right', 17)}</button>
          <button class="btn btn-ghost btn-sm" type="button" id="attToday">Today</button>
          <input class="input date-input" type="date" id="attDateInput" max="${today}" aria-label="Jump to date">
        </div>
        <div class="att-progress" id="attProgress"></div>
      </section>

      <div class="att-summary" id="attSummary" role="group" aria-label="Filter by status"></div>

      <section class="card">
        <div class="table-toolbar att-table-toolbar">
          <div class="toolbar-left">
            <div class="input-icon search-box">${icon('search', 16)}<input class="input" id="attSearch" type="search" placeholder="Search name or student ID…" autocomplete="off" aria-label="Search students"></div>
            <div class="filter-chips" id="attChips"></div>
          </div>
          <div class="toolbar-right" id="attToolbarRight"></div>
        </div>
        <div class="bulk-host" id="bulkHost"></div>
        <div class="table-wrap">
          <table class="tbl att-tbl">
            <thead>
              <tr>
                <th class="col-check"><input type="checkbox" class="cb" id="attCheckAll" aria-label="Select all visible students"></th>
                <th>Student</th>
                <th>Status</th>
                <th>Check-in</th>
                <th>Source</th>
                <th>Note</th>
                <th class="col-actions">Quick mark</th>
              </tr>
            </thead>
            <tbody id="attTbody">${tableSkeleton(6)}</tbody>
          </table>
        </div>
        <div class="table-foot" id="attFoot"></div>
      </section>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const tbody = $('#attTbody');
  const dateInput = $('#attDateInput');
  const searchInput = $('#attSearch');

  /* ------------------------------ data loading ------------------------------ */
  async function loadDay({ silent = false } = {}) {
    if (ac) ac.abort();
    ac = new AbortController();
    const btn = $('#attRefresh');
    btn?.classList.add('is-loading');
    if (btn) btn.disabled = true;
    if (!silent && !day) tbody.innerHTML = tableSkeleton(6);
    try {
      const res = await get('/attendance/day', { date }, { signal: ac.signal });
      if (disposed || !ctx.isCurrent()) return;
      day = res.day;
      date = day.date;
      // keep selection valid
      const fks = new Set(day.entries.map((e) => e.fk));
      selected = new Set([...selected].filter((fk) => fks.has(fk)));
      syncQuery();
      paintToolbar();
      paintAll();
      if (silent) toast('Register refreshed', 'success', { duration: 1600 });
      if (openDrawerFor && drawerCtrl) {
        const entry = day.entries.find((e) => e.fk === openDrawerFor);
        if (entry) refreshDrawerData(entry);
      }
    } catch (err) {
      if (err.name === 'AbortError' || disposed) return;
      if (!day) {
        tbody.innerHTML = `<tr><td colspan="7" style="padding:0">${errorState(errText(err, 'Could not load this day.'), { retry: true })}</td></tr>`;
        tbody.querySelector('[data-retry]')?.addEventListener('click', () => loadDay());
      } else {
        toast(errText(err, 'Could not load that day.'), 'error');
      }
    } finally {
      if (!disposed) {
        btn?.classList.remove('is-loading');
        if (btn) btn.disabled = false;
      }
    }
  }

  function syncQuery() {
    ctx.replaceQuery({ date: date !== today ? date : '', status: statusFilter !== 'all' ? statusFilter : '' });
  }

  function goToDate(next, { push = false } = {}) {
    if (!validDate(next)) return;
    if (next > today) next = today;
    if (next === date && day) return;
    date = next;
    selected = new Set();
    day = null;
    loadDay();
  }

  /* ------------------------------ toolbar ------------------------------ */
  function paintToolbar() {
    if (!day) return;
    $('#attDateLabel').textContent = fmtDateLong(date);
    const rel = relativeDay(date, today);
    const parts = [];
    if (rel) parts.push(rel);
    parts.push(`${fmtNum(day.summary.total)} student${day.summary.total === 1 ? '' : 's'} on roster`);
    if (!day.session_exists && date !== today) parts.push('no session recorded');
    $('#attDateSub').textContent = parts.join(' · ');
    dateInput.value = date;
    $('#attPrev').disabled = false;
    $('#attNext').disabled = date >= today;
    $('#attToday').disabled = date === today;
    const s = day.summary;
    const rate = Number(s.rate || 0);
    $('#attProgress').innerHTML = `
      <span class="att-progress-label"><b>${s.marked}</b> of ${s.total} marked</span>
      <div class="progress ${rate >= 90 ? 'ok' : rate >= 75 ? 'warn' : rate > 0 ? 'bad' : ''}"><i style="width:${Math.max(0, Math.min(100, rate))}%"></i></div>
      <span class="att-progress-pct">${fmtRate(rate)}</span>`;
  }

  function counts() {
    const e = day ? day.entries : [];
    return {
      all: e.length,
      present: e.filter((x) => x.status === 'present').length,
      late: e.filter((x) => x.status === 'late').length,
      leave: e.filter((x) => x.status === 'leave').length,
      absent: e.filter((x) => x.status === 'absent').length,
      unmarked: e.filter((x) => x.status === 'absent' && !x.source).length,
    };
  }

  function paintSummary() {
    const c = counts();
    const cards = [
      { key: 'present', tone: 'present', icon: 'check-circle', label: 'Present', value: c.present },
      { key: 'late', tone: 'late', icon: 'clock', label: 'Late', value: c.late },
      { key: 'leave', tone: 'leave', icon: 'ticket', label: 'On leave', value: c.leave },
      { key: 'absent', tone: 'absent', icon: 'x-circle', label: 'Absent', value: c.absent },
    ];
    $('#attSummary').innerHTML = cards
      .map(
        (x) => `<button class="att-sum-card ${statusFilter === x.key ? 'active' : ''}" type="button" data-tone="${x.tone}" data-filter="${x.key}" aria-pressed="${statusFilter === x.key}">
          <span class="att-sum-ic">${icon(x.icon, 18)}</span>
          <span class="att-sum-text"><b>${x.value}</b><span>${x.label}${x.key === 'absent' && c.unmarked ? ` · ${c.unmarked} not marked` : ''}</span></span>
        </button>`
      )
      .join('');
  }

  function paintChips() {
    const c = counts();
    $('#attChips').innerHTML = FILTERS.map((f) => {
      const active = statusFilter === f.key;
      return `<button class="chip ${f.tone ? 'st-' + f.tone : ''} ${active ? 'active' : ''}" type="button" data-filter="${f.key}" aria-pressed="${active}">${esc(f.label)}<span class="count">${c[f.key]}</span></button>`;
    }).join('');
  }

  function filteredEntries() {
    if (!day) return [];
    const needle = q.trim().toLowerCase();
    return day.entries.filter((e) => {
      const st = entryStatus(e);
      if (statusFilter === 'unmarked') {
        if (st !== 'unmarked') return false;
      } else if (statusFilter !== 'all' && e.status !== statusFilter) {
        return false;
      }
      if (needle && !e.name.toLowerCase().includes(needle) && !e.student_id.toLowerCase().includes(needle)) return false;
      return true;
    });
  }

  function paintTable() {
    if (!day) return;
    const list = filteredEntries();
    const total = day.entries.length;
    const right = $('#attToolbarRight');
    const hasFilter = statusFilter !== 'all' || q.trim() !== '';
    right.innerHTML = `<span class="cell-muted" style="font-size:12.5px">Showing <b style="color:var(--ink)">${list.length}</b> of ${total}</span>${hasFilter ? `<button class="btn btn-ghost btn-sm" type="button" id="attClearFilters">${icon('x', 14)}Clear filters</button>` : ''}`;
    right.querySelector('#attClearFilters')?.addEventListener('click', () => {
      statusFilter = 'all';
      q = '';
      searchInput.value = '';
      syncQuery();
      paintAll();
    });

    if (!total) {
      tbody.innerHTML = `<tr><td colspan="7" style="padding:0">${emptyState({
        iconName: 'users',
        title: 'No students on the roster yet',
        text: 'Add students first — then you can mark their attendance here or enroll their face for automatic check-ins.',
        actions: `<a class="btn btn-primary btn-sm" href="/students?new=1">${icon('user-plus', 15)}Add a student</a>`,
      })}</td></tr>`;
    } else if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="padding:0">${emptyState({
        iconName: 'search',
        title: 'No students match these filters',
        text: 'Try a different status filter or clear the search to see everyone on the roster.',
        compact: true,
        actions: `<button class="btn btn-secondary btn-sm" type="button" data-clear-inline>${icon('x', 15)}Clear filters</button>`,
      })}</td></tr>`;
      tbody.querySelector('[data-clear-inline]')?.addEventListener('click', () => {
        statusFilter = 'all';
        q = '';
        searchInput.value = '';
        syncQuery();
        paintAll();
      });
    } else {
      tbody.innerHTML = list
        .map((e) => {
          const st = entryStatus(e);
          const isSel = selected.has(e.fk);
          return `<tr data-fk="${e.fk}" class="${isSel ? 'selected' : ''}">
            <td class="col-check"><input type="checkbox" class="cb" data-check="${e.fk}" ${isSel ? 'checked' : ''} aria-label="Select ${esc(e.name)}"></td>
            <td>
              <a class="student-cell student-link" href="/students/${e.fk}">
                ${avatar(e.name, 'md')}
                <span class="student-text"><span class="student-name" style="display:block">${esc(e.name)}</span><span class="student-id" style="display:block">${esc(e.student_id)}</span></span>
              </a>
            </td>
            <td>${statusBadge(st, { dot: true })}${e.auto_late ? '<span class="auto-tag" title="Check-in was after the late cutoff">AUTO LATE</span>' : ''}</td>
            <td class="time-cell">${e.time ? esc(fmtTime(e.time)) : '<span class="faint">—</span>'}</td>
            <td>${sourceTag(e.source)}${e.source === 'manual' && e.marked_by_name ? `<div class="cell-muted" style="font-size:11px;margin-top:2px">${esc(e.marked_by_name)}</div>` : ''}</td>
            <td class="note-cell" title="${esc(e.note || '')}">${e.note ? esc(e.note) : '<span class="faint">—</span>'}</td>
            <td class="col-actions"><button class="btn btn-secondary btn-sm row-mark-btn ${st === 'unmarked' ? 'unmarked' : ''}" type="button" data-mark="${e.fk}" aria-haspopup="menu">${icon(st === 'unmarked' ? 'plus' : 'edit', 14)}${st === 'unmarked' ? 'Mark' : 'Edit'}</button></td>
          </tr>`;
        })
        .join('');
    }

    // header checkbox state
    const allCb = $('#attCheckAll');
    const visibleFks = list.map((e) => e.fk);
    const selVisible = visibleFks.filter((fk) => selected.has(fk)).length;
    allCb.checked = visibleFks.length > 0 && selVisible === visibleFks.length;
    allCb.indeterminate = selVisible > 0 && selVisible < visibleFks.length;
    allCb.disabled = visibleFks.length === 0;

    // footer
    const s = day.summary;
    $('#attFoot').innerHTML = `<span>Showing <b style="color:var(--ink-2)">${list.length}</b> of ${total} students${selected.size ? ` · <b style="color:var(--primary-600)">${selected.size}</b> selected` : ''}</span>
      <span>Late after ${esc(fmtTime(day.late_after))} · Rate = (present + late) ÷ (students − leave)</span>`;
  }

  function paintBulk() {
    const host = $('#bulkHost');
    if (!selected.size || !day) {
      host.innerHTML = '';
      return;
    }
    const n = selected.size;
    host.innerHTML = `<div class="bulk-bar" role="region" aria-label="Bulk actions">
      <span class="bulk-info"><b>${n}</b> student${n === 1 ? '' : 's'} selected</span>
      <button class="btn bulk-present" type="button" data-bulk="present">${icon('check-circle', 14)}Present</button>
      <button class="btn bulk-late" type="button" data-bulk="late">${icon('clock', 14)}Late</button>
      <button class="btn bulk-leave" type="button" data-bulk="leave">${icon('ticket', 14)}On leave</button>
      <button class="btn bulk-absent" type="button" data-bulk="absent">${icon('x-circle', 14)}Absent</button>
      <button class="btn bulk-clear" type="button" data-bulk="reset" title="Clear marks for the selected students">${icon('undo', 14)}Reset</button>
      <button class="btn bulk-clear" type="button" data-bulk-cancel style="margin-left:auto">${icon('x', 14)}Clear selection</button>
    </div>`;
  }

  function paintAll() {
    if (!day) return;
    paintToolbar();
    paintSummary();
    paintChips();
    paintTable();
    paintBulk();
  }

  /* ------------------------------ marking ------------------------------ */
  function toastFor(entry, status) {
    const first = entry.name.split(' ')[0];
    if (status === 'reset') return `Cleared attendance for ${entry.name}`;
    const label = STATUS_LABEL[status] || status;
    return `${first} marked as ${label.toLowerCase()}`;
  }

  async function mark(fk, status, note) {
    if (busy || !day) return false;
    const entry = day.entries.find((e) => e.fk === fk);
    if (!entry) return false;
    busy = true;
    try {
      const payload = { student_fk: fk, date, status };
      if (note !== undefined && status !== 'reset') payload.note = note;
      const res = await post('/attendance/mark', payload);
      if (disposed) return false;
      const idx = day.entries.findIndex((e) => e.fk === fk);
      if (idx >= 0) day.entries[idx] = res.entry;
      day.summary = res.summary;
      day.session_exists = res.session_exists;
      paintAll();
      if (openDrawerFor === fk && drawerCtrl) refreshDrawer();
      toast(toastFor(res.entry, status), status === 'reset' ? 'info' : 'success', { duration: 2200 });
      return true;
    } catch (err) {
      toast(errText(err, 'Could not update attendance.'), 'error');
      return false;
    } finally {
      busy = false;
    }
  }

  async function bulkMark(status) {
    if (busy || !day || !selected.size) return;
    const fks = [...selected];
    const n = fks.length;
    const label = STATUS_LABEL[status];
    if (status === 'absent' || status === 'reset') {
      const ok = await confirmDialog({
        title: status === 'reset' ? `Reset ${n} student${n === 1 ? '' : 's'}?` : `Mark ${n} student${n === 1 ? '' : 's'} as absent?`,
        message:
          status === 'reset'
            ? `This clears any check-in and note recorded on <strong>${esc(fmtDateLong(date))}</strong> for the selected students. They will show as not marked.`
            : `Any existing check-ins for the selected students on <strong>${esc(fmtDateLong(date))}</strong> will be removed and they will be recorded as absent.`,
        confirmLabel: status === 'reset' ? 'Reset attendance' : 'Mark absent',
        danger: true,
        iconName: status === 'reset' ? 'undo' : 'x-circle',
      });
      if (!ok) return;
    }
    busy = true;
    try {
      const res = await post('/attendance/bulk', { student_fks: fks, date, status });
      if (disposed) return;
      selected = new Set();
      toast(`${res.updated} student${res.updated === 1 ? '' : 's'} marked as ${label.toLowerCase()}`, status === 'reset' ? 'info' : 'success');
      await loadDay();
    } catch (err) {
      toast(errText(err, 'Bulk update failed.'), 'error');
    } finally {
      busy = false;
    }
  }

  function openQuickMark(anchor, fk) {
    const entry = day?.entries.find((e) => e.fk === fk);
    if (!entry) return;
    const st = entryStatus(entry);
    const items = STATUSES.map((s) => ({
      label: STATUS_LABEL[s],
      icon: STATUS_ICON[s],
      active: st === s,
      onClick: () => mark(fk, s),
    }));
    if (st !== 'unmarked') {
      items.push({ sep: true }, { label: 'Reset to not marked', icon: 'undo', danger: true, onClick: () => mark(fk, 'reset') });
    }
    popmenu(anchor, items, { align: 'end', width: 190 });
  }

  /* ------------------------------ drawer ------------------------------ */
  function drawerHTML(entry, detail) {
    const st = entryStatus(entry);
    const meta = statusMeta(st);
    const s30 = detail?.stats_30;
    const isMarked = st !== 'unmarked';
    const activeStatus = entry.status === 'absent' && !entry.source ? null : entry.status;
    let statusLine = '';
    if (st === 'unmarked') statusLine = 'Not marked yet for this day.';
    else if (entry.source === 'face') statusLine = `Checked in by face recognition${entry.time ? ' at ' + fmtTime(entry.time) : ''}.`;
    else if (entry.marked_by_name) statusLine = `Marked manually by ${esc(entry.marked_by_name)}.`;
    else statusLine = 'Marked manually.';
    const updated = entry.updated_at ? relTimeShort(entry.updated_at) : '';
    const recent = (detail?.recent || []).slice(0, 5);
    return `
      <div class="att-drawer-head">
        ${avatar(entry.name, 'lg')}
        <div class="grow" style="min-width:0">
          <div class="student-name" style="font-size:17px;max-width:100%;font-weight:680">${esc(entry.name)}</div>
          <div class="student-id" style="margin-top:3px">${esc(entry.student_id)}</div>
        </div>
      </div>

      <div class="att-drawer-status">
        <div>
          <div class="row" style="gap:7px">${statusBadge(st, { lg: true, dot: true })}${entry.auto_late ? '<span class="auto-tag">AUTO LATE</span>' : ''}</div>
          <div class="big" style="line-height:1.5">${statusLine}${updated ? ` <span class="faint">· ${esc(updated)}</span>` : ''}</div>
        </div>
        <div style="text-align:right;flex:none">
          <div class="today-time" style="font-size:22px">${entry.time ? esc(fmtTime(entry.time)) : '—'}</div>
          <div class="faint" style="font-size:11px;margin-top:3px">${esc(fmtDate(date, { weekday: false, year: false }))}</div>
        </div>
      </div>

      <div>
        <div class="drawer-section-title">Mark attendance · ${esc(fmtDate(date, { weekday: true, year: false }))}</div>
        <div class="mark-grid" role="group" aria-label="Attendance status">
          ${STATUSES.map(
            (s) => `<button class="mark-btn ${activeStatus === s ? 'active' : ''}" type="button" data-status="${s}">${icon(STATUS_ICON[s], 17)}<span>${STATUS_LABEL[s]}</span></button>`
          ).join('')}
        </div>
        <div class="hint" style="margin-top:8px">${entry.auto_late ? `Check-ins after ${esc(fmtTime(day.late_after))} are automatically marked late.` : `Present and late add a check-in at the current time; leave and absent remove any check-in.`}</div>
      </div>

      <div class="field">
        <label for="attNote">Note <span class="optional">optional · ${isMarked ? 'shown in the register' : 'mark a status first'}</span></label>
        <textarea class="textarea" id="attNote" maxlength="240" placeholder="e.g. Medical appointment, approved leave, arrived late due to transport…" ${isMarked ? '' : 'disabled'}>${esc(entry.note || '')}</textarea>
        <div class="row-between">
          <span class="hint" id="attNoteCount">${(entry.note || '').length}/240</span>
          <div class="row" style="gap:7px">
            ${isMarked ? `<button class="btn btn-ghost btn-sm" type="button" data-reset>${icon('undo', 14)}Reset</button>` : ''}
            <button class="btn btn-soft btn-sm" type="button" data-save-note ${isMarked ? '' : 'disabled'}>${icon('save', 14)}Save note</button>
          </div>
        </div>
      </div>

      <div>
        <div class="drawer-section-title">Last 30 days</div>
        ${s30 && s30.sessions > 0 ? `
        <div class="cal-side-stats" style="padding:0;grid-template-columns:repeat(4,minmax(0,1fr))">
          <div class="cal-stat"><b>${fmtRate(s30.rate)}</b><span>Attendance</span></div>
          <div class="cal-stat"><b>${s30.present}</b><span>Present</span></div>
          <div class="cal-stat"><b>${s30.late}</b><span>Late</span></div>
          <div class="cal-stat"><b>${s30.absent}</b><span>Absent</span></div>
        </div>` : `<div class="hint">No sessions recorded for this student in the last 30 days.</div>`}
      </div>

      ${recent.length ? `<div>
        <div class="drawer-section-title">Recent attendance</div>
        <div class="stack" style="gap:4px">
          ${recent
            .map((r) => `<div class="row-between" style="padding:7px 2px;border-bottom:1px solid var(--line)">
              <div class="row" style="gap:8px;min-width:0">
                <span class="cell-muted nowrap" style="width:86px;font-size:12px">${esc(fmtDate(r.date, { weekday: false, year: false }))}</span>
                ${statusBadge(entryStatus(r), { dot: true })}
              </div>
              <span class="cell-muted" style="font-size:12px">${r.time ? esc(fmtTime(r.time)) : '—'}</span>
            </div>`)
            .join('')}
        </div>
      </div>` : ''}
    `;
  }

  function relTimeShort(ts) {
    // updated_at is "YYYY-MM-DDTHH:MM:SS"
    const d = new Date();
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(ts || '');
    if (!m) return '';
    const then = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    const diff = Math.max(0, d - then);
    if (diff < 60000) return 'just now';
    if (diff < 3600000) return `${Math.round(diff / 60000)} min ago`;
    if (diff < 86400000) return `${Math.round(diff / 3600000)} hr ago`;
    return `${Math.floor(diff / 86400000)} d ago`;
  }

  function paintDrawer() {
    if (!drawerCtrl || !openDrawerFor || !day) return;
    const entry = day.entries.find((e) => e.fk === openDrawerFor);
    if (!entry) return;
    drawerCtrl.body.innerHTML = drawerHTML(entry, drawerDetail);
    const note = drawerCtrl.body.querySelector('#attNote');
    const count = drawerCtrl.body.querySelector('#attNoteCount');
    if (note) {
      note.addEventListener('input', () => {
        count.textContent = `${note.value.length}/240`;
      });
    }
    const foot = drawerCtrl.foot;
    if (foot) {
      foot.innerHTML = `<a class="btn btn-secondary grow" href="/students/${entry.fk}" style="justify-content:center">${icon('user', 15)}Open student profile</a>
        <button class="btn btn-primary" type="button" data-drawer-done>${icon('check', 15)}Done</button>`;
      foot.querySelector('[data-drawer-done]')?.addEventListener('click', () => drawerCtrl.close());
    }
  }

  async function refreshDrawer() {
    if (!openDrawerFor) return;
    const fk = openDrawerFor;
    paintDrawer();
    try {
      const res = await get(`/students/${fk}`);
      if (openDrawerFor === fk && drawerCtrl) {
        drawerDetail = res.student;
        paintDrawer();
      }
    } catch {
      /* keep the drawer usable without the stats */
    }
  }
  function refreshDrawerData() {
    refreshDrawer();
  }

  function openStudentDrawer(fk) {
    const entry = day?.entries.find((e) => e.fk === fk);
    if (!entry) return;
    openDrawerFor = fk;
    drawerDetail = null;
    drawerCtrl = drawer({
      title: 'Attendance details',
      sub: fmtDateLong(date),
      width: '480px',
      body: drawerHTML(entry, null),
      footer: `<a class="btn btn-secondary grow" href="/students/${fk}" style="justify-content:center">${icon('user', 15)}Open student profile</a><button class="btn btn-primary" type="button" data-drawer-done>${icon('check', 15)}Done</button>`,
      onMount(c) {
        c.el.addEventListener('click', () => {});
      },
    });
    const origClose = drawerCtrl.close.bind(drawerCtrl);
    drawerCtrl.close = () => {
      openDrawerFor = null;
      drawerDetail = null;
      origClose();
    };
    paintDrawer();
    refreshDrawer();
  }

  /* ------------------------------ events ------------------------------ */
  $('#attPrev').addEventListener('click', () => goToDate(addDays(date, -1)));
  $('#attNext').addEventListener('click', () => goToDate(addDays(date, 1)));
  $('#attToday').addEventListener('click', () => goToDate(today));
  dateInput.addEventListener('change', () => {
    const v = validDate(dateInput.value);
    if (v) goToDate(v > today ? today : v);
    else dateInput.value = date;
  });
  $('#attRefresh').addEventListener('click', () => loadDay({ silent: true }));

  searchInput.addEventListener('input', () => {
    q = searchInput.value;
    paintTable();
  });

  // filter chips + summary cards (delegated)
  root.addEventListener('click', (e) => {
    const fbtn = e.target.closest('[data-filter]');
    if (fbtn && !fbtn.closest('.legend')) {
      const key = fbtn.dataset.filter;
      statusFilter = statusFilter === key ? 'all' : key;
      syncQuery();
      paintAll();
      return;
    }
    const bulkBtn = e.target.closest('[data-bulk]');
    if (bulkBtn) {
      bulkMark(bulkBtn.dataset.bulk);
      return;
    }
    if (e.target.closest('[data-bulk-cancel]')) {
      selected = new Set();
      paintTable();
      paintBulk();
      return;
    }
    const markBtn = e.target.closest('[data-mark]');
    if (markBtn) {
      e.stopPropagation();
      openQuickMark(markBtn, +markBtn.dataset.mark);
    }
  });

  $('#attCheckAll').addEventListener('change', (e) => {
    const list = filteredEntries();
    if (e.target.checked) list.forEach((x) => selected.add(x.fk));
    else list.forEach((x) => selected.delete(x.fk));
    paintTable();
    paintBulk();
  });

  tbody.addEventListener('change', (e) => {
    const cb = e.target.closest('[data-check]');
    if (!cb) return;
    const fk = +cb.dataset.check;
    if (cb.checked) selected.add(fk);
    else selected.delete(fk);
    const row = cb.closest('tr');
    if (row) row.classList.toggle('selected', cb.checked);
    const allCb = $('#attCheckAll');
    const list = filteredEntries();
    const selVisible = list.filter((x) => selected.has(x.fk)).length;
    allCb.checked = list.length > 0 && selVisible === list.length;
    allCb.indeterminate = selVisible > 0 && selVisible < list.length;
    paintBulk();
    const foot = $('#attFoot');
    if (foot && day) {
      const s = day.summary;
      foot.innerHTML = `<span>Showing <b style="color:var(--ink-2)">${list.length}</b> of ${day.entries.length} students${selected.size ? ` · <b style="color:var(--primary-600)">${selected.size}</b> selected` : ''}</span>
        <span>Late after ${esc(fmtTime(day.late_after))} · Rate = (present + late) ÷ (students − leave)</span>`;
    }
  });

  tbody.addEventListener('click', (e) => {
    if (e.target.closest('a')) return;
    if (e.target.closest('[data-check]') || e.target.closest('[data-mark]')) return;
    if (e.target.closest('[data-retry]') || e.target.closest('[data-clear-inline]')) return;
    const row = e.target.closest('tr[data-fk]');
    if (row) openStudentDrawer(+row.dataset.fk);
  });

  // drawer body actions (delegated on overlay root so it survives innerHTML swaps)
  const overlayRoot = document.getElementById('overlay-root');
  const drawerClick = async (e) => {
    if (!drawerCtrl || !drawerCtrl.body.contains(e.target)) return;
    const statusBtn = e.target.closest('[data-status]');
    const saveBtn = e.target.closest('[data-save-note]');
    const resetBtn = e.target.closest('[data-reset]');
    if (statusBtn) {
      const entry = day?.entries.find((x) => x.fk === openDrawerFor);
      if (!entry) return;
      const noteEl = drawerCtrl.body.querySelector('#attNote');
      const note = noteEl && !noteEl.disabled ? noteEl.value.trim() : undefined;
      const s = statusBtn.dataset.status;
      if (statusBtn.classList.contains('active') && (note === undefined || note === (entry.note || ''))) return;
      await mark(openDrawerFor, s, note);
    } else if (saveBtn) {
      const entry = day?.entries.find((x) => x.fk === openDrawerFor);
      if (!entry) return;
      const noteEl = drawerCtrl.body.querySelector('#attNote');
      if (!noteEl || noteEl.disabled) return;
      const note = noteEl.value.trim();
      if (note === (entry.note || '')) {
        toast('Note is unchanged', 'info', { duration: 1500 });
        return;
      }
      await mark(openDrawerFor, entry.status === 'absent' && !entry.source ? 'absent' : entry.status, note);
    } else if (resetBtn) {
      await mark(openDrawerFor, 'reset');
    }
  };
  overlayRoot.addEventListener('click', drawerClick);
  ctx.onCleanup(() => overlayRoot.removeEventListener('click', drawerClick));

  /* ------------------------------ init ------------------------------ */
  searchInput.value = '';
  loadDay();
}
