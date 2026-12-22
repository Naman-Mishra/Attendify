/* Attendify · Authentication screens (sign in + first-run administrator setup) */
import { post } from '../api.js';
import { icon } from '../icons.js';
import { esc, toast, setLoading, showFormError, clearFormError, pwMeterHTML, errText } from '../ui.js';
import { resolvedTheme, toggleTheme } from '../state.js';

function heroHTML(orgName) {
  return `
  <section class="auth-hero" aria-hidden="true">
    <div class="orb orb-1"></div><div class="orb orb-2"></div><div class="orb orb-3"></div>
    <div class="auth-hero-inner">
      <div class="auth-brand">
        <span class="brand-mark">${icon('scan-face', 22, '', 2.1)}</span>
        <span class="auth-brand-name">Attendify</span>
      </div>
      <div class="auth-hero-copy">
        <span class="auth-eyebrow"><span class="dot">${icon('zap', 11)}</span>Face attendance · Web dashboard</span>
        <h1 class="auth-headline">Attendance that<br><span class="grad-text">runs itself.</span></h1>
        <p class="auth-lead">A live view of ${esc(orgName || 'your organisation')} — face check-ins, the daily register, trends and reports in one calm workspace, built on top of your existing Attendify database.</p>
        <div class="auth-features">
          <div class="auth-feature"><span class="auth-feature-ic">${icon('scan-face', 17)}</span><div><strong>Face check-ins</strong><span>Runs your existing recognize.py engine — marks each student once a day</span></div></div>
          <div class="auth-feature"><span class="auth-feature-ic">${icon('calendar-check', 17)}</span><div><strong>One-tap daily register</strong><span>Mark present, late, leave or absent, with bulk actions and notes</span></div></div>
          <div class="auth-feature"><span class="auth-feature-ic">${icon('bar-chart', 17)}</span><div><strong>Trends &amp; exports</strong><span>Weekly and monthly insight, calendar heatmaps and CSV reports</span></div></div>
        </div>
        <div class="auth-visual">
          <div class="auth-mock">
            <div class="mock-head"><span>Today’s attendance</span><span class="mock-live"><i></i>Live</span></div>
            <div class="mock-big">92.4<span>%</span></div>
            <div class="mock-bars">
              <i style="height:62%"></i><i style="height:78%"></i><i style="height:54%"></i><i style="height:86%"></i><i style="height:72%"></i><i style="height:90%"></i><i style="height:96%"></i>
            </div>
            <div class="mock-foot"><span class="mock-avs"><span>AM</span><span>RK</span><span>SP</span><span>+9</span></span><span>38 of 42 marked</span></div>
          </div>
          <div class="auth-float auth-float-1">${icon('check-circle', 16)}<div>Face check-in<span> · 09:12 AM</span></div></div>
          <div class="auth-float auth-float-2">${icon('alert-triangle', 16)}<div>3 students below target<span> · review</span></div></div>
        </div>
      </div>
      <div class="auth-foot"><span>Attendify v2.0 · Local-first</span><span>Your data never leaves this computer</span></div>
    </div>
  </section>`;
}

function themeButtonHTML() {
  return `<button class="topbar-icon" type="button" id="authTheme" aria-label="Toggle colour theme" title="Toggle light / dark theme">${icon(resolvedTheme() === 'dark' ? 'sun' : 'moon', 18)}</button>`;
}

function bindTheme(root) {
  const btn = root.querySelector('#authTheme');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const next = toggleTheme();
    btn.innerHTML = icon(next === 'dark' ? 'sun' : 'moon', 18);
  });
}

function bindPwToggles(root) {
  root.querySelectorAll('[data-pw-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = btn.closest('.input-icon').querySelector('input');
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = icon(show ? 'eye-off' : 'eye', 17);
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  });
}

/* --------------------------------------------------------------------------
   Sign in
   -------------------------------------------------------------------------- */
