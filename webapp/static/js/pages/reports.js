/* Attendify · Reports & analytics — range analysis, charts, ranking, exports */
import { get, download } from '../api.js';
import { icon } from '../icons.js';
import {
  esc,
  fmtDate,
  fmtDateLong,
  fmtRate,
  fmtNum,
  fmtDelta,
  todayISO,
  addDays,
  parseISO,
  toISO,
  parseDT,
  errorState,
  skeletonCard,
  errText,
  emptyState,
  setLoading,
  toast,
} from '../ui.js';
import { areaChart, barChart, heatmapChart, SERIES, chartEmptyHTML } from '../charts.js';

const PRESETS = [
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: '90d', label: '90 days' },
  { key: 'month', label: 'This month' },
  { key: 'last', label: 'Last month' },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;

function diffDays(a, b) {
  return Math.round((parseISO(b) - parseISO(a)) / 86400000);
}

function presetRange(key, today) {
  if (key === '7d') return { start: addDays(today, -6), end: today };
  if (key === '90d') return { start: addDays(today, -89), end: today };
  if (key === 'month') return { start: `${today.slice(0, 7)}-01`, end: today };
  if (key === 'last') {
    const firstThis = parseISO(`${today.slice(0, 7)}-01`);
    const endPrev = addDays(toISO(firstThis), -1);
    return { start: `${endPrev.slice(0, 7)}-01`, end: endPrev };
  }
  return { start: addDays(today, -29), end: today };
}

function detectPreset(start, end, today) {
  for (const p of PRESETS) {
    const r = presetRange(p.key, today);
    if (r.start === start && r.end === end) return p.key;
  }
  return 'custom';
}

function rangeLabel(start, end) {
  const s = parseISO(start);
  const e = parseISO(end);
  if (!s || !e) return '';
  const sameYear = s.getFullYear() === e.getFullYear();
  const sm = s.toLocaleString('en', { month: 'short' });
  const em = e.toLocaleString('en', { month: 'short' });
  return `${s.getDate()} ${sm}${sameYear ? '' : ' ' + s.getFullYear()} – ${e.getDate()} ${em} ${e.getFullYear()}`;
}

function shortDay(key) {
  const d = parseISO(key);
  if (!d) return key;
  return `${d.getDate()} ${d.toLocaleString('en', { month: 'short' })}`;
}

