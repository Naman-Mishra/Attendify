/* Attendify · My profile — personal details, password and session info */
import { patch, post } from '../api.js';
import { icon } from '../icons.js';
import { state, setUser } from '../state.js';
import {
  esc,
  fmtDate,
  fmtDT,
  relTime,
  avatar,
  toast,
  setLoading,
  showFormError,
  clearFormError,
  pwMeterHTML,
  errText,
} from '../ui.js';

function roleBadge(role) {
  return role === 'admin'
    ? `<span class="role-badge admin">${icon('shield', 12)}Administrator</span>`
    : `<span class="role-badge operator">${icon('user', 12)}Operator</span>`;
}

export default async function profilePage(root, ctx) {
  let disposed = false;
  let savingProfile = false;
  let savingPassword = false;

  ctx.onCleanup(() => {
    disposed = true;
  });

  root.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div class="page-head-left">
          <h1 class="page-title">${icon('circle-user', 24)}My profile</h1>
          <p class="page-sub">Manage how your name appears across the workspace and keep your account secure.</p>
        </div>
      </div>

      <div class="account-layout">
        <div class="stack">
          <section class="card account-hero" id="accHero"></section>
          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">${icon('lock', 18)} Session &amp; security</h2>
                <p class="card-sub">How this dashboard keeps your account protected</p>
              </div>
            </div>
            <div class="card-body" style="gap:11px;padding-top:14px">
              <div class="kv"><span class="k">Session</span><span class="v">Signed in with an HTTP-only session cookie; every change requires a CSRF token.</span></div>
              <div class="kv"><span class="k">Passwords</span><span class="v">Stored only as salted hashes — never in plain text or in the activity log.</span></div>
              <div class="kv"><span class="k">Sign-in protection</span><span class="v">Repeated failed sign-in attempts are temporarily throttled.</span></div>
              <div class="kv"><span class="k">Audit trail</span><span class="v">Profile edits, password changes and sign-ins are recorded in the <a class="link" href="/activity">activity log</a>.</span></div>
            </div>
          </section>
        </div>

        <div class="stack">
          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">${icon('user', 18)} Profile details</h2>
                <p class="card-sub">Your display name is shown on marks you make and in the activity log.</p>
              </div>
            </div>
            <form class="setting-form" id="profForm" novalidate autocomplete="off">
              <div id="profError" hidden></div>
              <div class="form-grid">
                <div class="field span-2">
                  <label for="pfName">Display name</label>
                  <input class="input" id="pfName" name="display_name" type="text" maxlength="60" placeholder="Your full name" required>
                </div>
                <div class="field span-2">
                  <label for="pfEmail">Email <span class="faint" style="font-weight:500">(optional)</span></label>
                  <input class="input" id="pfEmail" name="email" type="email" maxlength="120" placeholder="you@school.edu">
                  <span class="hint">Used only to identify your account — Attendify does not send email.</span>
                </div>
                <div class="field">
                  <label for="pfUser">Username</label>
                  <input class="input" id="pfUser" type="text" disabled>
                  <span class="hint">Usernames can’t be changed.</span>
                </div>
                <div class="field">
                  <label for="pfRole">Role</label>
                  <input class="input" id="pfRole" type="text" disabled>
                  <span class="hint">Ask an administrator to change your role.</span>
                </div>
              </div>
              <div class="row" style="justify-content:flex-end;gap:9px;padding-top:2px">
                <button class="btn btn-secondary btn-sm" type="button" id="pfReset">${icon('undo', 14)}Reset</button>
                <button class="btn btn-primary btn-sm" type="submit" id="pfSave">${icon('save', 15)}<span>Save profile</span></button>
              </div>
            </form>
          </section>

          <section class="card">
            <div class="card-head">
              <div>
                <h2 class="card-title">${icon('key', 18)} Change password</h2>
                <p class="card-sub">Use at least 6 characters with a letter and a number. Longer passphrases are stronger.</p>
              </div>
            </div>
            <form class="setting-form" id="pwForm" novalidate autocomplete="off">
              <div id="pwError" hidden></div>
              <div class="field">
                <label for="pwCur">Current password</label>
                <input class="input" id="pwCur" name="current_password" type="password" maxlength="128" placeholder="Enter your current password" autocomplete="current-password" required>
              </div>
              <div class="form-grid">
                <div class="field">
                  <label for="pwNew">New password</label>
                  <input class="input" id="pwNew" name="new_password" type="password" maxlength="128" placeholder="At least 6 characters" autocomplete="new-password" required>
                </div>
                <div class="field">
                  <label for="pwNew2">Confirm new password</label>
                  <input class="input" id="pwNew2" name="confirm_password" type="password" maxlength="128" placeholder="Repeat the new password" autocomplete="new-password" required>
                </div>
                <div class="field span-2 pw-strength" id="pwMeter">${pwMeterHTML('')}</div>
              </div>
              <div class="row" style="justify-content:flex-end;padding-top:2px">
                <button class="btn btn-primary btn-sm" type="submit" id="pwSave">${icon('lock', 15)}<span>Update password</span></button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const hero = $('#accHero');
  const pfName = $('#pfName');
  const pfEmail = $('#pfEmail');
  const pfUser = $('#pfUser');
  const pfRole = $('#pfRole');
  const profForm = $('#profForm');
  const profErr = $('#profError');
  const pwForm = $('#pwForm');
  const pwErr = $('#pwError');
  const pwCur = $('#pwCur');
  const pwNew = $('#pwNew');
  const pwNew2 = $('#pwNew2');

  function paintHero() {
    const u = state.user;
    if (!u) return;
    hero.innerHTML = `
      ${avatar(u.display_name || u.username, 'xl')}
      <h2>${esc(u.display_name || u.username)}</h2>
      <div class="acc-user">@${esc(u.username)}</div>
      <div class="acc-badges">
        ${roleBadge(u.role)}
        ${u.active === false ? `<span class="badge neutral">${icon('circle-slash', 12)}Disabled</span>` : `<span class="badge success">${icon('check-circle', 12)}Active account</span>`}
      </div>
      <div class="account-meta">
        <div class="kv"><span class="k">${icon('at-sign', 13)} Username</span><span class="v"><code class="mono">${esc(u.username)}</code></span></div>
        <div class="kv"><span class="k">${icon('mail', 13)} Email</span><span class="v">${u.email ? esc(u.email) : '<span class="faint">Not set</span>'}</span></div>
        <div class="kv"><span class="k">${icon('shield', 13)} Role</span><span class="v">${u.role === 'admin' ? 'Administrator — full access' : 'Operator — daily attendance'}</span></div>
        <div class="kv"><span class="k">${icon('calendar', 13)} Member since</span><span class="v">${u.created_at ? esc(fmtDate(u.created_at.slice(0, 10), { weekday: false, year: true })) : '—'}</span></div>
        <div class="kv"><span class="k">${icon('log-in', 13)} Last sign-in</span><span class="v" title="${u.last_login_at ? esc(fmtDT(u.last_login_at, { year: true })) : ''}">${u.last_login_at ? esc(relTime(u.last_login_at)) : '<span class="faint">This session</span>'}</span></div>
      </div>`;
  }

  function fillForm() {
    const u = state.user;
    if (!u) return;
    pfName.value = u.display_name || '';
    pfEmail.value = u.email || '';
    pfUser.value = u.username || '';
    pfRole.value = u.role === 'admin' ? 'Administrator' : 'Operator';
  }

  function profileDirty() {
    const u = state.user;
    if (!u) return false;
    return pfName.value.trim() !== (u.display_name || '') || pfEmail.value.trim() !== (u.email || '');
  }

  function paintProfileButtons() {
    $('#pfSave').disabled = savingProfile || !profileDirty();
    $('#pfReset').disabled = savingProfile || !profileDirty();
  }

  /* ------------------------------------------------------------------ profile save */
  profForm.addEventListener('input', paintProfileButtons);
  $('#pfReset').addEventListener('click', () => {
    clearFormError(profErr);
    fillForm();
    paintProfileButtons();
  });
  profForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (savingProfile) return;
    clearFormError(profErr);
    const display_name = pfName.value.trim();
    const email = pfEmail.value.trim();
    if (display_name.length < 2 || display_name.length > 60) return showFormError(profErr, 'Display name must be between 2 and 60 characters.');
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return showFormError(profErr, 'Enter a valid email address, or leave it blank.');
    if (!profileDirty()) return;
    savingProfile = true;
    const btn = $('#pfSave');
    setLoading(btn, true);
    try {
      const res = await patch('/auth/profile', { display_name, email });
      if (disposed) return;
      // API returns the fresh user incl. csrf token
      setUser({ ...state.user, ...res.user });
      state.user = { ...state.user, ...res.user };
      ctx.refreshShell();
      fillForm();
      paintHero();
      toast('Profile updated.', 'success');
    } catch (err) {
      showFormError(profErr, errText(err, 'Could not update your profile.'));
    } finally {
      savingProfile = false;
      setLoading(btn, false);
      paintProfileButtons();
    }
  });

  /* ------------------------------------------------------------------ password */
  pwNew.addEventListener('input', () => {
    $('#pwMeter').innerHTML = pwMeterHTML(pwNew.value);
  });
  [pwCur, pwNew, pwNew2].forEach((inp) => inp.addEventListener('input', () => clearFormError(pwErr)));
  pwForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (savingPassword) return;
    clearFormError(pwErr);
    const current_password = pwCur.value;
    const new_password = pwNew.value;
    const confirm_password = pwNew2.value;
    if (!current_password) return showFormError(pwErr, 'Enter your current password.');
    if (new_password.length < 6 || !/[A-Za-z]/.test(new_password) || !/\d/.test(new_password)) return showFormError(pwErr, 'New password must be at least 6 characters and include a letter and a number.');
    if (new_password === current_password) return showFormError(pwErr, 'Choose a new password that is different from your current one.');
    if (new_password !== confirm_password) return showFormError(pwErr, 'The new passwords do not match.');
    savingPassword = true;
    const btn = $('#pwSave');
    setLoading(btn, true);
    try {
      const res = await post('/auth/change-password', { current_password, new_password, confirm_password });
      if (disposed) return;
      pwForm.reset();
      $('#pwMeter').innerHTML = pwMeterHTML('');
      toast(res.message || 'Password updated.', 'success');
    } catch (err) {
      showFormError(pwErr, errText(err, 'Could not update your password.'));
    } finally {
      savingPassword = false;
      setLoading(btn, false);
    }
  });

  paintHero();
  fillForm();
  paintProfileButtons();
  ctx.setTitle('My profile', `${state.user?.display_name || state.user?.username || ''} · ${state.user?.role === 'admin' ? 'Administrator' : 'Operator'}`);
}
