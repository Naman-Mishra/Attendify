/* Attendify · Calendar — month view of attendance with day drill-down */
import { get } from '../api.js';
import { icon } from '../icons.js';
import {
  esc,
  fmtDate,
  fmtDateLong,
  fmtRate,
  fmtNum,
  fmtTime,
  parseISO,
  toISO,
  todayISO,
  addDays,
  dowShort,
  statusBadge,
  entryStatus,
  errorState,
  skeletonCard,
  errText,
  emptyState,
} from '../ui.js';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DOWS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function rateClass(rate, target = 75) {
  if (rate === null || rate === undefined) return '';
  if (rate >= Math.max(90, target)) return 'good';
  if (rate >= target) return 'mid';
  return 'bad';
}

export default async function calendarPage(root, ctx) {
  const today = todayISO();
  let month = MONTH_RE.test(ctx.query.month || '') ? ctx.query.month : today.slice(0, 7);
  let data = null;
  let selected = ctx.query.date && /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.date) ? ctx.query.date : null;
  let dayDetail = null;
  let dayLoading = false;
  let disposed = false;
  let seq = 0;
  let daySeq = 0;

  ctx.onCleanup(() => {
    disposed = true;
  });

  root.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div class="page-head-left">
          <h1 class="page-title">${icon('calendar-days', 24)}Calendar</h1>
          <p class="page-sub">Month-by-month attendance at a glance. Select any day to see who was present, late, on leave or absent.</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/attendance?date=${selected || today}">${icon('calendar-check', 16)}Open register</a>
        </div>
      </div>
      <div class="cal-layout">
        <section class="card" id="calCard">
          <div class="cal-head">
            <div class="cal-month">
              <h2 id="calTitle">—</h2>
              <span id="calSub"></span>
            </div>
            <div class="row" style="gap:6px">
              <button class="btn btn-secondary btn-icon btn-sm" type="button" id="calPrev" aria-label="Previous month" title="Previous month">${icon('chevron-left', 17)}</button>
              <button class="btn btn-secondary btn-sm" type="button" id="calToday">Today</button>
              <button class="btn btn-secondary btn-icon btn-sm" type="button" id="calNext" aria-label="Next month" title="Next month">${icon('chevron-right', 17)}</button>
            </div>
          </div>
          <div class="cal-grid" id="calGrid">${Array.from({ length: 7 }, () => `<div class="cal-dow"></div>`).join('')}</div>
          <div class="cal-legend">
            <span><i style="background:var(--st-present)"></i>Present</span>
            <span><i style="background:var(--st-late)"></i>Late</span>
            <span><i style="background:var(--st-leave)"></i>On leave</span>
            <span><i style="background:var(--st-absent)"></i>Absent</span>
            <span style="margin-left:auto">${icon('info', 13)} Dashed cells are non-working days</span>
          </div>
        </section>
        <div class="stack" id="calSide">
          ${skeletonCard(240)}${skeletonCard(280)}
        </div>
      </div>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const grid = $('#calGrid');
  const side = $('#calSide');

  function syncQuery() {
    ctx.replaceQuery({
      month: month !== today.slice(0, 7) ? month : '',
      date: selected && selected !== today ? selected : '',
    });
  }

  function pickDefaultDay() {
    if (!data) return;
    const inMonth = (d) => d.startsWith(month);
    if (selected && !inMonth(selected)) selected = null;
    if (!selected) {
      if (inMonth(today)) selected = today;
      else {
        const lastSession = [...data.days].reverse().find((d) => d.session);
        selected = lastSession ? lastSession.date : data.days[0]?.date || null;
      }
    }
  }

  async function loadMonth({ keepDay = false } = {}) {
    const mySeq = ++seq;
    $('#calTitle').textContent = 'Loading…';
    try {
      const res = await get('/attendance/calendar', { month });
      if (disposed || !ctx.isCurrent() || mySeq !== seq) return;
      data = res.calendar;
      if (!keepDay) selected = null;
      pickDefaultDay();
      syncQuery();
      paintMonth();
      loadDay();
    } catch (err) {
      if (disposed || mySeq !== seq) return;
      grid.innerHTML = `<div style="grid-column:1/-1">${errorState(errText(err, 'Could not load the calendar.'), { retry: true })}</div>`;
      grid.querySelector('[data-retry]')?.addEventListener('click', () => loadMonth());
    }
  }

  async function loadDay() {
    if (!selected) return;
    const date = selected;
    const mySeq = ++daySeq;
    dayLoading = true;
    dayDetail = null;
    paintSide();
    try {
      const res = await get('/attendance/day', { date });
      if (disposed || mySeq !== daySeq || selected !== date) return;
      dayDetail = res.day;
      dayLoading = false;
      paintSide();
    } catch (err) {
      if (disposed || mySeq !== daySeq) return;
      dayLoading = false;
      dayDetail = { error: errText(err, 'Could not load this day.') };
      paintSide();
    }
  }

  function paintMonth() {
    const d = data;
    const target = 75;
    $('#calTitle').textContent = new Date(+month.slice(0, 4), +month.slice(5, 7) - 1, 1).toLocaleString('en', { month: 'long', year: 'numeric' });
    const s = d.summary;
    $('#calSub').textContent = `${s.sessions} session${s.sessions === 1 ? '' : 's'} · ${s.working_days} working day${s.working_days === 1 ? '' : 's'} elapsed`;
    $('#calNext').disabled = month >= today.slice(0, 7);

    // Leading / trailing placeholders
    const first = parseISO(`${month}-01`);
    const firstDow = first ? first.getDay() : 0;
    const daysInMonth = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
    const trailing = (7 - ((firstDow + daysInMonth) % 7)) % 7;
    const prevMonth = shiftMonth(month, -1);
    const nextMonth = shiftMonth(month, 1);
    const prevDays = new Date(+prevMonth.slice(0, 4), +prevMonth.slice(5, 7), 0).getDate();

    let html = DOWS.map((x, i) => {
      const working = d.work_days.includes(i);
      return `<div class="cal-dow" title="${working ? 'Working day' : 'Non-working day'}">${x}</div>`;
    }).join('');

    for (let i = 0; i < firstDow; i++) {
      const num = prevDays - firstDow + i + 1;
      html += `<div class="cal-cell out" aria-hidden="true"><div class="cal-num"><span>${num}</span></div></div>`;
    }

    d.days.forEach((day) => {
      const isToday = day.date === today;
      const isSel = day.date === selected;
      const isFuture = day.future;
      const classes = ['cal-cell'];
      if (isToday) classes.push('today');
      if (isSel) classes.push('selected');
      if (isFuture) classes.push('future');
      if (!day.working) classes.push('nonwork');
      const cls = rateClass(day.rate, target);
      let rateHTML = '';
      if (isFuture) {
        rateHTML = `<div class="cal-rate">—</div>`;
      } else if (day.session) {
        rateHTML = `<div class="cal-rate ${cls}">${Number(day.rate || 0).toFixed(0)}%</div>`;
      } else if (!day.working) {
        rateHTML = `<div class="cal-rate">Off</div>`;
      } else {
        rateHTML = `<div class="cal-rate">No session</div>`;
      }
      let mini = '';
      if (day.session && day.total > 0) {
        const pct = (n) => `${(n / day.total) * 100}%`;
        mini = `<div class="cal-mini" aria-hidden="true">
          ${day.present ? `<i class="m-present" style="width:${pct(day.present)}"></i>` : ''}
          ${day.late ? `<i class="m-late" style="width:${pct(day.late)}"></i>` : ''}
          ${day.leave ? `<i class="m-leave" style="width:${pct(day.leave)}"></i>` : ''}
          ${day.absent ? `<i class="m-absent" style="width:${pct(day.absent)}"></i>` : ''}
        </div>`;
      } else {
        mini = `<div class="cal-mini" style="background:transparent"></div>`;
      }
      html += `<button class="${classes.join(' ')}" type="button" data-date="${day.date}" ${isFuture ? 'aria-disabled="true"' : ''} title="${esc(fmtDate(day.date, { weekday: true, year: true }))}${day.session ? ` · ${fmtRate(day.rate)} attendance` : isFuture ? ' · upcoming' : ''}">
        <div class="cal-num"><span>${day.day}</span>${isToday ? '<span class="tdot">Today</span>' : ''}</div>
        ${rateHTML}
        ${mini}
      </button>`;
    });

    for (let i = 1; i <= trailing; i++) {
      html += `<div class="cal-cell out" aria-hidden="true"><div class="cal-num"><span>${i}</span></div></div>`;
    }
    grid.innerHTML = html;

    grid.querySelectorAll('button.cal-cell').forEach((cell) => {
      cell.addEventListener('click', () => {
        const date = cell.dataset.date;
        if (!date || date === selected) return;
        selected = date;
        syncQuery();
        paintMonth();
        loadDay();
      });
    });
  }

  function paintSide() {
    if (!data) return;
    const d = data;
    const s = d.summary;
    const selDay = d.days.find((x) => x.date === selected);
    const selLabel = selected ? fmtDateLong(selected) : 'Select a day';

    let dayBody = '';
    if (!selected) {
      dayBody = emptyState({ iconName: 'calendar', title: 'Pick a day', text: 'Choose a day in the calendar to see its attendance details.', compact: true });
    } else if (selDay && selDay.future) {
      dayBody = emptyState({ iconName: 'calendar', title: 'This day is in the future', text: 'Attendance can be recorded on the day itself or for past dates.', compact: true });
    } else if (dayLoading) {
      dayBody = `<div style="padding:6px 20px 18px"><div class="sk sk-text" style="width:70%"></div><div class="sk sk-text" style="width:50%"></div><div class="sk sk-text" style="width:82%"></div><div class="sk sk-text" style="width:60%"></div></div>`;
    } else if (dayDetail && dayDetail.error) {
      dayBody = `<div style="padding:0 16px 16px">${errorState(dayDetail.error, { retry: true })}</div>`;
      setTimeout(() => side.querySelector('[data-retry]')?.addEventListener('click', () => loadDay()), 0);
    } else if (dayDetail) {
      const sum = dayDetail.summary;
      const entries = dayDetail.entries || [];
      const groups = { present: [], late: [], leave: [], absent: [], unmarked: [] };
      entries.forEach((e) => {
        const st = entryStatus(e);
        if (groups[st]) groups[st].push(e);
      });
      const order = [
        { key: 'present', label: 'Present' },
        { key: 'late', label: 'Late' },
        { key: 'leave', label: 'On leave' },
        { key: 'absent', label: 'Absent' },
        { key: 'unmarked', label: 'Not marked' },
      ];
      const list = order.flatMap((g) => groups[g.key].map((e) => ({ e, st: g.key })));
      dayBody = `
        <div class="cal-side-stats" style="grid-template-columns:repeat(4,minmax(0,1fr));padding-bottom:10px">
          <div class="cal-stat"><b style="color:var(--st-present)">${sum.present}</b><span>Present</span></div>
          <div class="cal-stat"><b style="color:var(--st-late)">${sum.late}</b><span>Late</span></div>
          <div class="cal-stat"><b style="color:var(--st-leave)">${sum.leave}</b><span>Leave</span></div>
          <div class="cal-stat"><b style="color:var(--st-absent)">${sum.absent}</b><span>Absent</span></div>
        </div>
        <div class="row-between" style="padding:0 20px 10px;gap:10px">
          <span class="cell-muted" style="font-size:12px">${sum.marked} of ${sum.total} marked · rate <b style="color:var(--ink)">${fmtRate(sum.rate)}</b></span>
          <a class="card-link" href="/attendance?date=${selected}">Mark / edit ${icon('arrow-right', 13)}</a>
        </div>
        ${list.length
          ? `<div class="cal-day-list">
              ${list
                .map(
                  ({ e, st }) => `<a class="cal-day-row" href="/attendance?date=${selected}">
                    <b>${esc(e.name)}</b>
                    ${statusBadge(st, { dot: false })}
                    <span style="flex:none;width:66px;text-align:right">${e.time ? esc(fmtTime(e.time)) : '—'}</span>
                  </a>`
                )
                .join('')}
            </div>`
          : `<div class="hint" style="padding:0 20px 16px">No students were on the roster on this date.</div>`}`;
    }

    side.innerHTML = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">${esc(selLabel)}</h2>
            <p class="card-sub">${selected === today ? 'Today · live attendance' : selected ? `Attendance for ${esc(fmtDate(selected, { weekday: false, year: true }))}` : 'Day details'}</p>
          </div>
          ${selected && selected !== today ? `<a class="card-link" href="/attendance?date=${selected}">Register ${icon('arrow-right', 13)}</a>` : ''}
        </div>
        ${dayBody}
      </section>
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Month summary</h2>
            <p class="card-sub">${esc(fmtDate(d.days[0]?.date || today, { weekday: false, year: true }))} – ${esc(fmtDate(d.days[d.days.length - 1]?.date || today, { weekday: false, year: true }))}</p>
          </div>
          <a class="card-link" href="/reports?start=${month}-01&end=${month === today.slice(0, 7) ? today : `${month}-${String(new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate()).padStart(2, '0')}`}">Report ${icon('arrow-right', 13)}</a>
        </div>
        <div class="cal-side-stats">
          <div class="cal-stat"><b>${fmtRate(s.rate)}</b><span>Attendance rate</span></div>
          <div class="cal-stat"><b>${s.sessions}</b><span>Sessions held</span></div>
          <div class="cal-stat"><b>${fmtNum(s.checkins)}</b><span>Check-ins (present + late)</span></div>
          <div class="cal-stat"><b>${s.late}</b><span>Late arrivals</span></div>
          <div class="cal-stat"><b>${s.leave}</b><span>Days on leave</span></div>
          <div class="cal-stat"><b>${s.best_day ? fmtRate(s.best_day.rate) : '—'}</b><span>${s.best_day ? `Best day · ${esc(fmtDate(s.best_day.date, { weekday: false, year: false }))}` : 'Best day'}</span></div>
        </div>
        <div class="hint" style="padding:0 20px 18px">${icon('info', 13)} Working days are configured in Settings${d.work_days.length ? ` (${d.work_days.map((i) => DOWS[i]).join(', ')})` : ''}. Sessions are days with at least one attendance record.</div>
      </section>`;
  }

  $('#calPrev').addEventListener('click', () => {
    month = data?.prev_month || shiftMonth(month, -1);
    loadMonth();
  });
  $('#calNext').addEventListener('click', () => {
    if (month >= today.slice(0, 7)) return;
    month = data?.next_month || shiftMonth(month, 1);
    if (month > today.slice(0, 7)) month = today.slice(0, 7);
    loadMonth();
  });
  $('#calToday').addEventListener('click', () => {
    month = today.slice(0, 7);
    selected = today;
    loadMonth({ keepDay: true });
  });

  loadMonth();
}
