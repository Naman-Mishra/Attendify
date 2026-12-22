/* Attendify · Dashboard — live overview of today's attendance */
import { get } from '../api.js';
import { icon } from '../icons.js';
import { state } from '../state.js';
import {
  esc,
  fmtDate,
  fmtDateLong,
  fmtMonth,
  fmtTime,
  fmtRate,
  fmtNum,
  fmtDelta,
  relTime,
  dowShort,
  parseISO,
  dayGreeting,
  statusBadge,
  entryStatus,
  statusMeta,
  avatar,
  toast,
  countUp,
  setLoading,
  errorState,
  skeletonStats,
  skeletonCard,
  emptyState,
  errText,
} from '../ui.js';
import { areaChart, barChart, donutChart, sparkline, heatmapChart, SERIES, STATUS_COLORS, chartEmptyHTML } from '../charts.js';

const TREND_MODES = [
  { key: '7d', label: '7 days' },
  { key: '30d', label: '30 days' },
  { key: '6m', label: '6 months' },
];

function deltaChip(value, { goodWhenUp = true, unit = '' } = {}) {
  if (value === null || value === undefined || isNaN(value)) return '';
  const n = Number(value);
  if (n === 0) return `<span class="stat-delta" title="Same as the previous session">${icon('minus', 12)}0${unit}</span>`;
  const up = n > 0;
  const good = up === goodWhenUp;
  return `<span class="stat-delta ${good ? 'good' : 'bad'}" title="Compared with the previous session">${icon(up ? 'arrow-up' : 'arrow-down', 12)}${Math.abs(n)}${unit}</span>`;
}

function statCard({ tone, iconName, label, value, unit = '', foot = '', delta = '', href = '', spark = false, staticCard = false }) {
  const tag = href ? 'a' : 'div';
  return `<${tag} class="card stat-card${spark ? ' has-spark' : ''}${staticCard ? ' static' : ''}" data-tone="${tone}" ${href ? `href="${href}"` : ''}>
    <div class="stat-top">
      <span class="stat-icon">${icon(iconName, 18)}</span>
      ${delta}
    </div>
    <div class="stat-value"><span data-count="${value}">0</span>${unit ? `<span class="stat-unit">${unit}</span>` : ''}</div>
    <div class="stat-label">${esc(label)}</div>
    <div class="stat-foot">${foot}</div>
    ${spark ? `<div class="stat-spark" data-spark="${spark === true ? '' : spark}"></div>` : ''}
  </${tag}>`;
}

function onboardingHTML(d) {
  const s = d.summary;
  const steps = [
    {
      title: 'Add students',
      text: s.total_students ? `${s.total_students} student${s.total_students === 1 ? '' : 's'} on the roster` : 'Create your roster with names and IDs',
      done: s.total_students > 0,
      href: '/students?new=1',
      icon: 'user-plus',
    },
    {
      title: 'Capture face samples',
      text: s.total_students === 0 ? 'Enroll faces with the face terminal' : s.not_enrolled === 0 ? 'Every student has face samples' : `${s.enrolled} of ${s.total_students} enrolled · ${s.not_enrolled} remaining`,
      done: s.total_students > 0 && s.not_enrolled === 0,
      href: '/terminal',
      icon: 'scan-face',
    },
    {
      title: 'Record the first check-in',
      text: d.has_any_attendance ? 'Attendance has started flowing in' : 'Run face recognition or mark the register manually',
      done: d.has_any_attendance,
      href: '/terminal',
      icon: 'camera',
    },
    {
      title: 'Review trends & reports',
      text: d.has_any_attendance ? 'Explore insights and export reports' : 'Insights unlock after the first session',
      done: d.has_any_attendance,
      href: '/reports',
      icon: 'bar-chart',
    },
  ];
  const done = steps.filter((x) => x.done).length;
  const pct = Math.round((done / steps.length) * 100);
  return `<section class="card onboard">
    <div class="onboard-head">
      <div>
        <h2>${icon('rocket', 19)}Get Attendify up and running</h2>
        <p>${s.total_students === 0 ? 'Your workspace is ready. Follow these steps to start tracking attendance.' : 'A few quick steps to unlock the full dashboard.'}</p>
      </div>
      <div class="onboard-progress"><span>${done} of ${steps.length} complete</span><div class="progress ${pct === 100 ? 'ok' : ''}"><i style="width:${pct}%"></i></div></div>
    </div>
    <div class="onboard-steps">
      ${steps
        .map(
          (st, i) => `<a class="onboard-step ${st.done ? 'done' : ''}" href="${st.href}">
            <span class="onboard-num">${st.done ? icon('check', 13) : i + 1}</span>
            <span><b>${esc(st.title)}</b><span>${esc(st.text)}</span></span>
          </a>`
        )
        .join('')}
    </div>
  </section>`;
}