function renderLogin(root, ctx) {
  const { org_name, demo, demo_credentials, version } = ctx.authState;
  document.title = 'Sign in · Attendify';
  const demoBlock =
    demo && demo_credentials
      ? `<div class="auth-demo">${icon('sparkles', 16)}<div>
          <b>Demo workspace</b> — sign in with <code>${esc(demo_credentials.username)}</code> / <code>${esc(demo_credentials.password)}</code> for administrator access${demo ? ', or <code>priya</code> / <code>operator123</code> for the operator view' : ''}.
          <button type="button" id="fillDemo">Fill demo admin</button>
        </div></div>`
      : '';
  root.innerHTML = `
  <div class="auth">
    ${heroHTML(org_name)}
    <section class="auth-panel">
      <div class="auth-panel-top">${themeButtonHTML()}</div>
      <div class="auth-card">
        <span class="auth-kicker">${icon('log-in', 13)}Welcome back</span>
        <h2 class="auth-title">Sign in to Attendify</h2>
        <p class="auth-sub">Use your administrator or operator account to open the dashboard${org_name ? ` for <strong style="color:var(--ink-2)">${esc(org_name)}</strong>` : ''}.</p>
        <form class="auth-form" id="loginForm" novalidate>
          <div id="loginError" hidden></div>
          <div class="field">
            <label for="loginUser">Username</label>
            <div class="input-icon">${icon('user', 17)}<input class="input" id="loginUser" name="username" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="e.g. PK Mishra" required maxlength="32"></div>
          </div>
          <div class="field">
            <label for="loginPass">Password</label>
            <div class="input-icon has-trailing">${icon('lock', 17)}<input class="input" id="loginPass" name="password" type="password" autocomplete="current-password" placeholder="Enter your password" required maxlength="128">
              <button class="input-trailing" type="button" data-pw-toggle aria-label="Show password">${icon('eye', 17)}</button>
            </div>
          </div>
          <div class="auth-row">
            <label class="check"><input type="checkbox" name="remember" checked><span>Keep me signed in on this device</span></label>
          </div>
          <button class="btn btn-primary btn-block auth-submit" type="submit" id="loginSubmit">${icon('log-in', 17)}<span>Sign in</span></button>
        </form>
        ${demoBlock}
        <p class="auth-legal">First run? An administrator account is created when the dashboard starts for the first time. ${version ? `<br>Attendify v${esc(version)}` : ''}</p>
      </div>
    </section>
  </div>`;

  bindTheme(root);
  bindPwToggles(root);
  const form = root.querySelector('#loginForm');
  const errBox = root.querySelector('#loginError');
  const submit = root.querySelector('#loginSubmit');
  const userInput = root.querySelector('#loginUser');
  const passInput = root.querySelector('#loginPass');
  setTimeout(() => userInput.focus(), 60);

  root.querySelector('#fillDemo')?.addEventListener('click', () => {
    if (!demo_credentials) return;
    userInput.value = demo_credentials.username;
    passInput.value = demo_credentials.password;
    passInput.focus();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFormError(errBox);
    const username = userInput.value.trim();
    const password = passInput.value;
    if (!username || !password) {
      showFormError(errBox, 'Enter both your username and password.');
      (!username ? userInput : passInput).focus();
      return;
    }
    setLoading(submit, true);
    try {
      const res = await post('/auth/login', { username, password, remember: form.remember.checked }, { silent401: true });
      toast(`Welcome back, ${res.user.display_name || res.user.username}.`, 'success', { duration: 2400 });
      ctx.onSuccess(res);
    } catch (err) {
      setLoading(submit, false);
      showFormError(errBox, errText(err, 'Sign in failed. Please try again.'));
      passInput.select();
    }
  });
}

/* --------------------------------------------------------------------------
   First-run setup
   -------------------------------------------------------------------------- */
