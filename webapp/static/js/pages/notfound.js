/* Attendify · 404 — friendly not-found page */
import { icon } from '../icons.js';
import { state } from '../state.js';
import { esc } from '../ui.js';

export default function notFoundPage(root, ctx) {
  ctx.setTitle('Page not found', '404');
  root.innerHTML = `
    <div class="page">
      <div class="nf">
        <div class="nf-code">404</div>
        <h1>We couldn’t find that page</h1>
        <p>The page <code class="mono">${esc(ctx.path || '')}</code> doesn’t exist, may have been moved, or you may not have access to it. Check the address or head back to familiar ground.</p>
        <div class="nf-actions">
          <a class="btn btn-primary" href="/">${icon('dashboard', 16)}Back to dashboard</a>
          <a class="btn btn-secondary" href="/attendance">${icon('calendar-check', 16)}Open register</a>
          ${state.isAdmin ? `<a class="btn btn-secondary" href="/settings">${icon('settings', 16)}Settings</a>` : ''}
        </div>
      </div>
    </div>`;
}