function trendLabel(key, mode) {
  if (mode === '6m') return fmtMonth(key, { long: false });
  const d = parseISO(key);
  if (!d) return key;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (mode === '7d') return `${dowShort(key)} ${d.getDate()}`;
  return `${d.getDate()} ${months[d.getMonth()]}`;
}

function trendTip(p, mode) {
  const raw = p.raw;
  const title = mode === '6m' ? fmtMonth(raw.key) : fmtDate(raw.key, { weekday: true, year: false });
  if (!raw.session) return `<div class="tt">${esc(title)}</div><div class="tr"><span>No session recorded</span></div>`;
  const row = (color, label, val) => `<div class="tr"><i style="background:${color}"></i>${label}<b>${val}</b></div>`;
  return `<div class="tt">${esc(title)}</div>
    ${row('var(--st-present)', 'Present', raw.present)}
    ${row('var(--st-late)', 'Late', raw.late)}
    ${row('var(--st-leave)', 'On leave', raw.leave)}
    ${row('var(--st-absent)', 'Absent', raw.absent)}
    <div class="tr" style="margin-top:4px;padding-top:4px;border-top:1px solid rgba(128,128,128,.28)"><span>Attendance rate</span><b>${raw.rate === null || raw.rate === undefined ? '—' : raw.rate + '%'}</b></div>`;
}

