/* Attendify · Student profile — attendance health, today's status, history */
import { get, post, del } from '../api.js';
import { icon } from '../icons.js';
import { state } from '../state.js';
import {
  esc,
  fmtDate,
  fmtDateLong,
  fmtTime,
  fmtRate,
  fmtNum,
  fmtMonth,
  relTime,
  todayISO,
  statusBadge,
  entryStatus,
  statusMeta,
  sourceTag,
  avatar,
  toast,
  confirmDialog,
  emptyState,
  errorState,
  skeletonCard,
  errText,
  setLoading,
} from '../ui.js';
import { areaChart } from '../charts.js';
import { openStudentForm } from './students.js';

const STATUSES = [
  { key: 'present', label: 'Present', icon: 'check-circle' },
  { key: 'late', label: 'Late', icon: 'clock' },
  { key: 'leave', label: 'On leave', icon: 'ticket' },
  { key: 'absent', label: 'Absent', icon: 'x-circle' },
];

function statsBlock(st) {
  if (!st) return '';
  const rate = st.rate;
  const cls = rate === null ? '' : rate >= 90 ? 'ok' : rate >= 75 ? 'warn' : 'bad';
  return { ...st, rateCls: cls };
}

export default async function studentPage(root, ctx) {
  const fk = parseInt(ctx.params.fk, 10);
  let student = null;
  let busy = false;
  let disposed = false;
  ctx.onCleanup(() => {
    disposed = true;
  });

  root.innerHTML = `
    <div class="page" id="studentPage">
      <a class="back-link" href="/students">${icon('arrow-left', 15)}All students</a>
      <div id="stuProfileBody">
        ${skeletonCard(180)}
        <div class="stats-grid cols-4" style="margin-top:16px">${skeletonCard(120)}${skeletonCard(120)}${skeletonCard(120)}${skeletonCard(120)}</div>
        ${skeletonCard(300)}
      </div>
    </div>`;

  const body = root.querySelector('#stuProfileBody');

  async function load({ initial = true } = {}) {
    try {
      const res = await get(`/students/${fk}`);
      if (disposed || !ctx.isCurrent()) return;
      student = res.student;
      ctx.setTitle(student.name, `Student profile · ${student.student_id}`);
      render();
      if (!initial) {
        /* keep scroll position on refresh */
      }
    } catch (err) {
      if (disposed) return;
      if (initial) {
        if (err.status === 404) {
          body.innerHTML = `<div class="card" style="padding:10px">${emptyState({
            iconName: 'user-x',
            title: 'Student not found',
            text: 'This student may have been removed from the roster.',
            actions: `<a class="btn btn-primary btn-sm" href="/students">${icon('users', 15)}Back to students</a>`,
          })}</div>`;
          ctx.setTitle('Student not found', 'Students');
        } else {
          body.innerHTML = errorState(errText(err, 'Could not load this student.'), { retry: true });
          body.querySelector('[data-retry]')?.addEventListener('click', () => load({ initial: true }));
        }
      } else {
        toast(errText(err, 'Could not refresh this student.'), 'error');
      }
    }
  }

  async function mark(status) {
    if (busy || !student) return;
    const today = todayISO();
    const entry = student.today_entry;
    const cur = entry ? entryStatus(entry) : 'unmarked';
    if (cur === status) {
      toast(`${student.name.split(' ')[0]} is already marked ${status === 'leave' ? 'on leave' : status}.`, 'info', { duration: 1800 });
      return;
    }
    busy = true;
    root.querySelectorAll('[data-mark-status]').forEach((b) => (b.disabled = true));
    try {
      const payload = { student_fk: fk, date: today, status };
      if (entry && entry.note) payload.note = entry.note;
      await post('/attendance/mark', payload);
      if (disposed) return;
      toast(status === 'reset' ? `Cleared today’s attendance for ${student.name}.` : `${student.name.split(' ')[0]} marked as ${status === 'leave' ? 'on leave' : status}.`, status === 'reset' ? 'info' : 'success', { duration: 2200 });
      await load({ initial: false });
    } catch (err) {
      toast(errText(err, 'Could not update attendance.'), 'error');
      root.querySelectorAll('[data-mark-status]').forEach((b) => (b.disabled = false));
    } finally {
      busy = false;
    }
  }

  async function removeStudent() {
    if (!student) return;
    const s = student;
    const ok = await confirmDialog({
      title: `Delete ${s.name}?`,
      message: `This permanently removes <strong>${esc(s.name)}</strong> (${esc(s.student_id)}) from the roster, along with <strong>${s.samples} face sample${s.samples === 1 ? '' : 's'}</strong> and all of their attendance history. This cannot be undone.`,
      confirmLabel: 'Delete student',
      danger: true,
      iconName: 'trash',
    });
    if (!ok) return;
    try {
      const res = await del(`/students/${fk}`);
      toast(res.message || `${s.name} was removed.`, 'success');
      ctx.navigate('/students');
    } catch (err) {
      toast(errText(err, 'Could not delete the student.'), 'error');
    }
  }

  function render() {
    const s = student;
    const a = s.stats_all || {};
    const m = s.stats_30 || {};
    const e = s.today_entry;
    const st = entryStatus(e);
    const meta = statusMeta(st);
    const today = s.today;
    const streak = s.streak || 0;
    const enrolled = s.enrolled;

    const rateCls = (r) => (r === null || r === undefined ? '' : r >= s.target ? 'ok' : r >= 50 ? 'warn' : 'bad');

    body.innerHTML = `
      <section class="card profile-hero">
        <div class="profile-hero-main">
          ${avatar(s.name, 'xl')}
          <div class="profile-info">
            <div class="profile-name-row">
              <h1>${esc(s.name)}</h1>
              ${streak > 0 ? `<span class="streak-pill" title="Consecutive attended sessions">${icon('zap', 13)}${streak}-session streak</span>` : ''}
              ${!enrolled ? `<span class="badge warning">${icon('alert-triangle', 13)}No face samples</span>` : ''}
            </div>
            <div class="profile-meta">
              <span class="mono">${esc(s.student_id)}</span>
              <span class="sep">·</span>
              <span>Added ${esc(fmtDate(s.created.slice(0, 10), { weekday: false, year: true }))}</span>
              <span class="sep">·</span>
              <span>${enrolled ? `${icon('scan-face', 14)} ${s.samples} face sample${s.samples === 1 ? '' : 's'}` : 'Face not enrolled'}</span>
              ${s.last_event ? `<span class="sep">·</span><span>Last activity ${esc(relTime(s.last_event.updated_at || `${s.last_event.date}T${s.last_event.time || '00:00:00'}`))}</span>` : ''}
            </div>
          </div>
          <div class="profile-actions">
            <button class="btn btn-secondary btn-sm" type="button" id="profEdit">${icon('edit', 15)}Edit details</button>
            <a class="btn btn-secondary btn-sm" href="/terminal?student=${fk}">${icon('scan-face', 15)}${enrolled ? 'Re-enroll face' : 'Enroll face'}</a>
            ${state.isAdmin ? `<button class="btn btn-danger-soft btn-sm btn-icon" type="button" id="profDelete" aria-label="Delete student" title="Delete student">${icon('trash', 16)}</button>` : ''}
          </div>
        </div>
      </section>

      <div class="stats-grid cols-4" style="margin-top:16px">
        <div class="card stat-card static" data-tone="rate">
          <div class="stat-top"><span class="stat-icon">${icon('trending-up', 18)}</span>${m.rate !== null && m.rate !== undefined ? `<span class="stat-delta ${m.rate >= s.target ? 'good' : 'bad'}">${icon(m.rate >= s.target ? 'check' : 'alert-triangle', 12)}${m.rate >= s.target ? 'On target' : 'Below target'}</span>` : ''}</div>
          <div class="stat-value">${a.rate === null || a.rate === undefined ? '—' : Number(a.rate).toFixed(1)}<span class="stat-unit">%</span></div>
          <div class="stat-label">Attendance · all time</div>
          <div class="stat-foot"><span>${a.attended || 0} of ${a.sessions || 0} session${(a.sessions || 0) === 1 ? '' : 's'} attended</span><span class="sep">·</span><span class="hide-xs">target ${fmtNum(s.target)}%</span></div>
        </div>
        <div class="card stat-card static" data-tone="present">
          <div class="stat-top"><span class="stat-icon">${icon('check-circle', 18)}</span></div>
          <div class="stat-value">${a.present || 0}</div>
          <div class="stat-label">Present · all time</div>
          <div class="stat-foot"><span>${a.late || 0} late</span><span class="sep">·</span><span>${a.leave || 0} on leave</span></div>
        </div>
        <div class="card stat-card static" data-tone="absent">
          <div class="stat-top"><span class="stat-icon">${icon('x-circle', 18)}</span></div>
          <div class="stat-value">${a.absent || 0}</div>
          <div class="stat-label">Absent · all time</div>
          <div class="stat-foot"><span>${a.sessions || 0} session${(a.sessions || 0) === 1 ? '' : 's'} recorded</span></div>
        </div>
        <div class="card stat-card static" data-tone="late">
          <div class="stat-top"><span class="stat-icon">${icon('calendar', 18)}</span></div>
          <div class="stat-value">${m.rate === null || m.rate === undefined ? '—' : Number(m.rate).toFixed(1)}<span class="stat-unit">%</span></div>
          <div class="stat-label">Last 30 days</div>
          <div class="stat-foot"><span>${m.present || 0} present</span><span class="sep">·</span><span>${m.late || 0} late</span><span class="sep">·</span><span>${m.absent || 0} absent</span></div>
        </div>
      </div>

      <div class="dash-grid" style="margin-top:16px">
        <div class="stack">
          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">Monthly attendance trend</h2>
                <p class="card-sub">Attendance rate over the last 6 months</p>
              </div>
            </div>
            <div class="trend-body" style="padding:8px 14px 16px 6px"><div class="chart" id="profTrend" style="height:240px"></div></div>
          </section>

          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">Attendance history</h2>
                <p class="card-sub">${s.recent.length ? `${s.recent.length} most recent record${s.recent.length === 1 ? '' : 's'}` : 'No records yet'}</p>
              </div>
              <a class="card-link" href="/attendance?date=${today}">Open register ${icon('arrow-right', 13)}</a>
            </div>
            ${s.recent.length
              ? `<div class="table-wrap">
                  <table class="tbl history-tbl">
                    <thead><tr><th>Date</th><th>Status</th><th>Check-in</th><th>Source</th><th>Note</th></tr></thead>
                    <tbody>
                      ${s.recent
                        .slice(0, 20)
                        .map((r) => {
                          const rst = entryStatus(r);
                          return `<tr>
                            <td><a class="link" href="/attendance?date=${r.date}">${esc(fmtDate(r.date, { weekday: true, year: false }))}</a></td>
                            <td>${statusBadge(rst, { dot: true })}${r.auto_late ? ' <span class="auto-tag">AUTO</span>' : ''}</td>
                            <td class="cell-num">${r.time ? esc(fmtTime(r.time)) : '<span class="faint">—</span>'}</td>
                            <td>${sourceTag(r.source)}${r.marked_by_name ? `<span class="cell-muted" style="font-size:11px;margin-left:4px">${esc(r.marked_by_name)}</span>` : ''}</td>
                            <td class="cell-muted" style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.note || '')}">${r.note ? esc(r.note) : '<span class="faint">—</span>'}</td>
                          </tr>`;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>`
              : emptyState({
                  iconName: 'history',
                  title: 'No attendance history yet',
                  text: 'Once this student is marked in the register or recognised by the face terminal, their record will appear here.',
                  compact: true,
                  actions: `<a class="btn btn-primary btn-sm" href="/attendance">${icon('calendar-check', 15)}Open register</a>`,
                })}
          </section>
        </div>

        <div class="stack">
          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">Today’s attendance</h2>
                <p class="card-sub">${esc(fmtDateLong(today))}</p>
              </div>
              <span class="badge neutral">${esc(fmtTime(s.late_after))} late cutoff</span>
            </div>
            <div class="card-body today-panel">
              <div class="today-status-row">
                ${statusBadge(st, { lg: true, dot: true })}
                ${e && e.auto_late ? '<span class="auto-tag">AUTO LATE</span>' : ''}
                <span class="today-time" style="margin-left:auto">${e && e.time ? esc(fmtTime(e.time)) : '—'}</span>
              </div>
              <div class="hint">
                ${
                  st === 'unmarked'
                    ? 'Not marked yet today. Use the buttons below to record attendance.'
                    : e.source === 'face'
                    ? `Checked in automatically by face recognition${e.time ? ' at ' + esc(fmtTime(e.time)) : ''}.`
                    : e.marked_by_name
                    ? `Marked manually by ${esc(e.marked_by_name)}${e.updated_at ? ' · ' + esc(relTime(e.updated_at)) : ''}.`
                    : 'Marked manually.'
                }
                ${e && e.note ? `<div style="margin-top:6px;color:var(--ink-2)"><b>Note:</b> ${esc(e.note)}</div>` : ''}
              </div>
              <div class="mark-grid" role="group" aria-label="Mark today's attendance">
                ${STATUSES.map(
                  (x) => `<button class="mark-btn ${st === x.key ? 'active' : ''}" type="button" data-mark-status="${x.key}" data-status="${x.key}">${icon(x.icon, 17)}<span>${x.label}</span></button>`
                ).join('')}
              </div>
              ${st !== 'unmarked' ? `<button class="btn btn-ghost btn-sm" type="button" data-mark-status="reset" style="align-self:flex-start">${icon('undo', 14)}Reset today’s mark</button>` : ''}
              <div class="hint">${icon('info', 12)} Present and late record the current time. Leave and absent remove any face check-in. Notes can be added from the <a class="link" href="/attendance?date=${today}">daily register</a>.</div>
            </div>
          </section>

          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">Face enrollment</h2>
                <p class="card-sub">Used by the face terminal for automatic check-ins</p>
              </div>
            </div>
            <div class="card-body" style="gap:12px">
              <div class="row-between">
                <div class="row" style="gap:10px">
                  <span class="stat-icon" style="--tone:${enrolled ? 'var(--success)' : 'var(--warning)'};--tone-bg:${enrolled ? 'var(--success-bg)' : 'var(--warning-bg)'}">${icon('scan-face', 18)}</span>
                  <div>
                    <b style="display:block;font-size:13.5px">${enrolled ? `${s.samples} face sample${s.samples === 1 ? '' : 's'} stored` : 'No face samples stored'}</b>
                    <span class="cell-muted" style="font-size:12px">${enrolled ? 'Ready for live recognition' : 'Enroll to enable face check-ins'}</span>
                  </div>
                </div>
                <span class="face-tag ${enrolled ? 'ok' : 'none'}">${icon(enrolled ? 'check-circle' : 'alert-triangle', 15)}${enrolled ? 'Enrolled' : 'Not enrolled'}</span>
              </div>
              <a class="btn ${enrolled ? 'btn-secondary' : 'btn-primary'} btn-sm" href="/terminal?student=${fk}" style="justify-content:center">${icon('scan-face', 15)}${enrolled ? 'Re-enroll face samples' : 'Enroll face samples'}</a>
              <div class="hint">Enrollment opens the face terminal, which launches your existing <code class="mono">enroll.py</code> script with a live camera preview. Samples are stored in the same database as the CLI.</div>
            </div>
          </section>
        </div>
      </div>`;

    // Trend chart
    const pts = (s.trend || []).map((t) => ({
      label: fmtMonth(t.key, { long: false }).replace(/ \d{4}$/, ''),
      value: t.rate,
      raw: t,
    }));
    areaChart(body.querySelector('#profTrend'), {
      points: pts,
      height: 240,
      yMax: 100,
      ticks: [0, 25, 50, 75, 100],
      target: s.target,
      color: 'var(--primary)',
      formatTick: (v) => `${v}%`,
      ariaLabel: `${s.name} monthly attendance trend`,
      emptyTitle: 'No trend yet',
      emptyText: 'Monthly attendance will appear once sessions are recorded.',
      tip: (p) => {
        const raw = p.raw;
        if (!raw.sessions) return `<div class="tt">${esc(fmtMonth(raw.key))}</div><div class="tr"><span>No sessions recorded</span></div>`;
        const row = (color, label, val) => `<div class="tr"><i style="background:${color}"></i>${label}<b>${val}</b></div>`;
        return `<div class="tt">${esc(fmtMonth(raw.key))}</div>
          ${row('var(--st-present)', 'Present', raw.present)}
          ${row('var(--st-late)', 'Late', raw.late)}
          ${row('var(--st-leave)', 'On leave', raw.leave)}
          ${row('var(--st-absent)', 'Absent', raw.absent)}
          <div class="tr" style="margin-top:4px;padding-top:4px;border-top:1px solid rgba(128,128,128,.28)"><span>Attendance</span><b>${raw.rate === null || raw.rate === undefined ? '—' : raw.rate + '%'}</b></div>`;
      },
    });

    // Events
    body.querySelector('#profEdit')?.addEventListener('click', () => {
      openStudentForm({
        student: { fk: s.fk, name: s.name, student_id: s.student_id },
        onSaved: () => load({ initial: false }),
      });
    });
    body.querySelector('#profDelete')?.addEventListener('click', removeStudent);
    body.querySelectorAll('[data-mark-status]').forEach((btn) => {
      btn.addEventListener('click', () => mark(btn.dataset.markStatus));
    });
  }

  load({ initial: true });
}
