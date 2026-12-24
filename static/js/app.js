import { apiRequest, initModalListeners, showToast } from './api.js?v=20261224-4';
import {
  renderRegisterPage,
  renderSetupPinPage,
  renderSignInPage,
} from './auth-pages.js?v=20261224-4';
import { renderLanding } from './landing.js?v=20261224-4';
import { createOwnerDashboard } from './owner-dashboard.js?v=20261224-4';
import { mountParticles } from './particles.js?v=20261224-4';
import { createTenantDashboard } from './tenant-dashboard.js?v=20261224-4';

const root = document.getElementById('app');

let currentSession = null;
let integrations = {};
let otpChannels = ['email'];
let pinLoginEnabled = true;
let pinPromptState = null; // { mode: 'create' | 'reset', canSkip: boolean }
let activeCleanup = null;

function runCleanup() {
  if (typeof activeCleanup === 'function') {
    activeCleanup();
    activeCleanup = null;
  }
}

function navigate(path, { replace = false } = {}) {
  if (window.location.pathname !== path) {
    if (replace) {
      window.history.replaceState({}, '', path);
    } else {
      window.history.pushState({}, '', path);
    }
  }
  renderRoute();
}

function targetDashboard(session = currentSession) {
  return session?.dashboard || (session?.role === 'owner' ? '/owner' : '/tenant');
}

function needsMandatoryPinSetup(session = currentSession) {
  return Boolean(session?.authenticated && pinLoginEnabled && !session?.has_pin);
}

async function handleMagicCallbackIfPresent() {
  const hash = window.location.hash.replace(/^#/, '');
  const hashParams = new URLSearchParams(hash);
  const queryParams = new URLSearchParams(window.location.search);

  const accessToken = hashParams.get('access_token');
  const refreshToken = hashParams.get('refresh_token');
  const expiresIn = hashParams.get('expires_in');
  const tokenHash = queryParams.get('token_hash');
  const otpType = queryParams.get('type') || 'email';

  if (accessToken || tokenHash) {
    try {
      const res = await apiRequest('/api/auth/exchange', {
        method: 'POST',
        body: {
          access_token: accessToken,
          refresh_token: refreshToken,
          expires_in: expiresIn ? Number(expiresIn) : 3600,
          token_hash: tokenHash,
          otp_type: otpType,
        },
      });
      currentSession = res;
      if (needsMandatoryPinSetup(res)) {
        pinPromptState = { mode: 'create', canSkip: false };
        window.history.replaceState({}, '', '/setup-pin');
        showToast('Email verified! Now create your 4-digit login PIN.', 'success');
      } else {
        window.history.replaceState({}, '', targetDashboard(res));
        showToast(`Signed in as ${res.role}!`, 'success');
      }
    } catch (err) {
      showToast(err.message, 'error');
      window.history.replaceState({}, '', '/signin');
    }
  }
}

async function logout() {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } catch {
    // Clear local session even if server cookie already expired.
  }
  currentSession = null;
  pinPromptState = null;
  showToast('Signed out.');
  navigate('/');
}

function handleAuthSuccess(authRes, { forcePinPrompt = false, pinPromptMode = 'create' } = {}) {
  currentSession = authRes;
  const mustCreatePin = needsMandatoryPinSetup(authRes);
  if (mustCreatePin || (forcePinPrompt && pinLoginEnabled)) {
    pinPromptState = {
      mode: mustCreatePin ? 'create' : pinPromptMode,
      canSkip: !mustCreatePin && authRes.has_pin,
    };
    navigate('/setup-pin', { replace: true });
    return;
  }
  pinPromptState = null;
  navigate(targetDashboard(authRes));
}

function handlePinChanged(hasPin, { authMethod } = {}) {
  if (!currentSession) return;
  currentSession.has_pin = Boolean(hasPin);
  currentSession.requires_pin_setup = Boolean(pinLoginEnabled && !hasPin);
  if (authMethod !== undefined) {
    currentSession.auth_method = authMethod;
  }
}