export default async function dashboardPage(root, ctx) {
  let disposed = false;
  let trendMode = '7d';
  let dash = null;
  const trendCache = {};
  let ac = null;
  ctx.onCleanup(() => {
    disposed = true;
    if (ac) ac.abort();
  });

  root.innerHTML = `
    <div class="page" id="dashPage">
      <div class="page-head">
        <div class="page-head-left">
          <h1 class="page-title">${icon('dashboard', 24)}Dashboard</h1>
          <p class="page-sub">Loading today’s attendance…</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary btn-icon" type="button" id="dashRefresh" aria-label="Refresh dashboard" title="Refresh dashboard">${icon('refresh', 17)}</button>
          <a class="btn btn-secondary" href="/terminal">${icon('scan-face', 16)}Face terminal</a>
          <a class="btn btn-primary" href="/attendance">${icon('calendar-check', 16)}Mark attendance</a>
        </div>
      </div>
      <div id="dashBody">
        ${skeletonStats(5)}
        <div class="dash-grid">
          <div class="stack">${skeletonCard(360)}${skeletonCard(300)}</div>
          <div class="stack">${skeletonCard(300)}${skeletonCard(260)}</div>
        </div>
      </div>
    </div>`;

  const body = root.querySelector('#dashBody');
  const subEl = root.querySelector('.page-sub');
  const refreshBtn = root.querySelector('#dashRefresh');

  refreshBtn.addEventListener('click', () => {
    if (refreshBtn.classList.contains('is-loading')) return;
    load(false);
  });

  async function load(initial) {
    if (!initial) {
      refreshBtn.classList.add('is-loading');
      refreshBtn.disabled = true;
    }
    if (ac) ac.abort();
    ac = new AbortController();
    try {
      const res = await get('/dashboard', null, { signal: ac.signal });
      if (disposed || !ctx.isCurrent()) return;
      dash = res.dashboard;
      ctx.setAlerts(dash.alerts || []);
      ctx.setTitle('Dashboard', `${dash.org_name} · ${fmtDateLong(dash.today)}`);
      render();
      if (!initial) toast('Dashboard refreshed', 'success', { duration: 1600 });
    } catch (err) {
      if (err.name === 'AbortError' || disposed) return;
      if (!initial && dash) {
        toast(errText(err, 'Could not refresh the dashboard.'), 'error');
      } else {
        body.innerHTML = errorState(errText(err, 'Could not load the dashboard.'), { retry: true, title: 'Dashboard unavailable' });
        body.querySelector('[data-retry]')?.addEventListener('click', () => {
          body.innerHTML = `${skeletonStats(5)}`;
          load(false);
        });
      }
    } finally {
      if (!disposed) {
        refreshBtn.classList.remove('is-loading');
        refreshBtn.disabled = false;
      }
    }
  }

  function render() {
    const d = dash;
    const s = d.summary;
    const deltas = d.deltas || {};
    const hasPrev = !!deltas.has_previous;
    const firstName = (state.user && (state.user.display_name || state.user.username) || '').split(' ')[0];
    subEl.innerHTML = `${esc(dayGreeting())}, <strong style="color:var(--ink-2)">${esc(firstName)}</strong> — here’s what’s happening at ${esc(d.org_name)} on ${esc(fmtDateLong(d.today))}.`;

    const rateVal = Number(s.rate || 0);
    const showOnboard = !d.has_any_attendance || s.total_students === 0;

    const stats = `
      <div class="stats-grid">
        ${statCard({
          tone: 'indigo',
          iconName: 'users',
          label: 'Total students',
          value: s.total_students,
          foot: `<span>${fmtNum(s.enrolled)} enrolled for face</span><span class="sep">·</span><span class="hide-xs">${fmtNum(s.not_enrolled)} without samples</span>`,
          href: '/students',
        })}
        ${statCard({
          tone: 'present',
          iconName: 'check-circle',
          label: 'Present today',
          value: s.present,
          foot: `<span>of ${fmtNum(Math.max(0, s.total_students - s.leave))} expected</span>${s.late ? `<span class="sep">·</span><span>${s.late} late</span>` : ''}`,
          delta: hasPrev ? deltaChip(deltas.present, { goodWhenUp: true }) : '',
          href: '/attendance?status=present',
          spark: 'present',
        })}
        ${statCard({
          tone: 'late',
          iconName: 'clock',
          label: 'Late arrivals',
          value: s.late,
          foot: `<span>after ${esc(fmtTime(d.late_after))} cutoff</span>`,
          delta: hasPrev ? deltaChip(deltas.late, { goodWhenUp: false }) : '',
          href: '/attendance?status=late',
          spark: 'late',
        })}
        ${statCard({
          tone: 'absent',
          iconName: 'x-circle',
          label: 'Absent today',
          value: s.absent,
          foot: s.unmarked > 0 ? `<span>${s.unmarked} not marked yet</span><span class="sep">·</span><span class="hide-xs">${s.leave} on leave</span>` : `<span>${s.leave} on leave</span><span class="sep">·</span><span class="hide-xs">all marked</span>`,
          delta: hasPrev ? deltaChip(deltas.absent, { goodWhenUp: false }) : '',
          href: '/attendance?status=absent',
          spark: 'absent',
        })}
        ${statCard({
          tone: 'rate',
          iconName: 'trending-up',
          label: 'Attendance rate',
          value: rateVal,
          unit: '%',
          foot: `<span>Target ${fmtNum(d.target)}%</span><span class="sep">·</span><span class="hide-xs">${s.attended} attended</span>`,
          delta: hasPrev ? deltaChip(deltas.rate, { goodWhenUp: true, unit: ' pts' }) : '',
          href: '/reports',
          spark: 'rate',
        })}
      </div>`;

    const trendCardHTML = `
      <section class="card" id="trendCard">
        <div class="card-head">
          <div>
            <h2 class="card-title">Attendance trend</h2>
            <p class="card-sub" id="trendSub">Daily attendance rate</p>
          </div>
          <div class="seg" role="tablist" aria-label="Trend range" id="trendSeg">
            ${TREND_MODES.map((m) => `<button class="seg-btn ${m.key === trendMode ? 'active' : ''}" type="button" role="tab" aria-selected="${m.key === trendMode}" data-mode="${m.key}">${m.label}</button>`).join('')}
          </div>
        </div>
        <div class="trend-summary" id="trendSummary"></div>
        <div class="trend-body"><div class="chart" id="trendChart"></div></div>
      </section>`;

    const distCardHTML = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Today’s distribution</h2>
            <p class="card-sub">${esc(fmtDate(d.today, { weekday: true, year: false }))} · ${s.total_students} students</p>
          </div>
          <a class="card-link" href="/attendance">Register ${icon('arrow-right', 13)}</a>
        </div>
        <div class="dist-body">
          <div class="donut-wrap">
            <div class="chart" id="distDonut" style="width:100%"></div>
            <div class="donut-center" id="distCenter"></div>
          </div>
          <div class="legend" id="distLegend"></div>
        </div>
        <div class="dist-foot">${icon('info', 13)}<span>Rate = (present + late) ÷ (students − on leave). “Not marked” counts as absent until marked.</span></div>
      </section>`;

    const alertsCardHTML = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Alerts ${d.alerts.length ? `<span class="badge ${d.alerts.some((a) => a.level === 'danger') ? 'danger' : 'warning'}" style="margin-left:4px">${d.alerts.length}</span>` : ''}</h2>
            <p class="card-sub">Things that may need your attention</p>
          </div>
        </div>
        <div class="alerts-list" id="alertsList"></div>
      </section>`;

    const weekCardHTML = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Recent sessions</h2>
            <p class="card-sub">Daily attendance mix over the last ${d.week_bars.length} session day${d.week_bars.length === 1 ? '' : 's'}</p>
          </div>
          <div class="legend-inline">
            ${SERIES.map((x) => `<span><i style="background:${x.color}"></i>${x.label}</span>`).join('')}
          </div>
        </div>
        <div class="card-body" style="padding:14px 14px 16px 8px"><div class="chart" id="weekChart" style="height:250px"></div></div>
      </section>`;

    const watchCardHTML = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Needs attention</h2>
            <p class="card-sub">Below the ${fmtNum(d.target)}% target over the last 30 days</p>
          </div>
          <a class="card-link" href="/students?filter=low">View all ${icon('arrow-right', 13)}</a>
        </div>
        <div class="watch-list" id="watchList"></div>
      </section>`;

    const recentCardHTML = `
      <section class="card">
        <div class="card-head">
          <div>
            <h2 class="card-title">Recent check-ins</h2>
            <p class="card-sub">Latest attendance events across all students</p>
          </div>
          <a class="card-link" href="/activity">Audit log ${icon('arrow-right', 13)}</a>
        </div>
        <div class="activity-list" id="recentList"></div>
      </section>`;

    body.innerHTML = `
      ${showOnboard ? onboardingHTML(d) : ''}
      ${stats}
      <div class="dash-grid">
        <div class="stack">${trendCardHTML}${weekCardHTML}</div>
        <div class="stack">${distCardHTML}${alertsCardHTML}</div>
      </div>
      <div class="dash-grid wide-right">
        ${watchCardHTML}
        ${recentCardHTML}
      </div>`;

    /* ---------------- stat animations + sparklines ---------------- */
    body.querySelectorAll('.stat-value [data-count]').forEach((el) => {
      const v = parseFloat(el.dataset.count);
      const isRate = el.closest('.stat-card')?.dataset.tone === 'rate';
      countUp(el, isNaN(v) ? 0 : v, { decimals: isRate ? 1 : 0 });
    });
    const trendPoints = d.trend || [];
    body.querySelectorAll('[data-spark]').forEach((el) => {
      const key = el.dataset.spark;
      const vals = trendPoints.map((p) => (key === 'rate' ? p.rate : p[key]));
      const color = key === 'present' ? 'var(--st-present)' : key === 'late' ? 'var(--st-late)' : key === 'absent' ? 'var(--st-absent)' : 'var(--primary)';
      sparkline(el, vals, { color, height: 38 });
    });

    /* ---------------- distribution ---------------- */
    const distItems = d.distribution.map((x) => ({ key: x.key, label: x.label, value: x.value, color: STATUS_COLORS[x.key] }));
    const donutEl = body.querySelector('#distDonut');
    const centerEl = body.querySelector('#distCenter');
    donutChart(donutEl, {
      items: distItems,
      centerEl,
      centerValue: `${rateVal.toFixed(1)}%`,
      centerLabel: 'attendance',
      size: 176,
      onSelect: (key) => ctx.navigate(`/attendance?status=${key}`),
      onHover: (key) => {
        body.querySelectorAll('#distLegend .legend-item').forEach((row) => row.classList.toggle('active', row.dataset.key === key));
      },
    });
    const totalForPct = Math.max(1, s.total_students);
    const legendEl = body.querySelector('#distLegend');
    legendEl.innerHTML = distItems
      .map((it) => `<button class="legend-item" type="button" data-key="${it.key}" title="Open ${esc(it.label.toLowerCase())} in the register">
        <i style="background:${it.color}"></i><span class="lg-label">${esc(it.label)}</span><span class="lg-val">${it.value}</span><span class="lg-pct">${Math.round((it.value / totalForPct) * 100)}%</span>
      </button>`)
      .join('');
    legendEl.querySelectorAll('.legend-item').forEach((row) => {
      row.addEventListener('click', () => ctx.navigate(`/attendance?status=${row.dataset.key}`));
      row.addEventListener('pointerenter', () => {
        const seg = donutEl.querySelector(`.donut-seg[data-key="${row.dataset.key}"]`);
        if (seg) seg.dispatchEvent(new Event('pointerenter'));
      });
      row.addEventListener('pointerleave', () => {
        const seg = donutEl.querySelector(`.donut-seg[data-key="${row.dataset.key}"]`);
        if (seg) seg.dispatchEvent(new Event('pointerleave'));
      });
    });

    /* ---------------- alerts ---------------- */
    const alertsEl = body.querySelector('#alertsList');
    if (!d.alerts.length) {
      alertsEl.innerHTML = emptyState({ iconName: 'check-circle', title: 'All clear', text: 'No alerts right now. Everything looks on track.', compact: true });
    } else {
      const icMap = { warning: 'alert-triangle', danger: 'alert-circle', info: 'info', success: 'check-circle' };
      alertsEl.innerHTML = d.alerts
        .map(
          (a) => `<a class="alert-item" href="${esc(a.link || '/')}">
            <span class="alert-ic ${esc(a.level || 'info')}">${icon(icMap[a.level] || 'info', 16)}</span>
            <span class="alert-main">
              <span class="alert-title" style="display:block">${esc(a.title)}</span>
              <span class="alert-text" style="display:block">${esc(a.message || '')}</span>
              ${a.action ? `<span class="alert-link">${esc(a.action)} ${icon('arrow-right', 12)}</span>` : ''}
            </span>
          </a>`
        )
        .join('');
    }

    /* ---------------- week bars ---------------- */
    const weekEl = body.querySelector('#weekChart');
    barChart(weekEl, {
      bars: (d.week_bars || []).map((b) => ({
        label: trendLabel(b.key, '7d'),
        segments: { present: b.present, late: b.late, leave: b.leave, absent: b.absent },
        total: b.total,
        raw: b,
      })),
      series: SERIES,
      height: 250,
      ariaLabel: 'Attendance mix for recent sessions',
      emptyTitle: 'No sessions recorded yet',
      emptyText: 'Once students are marked, daily totals will build up here.',
      tip: (bar) => {
        const b = bar.raw;
        const row = (color, label, val) => `<div class="tr"><i style="background:${color}"></i>${label}<b>${val}</b></div>`;
        return `<div class="tt">${esc(fmtDate(b.key, { weekday: true, year: false }))}</div>
          ${row('var(--st-present)', 'Present', b.present)}
          ${row('var(--st-late)', 'Late', b.late)}
          ${row('var(--st-leave)', 'On leave', b.leave)}
          ${row('var(--st-absent)', 'Absent', b.absent)}
          <div class="tr" style="margin-top:4px;padding-top:4px;border-top:1px solid rgba(128,128,128,.28)"><span>Total / rate</span><b>${b.total}${b.rate === null || b.rate === undefined ? '' : ' · ' + b.rate + '%'}</b></div>`;
      },
    });

    /* ---------------- watchlist ---------------- */
    const watchEl = body.querySelector('#watchList');
    if (!d.watchlist.length) {
      watchEl.innerHTML = emptyState({
        iconName: 'award',
        title: 'Everyone is above target',
        text: `No student with enough sessions is below the ${fmtNum(d.target)}% attendance target.`,
        compact: true,
      });
    } else {
      watchEl.innerHTML = d.watchlist
        .map((w) => {
          const r = w.rate ?? 0;
          const cls = r < 50 ? 'bad' : r < d.target ? 'warn' : '';
          return `<a class="watch-row" href="/students/${w.fk}">
            ${avatar(w.name, 'md')}
            <span class="watch-main">
              <span class="watch-name" style="display:block">${esc(w.name)}</span>
              <span class="watch-meta" style="display:block">${esc(w.student_id)} · ${w.attended}/${w.sessions} session${w.sessions === 1 ? '' : 's'} · ${w.absent} absent</span>
            </span>
            <span class="watch-rate"><b class="${cls}">${fmtRate(w.rate)}</b><span class="progress ${cls}"><i style="width:${Math.max(2, Math.min(100, r))}%"></i></span></span>
          </a>`;
        })
        .join('');
    }

    /* ---------------- recent ---------------- */
    const recentEl = body.querySelector('#recentList');
    if (!d.recent.length) {
      recentEl.innerHTML = emptyState({
        iconName: 'history',
        title: 'No check-ins yet',
        text: 'Face scans and manual marks will show up here as they happen.',
        compact: true,
        actions: `<a class="btn btn-primary btn-sm" href="/attendance">${icon('calendar-check', 15)}Open register</a>`,
      });
    } else {
      recentEl.innerHTML = d.recent
        .map((e) => {
          const st = entryStatus(e);
          const meta = statusMeta(st);
          const parts = [];
          if (e.time) parts.push(fmtTime(e.time));
          parts.push(fmtDate(e.date, { weekday: false, year: false }));
          parts.push(e.source === 'face' ? 'Face scan' : e.marked_by_name ? `Manual · ${e.marked_by_name}` : 'Manual');
          return `<a class="activity-item" href="/students/${e.fk}">
            ${avatar(e.name, 'md')}
            <span class="activity-main">
              <span class="activity-line" style="display:flex"><b>${esc(e.name)}</b>${statusBadge(st)}${e.auto_late ? '<span class="auto-tag">AUTO</span>' : ''}</span>
              <span class="activity-meta" style="display:block">${esc(parts.join(' · '))}</span>
            </span>
            <span class="activity-when">${esc(relTime(e.updated_at || `${e.date}T${e.time || '00:00:00'}`))}</span>
          </a>`;
        })
        .join('');
    }

    /* ---------------- trend (interactive) ---------------- */
    const seg = body.querySelector('#trendSeg');
    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mode]');
      if (!btn || btn.dataset.mode === trendMode) return;
      trendMode = btn.dataset.mode;
      seg.querySelectorAll('.seg-btn').forEach((b) => {
        const on = b.dataset.mode === trendMode;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', String(on));
      });
      loadTrend();
    });
    loadTrend();
  }

  async function loadTrend() {
    const mode = trendMode;
    const sumEl = body.querySelector('#trendSummary');
    const chartEl = body.querySelector('#trendChart');
    const subEl2 = body.querySelector('#trendSub');
    if (!chartEl) return;
    if (!trendCache[mode]) {
      chartEl.innerHTML = `<div class="sk" style="height:260px;border-radius:12px"></div>`;
      try {
        const res = await get('/analytics/trends', { mode });
        trendCache[mode] = res.trend;
      } catch (err) {
        if (mode !== trendMode || disposed) return;
        chartEl.innerHTML = errorState(errText(err, 'Could not load the trend.'), { retry: true });
        chartEl.querySelector('[data-retry]')?.addEventListener('click', () => loadTrend());
        return;
      }
    }
    if (mode !== trendMode || disposed || !chartEl.isConnected) return;
    const trend = trendCache[mode];
    const pts = trend.points || [];
    const summary = trend.summary || {};
    const rangeLabel = mode === '7d' ? 'last 7 days' : mode === '30d' ? 'last 30 days' : 'last 6 months';
    subEl2.textContent = `Attendance rate · ${rangeLabel}`;

    const delta = summary.delta;
    let deltaHTML = '';
    if (delta !== null && delta !== undefined) {
      const up = delta > 0;
      const good = delta === 0 ? '' : up ? 'good' : 'bad';
      deltaHTML = `<span class="stat-delta ${good}">${icon(delta === 0 ? 'minus' : up ? 'trending-up' : 'trending-down', 13)}${fmtDelta(delta)}<span style="font-weight:550;opacity:.8">vs previous</span></span>`;
    }
    sumEl.innerHTML = `
      <div class="trend-big">
        <b>${summary.rate === null || summary.rate === undefined ? '—' : Number(summary.rate).toFixed(1) + '<small>%</small>'}</b>
        <span>average attendance over the ${rangeLabel}</span>
      </div>
      <div class="trend-meta">
        ${deltaHTML}
        <span class="trend-chip">${icon('calendar-check', 13)}${summary.sessions} session${summary.sessions === 1 ? '' : 's'}</span>
        <span class="trend-chip">${icon('target', 13)}Target ${fmtNum(dash.target)}%</span>
      </div>`;

    const hasAny = pts.some((p) => p.rate !== null && p.rate !== undefined);
    if (!hasAny) {
      chartEl.innerHTML = chartEmptyHTML('bar-chart', 'No attendance recorded yet', 'Once the first session is marked, the trend will appear here.');
      return;
    }
    areaChart(chartEl, {
      points: pts.map((p) => ({ label: trendLabel(p.key, mode), value: p.rate, raw: p })),
      height: 260,
      yMax: 100,
      ticks: [0, 25, 50, 75, 100],
      target: dash.target,
      color: 'var(--primary)',
      formatTick: (v) => `${v}%`,
      ariaLabel: 'Attendance rate trend',
      tip: (p) => trendTip(p, mode),
    });
  }

  load(true);
}
