/* Attendify · Settings (admin) — organisation rules, appearance, workspace info */
import { get, put } from '../api.js';
import { icon } from '../icons.js';
import { state, setMeta, themePref, setThemePref } from '../state.js';
import {
  esc,
  fmtNum,
  toast,
  errorState,
  skeletonCard,
  setLoading,
  errText,
} from '../ui.js';

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon … Sun (JS weekday numbers)
const DAY_LABELS = { 0: 'Sun', 1: 'Mon', 2: 'Tue', 3: 'Wed', 4: 'Thu', 5: 'Fri', 6: 'Sat' };
const DAY_NAMES = { 0: 'Sunday', 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday' };

const THEMES = [
  { key: 'light', label: 'Light', icon: 'sun' },
  { key: 'dark', label: 'Dark', icon: 'moon' },
  { key: 'system', label: 'System', icon: 'monitor' },
];

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function sameDays(a, b) {
  const x = [...a].sort((m, n) => m - n).join(',');
  const y = [...b].sort((m, n) => m - n).join(',');
  return x === y;
}

function sameSettings(a, b) {
  return (
    a.org_name === b.org_name &&
    a.late_after === b.late_after &&
    Number(a.attendance_target) === Number(b.attendance_target) &&
    sameDays(a.work_days, b.work_days)
  );
}

export default async function settingsPage(root, ctx) {
  let initial = null; // settings as loaded / last saved
  let meta = null;
  let disposed = false;
  let saving = false;

  ctx.onCleanup(() => {
    disposed = true;
  });

  root.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div class="page-head-left">
          <h1 class="page-title">${icon('settings', 24)}Settings</h1>
          <p class="page-sub">Configure how attendance is evaluated across the workspace, pick a theme and review this installation.</p>
        </div>
        <div class="page-actions">
          <a class="btn btn-secondary" href="/activity?action=settings">${icon('history', 16)}Settings history</a>
        </div>
      </div>
      <div id="settingsBody">
        <div class="settings-layout">
          <div class="stack">${skeletonCard(380)}</div>
          <div class="stack">${skeletonCard(260)}${skeletonCard(220)}</div>
        </div>
      </div>
    </div>`;

  const body = root.querySelector('#settingsBody');

  /* ------------------------------------------------------------------ load */
  async function load() {
    try {
      const res = await get('/settings');
      if (disposed || !ctx.isCurrent()) return;
      initial = normalize(res.settings);
      meta = res.meta || {};
      render();
      paintTheme();
    } catch (err) {
      if (disposed) return;
      body.innerHTML = errorState(errText(err, 'Could not load settings.'), { retry: true });
      body.querySelector('[data-retry]')?.addEventListener('click', () => {
        body.innerHTML = `<div class="settings-layout"><div class="stack">${skeletonCard(380)}</div><div class="stack">${skeletonCard(260)}${skeletonCard(220)}</div></div>`;
        load();
      });
    }
  }

  function normalize(s) {
    return {
      org_name: s.org_name || 'Attendify',
      late_after: s.late_after || '09:15',
      work_days: Array.isArray(s.work_days) ? s.work_days.map(Number) : [],
      attendance_target: Number(s.attendance_target ?? 75),
    };
  }

  /* ------------------------------------------------------------------ read form */
  function readForm() {
    const org = body.querySelector('#setOrg');
    const late = body.querySelector('#setLate');
    const target = body.querySelector('#setTarget');
    const days = [...body.querySelectorAll('#setDays input:checked')].map((i) => +i.value);
    return {
      org_name: org.value.trim(),
      late_after: late.value.trim(),
      attendance_target: target.value === '' ? NaN : Number(target.value),
      work_days: days.sort((a, b) => a - b),
    };
  }

  function validate(v) {
    if (v.org_name.length < 1 || v.org_name.length > 60) return 'Organisation name must be between 1 and 60 characters.';
    if (!TIME_RE.test(v.late_after)) return 'Late-after time must use the 24-hour HH:MM format, e.g. 09:15.';
    if (!Number.isFinite(v.attendance_target) || v.attendance_target < 0 || v.attendance_target > 100) return 'Attendance target must be a number between 0 and 100.';
    if (!v.work_days.length) return 'Select at least one working day.';
    return null;
  }

  function paintDirty() {
    if (!initial) return;
    const cur = readForm();
    const dirty = !sameSettings(cur, initial);
    const bar = body.querySelector('#setSaveBar');
    const status = body.querySelector('#setDirty');
    const saveBtn = body.querySelector('#setSave');
    const resetBtn = body.querySelector('#setReset');
    if (status) {
      status.innerHTML = dirty
        ? `<span class="dot" style="width:7px;height:7px;border-radius:50%;background:var(--warning);display:inline-block;margin-right:6px"></span>Unsaved changes`
        : `<span class="dot" style="width:7px;height:7px;border-radius:50%;background:var(--success);display:inline-block;margin-right:6px"></span>All changes saved`;
      status.style.color = dirty ? 'var(--warning)' : 'var(--muted)';
    }
    if (saveBtn) saveBtn.disabled = !dirty || saving;
    if (resetBtn) resetBtn.disabled = !dirty || saving;
    if (bar) bar.style.background = dirty ? 'var(--primary-soft)' : 'var(--surface-2)';
  }

  async function save() {
    if (saving || !initial) return;
    const cur = readForm();
    const problem = validate(cur);
    if (problem) {
      toast(problem, 'warning');
      return;
    }
    if (sameSettings(cur, initial)) return;
    saving = true;
    const saveBtn = body.querySelector('#setSave');
    setLoading(saveBtn, true);
    paintDirty();
    try {
      const res = await put('/settings', cur);
      if (disposed) return;
      const saved = normalize(res.settings);
      initial = saved;
      const changed = res.changed || [];
      const labels = { org_name: 'organisation name', late_after: 'late cutoff', work_days: 'working days', attendance_target: 'attendance target' };
      toast(
        changed.length
          ? `Settings saved · updated ${changed.map((k) => labels[k] || k).join(', ')}.`
          : 'Settings saved.',
        'success'
      );
      // keep shell + state in sync
      state.org_name = saved.org_name;
      if (state.meta) setMeta({ ...state.meta, org_name: saved.org_name });
      ctx.refreshShell();
      ctx.setTitle('Settings'); // keep the topbar subtitle in sync with the new organisation name
      // reflect normalised values back into the form
      const org = body.querySelector('#setOrg');
      const late = body.querySelector('#setLate');
      const target = body.querySelector('#setTarget');
      if (org) org.value = saved.org_name;
      if (late) late.value = saved.late_after;
      if (target) target.value = String(saved.attendance_target);
      paintDirty();
      paintAbout();
    } catch (err) {
      toast(errText(err, 'Could not save settings.'), 'error');
    } finally {
      saving = false;
      setLoading(saveBtn, false);
      paintDirty();
    }
  }

  function resetForm() {
    if (!initial) return;
    const org = body.querySelector('#setOrg');
    const late = body.querySelector('#setLate');
    const target = body.querySelector('#setTarget');
    org.value = initial.org_name;
    late.value = initial.late_after;
    target.value = String(initial.attendance_target);
    body.querySelectorAll('#setDays input').forEach((i) => {
      i.checked = initial.work_days.includes(+i.value);
    });
    paintDaysHint();
    paintDirty();
  }

  function paintDaysHint() {
    const hint = body.querySelector('#setDaysHint');
    if (!hint) return;
    const days = [...body.querySelectorAll('#setDays input:checked')].map((i) => +i.value);
    const off = DAY_ORDER.filter((d) => !days.includes(d));
    hint.textContent = days.length
      ? `${days.length} working day${days.length === 1 ? '' : 's'} per week${off.length ? ` · off on ${off.map((d) => DAY_NAMES[d]).join(', ')}` : ' · open every day'}`
      : 'No working days selected — pick at least one.';
  }

  /* ------------------------------------------------------------------ render */
  function render() {
    const s = initial;
    const term = meta?.terminal || {};
    const ready = !!(term.cv2 && term.insightface && term.onnxruntime);

    body.innerHTML = `
      <div class="settings-layout">
        <div class="stack">
          <section class="card" style="overflow:visible">
            <div class="card-head">
              <div>
                <h2 class="card-title">${icon('sliders', 18)} Attendance rules</h2>
                <p class="card-sub">These rules drive every rate, late flag and absence across the dashboard, register, calendar and reports.</p>
              </div>
            </div>
            <form id="setForm" novalidate autocomplete="off" style="margin:0">
              <div class="setting-row">
                <div class="sr-text">
                  <b>Organisation name</b>
                  <span>Shown in the sidebar, sign-in screen, page titles and exported reports.</span>
                </div>
                <div class="sr-control">
                  <input class="input" id="setOrg" type="text" maxlength="60" value="${esc(s.org_name)}" placeholder="e.g. City Montessori School" aria-label="Organisation name">
                </div>
              </div>

              <div class="setting-row">
                <div class="sr-text">
                  <b>Late-after cutoff</b>
                  <span>Face check-ins after this time are automatically recorded as <b style="display:inline;font-size:inherit">late</b> instead of present. Manual marks are unaffected.</span>
                </div>
                <div class="sr-control">
                  <input class="input" id="setLate" type="time" value="${esc(s.late_after)}" step="60" aria-label="Late-after time (24-hour)">
                </div>
              </div>

              <div class="setting-row">
                <div class="sr-text">
                  <b>Attendance target</b>
                  <span>The minimum attendance percentage used for “on target” badges, warnings and the target line on charts.</span>
                </div>
                <div class="sr-control">
                  <input class="input" id="setTarget" type="number" min="0" max="100" step="0.5" value="${Number(s.attendance_target)}" aria-label="Attendance target percentage">
                  <span style="font-size:13px;font-weight:650;color:var(--muted)">%</span>
                </div>
              </div>

              <div class="setting-row" style="border-bottom:0">
                <div class="sr-text">
                  <b>Working days</b>
                  <span>Days the organisation runs sessions. Non-working days are skipped when counting expected attendance and shown dashed in the calendar.</span>
                  <div class="workday-grid" id="setDays" role="group" aria-label="Working days" style="margin-top:11px">
                    ${DAY_ORDER.map(
                      (d) => `<label class="workday-toggle" title="${DAY_NAMES[d]}">
                        <input type="checkbox" value="${d}" ${s.work_days.includes(d) ? 'checked' : ''}>
                        <span>${DAY_LABELS[d]}</span>
                      </label>`
                    ).join('')}
                  </div>
                  <span class="hint" id="setDaysHint" style="margin-top:8px"></span>
                </div>
              </div>

              <div class="settings-save-bar" id="setSaveBar">
                <span id="setDirty" style="font-size:12.5px;font-weight:550;margin-right:auto;color:var(--muted)"></span>
                <button class="btn btn-secondary btn-sm" type="button" id="setReset">${icon('undo', 14)}Reset</button>
                <button class="btn btn-primary btn-sm" type="submit" id="setSave">${icon('save', 15)}<span>Save changes</span></button>
              </div>
            </form>
          </section>

          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">${icon('info', 18)} How attendance is calculated</h2>
                <p class="card-sub">Transparent rules — the same logic is used by the CLI reports</p>
              </div>
            </div>
            <div class="card-body" style="gap:12px;padding-top:16px">
              <div class="kv"><span class="k">Check-in</span><span class="v">A row in the original <code class="mono">attendance</code> table (face recognition or manual “Present”).</span></div>
              <div class="kv"><span class="k">Late</span><span class="v">A check-in whose time is later than the late-after cutoff, or a manual “Late” mark.</span></div>
              <div class="kv"><span class="k">On leave</span><span class="v">An explicit “Leave” mark. Leave days are excluded from the attendance percentage.</span></div>
              <div class="kv"><span class="k">Absent</span><span class="v">No check-in and no leave mark on a day that has a session (or today).</span></div>
              <div class="kv"><span class="k">Attendance %</span><span class="v"><code class="mono">(present + late) ÷ (sessions − leave)</code> across the period.</span></div>
              <div class="kv"><span class="k">Session day</span><span class="v">Any date with at least one attendance record; today always counts as a session.</span></div>
            </div>
          </section>
        </div>

        <div class="stack">
          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">${icon('sun', 18)} Appearance</h2>
                <p class="card-sub">Choose how Attendify looks on this device. Saved in your browser.</p>
              </div>
            </div>
            <div class="theme-opts" id="themeOpts" role="group" aria-label="Theme">
              ${THEMES.map(
                (t) => `<button class="theme-opt" type="button" data-theme-opt="${t.key}" aria-pressed="false">
                  <span class="theme-prev" aria-hidden="true">
                    <span class="tp-side"></span>
                    <span class="tp-main">
                      <span class="tp-bar w60"></span>
                      <span class="tp-bar w40"></span>
                      <span class="tp-cards"><i></i><i></i><i></i></span>
                    </span>
                  </span>
                  <span class="theme-opt-label">${icon(t.icon, 14)}${esc(t.label)}</span>
                </button>`
              ).join('')}
            </div>
            <div class="hint" style="padding:0 22px 18px">${icon('info', 12)} “System” follows your operating system’s light or dark preference automatically.</div>
          </section>

          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">${icon('database', 18)} About this workspace</h2>
                <p class="card-sub">Installation details and runtime status</p>
              </div>
              <span class="about-ver">${icon('zap', 12)}v${esc(meta?.version || state.version || '1.0.0')}</span>
            </div>
            <div class="about-list" id="aboutList"></div>
            <div class="card-foot" style="justify-content:space-between">
              <a class="card-link" href="/activity">${icon('history', 13)}Audit log</a>
              <a class="card-link" href="/reports">${icon('bar-chart', 13)}Reports &amp; exports</a>
            </div>
          </section>
        </div>
      </div>`;

    paintAbout();
    paintDaysHint();
    paintDirty();
  }

  function paintAbout() {
    const host = body.querySelector('#aboutList');
    if (!host) return;
    const term = meta?.terminal || {};
    const ready = !!(term.cv2 && term.insightface && term.onnxruntime);
    const missing = [];
    if (!term.cv2) missing.push('OpenCV');
    if (!term.insightface) missing.push('InsightFace');
    if (!term.onnxruntime) missing.push('ONNX Runtime');
    host.innerHTML = `
      <div class="kv"><span class="k">Organisation</span><span class="v"><b style="color:var(--ink)">${esc(initial?.org_name || state.org_name)}</b></span></div>
      <div class="kv"><span class="k">Database file</span><span class="v"><code class="mono">${esc(meta?.db_file || 'attendance.db')}</code></span></div>
      <div class="kv"><span class="k">Workspace mode</span><span class="v">${meta?.demo ? `<span class="badge warning">${icon('sparkles', 12)}Demo data</span>` : `<span class="badge success">${icon('database', 12)}Live database</span>`}</span></div>
      <div class="kv"><span class="k">Face runtime</span><span class="v">${ready ? `<span class="badge success">${icon('check-circle', 12)}Ready</span>` : `<span class="badge warning" title="Missing: ${esc(missing.join(', ') || 'dependencies')}">${icon('alert-triangle', 12)}Not installed</span>`}</span></div>
      <div class="kv"><span class="k">Python</span><span class="v"><code class="mono">${esc(term.python_version || '—')}</code></span></div>
      <div class="kv"><span class="k">Attendance target</span><span class="v"><b style="color:var(--ink)">${fmtNum(initial?.attendance_target ?? 75)}%</b> · late after <code class="mono">${esc(initial?.late_after || '09:15')}</code></span></div>
      <div class="kv"><span class="k">Working days</span><span class="v">${(initial?.work_days || []).length ? DAY_ORDER.filter((d) => (initial?.work_days || []).includes(d)).map((d) => DAY_LABELS[d]).join(' · ') : '—'}</span></div>`;
  }

  function paintTheme() {
    const pref = themePref();
    body.querySelectorAll('#themeOpts [data-theme-opt]').forEach((b) => {
      const active = b.dataset.themeOpt === pref;
      b.classList.toggle('active', active);
      b.setAttribute('aria-pressed', String(active));
    });
  }

  /* ------------------------------------------------------------------ events */
  body.addEventListener('click', (e) => {
    const opt = e.target.closest('[data-theme-opt]');
    if (opt) {
      setThemePref(opt.dataset.themeOpt);
      paintTheme();
      toast(`Theme set to ${opt.dataset.themeOpt === 'system' ? 'system default' : opt.dataset.themeOpt}`, 'info', { duration: 1600 });
    }
  });

  const onTheme = () => paintTheme();
  window.addEventListener('attendify:theme', onTheme);
  ctx.onCleanup(() => window.removeEventListener('attendify:theme', onTheme));

  body.addEventListener('input', (e) => {
    if (e.target.closest('#setForm')) paintDirty();
  });
  body.addEventListener('change', (e) => {
    if (e.target.closest('#setDays')) {
      paintDaysHint();
      paintDirty();
    }
  });
  body.addEventListener('submit', (e) => {
    if (e.target.id === 'setForm') {
      e.preventDefault();
      save();
    }
  });
  body.addEventListener('click', (e) => {
    if (e.target.closest('#setReset')) resetForm();
  });

  load();
}