function renderSetup(root, ctx) {
  document.title = 'Set up Attendify';
  root.innerHTML = `
  <div class="auth">
    ${heroHTML(ctx.authState.org_name)}
    <section class="auth-panel">
      <div class="auth-panel-top">${themeButtonHTML()}</div>
      <div class="auth-card wide">
        <div class="setup-steps">
          <div class="setup-step active"><i>1</i><span>Administrator account</span></div>
          <div class="setup-step"><i>2</i><span>Open dashboard</span></div>
        </div>
        <span class="auth-kicker">${icon('sparkles', 13)}First-time setup</span>
        <h2 class="auth-title">Create your administrator account</h2>
        <p class="auth-sub">Attendify is connected to your attendance database. Set up the first administrator — this one-time step only appears while no dashboard accounts exist.</p>
        <form class="auth-form" id="setupForm" novalidate>
          <div id="setupError" hidden></div>
          <div class="form-grid">
            <div class="field">
              <label for="suName">Full name</label>
              <div class="input-icon">${icon('user', 17)}<input class="input" id="suName" name="display_name" type="text" autocomplete="name" placeholder="e.g. Naman Mishra" required maxlength="60"></div>
            </div>
            <div class="field">
              <label for="suUser">Username</label>
              <div class="input-icon">${icon('at-sign', 17)}<input class="input" id="suUser" name="username" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="e.g. PK Mishra" required maxlength="32"></div>
            </div>
            <div class="field span-2">
              <label for="suEmail">Email <span class="optional">optional</span></label>
              <div class="input-icon">${icon('mail', 17)}<input class="input" id="suEmail" name="email" type="email" autocomplete="email" placeholder="you@school.edu" maxlength="120"></div>
            </div>
            <div class="field span-2">
              <label for="suPass">Password</label>
              <div class="input-icon has-trailing">${icon('lock', 17)}<input class="input" id="suPass" name="password" type="password" autocomplete="new-password" placeholder="At least 6 characters, with a letter and a number" required maxlength="128">
                <button class="input-trailing" type="button" data-pw-toggle aria-label="Show password">${icon('eye', 17)}</button>
              </div>
              <div id="pwMeter">${pwMeterHTML('')}</div>
            </div>
            <div class="field span-2">
              <label for="suPass2">Confirm password</label>
              <div class="input-icon">${icon('lock', 17)}<input class="input" id="suPass2" name="confirm_password" type="password" autocomplete="new-password" placeholder="Repeat your password" required maxlength="128"></div>
            </div>
          </div>
          <button class="btn btn-primary btn-block auth-submit" type="submit" id="setupSubmit">${icon('check-circle', 17)}<span>Create account &amp; open dashboard</span></button>
        </form>
        <p class="auth-legal">Only the first account is created here and it receives administrator rights. You can add operators or more admins later from <strong>Users</strong>. Passwords are stored salted &amp; hashed.</p>
      </div>
    </section>
  </div>`;

  bindTheme(root);
  bindPwToggles(root);
  const form = root.querySelector('#setupForm');
  const errBox = root.querySelector('#setupError');
  const submit = root.querySelector('#setupSubmit');
  const nameI = root.querySelector('#suName');
  const userI = root.querySelector('#suUser');
  const emailI = root.querySelector('#suEmail');
  const passI = root.querySelector('#suPass');
  const pass2I = root.querySelector('#suPass2');
  const meter = root.querySelector('#pwMeter');
  setTimeout(() => nameI.focus(), 60);

  passI.addEventListener('input', () => {
    meter.innerHTML = pwMeterHTML(passI.value);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFormError(errBox);
    const display_name = nameI.value.trim();
    const username = userI.value.trim();
    const email = emailI.value.trim();
    const password = passI.value;
    const confirm_password = pass2I.value;
    if (display_name.length < 2) return showFormError(errBox, 'Enter your full name (at least 2 characters).') || nameI.focus();
    if (!/^[A-Za-z0-9._ -]{3,32}$/.test(username)) {
      showFormError(errBox, 'Username must be 3–32 characters using letters, numbers, spaces, dots, dashes or underscores.');
      userI.focus();
      return;
    }
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      showFormError(errBox, 'Enter a valid email address, or leave it empty.');
      emailI.focus();
      return;
    }
    if (password.length < 6 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      showFormError(errBox, 'Password must be at least 6 characters and include a letter and a number.');
      passI.focus();
      return;
    }
    if (password !== confirm_password) {
      showFormError(errBox, 'The passwords do not match. Please re-type the confirmation.');
      pass2I.focus();
      return;
    }
    setLoading(submit, true);
    try {
      const res = await post('/auth/setup', { display_name, username, email, password, confirm_password }, { silent401: true });
      toast('Administrator account created. Welcome to Attendify!', 'success', { duration: 3000 });
      ctx.onSuccess(res);
    } catch (err) {
      setLoading(submit, false);
      if (err.code === 'setup_completed' || /already been completed/i.test(err.message || '')) {
        showFormError(errBox, 'Setup was already completed. Reloading the sign-in page…');
        setTimeout(() => location.reload(), 1100);
        return;
      }
      showFormError(errBox, errText(err, 'Could not create the account. Please try again.'));
    }
  });
}

export default function authPage(root, ctx) {
  if (ctx.authState.mode === 'setup') renderSetup(root, ctx);
  else renderLogin(root, ctx);
}