export default async function reportsPage(root, ctx) {
  const today = todayISO();
  let { start, end } = { start: ctx.query.start, end: ctx.query.end };
  const validRange = (s, e) => DATE_RE.test(s || '') && DATE_RE.test(e || '') && s <= e && diffDays(s, e) <= MAX_DAYS && e <= today;
  if (!validRange(start, end)) {
    if (validRange(end, start) && start <= today) {
      // reversed dates — swap them
      [start, end] = [end, start];
    } else {
      const r = presetRange('30d', today);
      start = r.start;
      end = r.end;
    }
  }
  let preset = detectPreset(start, end, today);
  let data = null;
  let rankMode = 'top';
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
          <h1 class="page-title">${icon('bar-chart', 24)}Reports &amp; analytics</h1>
          <p class="page-sub">Attendance performance across any date range — trends, daily mix, student ranking and downloadable reports.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary btn-icon" type="button" id="repRefresh" aria-label="Refresh report" title="Refresh report">${icon('refresh', 17)}</button>
        </div>
      </div>

      <section class="card" style="padding:14px 16px;margin-bottom:16px">
        <div class="report-range">
          <div class="range-presets" id="repPresets" role="group" aria-label="Quick date ranges">
            ${PRESETS.map((p) => `<button class="range-preset" type="button" data-preset="${p.key}">${esc(p.label)}</button>`).join('')}
          </div>
          <div class="report-dates">
            <input class="input" type="date" id="repStart" value="${start}" max="${today}" aria-label="Start date">
            <span>to</span>
            <input class="input" type="date" id="repEnd" value="${end}" max="${today}" aria-label="End date">
            <button class="btn btn-primary btn-sm" type="button" id="repApply">${icon('check', 14)}Apply</button>
          </div>
          <span class="cell-muted" id="repRangeLabel" style="font-size:12px;margin-left:auto"></span>
        </div>
      </section>

      <div id="repBody">
        <div class="kpi-row">${skeletonCard(118)}${skeletonCard(118)}${skeletonCard(118)}${skeletonCard(118)}</div>
        <div style="margin-top:16px">${skeletonCard(360)}</div>
      </div>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const body = $('#repBody');
  const startI = $('#repStart');
  const endI = $('#repEnd');
  const applyBtn = $('#repApply');

  function syncQuery() {
    ctx.replaceQuery({ start, end });
  }

  function paintPresets() {
    root.querySelectorAll('#repPresets [data-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === preset);
      b.setAttribute('aria-pressed', String(b.dataset.preset === preset));
    });
  }

  function validate(s, e) {
    if (!DATE_RE.test(s) || !DATE_RE.test(e)) return 'Choose both a start and an end date.';
    if (s > e) return 'The start date must be on or before the end date.';
    if (e > today) return 'The end date cannot be in the future.';
    if (diffDays(s, e) > MAX_DAYS) return 'Select a range of up to 366 days.';
    return null;
  }

  async function load({ initial = false } = {}) {
    if (ac) ac.abort();
    ac = new AbortController();
    const mySeq = ++seq;
    if (!initial) {
      body.style.opacity = '0.55';
      body.style.pointerEvents = 'none';
    }
    try {
      const res = await get('/analytics', { start, end }, { signal: ac.signal });
      if (disposed || !ctx.isCurrent() || mySeq !== seq) return;
      data = res.analytics;
      syncQuery();
      paintPresets();
      paint();
      if (!initial) toast(`Report updated · ${rangeLabel(start, end)}`, 'success', { duration: 1900 });
    } catch (err) {
      if (err.name === 'AbortError' || disposed || mySeq !== seq) return;
      if (!data) {
        body.innerHTML = errorState(errText(err, 'Could not load analytics.'), { retry: true });
        body.querySelector('[data-retry]')?.addEventListener('click', () => load());
      } else {
        toast(errText(err, 'Could not update the report.'), 'error');
      }
    } finally {
      if (mySeq === seq) {
        body.style.opacity = '';
        body.style.pointerEvents = '';
        applyBtn.classList.remove('is-loading');
        applyBtn.disabled = false;
      }
    }
  }

  function kpi({ tone, iconName, label, value, unit = '', sub = '', subClass = '' }) {
    return `<div class="kpi" style="--tone:${tone.color};--tone-bg:${tone.bg}">
      <div class="kpi-top"><span>${esc(label)}</span><span class="kpi-ic">${icon(iconName, 16)}</span></div>
      <b>${value}${unit ? `<small>${unit}</small>` : ''}</b>
      <div class="kpi-sub${subClass ? ' ' + subClass : ''}">${sub}</div>
    </div>`;
  }

  function paint() {
    const d = data;
    const t = d.totals;
    const target = d.settings.attendance_target;
    const rate = t.rate;
    const delta = d.rate_delta;

    let deltaHTML = '<span>No previous period to compare</span>';
    if (delta !== null && delta !== undefined) {
      const up = delta > 0;
      const flat = delta === 0;
      deltaHTML = `<span class="${flat ? '' : up ? 'up' : 'down'}">${icon(flat ? 'minus' : up ? 'trending-up' : 'trending-down', 12)}${fmtDelta(delta)}</span><span>vs previous ${diffDays(start, end) + 1} day${diffDays(start, end) === 0 ? '' : 's'}${d.previous_rate !== null && d.previous_rate !== undefined ? ` (${fmtRate(d.previous_rate)})` : ''}</span>`;
    }

    const targetChip =
      rate === null || rate === undefined
        ? `<span class="badge neutral">No sessions in range</span>`
        : rate >= target
        ? `<span class="badge success">${icon('check-circle', 13)}Above ${fmtNum(target)}% target</span>`
        : `<span class="badge warning">${icon('alert-triangle', 13)}Below ${fmtNum(target)}% target</span>`;

    const kpis = `
      <div class="kpi-row">
        ${kpi({
          tone: { color: 'var(--primary-600)', bg: 'var(--primary-soft)' },
          iconName: 'trending-up',
          label: 'Attendance rate',
          value: rate === null || rate === undefined ? '—' : Number(rate).toFixed(1),
          unit: rate === null || rate === undefined ? '' : '%',
          sub: `${targetChip} <span class="kpi-delta">${deltaHTML}</span>`,
          subClass: 'kpi-sub-stack',
        })}
        ${kpi({
          tone: { color: 'var(--st-present)', bg: 'var(--st-present-bg)' },
          iconName: 'calendar-check',
          label: 'Sessions held',
          value: fmtNum(t.sessions),
          sub: `<span>${fmtNum(t.attended)} attended check-in${t.attended === 1 ? '' : 's'} out of ${fmtNum(t.possible)} possible</span>`,
        })}
        ${kpi({
          tone: { color: 'var(--st-late)', bg: 'var(--st-late-bg)' },
          iconName: 'clock',
          label: 'Late arrivals',
          value: fmtNum(t.late),
          sub: `<span>after ${esc(fmtTimeLabel(d.settings.late_after))} · ${t.attended ? Math.round((t.late / t.attended) * 100) : 0}% of check-ins</span>`,
        })}
        ${kpi({
          tone: { color: 'var(--st-absent)', bg: 'var(--st-absent-bg)' },
          iconName: 'x-circle',
          label: 'Absences',
          value: fmtNum(t.absent),
          sub: `<span>${fmtNum(t.leave)} on leave · ${fmtNum(t.present)} present · ${fmtNum(t.late)} late</span>`,
        })}
      </div>`;

    const showBars = d.days.length <= 45;
    const bestWorst = d.best_day || d.worst_day
      ? `<div class="row" style="gap:6px;flex-wrap:wrap">
          ${d.best_day ? `<span class="trend-chip" title="Highest attendance day in range">${icon('award', 13)}Best · ${esc(fmtDate(d.best_day.date, { weekday: false, year: false }))} ${fmtRate(d.best_day.rate)}</span>` : ''}
          ${d.worst_day && d.worst_day.date !== d.best_day?.date ? `<span class="trend-chip" title="Lowest attendance day in range">${icon('alert-triangle', 13)}Lowest · ${esc(fmtDate(d.worst_day.date, { weekday: false, year: false }))} ${fmtRate(d.worst_day.rate)}</span>` : ''}
        </div>`
      : '';

    const chartCard = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Daily attendance rate</h2>
            <p class="card-sub">${esc(rangeLabel(d.start, d.end))} · ${t.sessions} session${t.sessions === 1 ? '' : 's'} · target ${fmtNum(target)}%</p>
          </div>
          ${bestWorst}
        </div>
        <div class="report-chart-body"><div class="chart" id="repArea" style="height:300px"></div></div>
      </section>`;

    const barsCard = showBars
      ? `<section class="card" style="margin-top:16px">
          <div class="card-head">
            <div>
              <h2 class="card-title">Daily attendance mix</h2>
              <p class="card-sub">Present, late, on leave and absent students per session</p>
            </div>
            <div class="legend-inline">${SERIES.map((x) => `<span><i style="background:${x.color}"></i>${x.label}</span>`).join('')}</div>
          </div>
          <div class="card-body" style="padding:12px 14px 16px 8px"><div class="chart" id="repBars" style="height:260px"></div></div>
        </section>`
      : '';

    const heatCard = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Last 12 weeks</h2>
            <p class="card-sub">Daily attendance heatmap · darker means higher attendance</p>
          </div>
          <a class="card-link" href="/calendar">Calendar ${icon('arrow-right', 13)}</a>
        </div>
        <div class="heat-card-body">
          <div class="chart" id="repHeat"></div>
          <div class="heat-scale"><span>Less</span><i class="heat-cell heat-0"></i><i class="heat-cell heat-1"></i><i class="heat-cell heat-2"></i><i class="heat-cell heat-3"></i><i class="heat-cell heat-4"></i><i class="heat-cell heat-5"></i><span>More</span><span style="margin-left:auto">${icon('info', 12)} Click a day to open its register</span></div>
        </div>
      </section>`;

    const studentsWithSessions = d.students.filter((s) => s.sessions > 0);
    const ranked = rankMode === 'top' ? studentsWithSessions.slice(0, 8) : [...studentsWithSessions].reverse().slice(0, 8);
    const rankCard = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Student ranking</h2>
            <p class="card-sub">${rankMode === 'top' ? 'Highest attendance in this range' : 'Lowest attendance in this range'}</p>
          </div>
          <div class="seg" role="tablist" aria-label="Ranking view" id="rankSeg">
            <button class="seg-btn ${rankMode === 'top' ? 'active' : ''}" type="button" role="tab" aria-selected="${rankMode === 'top'}" data-rank="top">Top</button>
            <button class="seg-btn ${rankMode === 'bottom' ? 'active' : ''}" type="button" role="tab" aria-selected="${rankMode === 'bottom'}" data-rank="bottom">Lowest</button>
          </div>
        </div>
        ${ranked.length
          ? `<div class="rank-list">
              ${ranked
                .map((s, i) => {
                  const r = s.rate ?? 0;
                  const rcls = r >= target ? 'ok' : 'bad';
                  return `<a class="rank-row ${rankMode === 'top' && i < 3 ? 'top' : ''}" href="/students/${s.fk}">
                    <span class="rank-idx">${rankMode === 'top' ? i + 1 : studentsWithSessions.length - i}</span>
                    <span class="rank-main">
                      <span class="rank-name" style="display:block">${esc(s.name)}</span>
                      <span class="rank-meta" style="display:block">${esc(s.student_id)} · ${s.attended}/${s.sessions} attended · ${s.absent} absent · ${s.late} late</span>
                    </span>
                    <span class="rank-rate ${rcls}">${fmtRate(s.rate)}</span>
                  </a>`;
                })
                .join('')}
            </div>
            <div class="card-foot"><span>Showing ${ranked.length} of ${studentsWithSessions.length} student${studentsWithSessions.length === 1 ? '' : 's'} with sessions in range</span><a class="card-link" href="/students?sort=${rankMode === 'top' ? 'rate_desc' : 'rate_asc'}">All students ${icon('arrow-right', 13)}</a></div>`
          : emptyState({ iconName: 'users', title: 'No student sessions in this range', text: 'Once attendance is recorded in this date range, the student ranking will appear here.', compact: true })}
      </section>`;

    const exportsCard = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Export reports</h2>
            <p class="card-sub">Downloads use the selected range · ${esc(rangeLabel(d.start, d.end))}</p>
          </div>
        </div>
        <div class="export-grid" id="exportGrid">
          <button class="export-card" type="button" data-export="log">
            <span class="export-ic">${icon('file-spreadsheet', 17)}</span>
            <span><b>Attendance log (CSV)</b><span>Every check-in and manual mark with time, status, source and note.</span></span>
            <span class="ic dl">${icon('download', 16)}</span>
          </button>
          <button class="export-card" type="button" data-export="register">
            <span class="export-ic">${icon('clipboard-list', 17)}</span>
            <span><b>Daily register (CSV)</b><span>One row per student per session day — ideal for printed registers.</span></span>
            <span class="ic dl">${icon('download', 16)}</span>
          </button>
          <button class="export-card" type="button" data-export="summary">
            <span class="export-ic">${icon('file-text', 17)}</span>
            <span><b>Student summary (CSV)</b><span>Per-student totals: sessions, present, late, leave, absent and percentage.</span></span>
            <span class="ic dl">${icon('download', 16)}</span>
          </button>
          <button class="export-card" type="button" data-export="json">
            <span class="export-ic">${icon('file-json', 17)}</span>
            <span><b>Analytics data (JSON)</b><span>Complete structured analytics for this range — for backups or BI tools.</span></span>
            <span class="ic dl">${icon('download', 16)}</span>
          </button>
        </div>
      </section>`;

    body.innerHTML = `
      ${kpis}
      <div style="margin-top:16px">${chartCard}${barsCard}</div>
      <div class="report-two" style="margin-top:16px">
        ${rankCard}
        <div class="stack">${heatCard}</div>
      </div>
      <div style="margin-top:16px">${exportsCard}</div>`;

    $('#repRangeLabel').textContent = `${rangeLabel(d.start, d.end)} · ${diffDays(d.start, d.end) + 1} day${diffDays(d.start, d.end) === 0 ? '' : 's'}`;
    startI.value = d.start;
    endI.value = d.end;

    /* ---------------- area chart ---------------- */
    const points = d.days.map((x) => ({
      label: shortDay(x.key),
      value: x.session || x.key === d.today ? x.rate : null,
      raw: x,
    }));
    areaChart($('#repArea'), {
      points,
      height: 300,
      yMax: 100,
      ticks: [0, 25, 50, 75, 100],
      target,
      color: 'var(--primary)',
      formatTick: (v) => `${v}%`,
      ariaLabel: 'Daily attendance rate for the selected range',
      emptyTitle: 'No attendance in this range',
      emptyText: 'Pick a different date range or record attendance to see the trend.',
      tip: (p) => {
        const raw = p.raw;
        const title = fmtDate(raw.key, { weekday: true, year: false });
        if (!raw.session) return `<div class="tt">${esc(title)}</div><div class="tr"><span>No session recorded</span></div>`;
        const row = (color, label, val) => `<div class="tr"><i style="background:${color}"></i>${label}<b>${val}</b></div>`;
        return `<div class="tt">${esc(title)}</div>
          ${row('var(--st-present)', 'Present', raw.present)}
          ${row('var(--st-late)', 'Late', raw.late)}
          ${row('var(--st-leave)', 'On leave', raw.leave)}
          ${row('var(--st-absent)', 'Absent', raw.absent)}
          <div class="tr" style="margin-top:4px;padding-top:4px;border-top:1px solid rgba(128,128,128,.28)"><span>Attendance</span><b>${raw.rate === null || raw.rate === undefined ? '—' : raw.rate + '%'}</b></div>`;
      },
    });

    /* ---------------- stacked bars ---------------- */
    if (showBars) {
      const barEl = $('#repBars');
      if (barEl) {
        barChart(barEl, {
          bars: d.days
            .filter((x) => x.session)
            .map((x) => ({ label: shortDay(x.key), segments: { present: x.present, late: x.late, leave: x.leave, absent: x.absent }, total: x.total, raw: x })),
          series: SERIES,
          height: 260,
          ariaLabel: 'Daily attendance mix',
          emptyTitle: 'No sessions in this range',
          emptyText: 'Stacked daily totals will appear once attendance is recorded.',
          tip: (bar) => {
            const x = bar.raw;
            const row = (color, label, val) => `<div class="tr"><i style="background:${color}"></i>${label}<b>${val}</b></div>`;
            return `<div class="tt">${esc(fmtDate(x.key, { weekday: true, year: false }))}</div>
              ${row('var(--st-present)', 'Present', x.present)}
              ${row('var(--st-late)', 'Late', x.late)}
              ${row('var(--st-leave)', 'On leave', x.leave)}
              ${row('var(--st-absent)', 'Absent', x.absent)}
              <div class="tr" style="margin-top:4px;padding-top:4px;border-top:1px solid rgba(128,128,128,.28)"><span>Total / rate</span><b>${x.total}${x.rate === null || x.rate === undefined ? '' : ' · ' + x.rate + '%'}</b></div>`;
          },
        });
      }
    }

    /* ---------------- heatmap ---------------- */
    const heatEl = $('#repHeat');
    if (heatEl) {
      heatmapChart(heatEl, d.heatmap, {
        onSelect: (day) => {
          if (day && day.session) ctx.navigate(`/attendance?date=${day.key}`);
        },
      });
    }

    /* ---------------- ranking toggle ---------------- */
    $('#rankSeg')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rank]');
      if (!btn || btn.dataset.rank === rankMode) return;
      rankMode = btn.dataset.rank;
      paint();
    });

    /* ---------------- exports ---------------- */
    body.querySelectorAll('[data-export]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const type = btn.dataset.export;
        if (btn.classList.contains('is-busy')) return;
        btn.classList.add('is-busy');
        btn.style.opacity = '0.6';
        try {
          const name = await download('/reports/export', { type, start: d.start, end: d.end });
          toast(`Downloaded ${name}`, 'success');
        } catch (err) {
          toast(errText(err, 'Export failed.'), 'error');
        } finally {
          btn.classList.remove('is-busy');
          btn.style.opacity = '';
        }
      });
    });
  }

  function fmtTimeLabel(t) {
    const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
    if (!m) return t || '';
    let h = +m[1];
    const ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${m[2]} ${ap}`;
  }

  /* ------------------------------ range controls ------------------------------ */
  root.querySelector('#repPresets').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-preset]');
    if (!btn) return;
    const r = presetRange(btn.dataset.preset, today);
    start = r.start;
    end = r.end;
    preset = btn.dataset.preset;
    startI.value = start;
    endI.value = end;
    paintPresets();
    load();
  });

  function applyCustom() {
    const s = startI.value;
    const e = endI.value;
    const problem = validate(s, e);
    if (problem) {
      toast(problem, 'warning');
      startI.value = start;
      endI.value = end;
      return;
    }
    if (s === start && e === end && data) return;
    start = s;
    end = e;
    preset = detectPreset(start, end, today);
    paintPresets();
    load();
  }
  applyBtn.addEventListener('click', applyCustom);
  startI.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applyCustom();
  });
  endI.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applyCustom();
  });
  startI.addEventListener('change', () => {
    if (endI.value && startI.value > endI.value) endI.value = startI.value;
  });
  endI.addEventListener('change', () => {
    if (startI.value && endI.value < startI.value) startI.value = endI.value;
  });

  $('#repRefresh').addEventListener('click', () => {
    const btn = $('#repRefresh');
    if (btn.classList.contains('is-loading')) return;
    btn.classList.add('is-loading');
    btn.disabled = true;
    load().finally(() => {
      btn.classList.remove('is-loading');
      btn.disabled = false;
    });
  });

  paintPresets();
  load({ initial: true });
}