function renderRoute() {
  runCleanup();
  let path = window.location.pathname;
  if (path === '/login') {
    window.history.replaceState({}, '', '/signin');
    path = '/signin';
  }

  // Protected routes
  if ((path === '/owner' || path === '/tenant' || path === '/setup-pin') && !currentSession?.authenticated) {
    navigate('/signin', { replace: true });
    return;
  }

  // Mandatory PIN creation immediately after first-time OTP login (or whenever no PIN is set)
  if (path === '/setup-pin') {
    if (!pinLoginEnabled) {
      navigate(targetDashboard(), { replace: true });
      return;
    }
    if (!needsMandatoryPinSetup() && !pinPromptState) {
      navigate(targetDashboard(), { replace: true });
      return;
    }
    const mode = pinPromptState?.mode || (currentSession.has_pin ? 'reset' : 'create');
    const canSkip = Boolean(pinPromptState?.canSkip && currentSession.has_pin);
    renderSetupPinPage(root, {
      session: currentSession,
      mode,
      canSkip,
      onComplete: () => {
        currentSession.has_pin = true;
        currentSession.requires_pin_setup = false;
        pinPromptState = null;
        navigate(targetDashboard(), { replace: true });
      },
      onSkip: () => {
        pinPromptState = null;
        navigate(targetDashboard(), { replace: true });
      },
      onLogout: logout,
    });
    return;
  }

  if (path === '/owner' || path === '/tenant') {
    if (needsMandatoryPinSetup()) {
      pinPromptState = { mode: 'create', canSkip: false };
      navigate('/setup-pin', { replace: true });
      return;
    }
  }

  if (path === '/owner') {
    if (currentSession.role !== 'owner') {
      navigate('/tenant', { replace: true });
      return;
    }
    const ownerDash = createOwnerDashboard(root, {
      onGoLanding: () => navigate('/'),
      onLogout: logout,
      authMethod: currentSession.auth_method || null,
      onPinChanged: (hasPin) => handlePinChanged(hasPin),
    });
    ownerDash.loadDashboard();
    return;
  }

  if (path === '/tenant') {
    if (currentSession.role === 'owner') {
      navigate('/owner', { replace: true });
      return;
    }
    const tenantDash = createTenantDashboard(root, {
      onGoLanding: () => navigate('/'),
      onLogout: logout,
      authMethod: currentSession.auth_method || null,
      onPinChanged: (hasPin) => handlePinChanged(hasPin),
    });
    tenantDash.loadDashboard();
    return;
  }

  // Dedicated Sign In page
  if (path === '/signin') {
    if (currentSession?.authenticated) {
      if (needsMandatoryPinSetup()) {
        pinPromptState = { mode: 'create', canSkip: false };
        navigate('/setup-pin', { replace: true });
      } else {
        navigate(targetDashboard(), { replace: true });
      }
      return;
    }
    renderSignInPage(root, {
      integrations,
      otpChannels,
      pinLoginEnabled,
      onNavigate: (target) => navigate(target),
      onAuthSuccess: handleAuthSuccess,
    });
    return;
  }

  // Dedicated Register page (OTP-only first-time registration)
  if (path === '/register') {
    if (currentSession?.authenticated) {
      if (needsMandatoryPinSetup()) {
        pinPromptState = { mode: 'create', canSkip: false };
        navigate('/setup-pin', { replace: true });
      } else {
        navigate(targetDashboard(), { replace: true });
      }
      return;
    }
    renderRegisterPage(root, {
      integrations,
      otpChannels,
      onNavigate: (target) => navigate(target),
      onAuthSuccess: handleAuthSuccess,
    });
    return;
  }

  // Universal Landing Page
  activeCleanup = renderLanding(root, {
    session: currentSession,
    needsPinSetup: needsMandatoryPinSetup(),
    onNavigate: (target) => navigate(target),
    onOpenDashboard: () => {
      if (needsMandatoryPinSetup()) {
        pinPromptState = { mode: 'create', canSkip: false };
        navigate('/setup-pin');
      } else {
        navigate(targetDashboard());
      }
    },
    onLogout: logout,
  });
}

async function bootstrap() {
  initModalListeners();
  const particleCanvas = document.getElementById('bg-particles');
  if (particleCanvas) {
    mountParticles(particleCanvas);
  }
  window.addEventListener('popstate', renderRoute);

  try {
    const cfg = await apiRequest('/api/auth/config');
    integrations = cfg.integrations || {};
    otpChannels = cfg.otp_channels || ['email'];
    pinLoginEnabled = Boolean(cfg.pin_login_enabled);
  } catch {
    integrations = {};
    otpChannels = ['email'];
    pinLoginEnabled = false;
  }

  await handleMagicCallbackIfPresent();

  if (!currentSession) {
    try {
      currentSession = await apiRequest('/api/auth/me');
    } catch {
      currentSession = null;
    }
  }

  if (window.location.pathname === '/auth/callback') {
    if (currentSession?.authenticated) {
      if (needsMandatoryPinSetup()) {
        pinPromptState = { mode: 'create', canSkip: false };
        navigate('/setup-pin', { replace: true });
      } else {
        navigate(targetDashboard(), { replace: true });
      }
      return;
    }
    navigate('/', { replace: true });
    return;
  }

  renderRoute();
}

bootstrap();
