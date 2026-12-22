/* Attendify · Users & access (admin) — manage dashboard accounts and roles */
import { get, post, patch, del } from '../api.js';
import { icon } from '../icons.js';
import { state, setUser } from '../state.js';
import {
  esc,
  fmtDate,
  fmtDT,
  relTime,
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
  pwMeterHTML,
  errText,
} from '../ui.js';

const ROLES = {
  admin: {
    label: 'Administrator',
    desc: 'Full access to every workspace feature, including people, settings and the face terminal.',
    perms: [
      ['Manage students & attendance', true],
      ['Open the face terminal', true],
      ['Export reports & view audit log', true],
      ['Change workspace settings', true],
      ['Create, edit & remove users', true],
      ['Delete students', true],
    ],
  },
  operator: {
    label: 'Operator',
    desc: 'Day-to-day attendance work — registers, student records, reports and the face terminal.',
    perms: [
      ['Manage students & attendance', true],
      ['Open the face terminal', true],
      ['Export reports & view audit log', true],
      ['Change workspace settings', false],
      ['Create, edit & remove users', false],
      ['Delete students', false],
    ],
  },
};

function roleBadge(role) {
  const r = ROLES[role] || ROLES.operator;
  return `<span class="role-badge ${role === 'admin' ? 'admin' : 'operator'}">${icon(role === 'admin' ? 'shield' : 'user', 12)}${esc(r.label)}</span>`;
}

function permGrid(role) {
  const r = ROLES[role] || ROLES.operator;
  return `<div class="perm-grid">
    ${r.perms
      .map(
        ([label, yes]) =>
          `<div class="perm-item"><span class="ic ${yes ? 'yes' : 'no'}">${icon(yes ? 'check-circle' : 'x-circle', 15)}</span><span>${esc(label)}</span></div>`
      )
      .join('')}
  </div>`;
}

function roleOptions(selected) {
  return Object.entries(ROLES)
    .map(([key, r]) => `<option value="${key}" ${key === selected ? 'selected' : ''}>${esc(r.label)}</option>`)
    .join('');
}

