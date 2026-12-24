import { esc } from './api.js?v=20261224-4';
import { mountHouse3D } from './house-3d.js?v=20261224-4';

export function renderLanding(
  container,
  {
    session,
    needsPinSetup = false,
    onNavigate,
    onOpenDashboard,
    onLogout,
  }
) {
  const isAuth = Boolean(session?.authenticated);
  const roleLabel = session?.role === 'owner' ? 'Dashboard' : 'Dashboard';
  const displayName = session?.profile?.full_name || session?.user?.email || session?.user?.phone || '';

  container.innerHTML = `
    <header class="landing-nav">
      <div class="landing-nav-inner">
        <a href="/" class="brand-lockup" id="brand-home-link">
          <span class="brand-name">Tenura</span>
        </a>
        <div class="row-wrap">
          ${
            isAuth
              ? `
                <button type="button" class="btn btn-primary btn-sm" id="nav-open-dash">
                  ${needsPinSetup ? 'Set Login PIN' : `Open ${esc(roleLabel)}`}
                </button>
                <button type="button" class="btn btn-outline btn-sm" id="nav-logout">Sign Out</button>
              `
              : `
                <a href="/signin" class="btn btn-outline btn-sm" id="nav-signin-link">Sign In</a>
                <a href="/register" class="btn btn-primary btn-sm" id="nav-register-link">Register</a>
              `
          }
        </div>
      </div>
    </header>

    <main>
      <section class="landing-hero landing-hero-clean">
        <div class="hero-content">
          <h1 class="hero-title">
            Every house, tenant, and <span>rent record</span> in one place.
          </h1>
          <p class="hero-copy">
            Manage properties, monthly bills, UPI receipts, family records, ID proofs, and complaints effortlessly.
          </p>
          <div class="hero-actions">
            ${
              isAuth
                ? `
                  <button type="button" class="btn btn-accent btn-lg" id="hero-open-dash">
                    ${needsPinSetup ? 'Create 4-Digit PIN →' : `Open Dashboard${displayName ? '' : ' →'}`}
                  </button>
                `
                : `
                  <a href="/signin" class="btn btn-primary btn-lg" id="hero-signin-link">Sign In</a>
                  <a href="/register" class="btn btn-outline btn-lg" id="hero-register-link">Register</a>
                `
            }
          </div>
        </div>

        <div class="house-stage" aria-label="Interactive 3D house model">
          <canvas id="house-3d-canvas" class="house-3d-canvas"></canvas>
        </div>
      </section>

      <section class="landing-section landing-features-clean">
        <div class="clean-feature-grid">
          <div class="clean-feature">
            <div class="bento-icon">🏠</div>
            <h3>Properties &amp; Billing</h3>
            <p>Track houses, base rent, electricity, water usage, and monthly balances.</p>
          </div>
          <div class="clean-feature">
            <div class="bento-icon">📲</div>
            <h3>UPI &amp; AI Receipts</h3>
            <p>Pay via bank QR, scan screenshots with AI, and share instantly via WhatsApp and email.</p>
          </div>
          <div class="clean-feature">
            <div class="bento-icon">👨‍👩‍👧‍👦</div>
            <h3>Family &amp; ID Vault</h3>
            <p>Maintain resident profiles, move-in dates, dependants, and government ID proofs.</p>
          </div>
          <div class="clean-feature">
            <div class="bento-icon">✨</div>
            <h3>Complaints &amp; Notices</h3>
            <p>Raise maintenance requests, publish announcements, and generate AI summaries.</p>
          </div>
        </div>
      </section>
    </main>
  `;

  const bindNav = (selector, path) => {
    container.querySelector(selector)?.addEventListener('click', (e) => {
      e.preventDefault();
      onNavigate(path);
    });
  };

  bindNav('#brand-home-link', '/');
  bindNav('#nav-signin-link', '/signin');
  bindNav('#nav-register-link', '/register');
  bindNav('#hero-signin-link', '/signin');
  bindNav('#hero-register-link', '/register');

  container.querySelector('#nav-open-dash')?.addEventListener('click', onOpenDashboard);
  container.querySelector('#hero-open-dash')?.addEventListener('click', onOpenDashboard);
  container.querySelector('#nav-logout')?.addEventListener('click', onLogout);

  const canvas = container.querySelector('#house-3d-canvas');
  return canvas ? mountHouse3D(canvas) : () => {};
}
