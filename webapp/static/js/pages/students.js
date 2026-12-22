/* Attendify · Students directory — roster, face-enrollment status, attendance health */
import { get, post, patch, del, download } from '../api.js';
import { icon } from '../icons.js';
import { state } from '../state.js';
import {
  esc,
  fmtRate,
  fmtNum,
  fmtDate,
  fmtTime,
  statusBadge,
  entryStatus,
  avatar,
  toast,
  modal,
  confirmDialog,
  popmenu,
  emptyState,
  errorState,
  skeletonRows,
  setLoading,
  showFormError,
  clearFormError,
  debounce,
  errText,
  plural,
} from '../ui.js';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'present', label: 'Present today', tone: 'present' },
  { key: 'late', label: 'Late today', tone: 'late' },
  { key: 'absent', label: 'Absent today', tone: 'absent' },
  { key: 'leave', label: 'On leave', tone: 'leave' },
  { key: 'low', label: 'Below target' },
  { key: 'no_face', label: 'No face samples' },
  { key: 'enrolled', label: 'Enrolled' },
];
const SORTS = [
  { key: 'name', label: 'Name (A–Z)' },
  { key: 'id', label: 'Student ID' },
  { key: 'rate_desc', label: 'Attendance: high → low' },
  { key: 'rate_asc', label: 'Attendance: low → high' },
  { key: 'absent_desc', label: 'Most absences' },
];

const tableSkeleton = (n = 6) =>
  `<tr><td colspan="6" style="padding:0"><div class="sk-rows">${skeletonRows(n)}</div></td></tr>`;

/* --------------------------------------------------------------------------
   Add / edit student modal
   -------------------------------------------------------------------------- */
export function openStudentForm({ student = null, onSaved = null } = {}) {
  const editing = !!student;
  const ctrl = modal({
    title: editing ? 'Edit student' : 'Add a student',
    sub: editing ? 'Update the student’s name or ID. Attendance history stays attached.' : 'Students added here can be marked manually and enrolled for face recognition.',
    iconName: editing ? 'edit' : 'user-plus',
    size: '',
    body: `
      <form id="studentForm" class="form-stack" novalidate>
        <div id="studentFormError" hidden></div>
        <div class="field">
          <label for="sfName">Full name</label>
          <div class="input-icon">${icon('user', 16)}<input class="input" id="sfName" name="name" type="text" maxlength="80" placeholder="e.g. Aarav Mehta" autocomplete="off" required value="${esc(student?.name || '')}"></div>
        </div>
        <div class="field">
          <label for="sfId">Student ID</label>
          <div class="input-icon">${icon('hash', 16)}<input class="input" id="sfId" name="student_id" type="text" maxlength="20" placeholder="e.g. S023" autocomplete="off" autocapitalize="characters" spellcheck="false" required value="${esc(student?.student_id || '')}"></div>
          <span class="hint">2–20 characters: letters, numbers, dots, dashes or underscores. Must be unique and match the ID used by the face terminal.</span>
        </div>
      </form>`,
    footer: `
      <button class="btn btn-secondary" type="button" data-modal-close>Cancel</button>
      <button class="btn btn-primary" type="submit" form="studentForm" id="sfSubmit">${icon(editing ? 'save' : 'plus', 16)}<span>${editing ? 'Save changes' : 'Add student'}</span></button>`,
    focus: '#sfName',
    onMount(c) {
      const form = c.dialog.querySelector('#studentForm');
      const errBox = c.dialog.querySelector('#studentFormError');
      const submit = c.dialog.querySelector('#sfSubmit');
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        clearFormError(errBox);
        const name = form.name.value.trim().replace(/\s+/g, ' ');
        const sid = form.student_id.value.trim();
        if (name.length < 2) {
          showFormError(errBox, 'Enter the student’s full name (at least 2 characters).');
          form.name.focus();
          return;
        }
        if (!/^[A-Za-z0-9._-]{2,20}$/.test(sid)) {
          showFormError(errBox, 'Student ID must be 2–20 characters: letters, numbers, dots, dashes or underscores.');
          form.student_id.focus();
          return;
        }
        setLoading(submit, true);
        try {
          const res = editing ? await patch(`/students/${student.fk}`, { name, student_id: sid }) : await post('/students', { name, student_id: sid });
          toast(editing ? `Updated ${res.student.name}` : `${res.student.name} added to the roster`, 'success');
          c.close(res.student);
          if (onSaved) onSaved(res.student, editing);
        } catch (err) {
          setLoading(submit, false);
          showFormError(errBox, errText(err, 'Could not save the student.'));
        }
      });
    },
  });
  return ctrl;
}