export default async function usersPage(root, ctx) {
  let items = [];
  let disposed = false;
  let loading = false;

  ctx.onCleanup(() => {
    disposed = true;
  });

  root.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div class="page-head-left">
          <h1 class="page-title">${icon('shield', 24)}Users &amp; access <span class="title-count" id="usersCount">—</span></h1>
          <p class="page-sub">Control who can sign in to this Attendify workspace. Administrators manage everything; operators handle daily attendance.</p>
        </div>
        <div class="page-actions">
          <button class="btn btn-secondary btn-icon" type="button" id="usersRefresh" aria-label="Refresh users" title="Refresh users">${icon('refresh', 17)}</button>
          <button class="btn btn-primary" type="button" id="addUser">${icon('user-plus', 16)}Add user</button>
        </div>
      </div>

      <div class="kpi-row" id="userStats" style="margin-bottom:16px">
        <div class="kpi"><div class="kpi-top"><span>Total accounts</span><span class="kpi-ic">${icon('users', 16)}</span></div><b id="usTotal">—</b><div class="kpi-sub"><span>People who can access this workspace</span></div></div>
        <div class="kpi"><div class="kpi-top"><span>Administrators</span><span class="kpi-ic">${icon('shield', 16)}</span></div><b id="usAdmins">—</b><div class="kpi-sub"><span>Full access including settings &amp; users</span></div></div>
        <div class="kpi"><div class="kpi-top"><span>Operators</span><span class="kpi-ic">${icon('user', 16)}</span></div><b id="usOps">—</b><div class="kpi-sub"><span>Attendance, students, reports &amp; terminal</span></div></div>
        <div class="kpi"><div class="kpi-top"><span>Disabled</span><span class="kpi-ic">${icon('lock', 16)}</span></div><b id="usOff">—</b><div class="kpi-sub"><span>Accounts that cannot sign in</span></div></div>
      </div>

      <section class="card">
        <div class="table-wrap" id="usersTable">${skeletonRows(4)}</div>
      </section>

      <div class="card" style="margin-top:16px;padding:16px 20px">
        <div class="row" style="gap:12px;align-items:flex-start">
          <span class="alert-ic info" style="flex:none">${icon('info', 16)}</span>
          <div class="hint" style="margin:0">
            <b style="color:var(--ink-2)">How roles work.</b> Administrators can change workspace settings, manage user accounts and delete students. Operators can record attendance, manage the roster, run the face terminal, export reports and review the activity log. You can’t demote, deactivate or delete your own account, and at least one active administrator must always remain.
          </div>
        </div>
      </div>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const tableWrap = $('#usersTable');

  function paintStats() {
    $('#usTotal').textContent = items.length;
    $('#usAdmins').textContent = items.filter((u) => u.role === 'admin' && u.active).length;
    $('#usOps').textContent = items.filter((u) => u.role === 'operator').length;
    $('#usOff').textContent = items.filter((u) => !u.active).length;
    $('#usersCount').textContent = items.length;
  }

  function paintTable() {
    if (!items.length) {
      tableWrap.innerHTML = emptyState({ iconName: 'users', title: 'No users yet', text: 'Create an account to let a colleague sign in.', compact: true });
      return;
    }
    tableWrap.innerHTML = `<table class="tbl users-tbl">
      <thead>
        <tr>
          <th>User</th>
          <th>Role</th>
          <th>Status</th>
          <th>Last sign-in</th>
          <th>Created</th>
          <th style="width:52px"></th>
        </tr>
      </thead>
      <tbody>
        ${items
          .map((u) => {
            const self = u.id === state.user.id;
            return `<tr data-user="${u.id}" style="${u.active ? '' : 'opacity:.62'}">
              <td>
                <div class="user-cell">
                  ${avatar(u.display_name || u.username, 'sm')}
                  <div class="user-cell-text">
                    <b>${esc(u.display_name || u.username)}</b>
                    <span>@${esc(u.username)}${u.email ? ` · ${esc(u.email)}` : ''}</span>
                  </div>
                  ${self ? '<span class="badge primary" style="flex:none">You</span>' : ''}
                </div>
              </td>
              <td>${roleBadge(u.role)}</td>
              <td>${u.active ? `<span class="badge success">${icon('check-circle', 12)}Active</span>` : `<span class="badge neutral">${icon('circle-slash', 12)}Disabled</span>`}</td>
              <td class="cell-muted" title="${esc(u.last_login_at ? fmtDT(u.last_login_at, { year: true }) : 'Never signed in')}">${u.last_login_at ? esc(relTime(u.last_login_at)) : '<span class="faint">Never</span>'}</td>
              <td class="cell-muted">${esc(fmtDate(u.created_at.slice(0, 10), { weekday: false, year: true }))}</td>
              <td class="col-actions">
                <button class="icon-btn-soft" type="button" data-menu="${u.id}" aria-label="Actions for ${esc(u.username)}" title="Actions">${icon('more-horizontal', 17)}</button>
              </td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>`;

    tableWrap.querySelectorAll('[data-menu]').forEach((btn) => {
      btn.addEventListener('click', (e) => openRowMenu(e.currentTarget, +btn.dataset.menu));
    });
  }

  async function load({ silent = false } = {}) {
    if (loading) return;
    loading = true;
    try {
      const res = await get('/users');
      if (disposed || !ctx.isCurrent()) return;
      items = res.items || [];
      paintStats();
      paintTable();
      if (silent) toast('Users refreshed', 'success', { duration: 1600 });
    } catch (err) {
      if (disposed) return;
      tableWrap.innerHTML = errorState(errText(err, 'Could not load users.'), { retry: true });
      tableWrap.querySelector('[data-retry]')?.addEventListener('click', () => load());
    } finally {
      loading = false;
    }
  }

  function openRowMenu(anchor, id) {
    const u = items.find((x) => x.id === id);
    if (!u) return;
    const self = u.id === state.user.id;
    const menu = [
      { heading: `${u.display_name || u.username} · @${u.username}` },
      { label: 'Edit details', icon: 'edit', onClick: () => openEdit(u) },
      { label: 'Reset password', icon: 'key', onClick: () => openEdit(u, { focusPassword: true }) },
    ];
    if (!self) {
      menu.push({ sep: true });
      menu.push({
        label: u.active ? 'Disable account' : 'Enable account',
        icon: u.active ? 'circle-slash' : 'check-circle',
        onClick: () => toggleActive(u),
      });
      menu.push({ label: 'Delete account', icon: 'trash', danger: true, onClick: () => removeUser(u) });
    } else {
      menu.push({ sep: true });
      menu.push({ heading: 'You can’t disable or delete your own account.' });
    }
    popmenu(anchor, menu, { align: 'end', width: 224 });
  }

  /* ------------------------------------------------------------------ create */
  function openCreate() {
    const ctrl = modal({
      title: 'Add a user',
      sub: 'They can sign in right away with the password you set.',
      iconName: 'user-plus',
      iconTone: 'primary',
      size: 'md',
      body: `
        <form id="userCreateForm" novalidate autocomplete="off">
          <div id="ucError" hidden></div>
          <div class="form-grid">
            <div class="field span-2">
              <label for="ucName">Full name</label>
              <input class="input" id="ucName" name="display_name" type="text" maxlength="60" placeholder="e.g. Priya Sharma" required>
            </div>
            <div class="field">
              <label for="ucUser">Username</label>
              <input class="input" id="ucUser" name="username" type="text" maxlength="32" placeholder="priya.sharma" autocomplete="off" required>
              <span class="hint">3–32 characters: letters, numbers, spaces, dots, dashes, underscores.</span>
            </div>
            <div class="field">
              <label for="ucEmail">Email <span class="faint" style="font-weight:500">(optional)</span></label>
              <input class="input" id="ucEmail" name="email" type="email" maxlength="120" placeholder="priya@school.edu">
            </div>
            <div class="field">
              <label for="ucRole">Role</label>
              <select class="select" id="ucRole" name="role">${roleOptions('operator')}</select>
            </div>
            <div class="field">
              <label for="ucPass">Password</label>
              <input class="input" id="ucPass" name="password" type="password" maxlength="128" placeholder="At least 6 characters" autocomplete="new-password" required>
            </div>
            <div class="field span-2" id="ucPwMeter">${pwMeterHTML('')}</div>
            <div class="field span-2">
              <label for="ucPass2">Confirm password</label>
              <input class="input" id="ucPass2" name="confirm_password" type="password" maxlength="128" placeholder="Repeat the password" autocomplete="new-password" required>
            </div>
          </div>
          <div class="field" style="margin-top:14px">
            <label>Permissions for this role</label>
            <div id="ucPerms">${permGrid('operator')}</div>
            <span class="hint" id="ucRoleDesc">${esc(ROLES.operator.desc)}</span>
          </div>
          <button type="submit" class="hide" tabindex="-1" aria-hidden="true"></button>
        </form>`,
      footer: `
        <button class="btn btn-secondary" type="button" data-modal-close>Cancel</button>
        <button class="btn btn-primary" type="submit" form="userCreateForm" id="ucSubmit">${icon('user-plus', 15)}<span>Create user</span></button>`,
      onMount(c) {
        const form = c.dialog.querySelector('#userCreateForm');
        const errBox = c.dialog.querySelector('#ucError');
        const roleSel = c.dialog.querySelector('#ucRole');
        const pass = c.dialog.querySelector('#ucPass');
        const pass2 = c.dialog.querySelector('#ucPass2');
        const submit = c.dialog.querySelector('#ucSubmit');
        roleSel.addEventListener('change', () => {
          c.dialog.querySelector('#ucPerms').innerHTML = permGrid(roleSel.value);
          c.dialog.querySelector('#ucRoleDesc').textContent = (ROLES[roleSel.value] || ROLES.operator).desc;
        });
        pass.addEventListener('input', () => {
          c.dialog.querySelector('#ucPwMeter').innerHTML = pwMeterHTML(pass.value);
        });
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          clearFormError(errBox);
          const display_name = c.dialog.querySelector('#ucName').value.trim();
          const username = c.dialog.querySelector('#ucUser').value.trim();
          const email = c.dialog.querySelector('#ucEmail').value.trim();
          const role = roleSel.value;
          const password = pass.value;
          const confirm_password = pass2.value;
          if (display_name.length < 2) return showFormError(errBox, 'Enter the person’s full name (at least 2 characters).');
          if (!/^[A-Za-z0-9._ -]{3,32}$/.test(username)) return showFormError(errBox, 'Username must be 3–32 characters using letters, numbers, spaces, dots, dashes or underscores.');
          if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return showFormError(errBox, 'Enter a valid email address, or leave it blank.');
          if (password.length < 6 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) return showFormError(errBox, 'Password must be at least 6 characters and include a letter and a number.');
          if (password !== confirm_password) return showFormError(errBox, 'The two passwords do not match.');
          setLoading(submit, true);
          try {
            const res = await post('/users', { username, display_name, email, role, password });
            if (disposed) return;
            c.close(res.user);
            toast(`Account “${res.user.username}” created.`, 'success');
            load();
          } catch (err) {
            setLoading(submit, false);
            showFormError(errBox, errText(err, 'Could not create the user.'));
          }
        });
      },
      focus: '#ucName',
    });
    return ctrl;
  }

  /* ------------------------------------------------------------------ edit */
  function openEdit(u, { focusPassword = false } = {}) {
    const self = u.id === state.user.id;
    modal({
      title: `Edit ${u.display_name || u.username}`,
      sub: `@${u.username} · joined ${fmtDate(u.created_at.slice(0, 10), { weekday: false, year: true })}`,
      iconName: 'user-cog',
      iconTone: 'primary',
      size: 'md',
      body: `
        <form id="userEditForm" novalidate autocomplete="off">
          <div id="ueError" hidden></div>
          <div class="form-grid">
            <div class="field span-2">
              <label for="ueName">Full name</label>
              <input class="input" id="ueName" name="display_name" type="text" maxlength="60" value="${esc(u.display_name || '')}" required>
            </div>
            <div class="field span-2">
              <label for="ueEmail">Email <span class="faint" style="font-weight:500">(optional)</span></label>
              <input class="input" id="ueEmail" name="email" type="email" maxlength="120" value="${esc(u.email || '')}" placeholder="name@school.edu">
            </div>
            <div class="field">
              <label for="ueRole">Role</label>
              <select class="select" id="ueRole" name="role" ${self ? 'disabled' : ''}>${roleOptions(u.role)}</select>
              ${self ? '<span class="hint">You can’t change your own role.</span>' : ''}
            </div>
            <div class="field">
              <label>Account status</label>
              <div class="row" style="gap:10px;height:38px">
                <label class="switch" title="${self ? 'You can’t disable your own account' : 'Allow this account to sign in'}">
                  <input type="checkbox" id="ueActive" ${u.active ? 'checked' : ''} ${self ? 'disabled' : ''}>
                  <i></i>
                </label>
                <span id="ueActiveLabel" style="font-size:13px;color:var(--ink-2);font-weight:550">${u.active ? 'Active — can sign in' : 'Disabled — cannot sign in'}</span>
              </div>
            </div>
          </div>
          <div class="field" style="margin-top:14px">
            <label>Role permissions</label>
            <div id="uePerms">${permGrid(u.role)}</div>
          </div>
          <div style="margin-top:18px;padding-top:16px;border-top:1px solid var(--line)">
            <div class="field">
              <label for="uePass">${focusPassword ? 'New password' : 'Reset password'} <span class="faint" style="font-weight:500">(leave blank to keep current)</span></label>
              <input class="input" id="uePass" name="password" type="password" maxlength="128" placeholder="At least 6 characters" autocomplete="new-password">
            </div>
            <div id="uePwMeter" style="margin-top:8px">${pwMeterHTML('')}</div>
          </div>
          <button type="submit" class="hide" tabindex="-1" aria-hidden="true"></button>
        </form>`,
      footer: `
        <button class="btn btn-secondary" type="button" data-modal-close>Cancel</button>
        <button class="btn btn-primary" type="submit" form="userEditForm" id="ueSubmit">${icon('save', 15)}<span>Save changes</span></button>`,
      onMount(c) {
        const form = c.dialog.querySelector('#userEditForm');
        const errBox = c.dialog.querySelector('#ueError');
        const roleSel = c.dialog.querySelector('#ueRole');
        const active = c.dialog.querySelector('#ueActive');
        const activeLabel = c.dialog.querySelector('#ueActiveLabel');
        const pass = c.dialog.querySelector('#uePass');
        const submit = c.dialog.querySelector('#ueSubmit');
        roleSel.addEventListener('change', () => {
          c.dialog.querySelector('#uePerms').innerHTML = permGrid(roleSel.value);
        });
        active.addEventListener('change', () => {
          activeLabel.textContent = active.checked ? 'Active — can sign in' : 'Disabled — cannot sign in';
        });
        pass.addEventListener('input', () => {
          c.dialog.querySelector('#uePwMeter').innerHTML = pwMeterHTML(pass.value);
        });
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          clearFormError(errBox);
          const display_name = c.dialog.querySelector('#ueName').value.trim();
          const email = c.dialog.querySelector('#ueEmail').value.trim();
          if (display_name.length < 2) return showFormError(errBox, 'Display name must be at least 2 characters.');
          if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return showFormError(errBox, 'Enter a valid email address, or leave it blank.');
          const payload = { display_name, email };
          if (!self) {
            payload.role = roleSel.value;
            payload.active = active.checked;
          }
          const pw = pass.value;
          if (pw) {
            if (pw.length < 6 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return showFormError(errBox, 'New password must be at least 6 characters and include a letter and a number.');
            payload.password = pw;
          }
          const unchanged =
            display_name === (u.display_name || '') &&
            email === (u.email || '') &&
            (self || (payload.role === u.role && payload.active === u.active)) &&
            !pw;
          if (unchanged) {
            c.close();
            return;
          }
          setLoading(submit, true);
          try {
            const res = await patch(`/users/${u.id}`, payload);
            if (disposed) return;
            c.close(res.user);
            if (self) {
              /* keep our own session/user info in sync */
              const updated = { ...state.user, display_name: res.user.display_name, email: res.user.email };
              setUser(updated);
              ctx.refreshShell();
            }
            toast(pw ? `Details and password updated for ${res.user.username}.` : `Account “${res.user.username}” updated.`, 'success');
            load();
          } catch (err) {
            setLoading(submit, false);
            showFormError(errBox, errText(err, 'Could not update the user.'));
          }
        });
      },
      focus: focusPassword ? '#uePass' : '#ueName',
    });
  }

  /* ------------------------------------------------------------------ actions */
  async function toggleActive(u) {
    const next = !u.active;
    if (!next) {
      const ok = await confirmDialog({
        title: `Disable ${u.display_name || u.username}?`,
        message: `<strong>${esc(u.username)}</strong> will be signed out and won’t be able to sign in until you enable the account again. Their history and activity stay intact.`,
        confirmLabel: 'Disable account',
        danger: true,
        iconName: 'lock',
      });
      if (!ok) return;
    }
    try {
      await patch(`/users/${u.id}`, { active: next });
      if (disposed) return;
      toast(next ? `Account “${u.username}” enabled.` : `Account “${u.username}” disabled.`, next ? 'success' : 'info');
      load();
    } catch (err) {
      toast(errText(err, 'Could not update the account.'), 'error');
    }
  }

  async function removeUser(u) {
    const ok = await confirmDialog({
      title: `Delete ${u.display_name || u.username}?`,
      message: `The account <strong>@${esc(u.username)}</strong> will be permanently removed and can no longer sign in. Attendance records they marked stay in the database, and their past activity remains in the audit log.`,
      confirmLabel: 'Delete account',
      danger: true,
      iconName: 'trash',
    });
    if (!ok) return;
    try {
      const res = await del(`/users/${u.id}`);
      if (disposed) return;
      toast(res.message || `Account “${u.username}” deleted.`, 'success');
      load();
    } catch (err) {
      toast(errText(err, 'Could not delete the account.'), 'error');
    }
  }

  /* ------------------------------------------------------------------ events */
  $('#addUser').addEventListener('click', openCreate);
  $('#usersRefresh').addEventListener('click', async () => {
    const btn = $('#usersRefresh');
    if (btn.classList.contains('is-loading')) return;
    btn.classList.add('is-loading');
    btn.disabled = true;
    await load({ silent: true });
    btn.classList.remove('is-loading');
    btn.disabled = false;
  });

  load();
}
