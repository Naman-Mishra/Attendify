/* Attendify · Face terminal — launches the original enroll.py / recognize.py as managed jobs */
import { get, post } from '../api.js';
import { icon } from '../icons.js';
import {
  esc,
  fmtTime,
  fmtDate,
  relTime,
  parseDT,
  toast,
  copyText,
  setLoading,
  showFormError,
  clearFormError,
  emptyState,
  errorState,
  skeletonCard,
  errText,
} from '../ui.js';

const JOB_STATE = {
  running: { label: 'Running', cls: 'running' },
  finished: { label: 'Completed', cls: 'done' },
  failed: { label: 'Failed', cls: 'failed' },
  stopped: { label: 'Stopped', cls: '' },
};

function shellQuote(s) {
  const v = String(s ?? '');
  return /[\s"&()^]/.test(v) ? `"${v.replace(/"/g, '\\"')}"` : v;
}

function lineClass(line) {
  const s = String(line || '');
  if (/^Process exited/.test(s) || /^Starting…/.test(s)) return 'dim';
  if (/^\$ /.test(s) || /^\[attendify\]/i.test(s)) return 'sys';
  if (/\b(traceback|error|exception|failed|cannot|not found|no such)\b/i.test(s)) return 'err';
  if (/\b(warn(ing)?|deprecat|skipp?ed)\b/i.test(s)) return 'warn';
  if (/\b(saved|marked|success|done|complete[d]?|enrolled|check-?in|✓|✔)\b/i.test(s)) return 'ok';
  return '';
}

function logHTML(lines) {
  return (lines || []).map((l) => `<span class="ln ${lineClass(l)}">${esc(l)}</span>`).join('');
}

function elapsed(startIso, endIso) {
  const a = parseDT(startIso);
  if (!a) return '';
  const b = endIso ? parseDT(endIso) : new Date();
  if (!b) return '';
  const sec = Math.max(0, Math.round((b - a) / 1000));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return `${m}m ${s}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export default async function terminalPage(root, ctx) {
  let status = null; // { jobs, deps, ready }
  let students = [];
  let selectedJobId = null;
  let jobLog = [];
  let jobLogTotal = 0;
  let jobDetail = null;
  let disposed = false;
  let logTimer = null;
  let statusTimer = null;
  let logBusy = false;
  let starting = false;

  ctx.onCleanup(() => {
    disposed = true;
    clearTimeout(logTimer);
    clearTimeout(statusTimer);
  });

  root.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div class="page-head-left">
          <h1 class="page-title">${icon('scan-face', 24)}Face terminal</h1>
          <p class="page-sub">Start face enrollment and live recognition directly from the dashboard. The terminal runs your existing <code class="mono">enroll.py</code> and <code class="mono">recognize.py</code> scripts — a camera window opens on this computer.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary btn-icon" type="button" id="termRefresh" aria-label="Refresh terminal status" title="Refresh terminal status">${icon('refresh', 17)}</button>
          <a class="btn btn-secondary" href="/students?filter=no_face">${icon('users', 16)}Students without faces</a>
        </div>
      </div>
      <div id="termBody">
        <div class="term-layout">
          <div class="term-console"><div class="term-empty"><b>Loading terminal…</b></div></div>
          <div class="stack">${skeletonCard(240)}${skeletonCard(200)}</div>
        </div>
      </div>
    </div>`;

  const body = root.querySelector('#termBody');
  const refreshBtn = root.querySelector('#termRefresh');

  /* ------------------------------------------------------------------ load */
  async function loadAll({ silent = false } = {}) {
    try {
      const [st, stu] = await Promise.all([
        get('/terminal/status'),
        get('/students', { per_page: 100, sort: 'name' }),
      ]);
      if (disposed || !ctx.isCurrent()) return;
      status = st;
      students = stu.items || [];
      if (selectedJobId === null && status.jobs.length) selectedJobId = status.jobs[0].id;
      if (selectedJobId !== null && !status.jobs.some((j) => j.id === selectedJobId)) {
        selectedJobId = status.jobs.length ? status.jobs[0].id : null;
      }
      render();
      if (selectedJobId !== null) {
        const job = status.jobs.find((j) => j.id === selectedJobId);
        if (job) {
          jobLog = job.log || [];
          jobLogTotal = job.log_total || jobLog.length;
          jobDetail = job;
        }
      }
      paintConsole();
      schedulePoll();
      if (silent) toast('Terminal status refreshed', 'success', { duration: 1600 });
    } catch (err) {
      if (disposed) return;
      body.innerHTML = errorState(errText(err, 'Could not load the face terminal.'), { retry: true });
      body.querySelector('[data-retry]')?.addEventListener('click', () => loadAll());
    }
  }

  /* ------------------------------------------------------------------ render */
  function anyRunning() {
    return !!(status && status.jobs.some((j) => j.status === 'running'));
  }

  function render() {
    if (!status) return;
    const d = status.deps;
    const ready = status.ready;
    const qStudent = parseInt(ctx.query.student, 10) || null;
    const preStudent = students.find((s) => s.fk === qStudent) || null;
    const defaultStudent = preStudent || students.find((s) => !s.enrolled) || students[0] || null;
    const python = d.python || 'python';
    const enrollCmd = `${shellQuote(python)} enroll.py --id ${defaultStudent ? defaultStudent.student_id : 'S001'} --name ${shellQuote(defaultStudent ? defaultStudent.name : 'Student Name')} --samples 10 --camera 0`;
    const recogCmd = `${shellQuote(python)} recognize.py --threshold 0.4 --camera 0 --det 320 --every 3`;
    const missing = [];
    if (!d.cv2) missing.push('opencv-python (cv2)');
    if (!d.insightface) missing.push('insightface');
    if (!d.onnxruntime) missing.push('onnxruntime');
    if (!d.enroll_script) missing.push('enroll.py');
    if (!d.recognize_script) missing.push('recognize.py');

    body.innerHTML = `
      <div class="term-layout">
        <div class="stack">
          ${!ready ? `<div class="card" style="padding:14px 16px;border-color:var(--warning);background:var(--warning-bg)">
            <div class="row" style="gap:11px;align-items:flex-start">
              <span class="alert-ic warning" style="flex:none">${icon('alert-triangle', 17)}</span>
              <div>
                <b style="display:block;font-size:13.5px;color:var(--ink)">Face recognition runtime is not available in this Python environment</b>
                <span style="display:block;font-size:12.5px;color:var(--ink-2);line-height:1.55;margin-top:2px">Missing: ${esc(missing.join(', ') || 'runtime')}. This dashboard is running on Python ${esc(d.python_version || '')}. Launch buttons are disabled here, but you can still run the original scripts from a terminal that has OpenCV and InsightFace installed — copy the commands below.</span>
              </div>
            </div>
          </div>` : ''}

          <div class="term-console" id="termConsole" aria-live="polite">
            <div class="term-top">
              <span class="term-dots" aria-hidden="true"><i></i><i></i><i></i></span>
              <span class="term-top-title" id="termTitle">face-terminal</span>
              <span class="term-state" id="termState">Idle</span>
            </div>
            <div class="term-log" id="termLog"></div>
            <div class="term-foot" id="termFoot"></div>
          </div>

          <section class="card" id="termJobsCard">
            <div class="card-head">
              <div>
                <h2 class="card-title">Sessions</h2>
                <p class="card-sub">Terminal jobs started from this dashboard (kept until the server restarts)</p>
              </div>
            </div>
            <div class="term-jobs" id="termJobs"></div>
          </section>
        </div>

        <div class="stack">
          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">${icon('camera', 18)} Enroll a face</h2>
                <p class="card-sub">Runs <code class="mono">enroll.py</code> — captures several face samples for a student</p>
              </div>
            </div>
            <form class="setting-form" id="enrollForm" novalidate>
              <div id="enrollError" hidden></div>
              <div class="field">
                <label for="enStudent">Student</label>
                <select class="select" id="enStudent" ${students.length ? '' : 'disabled'}>
                  ${students.length
                    ? students
                        .map((s) => `<option value="${s.fk}" ${defaultStudent && s.fk === defaultStudent.fk ? 'selected' : ''}>${esc(s.name)} · ${esc(s.student_id)}${s.enrolled ? ` (${s.samples} samples)` : ' — not enrolled'}</option>`)
                        .join('')
                    : '<option value="">No students on the roster</option>'}
                </select>
                ${!students.length ? `<span class="hint">Add a student first — <a class="link" href="/students?new=1">open students</a>.</span>` : ''}
              </div>
              <div class="form-grid">
                <div class="field">
                  <label for="enSamples">Samples</label>
                  <select class="select" id="enSamples">
                    ${[5, 7, 10].map((n) => `<option value="${n}" ${n === 10 ? 'selected' : ''}>${n} samples</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label for="enCamera">Camera index</label>
                  <input class="input" id="enCamera" type="number" min="0" max="9" step="1" value="0">
                </div>
              </div>
              <button class="btn btn-primary btn-block" type="submit" id="enrollStart" ${!ready || !students.length ? 'disabled' : ''}>
                ${icon('play', 15)}<span>Start face enrollment</span>
              </button>
              <div class="hint">${icon('info', 12)} Look at the camera and slowly move your head while samples are captured. Existing samples for the student are replaced by <code class="mono">enroll.py</code>.</div>
            </form>
          </section>

          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">${icon('scan-face', 18)} Live recognition</h2>
                <p class="card-sub">Runs <code class="mono">recognize.py</code> — marks each recognised student once per day</p>
              </div>
            </div>
            <form class="setting-form" id="recogForm" novalidate>
              <div id="recogError" hidden></div>
              <div class="form-grid">
                <div class="field">
                  <label for="rgThreshold">Match threshold</label>
                  <input class="input" id="rgThreshold" type="number" min="0.2" max="0.8" step="0.01" value="0.4">
                  <span class="hint">0.20 – 0.80 · default 0.40</span>
                </div>
                <div class="field">
                  <label for="rgCamera">Camera index</label>
                  <input class="input" id="rgCamera" type="number" min="0" max="9" step="1" value="0">
                </div>
                <div class="field">
                  <label for="rgDet">Detection size</label>
                  <select class="select" id="rgDet">
                    ${[320, 480, 640, 960].map((n) => `<option value="${n}" ${n === 320 ? 'selected' : ''}>${n} px</option>`).join('')}
                  </select>
                </div>
                <div class="field">
                  <label for="rgEvery">Process every</label>
                  <select class="select" id="rgEvery">
                    ${[1, 2, 3, 5].map((n) => `<option value="${n}" ${n === 3 ? 'selected' : ''}>${n} frame${n === 1 ? '' : 's'}</option>`).join('')}
                  </select>
                </div>
              </div>
              <button class="btn btn-primary btn-block" type="submit" id="recogStart" ${!ready ? 'disabled' : ''}>
                ${icon('camera', 15)}<span>Start live recognition</span>
              </button>
              <div class="hint">${icon('info', 12)} A check-in after <b id="rgLateHint">the late cutoff</b> is automatically recorded as late. Recognised students are marked present once per day.</div>
            </form>
          </section>

          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">Runtime &amp; dependencies</h2>
                <p class="card-sub">Checked in the Python process serving this dashboard</p>
              </div>
              <span class="badge ${ready ? 'success' : 'warning'}">${ready ? 'Ready' : 'Unavailable'}</span>
            </div>
            <div class="card-body" style="padding-top:14px">
              <div class="dep-list">
                <div class="dep-row ${d.cv2 ? '' : 'missing'}">${icon(d.cv2 ? 'check-circle' : 'x-circle', 16, d.cv2 ? 'ok' : 'miss')}<b>opencv-python</b><span>${d.cv2 ? 'installed' : 'missing'}</span></div>
                <div class="dep-row ${d.insightface ? '' : 'missing'}">${icon(d.insightface ? 'check-circle' : 'x-circle', 16, d.insightface ? 'ok' : 'miss')}<b>insightface</b><span>${d.insightface ? 'installed' : 'missing'}</span></div>
                <div class="dep-row ${d.onnxruntime ? '' : 'missing'}">${icon(d.onnxruntime ? 'check-circle' : 'x-circle', 16, d.onnxruntime ? 'ok' : 'miss')}<b>onnxruntime</b><span>${d.onnxruntime ? 'installed' : 'missing'}</span></div>
                <div class="dep-row ${d.enroll_script ? '' : 'missing'}">${icon(d.enroll_script ? 'check-circle' : 'x-circle', 16, d.enroll_script ? 'ok' : 'miss')}<b>enroll.py</b><span>${d.enroll_script ? 'found' : 'missing'}</span></div>
                <div class="dep-row ${d.recognize_script ? '' : 'missing'}">${icon(d.recognize_script ? 'check-circle' : 'x-circle', 16, d.recognize_script ? 'ok' : 'miss')}<b>recognize.py</b><span>${d.recognize_script ? 'found' : 'missing'}</span></div>
                <div class="dep-row">${icon('terminal', 16)}<b>python ${esc(d.python_version || '')}</b><span title="${esc(python)}">${esc(python.length > 34 ? '…' + python.slice(-33) : python)}</span></div>
              </div>
            </div>
          </section>

          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">Run from a terminal</h2>
                <p class="card-sub">Same commands the buttons run — use these in an environment with the AI dependencies</p>
              </div>
            </div>
            <div class="card-body" style="padding-top:12px">
              <div class="cmd-label">${icon('user-plus', 14)}Enroll face samples</div>
              <div class="cmd-block" id="cmdEnroll">${esc(enrollCmd)}<button class="cmd-copy" type="button" data-copy="enroll" aria-label="Copy enroll command" title="Copy command">${icon('copy', 14)}</button></div>
              <div class="cmd-label">${icon('scan-face', 14)}Live recognition</div>
              <div class="cmd-block" id="cmdRecog">${esc(recogCmd)}<button class="cmd-copy" type="button" data-copy="recog" aria-label="Copy recognition command" title="Copy command">${icon('copy', 14)}</button></div>
              <div class="hint" style="margin-top:10px">${icon('info', 12)} Run these from the project folder. If your AI environment is a separate virtualenv, activate it first and then start the dashboard from it to enable the buttons.</div>
            </div>
          </section>
        </div>
      </div>`;

    bindForms();
    paintConsole();
    paintJobs();
    paintRuntimeHints();
  }

  function paintRuntimeHints() {
    // late cutoff hint is optional — the day endpoint isn't fetched here, so keep generic text
    const el = body.querySelector('#rgLateHint');
    if (el) el.textContent = 'the configured late cutoff';
  }

  /* ------------------------------------------------------------------ console */
  function currentJob() {
    return status ? status.jobs.find((j) => j.id === selectedJobId) || null : null;
  }

  function paintConsole() {
    const con = body.querySelector('#termConsole');
    if (!con) return;
    const job = jobDetail || currentJob();
    const logEl = con.querySelector('#termLog');
    const titleEl = con.querySelector('#termTitle');
    const stateEl = con.querySelector('#termState');
    const footEl = con.querySelector('#termFoot');
    const wasAtBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 48;

    if (!job) {
      titleEl.textContent = 'face-terminal';
      stateEl.className = 'term-state';
      stateEl.textContent = 'Idle';
      logEl.innerHTML = `<div class="term-empty">
        <span class="ic">${icon('terminal', 34)}</span>
        <b>No terminal session selected</b>
        <span>Start a face enrollment or live recognition session — its output will stream here. ${status && !status.ready ? 'The runtime is not installed in this environment, so use the copyable commands instead.' : ''}</span>
      </div>`;
      footEl.innerHTML = `<span class="term-foot-meta">ready when you are</span>`;
      return;
    }

    const st = JOB_STATE[job.status] || JOB_STATE.finished;
    titleEl.textContent = `${job.kind === 'enroll' ? 'enroll.py' : 'recognize.py'} · ${job.label}`;
    stateEl.className = `term-state ${st.cls}`;
    stateEl.innerHTML = `${job.status === 'running' ? '<i></i>' : ''}${st.label}`;
    if (!jobLog.length) {
      logEl.innerHTML = `<div class="term-empty"><span class="ic">${icon('terminal', 34)}</span><b>Waiting for output…</b><span>The process has started. Output will appear here as soon as it is printed.</span></div>`;
    } else {
      logEl.innerHTML = logHTML(jobLog);
    }
    if (wasAtBottom || job.status === 'running') logEl.scrollTop = logEl.scrollHeight;

    const meta = [`job #${job.id}`, `started ${fmtTime(job.started_at.slice(11, 16))}`, elapsed(job.started_at, job.ended_at) || ''].filter(Boolean).join(' · ');
    const exit = job.exit_code !== null && job.exit_code !== undefined ? `exit ${job.exit_code}` : '';
    footEl.innerHTML = `<span class="term-foot-meta">${esc(meta)}${exit ? ' · ' + esc(exit) : ''} · ${job.log_total} line${job.log_total === 1 ? '' : 's'}</span>
      <span class="row" style="gap:6px">
        ${job.status === 'running' ? `<button class="btn danger" type="button" data-stop="${job.id}">${icon('square', 13)}Stop session</button>` : `<button class="btn" type="button" data-clear-console>${icon('x', 13)}Clear view</button>`}
      </span>`;
  }

  function paintJobs() {
    const host = body.querySelector('#termJobs');
    if (!host) return;
    const jobs = status ? status.jobs : [];
    if (!jobs.length) {
      host.innerHTML = `<div class="hint" style="padding:8px 10px">No sessions yet. Start an enrollment or recognition session to see it here.</div>`;
      return;
    }
    host.innerHTML = jobs
      .map((j) => {
        const st = JOB_STATE[j.status] || JOB_STATE.finished;
        const ic = j.kind === 'enroll' ? 'user-plus' : 'scan-face';
        return `<button class="term-job ${j.status} ${j.id === selectedJobId ? 'active' : ''}" type="button" data-job="${j.id}">
          <span class="term-job-ic">${icon(ic, 16)}</span>
          <span class="term-job-main"><b>${esc(j.label)}</b><span>${esc(fmtDate(j.started_at.slice(0, 10), { weekday: false, year: false }))} · ${esc(fmtTime(j.started_at.slice(11, 16)))} · ${esc(st.label.toLowerCase())}${j.exit_code !== null && j.exit_code !== undefined && j.status !== 'finished' ? ` (exit ${j.exit_code})` : ''}</span></span>
          <span class="badge ${j.status === 'running' ? 'success' : j.status === 'failed' ? 'danger' : j.status === 'finished' ? 'primary' : 'neutral'}">${esc(st.label)}</span>
        </button>`;
      })
      .join('');
    host.querySelectorAll('[data-job]').forEach((btn) => {
      btn.addEventListener('click', () => selectJob(+btn.dataset.job));
    });
  }

  async function selectJob(id) {
    if (id === selectedJobId && jobDetail) return;
    selectedJobId = id;
    jobDetail = null;
    jobLog = [];
    jobLogTotal = 0;
    const job = status?.jobs.find((j) => j.id === id);
    if (job) {
      jobDetail = job;
      jobLog = job.log || [];
      jobLogTotal = job.log_total || jobLog.length;
    }
    paintJobs();
    paintConsole();
    try {
      const res = await get(`/terminal/jobs/${id}`);
      if (disposed || selectedJobId !== id) return;
      jobDetail = res.job;
      jobLog = res.job.log || [];
      jobLogTotal = res.job.log_total || jobLog.length;
      paintJobs();
      paintConsole();
      schedulePoll();
    } catch (err) {
      toast(errText(err, 'Could not load that session.'), 'error');
    }
  }

  /* ------------------------------------------------------------------ polling */
  function schedulePoll() {
    clearTimeout(logTimer);
    clearTimeout(statusTimer);
    if (disposed) return;
    const job = jobDetail || currentJob();
    if (!job) return;
    if (job.status === 'running') {
      logTimer = setTimeout(pollLog, 700);
      statusTimer = setTimeout(pollStatus, 2600);
    }
  }

  async function pollLog() {
    if (disposed || logBusy || selectedJobId === null) return;
    logBusy = true;
    const id = selectedJobId;
    const prevStatus = jobDetail?.status;
    try {
      const res = await get(`/terminal/jobs/${id}`, { since: jobLogTotal });
      if (disposed || selectedJobId !== id) return;
      const job = res.job;
      jobDetail = job;
      if (job.log && job.log.length) jobLog = jobLog.concat(job.log);
      if (jobLog.length > 400) jobLog = jobLog.slice(-400);
      jobLogTotal = job.log_total;
      // reflect in job list
      if (status) {
        const idx = status.jobs.findIndex((j) => j.id === id);
        if (idx >= 0) status.jobs[idx] = { ...status.jobs[idx], ...job, log: undefined };
      }
      if (job.status !== prevStatus || job.status !== 'running') {
        paintJobs();
      }
      paintConsole();
      if (job.status !== 'running' && prevStatus === 'running') {
        if (job.status === 'finished') toast('Terminal session finished.', 'success');
        else if (job.status === 'failed') toast(`Terminal session failed${job.exit_code !== null && job.exit_code !== undefined ? ` (exit ${job.exit_code})` : ''}. Check the console output.`, 'error');
        else toast('Terminal session stopped.', 'info');
        // Refresh runtime/status in case a session changed something
        refreshStatusQuietly();
      }
      if (job.status === 'running') {
        logTimer = setTimeout(pollLog, 700);
        if (!statusTimer) statusTimer = setTimeout(pollStatus, 2600);
      } else {
        schedulePoll();
      }
    } catch (err) {
      if (disposed) return;
      if (err.status === 404) {
        toast('That session is no longer available.', 'warning');
        loadAll();
      } else {
        logTimer = setTimeout(pollLog, 1600);
      }
    } finally {
      logBusy = false;
    }
  }

  async function pollStatus() {
    if (disposed) return;
    statusTimer = null;
    try {
      const st = await get('/terminal/status');
      if (disposed || !ctx.isCurrent()) return;
      status = st;
      const job = currentJob();
      if (job) {
        // keep the detailed job in sync
        if (jobDetail && jobDetail.id === job.id) {
          if (job.status !== jobDetail.status) {
            jobDetail = { ...jobDetail, ...job };
          }
        }
        paintJobs();
      }
      if (job && job.status === 'running') {
        statusTimer = setTimeout(pollStatus, 2600);
      }
    } catch {
      statusTimer = setTimeout(pollStatus, 4000);
    }
  }

  async function refreshStatusQuietly() {
    try {
      const st = await get('/terminal/status');
      if (disposed || !ctx.isCurrent()) return;
      status = st;
      paintJobs();
      // re-enable start buttons
      const enBtn = body.querySelector('#enrollStart');
      const rgBtn = body.querySelector('#recogStart');
      if (enBtn) enBtn.disabled = !st.ready || !students.length || anyRunning();
      if (rgBtn) rgBtn.disabled = !st.ready || anyRunning();
    } catch {
      /* ignore */
    }
  }

  /* ------------------------------------------------------------------ actions */
  function updateStartButtons() {
    const running = anyRunning();
    const enBtn = body.querySelector('#enrollStart');
    const rgBtn = body.querySelector('#recogStart');
    if (enBtn) enBtn.disabled = !status.ready || !students.length || running || starting;
    if (rgBtn) rgBtn.disabled = !status.ready || running || starting;
    const enTxt = enBtn?.querySelector('span');
    const rgTxt = rgBtn?.querySelector('span');
    if (enTxt) enTxt.textContent = running ? 'A session is already running' : 'Start face enrollment';
    if (rgTxt) rgTxt.textContent = running ? 'A session is already running' : 'Start live recognition';
  }

  async function startJob(kind) {
    if (starting || anyRunning()) return;
    const isEnroll = kind === 'enroll';
    const form = body.querySelector(isEnroll ? '#enrollForm' : '#recogForm');
    const errBox = body.querySelector(isEnroll ? '#enrollError' : '#recogError');
    const btn = body.querySelector(isEnroll ? '#enrollStart' : '#recogStart');
    clearFormError(errBox);
    let payload;
    if (isEnroll) {
      const fk = parseInt(body.querySelector('#enStudent').value, 10);
      const samples = parseInt(body.querySelector('#enSamples').value, 10);
      const camera = parseInt(body.querySelector('#enCamera').value, 10);
      if (!fk) return showFormError(errBox, 'Choose a student to enroll.');
      if (!(samples >= 1 && samples <= 10)) return showFormError(errBox, 'Samples must be between 1 and 10.');
      if (!(camera >= 0 && camera <= 9)) return showFormError(errBox, 'Camera index must be between 0 and 9.');
      payload = { student_fk: fk, samples, camera };
    } else {
      const threshold = parseFloat(body.querySelector('#rgThreshold').value);
      const camera = parseInt(body.querySelector('#rgCamera').value, 10);
      const det = parseInt(body.querySelector('#rgDet').value, 10);
      const every = parseInt(body.querySelector('#rgEvery').value, 10);
      if (!(threshold >= 0.2 && threshold <= 0.8)) return showFormError(errBox, 'Threshold must be between 0.20 and 0.80.');
      if (!(camera >= 0 && camera <= 9)) return showFormError(errBox, 'Camera index must be between 0 and 9.');
      payload = { threshold, camera, det, every };
    }
    starting = true;
    setLoading(btn, true);
    try {
      const res = await post(isEnroll ? '/terminal/enroll' : '/terminal/recognize', payload);
      if (disposed) return;
      const job = res.job;
      status.jobs = [job, ...status.jobs.filter((j) => j.id !== job.id)];
      selectedJobId = job.id;
      jobDetail = job;
      jobLog = job.log || [];
      jobLogTotal = job.log_total || jobLog.length;
      paintJobs();
      paintConsole();
      updateStartButtons();
      toast(isEnroll ? `Face enrollment started for ${job.label.split('·').pop().trim()}.` : 'Live face recognition started.', 'success');
      schedulePoll();
    } catch (err) {
      if (err.code === 'terminal_unavailable') {
        showFormError(errBox, err.message);
        // deps may have changed — reload quietly
        refreshStatusQuietly();
      } else {
        showFormError(errBox, errText(err, 'Could not start the session.'));
      }
    } finally {
      starting = false;
      setLoading(btn, false);
      if (status) updateStartButtons();
    }
  }

  async function stopJob(id) {
    try {
      const res = await post(`/terminal/jobs/${id}/stop`);
      if (disposed) return;
      toast('Stop requested — the camera window will close.', 'info');
      if (jobDetail && jobDetail.id === id) {
        jobDetail = { ...jobDetail, ...res.job, log: jobDetail.log };
        jobLog = res.job.log || jobLog;
        jobLogTotal = res.job.log_total || jobLogTotal;
      }
      const idx = status.jobs.findIndex((j) => j.id === id);
      if (idx >= 0) status.jobs[idx] = { ...status.jobs[idx], ...res.job, log: undefined };
      paintJobs();
      paintConsole();
      schedulePoll();
    } catch (err) {
      toast(errText(err, 'Could not stop the session.'), 'error');
    }
  }

  function bindForms() {
    const enrollForm = body.querySelector('#enrollForm');
    const recogForm = body.querySelector('#recogForm');
    enrollForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      startJob('enroll');
    });
    recogForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      startJob('recognize');
    });
    // update the enroll command when the student changes
    const stuSel = body.querySelector('#enStudent');
    stuSel?.addEventListener('change', () => {
      const s = students.find((x) => x.fk === +stuSel.value);
      const cmdEl = body.querySelector('#cmdEnroll');
      if (s && cmdEl) {
        const python = status.deps.python || 'python';
        const cmd = `${shellQuote(python)} enroll.py --id ${s.student_id} --name ${shellQuote(s.name)} --samples ${body.querySelector('#enSamples')?.value || 10} --camera ${body.querySelector('#enCamera')?.value || 0}`;
        cmdEl.innerHTML = `${esc(cmd)}<button class="cmd-copy" type="button" data-copy="enroll" aria-label="Copy enroll command" title="Copy command">${icon('copy', 14)}</button>`;
      }
    });
    updateStartButtons();
  }

  /* ------------------------------------------------------------------ delegated events */
  body.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) {
      const target = copyBtn.closest('.cmd-block');
      const text = target ? target.textContent.replace(/\s*$/, '') : '';
      const ok = await copyText(text.trim());
      toast(ok ? 'Command copied to clipboard' : 'Could not copy — select the command manually', ok ? 'success' : 'warning', { duration: 1800 });
      return;
    }
    const stopBtn = e.target.closest('[data-stop]');
    if (stopBtn) {
      stopJob(+stopBtn.dataset.stop);
      return;
    }
    if (e.target.closest('[data-clear-console]')) {
      selectedJobId = null;
      jobDetail = null;
      jobLog = [];
      jobLogTotal = 0;
      paintJobs();
      paintConsole();
      return;
    }
  });

  refreshBtn.addEventListener('click', async () => {
    if (refreshBtn.classList.contains('is-loading')) return;
    refreshBtn.classList.add('is-loading');
    refreshBtn.disabled = true;
    await loadAll({ silent: true });
    refreshBtn.classList.remove('is-loading');
    refreshBtn.disabled = false;
  });

  loadAll();
}