/* --------------------------------------------------------------------------
   Page
   -------------------------------------------------------------------------- */
export default async function studentsPage(root, ctx) {
  let q = ctx.query.q || '';
  let filter = ctx.query.filter || 'all';
  if (!FILTERS.some((f) => f.key === filter)) filter = 'all';
  let sort = ctx.query.sort || 'name';
  if (!SORTS.some((s) => s.key === sort)) sort = 'name';
  let page = Math.max(1, parseInt(ctx.query.page, 10) || 1);
  let perPage = [10, 25, 50].includes(parseInt(ctx.query.per_page, 10)) ? parseInt(ctx.query.per_page, 10) : 10;
  let data = null;
  let loading = false;
  let ac = null;
  let disposed = false;
  let seq = 0;

  ctx.onCleanup(() => {
    disposed = true;
    if (ac) ac.abort();
  });

  root.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div class="page-head-left">
          <h1 class="page-title">${icon('users', 24)}Students <span class="title-count" id="stuCount">—</span></h1>
          <p class="page-sub">Your roster, face-enrollment status and attendance health for the last 30 days.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary" type="button" id="stuExport">${icon('download', 16)}Export register</button>
          <button class="btn btn-primary" type="button" id="stuAdd">${icon('user-plus', 16)}Add student</button>
        </div>
      </div>

      <section class="card">
        <div class="table-toolbar">
          <div class="toolbar-left">
            <div class="input-icon search-box">${icon('search', 16)}<input class="input" id="stuSearch" type="search" placeholder="Search by name or student ID…" autocomplete="off" aria-label="Search students" value="${esc(q)}"></div>
          </div>
          <div class="toolbar-right">
            <select class="select" id="stuSort" aria-label="Sort students">
              ${SORTS.map((s) => `<option value="${s.key}" ${s.key === sort ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}
            </select>
            <select class="select" id="stuPer" aria-label="Rows per page">
              ${[10, 25, 50].map((n) => `<option value="${n}" ${n === perPage ? 'selected' : ''}>${n} per page</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="table-toolbar" style="padding-top:0;padding-bottom:14px">
          <div class="filter-chips" id="stuChips"></div>
        </div>
        <div class="table-wrap">
          <table class="tbl students-tbl">
            <thead>
              <tr>
                <th>Student</th>
                <th>Face enrollment</th>
                <th>Today</th>
                <th>Attendance · 30 days</th>
                <th>Absences</th>
                <th class="col-actions">Actions</th>
              </tr>
            </thead>
            <tbody id="stuTbody">${tableSkeleton(6)}</tbody>
          </table>
        </div>
        <div class="table-foot" id="stuFoot"></div>
      </section>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const tbody = $('#stuTbody');
  const searchInput = $('#stuSearch');

  function syncQuery() {
    ctx.replaceQuery({
      q: q.trim(),
      filter: filter !== 'all' ? filter : '',
      sort: sort !== 'name' ? sort : '',
      page: page > 1 ? page : '',
      per_page: perPage !== 10 ? perPage : '',
    });
  }

  async function load({ skeleton = false } = {}) {
    if (ac) ac.abort();
    ac = new AbortController();
    const mySeq = ++seq;
    loading = true;
    if (skeleton) tbody.innerHTML = tableSkeleton(6);
    root.querySelector('.students-tbl')?.classList.toggle('is-loading', !skeleton && !!data);
    try {
      const res = await get('/students', { q: q.trim(), filter, sort, page, per_page: perPage }, { signal: ac.signal });
      if (disposed || !ctx.isCurrent() || mySeq !== seq) return;
      data = res;
      page = res.page;
      syncQuery();
      paint();
    } catch (err) {
      if (err.name === 'AbortError' || disposed || mySeq !== seq) return;
      if (!data) {
        tbody.innerHTML = `<tr><td colspan="6" style="padding:0">${errorState(errText(err, 'Could not load students.'), { retry: true })}</td></tr>`;
        tbody.querySelector('[data-retry]')?.addEventListener('click', () => load({ skeleton: true }));
      } else {
        toast(errText(err, 'Could not refresh students.'), 'error');
      }
    } finally {
      if (mySeq === seq) loading = false;
    }
  }

  function paint() {
    if (!data) return;
    const c = data.counts;
    $('#stuCount').textContent = fmtNum(c.all);

    // chips
    $('#stuChips').innerHTML = FILTERS.map((f) => {
      const active = filter === f.key;
      const count = c[f.key] ?? 0;
      return `<button class="chip ${f.tone ? 'st-' + f.tone : ''} ${active ? 'active' : ''}" type="button" data-filter="${f.key}" aria-pressed="${active}">${esc(f.label)}<span class="count">${count}</span></button>`;
    }).join('');

    // rows
    const items = data.items || [];
    if (!c.all) {
      tbody.innerHTML = `<tr><td colspan="6" style="padding:0">${emptyState({
        iconName: 'graduation-cap',
        title: 'No students yet',
        text: 'Add your first student to start marking attendance and enrolling faces for automatic check-ins.',
        actions: `<button class="btn btn-primary btn-sm" type="button" data-add-inline>${icon('user-plus', 15)}Add your first student</button>`,
      })}</td></tr>`;
      tbody.querySelector('[data-add-inline]')?.addEventListener('click', addStudent);
    } else if (!items.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="padding:0">${emptyState({
        iconName: 'search',
        title: 'No students match your filters',
        text: q.trim() ? `Nothing matched “${q.trim()}”. Try a different name, ID or filter.` : 'Try a different filter to see more students.',
        compact: true,
        actions: `<button class="btn btn-secondary btn-sm" type="button" data-clear-inline>${icon('x', 15)}Clear filters</button>`,
      })}</td></tr>`;
      tbody.querySelector('[data-clear-inline]')?.addEventListener('click', clearFilters);
    } else {
      tbody.innerHTML = items
        .map((s) => {
          const st = entryStatus({ status: s.today_status, source: s.today_source });
          const rate = s.rate;
          const rcls = rate === null ? '' : rate >= data.target ? 'ok' : rate >= 50 ? 'warn' : 'bad';
          return `<tr data-fk="${s.fk}">
            <td>
              <a class="student-cell student-link" href="/students/${s.fk}">
                ${avatar(s.name, 'md')}
                <span class="student-text"><span class="student-name" style="display:block">${esc(s.name)}</span><span class="student-id" style="display:block">${esc(s.student_id)}</span></span>
              </a>
            </td>
            <td>${s.enrolled ? `<span class="face-tag ok">${icon('scan-face', 15)}${s.samples} sample${s.samples === 1 ? '' : 's'}</span>` : `<span class="face-tag none">${icon('alert-triangle', 14)}Not enrolled</span>`}</td>
            <td><div class="row" style="gap:6px;flex-wrap:wrap">${statusBadge(st, { dot: true })}${s.today_time ? `<span class="cell-muted" style="font-size:12px">${esc(fmtTime(s.today_time))}</span>` : ''}</div></td>
            <td>
              <div class="rate-cell" title="${rate === null ? 'No sessions in the last 30 days' : `${rate}% attendance · target ${data.target}%`}">
                <div class="progress ${rcls}"><i style="width:${rate === null ? 0 : Math.max(2, Math.min(100, rate))}%"></i></div>
                <b>${rate === null ? '—' : fmtRate(rate)}</b>
              </div>
              <div class="cell-muted" style="font-size:11.5px;margin-top:3px">${s.sessions ? `${s.attended}/${s.sessions} session${s.sessions === 1 ? '' : 's'} attended` : 'No sessions yet'}${s.low ? ' · <span style="color:var(--warning);font-weight:650">below target</span>' : ''}</div>
            </td>
            <td class="cell-num">${s.absent}<span class="cell-muted" style="font-weight:500"> / ${s.sessions}</span></td>
            <td class="col-actions">
              <div class="tbl-actions">
                <a class="icon-btn-soft" href="/students/${s.fk}" title="View profile" aria-label="View ${esc(s.name)}">${icon('user', 16)}</a>
                <button class="icon-btn-soft" type="button" data-menu="${s.fk}" aria-label="Actions for ${esc(s.name)}" aria-haspopup="menu">${icon('more-horizontal', 17)}</button>
              </div>
            </td>
          </tr>`;
        })
        .join('');
    }

    // footer + pagination
    const foot = $('#stuFoot');
    if (!c.all) {
      foot.innerHTML = `<span>No students on the roster</span><span>Target attendance ${fmtNum(data.target)}%</span>`;
    } else if (!items.length) {
      foot.innerHTML = `<span>No matches</span><span>Target attendance ${fmtNum(data.target)}%</span>`;
    } else {
      const from = (data.page - 1) * data.per_page + 1;
      const to = from + items.length - 1;
      foot.innerHTML = `<span>Showing <b style="color:var(--ink-2)">${from}–${to}</b> of ${data.total} student${data.total === 1 ? '' : 's'}${q.trim() ? ` matching “${esc(q.trim())}”` : ''}</span>
        <div class="pagination" role="navigation" aria-label="Pagination">${paginationHTML(data.page, data.pages)}</div>`;
      foot.querySelectorAll('[data-page]').forEach((b) => {
        b.addEventListener('click', () => {
          const p = +b.dataset.page;
          if (p >= 1 && p <= data.pages && p !== page) {
            page = p;
            load({ skeleton: true });
            root.querySelector('.page')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
          }
        });
      });
    }
  }

  function paginationHTML(cur, pages) {
    if (pages <= 1) return `<span class="cell-muted" style="font-size:12.5px">Page 1 of 1</span>`;
    const nums = [];
    const push = (n) => {
      if (!nums.includes(n) && n >= 1 && n <= pages) nums.push(n);
    };
    push(1);
    for (let i = cur - 1; i <= cur + 1; i++) push(i);
    push(pages);
    nums.sort((a, b) => a - b);
    let html = `<button class="page-btn" type="button" data-page="${cur - 1}" ${cur <= 1 ? 'disabled' : ''} aria-label="Previous page">${icon('chevron-left', 15)}</button>`;
    let prev = 0;
    nums.forEach((n) => {
      if (n - prev > 1) html += `<span class="page-ellipsis">…</span>`;
      html += `<button class="page-btn ${n === cur ? 'active' : ''}" type="button" data-page="${n}" ${n === cur ? 'aria-current="page"' : ''}>${n}</button>`;
      prev = n;
    });
    html += `<button class="page-btn" type="button" data-page="${cur + 1}" ${cur >= pages ? 'disabled' : ''} aria-label="Next page">${icon('chevron-right', 15)}</button>`;
    return html;
  }

  function clearFilters() {
    q = '';
    filter = 'all';
    page = 1;
    searchInput.value = '';
    load({ skeleton: true });
  }

  function addStudent() {
    openStudentForm({
      onSaved: () => {
        q = '';
        filter = 'all';
        page = 1;
        searchInput.value = '';
        load({ skeleton: true });
      },
    });
  }

  function editStudent(fk) {
    const s = data?.items.find((x) => x.fk === fk);
    if (!s) return;
    openStudentForm({
      student: s,
      onSaved: () => load(),
    });
  }

  async function deleteStudent(fk) {
    const s = data?.items.find((x) => x.fk === fk);
    if (!s) return;
    const ok = await confirmDialog({
      title: `Delete ${s.name}?`,
      message: `This permanently removes <strong>${esc(s.name)}</strong> (${esc(s.student_id)}) from the roster, along with <strong>${plural(s.samples, 'face sample')}</strong> and all of their attendance history. This cannot be undone.`,
      confirmLabel: 'Delete student',
      danger: true,
      iconName: 'trash',
    });
    if (!ok) return;
    try {
      const res = await del(`/students/${fk}`);
      toast(res.message || `${s.name} was removed.`, 'success');
      if (data.items.length === 1 && page > 1) page -= 1;
      load();
    } catch (err) {
      toast(errText(err, 'Could not delete the student.'), 'error');
    }
  }

  function openRowMenu(anchor, fk) {
    const s = data?.items.find((x) => x.fk === fk);
    if (!s) return;
    const items = [
      { label: 'View profile', icon: 'user', onClick: () => ctx.navigate(`/students/${fk}`) },
      { label: 'Edit details', icon: 'edit', onClick: () => editStudent(fk) },
      { label: s.enrolled ? 'Re-enroll face' : 'Enroll face', icon: 'scan-face', onClick: () => ctx.navigate(`/terminal?student=${fk}`) },
      { label: 'Open in register', icon: 'calendar-check', onClick: () => ctx.navigate('/attendance') },
    ];
    if (state.isAdmin) {
      items.push({ sep: true }, { label: 'Delete student', icon: 'trash', danger: true, onClick: () => deleteStudent(fk) });
    }
    popmenu(anchor, items, { align: 'end', width: 204 });
  }

  /* ------------------------------ events ------------------------------ */
  $('#stuAdd').addEventListener('click', addStudent);
  $('#stuExport').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setLoading(btn, true);
    try {
      const name = await download('/reports/export', { type: 'register' });
      toast(`Downloaded ${name}`, 'success');
    } catch (err) {
      toast(errText(err, 'Export failed.'), 'error');
    } finally {
      setLoading(btn, false);
    }
  });

  const debouncedSearch = debounce(() => {
    page = 1;
    load();
  }, 260);
  searchInput.addEventListener('input', () => {
    q = searchInput.value;
    debouncedSearch();
  });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      debouncedSearch.cancel();
      q = searchInput.value;
      page = 1;
      load({ skeleton: true });
    }
  });
  $('#stuSort').addEventListener('change', (e) => {
    sort = e.target.value;
    page = 1;
    load({ skeleton: true });
  });
  $('#stuPer').addEventListener('change', (e) => {
    perPage = parseInt(e.target.value, 10) || 10;
    page = 1;
    load({ skeleton: true });
  });

  root.addEventListener('click', (e) => {
    const chip = e.target.closest('#stuChips [data-filter]');
    if (chip) {
      filter = chip.dataset.filter;
      page = 1;
      load({ skeleton: true });
      return;
    }
    const menuBtn = e.target.closest('[data-menu]');
    if (menuBtn) {
      e.stopPropagation();
      openRowMenu(menuBtn, +menuBtn.dataset.menu);
      return;
    }
    if (e.target.closest('a')) return;
    const row = e.target.closest('#stuTbody tr[data-fk]');
    if (row) ctx.navigate(`/students/${row.dataset.fk}`);
  });

  ctx.onCleanup(() => debouncedSearch.cancel());

  load({ skeleton: true }).then(() => {
    if (ctx.query.new === '1' && !ctx.query.q) {
      const c = ctx.query;
      delete c.new;
      ctx.replaceQuery(c);
      addStudent();
    }
  });
}
