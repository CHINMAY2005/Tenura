import { apiRequest, esc, showToast } from './api.js?v=20261224-4';

function wirePinVisibilityToggles(container) {
  container.querySelectorAll('.pin-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = container.querySelector(`#${btn.dataset.target}`);
      if (!target) return;
      const reveal = target.type === 'password';
      target.type = reveal ? 'text' : 'password';
      btn.textContent = reveal ? 'Hide' : 'Show';
      btn.setAttribute('aria-label', reveal ? 'Hide PIN digits' : 'Show PIN digits');
    });
  });
}

function wireNumericOnlyInputs(container) {
  container.querySelectorAll('input[data-pin-digits]').forEach((input) => {
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D+/g, '').slice(0, 4);
    });
  });
}

function renderAuthTopbar({ rightHtml, onHome }) {
  return `
    <header class="auth-topbar">
      <div class="auth-topbar-inner">
        <a href="/" class="brand-lockup" id="auth-brand-link">
          <span class="brand-name">Tenura</span>
        </a>
        <div class="row-wrap">
          <a href="/" class="btn btn-ghost btn-sm" id="auth-back-home">← Home</a>
          ${rightHtml}
        </div>
      </div>
    </header>
  `;
}

export function renderSignInPage(
  container,
  {
    integrations = {},
    otpChannels = ['email'],
    pinLoginEnabled = true,
    onNavigate,
    onAuthSuccess,
  }
) {
  const phoneEnabled = otpChannels.includes('phone');
  const state = {
    view: pinLoginEnabled ? 'pin' : 'otp',
    channel: 'email',
    identifier: '',
    otpSent: false,
    otpMessage: '',
    challengeToken: null,
    lastIdentifier: '',
    noPinPrompt: false,
    smsInfoVisible: false,
  };

  function draw() {
    const isEmail = state.channel === 'email';
    const idLabel = isEmail ? 'Email Address' : 'Phone Number (10 digits or +91...)';
    const idType = isEmail ? 'email' : 'tel';
    const idPlaceholder = isEmail ? 'you@example.com' : '+91 98765 43210';

    container.innerHTML = `
      <div class="auth-page">
        ${renderAuthTopbar({
          rightHtml: `<a href="/register" class="btn btn-outline btn-sm" id="topbar-register-link">Register</a>`,
        })}

        <main class="auth-page-main">
          <div class="auth-card stack-md">
            <div>
              <h1 style="font-family:var(--font-display);font-size:28px">
                ${state.view === 'pin' ? 'Sign in' : 'Sign in with OTP'}
              </h1>
              <p class="card-subtitle" style="margin-top:4px">
                ${
                  state.view === 'pin'
                    ? 'Enter your email and 4-digit PIN.'
                    : 'Verify via Email or SMS OTP.'
                }
              </p>
            </div>

            ${
              state.view === 'pin' && pinLoginEnabled
                ? `
                  ${
                    phoneEnabled
                      ? `<div class="segmented" id="pin-channel-switch">
                           <button type="button" data-channel="email" class="${state.channel === 'email' ? 'active' : ''}">Email</button>
                           <button type="button" data-channel="phone" class="${state.channel === 'phone' ? 'active' : ''}">Phone</button>
                         </div>`
                      : ''
                  }

                  ${
                    state.noPinPrompt
                      ? `<div class="notice warn stack-sm">
                           <span>No 4-digit PIN is set for this account yet. Verify once via OTP to log in and create your PIN.</span>
                           <button type="button" class="btn btn-primary btn-sm" id="inline-goto-otp">
                             Login through OTP &amp; Create PIN →
                           </button>
                         </div>`
                      : ''
                  }

                  <form id="pin-login-form" class="stack-sm">
                    <div class="form-field">
                      <label for="pin-identifier">${esc(idLabel)}</label>
                      <input
                        id="pin-identifier"
                        class="input"
                        type="${idType}"
                        value="${esc(state.identifier)}"
                        placeholder="${esc(idPlaceholder)}"
                        autocomplete="username"
                        required
                      />
                    </div>
                    <div class="form-field">
                      <label for="pin-code">4-Digit Login PIN</label>
                      <div class="pin-input-wrap">
                        <input
                          id="pin-code"
                          class="input mono pin-input"
                          type="password"
                          inputmode="numeric"
                          maxlength="4"
                          pattern="\\d{4}"
                          data-pin-digits
                          placeholder="••••"
                          autocomplete="current-password"
                          required
                        />
                        <button type="button" class="pin-toggle-btn" data-target="pin-code" aria-label="Show PIN digits">Show</button>
                      </div>
                    </div>
                    <button type="submit" class="btn btn-primary btn-lg" id="pin-login-btn">Sign In with PIN</button>
                  </form>
                `
                : renderOtpSection(idLabel, idType, idPlaceholder)
            }
          </div>

          <div class="auth-below-card">
            ${
              state.view === 'pin'
                ? `
                  <button type="button" class="forgot-pin-link" id="forgot-pin-btn">
                    Forgot PIN? <span>Login through OTP via SMS or email</span>
                  </button>
                `
                : `
                  <button type="button" class="forgot-pin-link" id="back-to-pin-btn">
                    ← Back to <span>Sign In with 4-Digit PIN</span>
                  </button>
                `
            }
            <div class="auth-footer-switch">
              New to Tenura?
              <a href="/register" id="switch-to-register-link">Register →</a>
            </div>
          </div>
        </main>
      </div>
    `;

    bindEvents();
  }

  function renderOtpSection(idLabel, idType, idPlaceholder) {
    return `
      <div class="channel-grid" id="otp-channel-grid">
        <button type="button" data-channel="email" class="channel-pill ${state.channel === 'email' ? 'active' : ''}">
          <strong>✉ Email OTP</strong>
          <small>Active now</small>
        </button>
        <button type="button" data-channel="phone" class="channel-pill ${state.channel === 'phone' ? 'active' : ''} ${!phoneEnabled ? 'inactive' : ''}">
          <strong>📱 SMS OTP</strong>
          <small>${phoneEnabled ? (integrations?.android_sms_gateway ? 'Android Gateway live' : 'Active now') : 'Not enabled yet'}</small>
        </button>
      </div>

      ${
        state.smsInfoVisible && !phoneEnabled
          ? `<div class="notice warn" style="font-size:12.5px">
               SMS OTP is currently disabled while Email OTP is active. To enable SMS via Android SMS Gateway, add
               <code class="mono">ANDROID_SMS_USERNAME</code>, <code class="mono">ANDROID_SMS_PASSWORD</code>, and
               <code class="mono">ENABLE_PHONE_OTP=true</code> to <code class="mono">.env</code> and restart the server.
             </div>`
          : ''
      }

      ${
        !state.otpSent
          ? `
            <form id="login-send-form" class="stack-sm">
              <div class="form-field">
                <label for="login-identifier">${esc(idLabel)}</label>
                <input
                  id="login-identifier"
                  class="input"
                  type="${idType}"
                  value="${esc(state.identifier)}"
                  placeholder="${esc(idPlaceholder)}"
                  required
                />
              </div>
              <button type="submit" class="btn btn-accent btn-lg" id="login-send-btn">
                Send ${state.channel === 'phone' ? 'SMS' : 'Email'} OTP
              </button>
            </form>
          `
          : `
            <div class="notice success">${esc(state.otpMessage)}</div>
            <form id="login-verify-form" class="stack-sm">
              <div class="form-field">
                <label for="login-otp-code">6-Digit OTP Code</label>
                <input
                  id="login-otp-code"
                  class="input mono pin-input"
                  type="text"
                  inputmode="numeric"
                  maxlength="10"
                  placeholder="123456"
                  autocomplete="one-time-code"
                  required
                />
              </div>
              <div class="row-wrap">
                <button type="submit" class="btn btn-accent btn-lg" style="flex:1" id="login-verify-btn">
                  Verify OTP &amp; Sign In
                </button>
                <button type="button" class="btn btn-ghost" id="otp-change-contact-btn">Back</button>
              </div>
            </form>
          `
      }
    `;
  }

  function openOtpMode({ prefill = '' } = {}) {
    if (prefill) state.identifier = prefill;
    state.view = 'otp';
    state.channel = 'email';
    state.otpSent = false;
    state.challengeToken = null;
    state.noPinPrompt = false;
    draw();
  }

  function bindEvents() {
    wirePinVisibilityToggles(container);
    wireNumericOnlyInputs(container);

    const goHome = (e) => {
      e.preventDefault();
      onNavigate('/');
    };
    const goRegister = (e) => {
      e.preventDefault();
      onNavigate('/register');
    };
    container.querySelector('#auth-brand-link')?.addEventListener('click', goHome);
    container.querySelector('#auth-back-home')?.addEventListener('click', goHome);
    container.querySelector('#topbar-register-link')?.addEventListener('click', goRegister);
    container.querySelector('#switch-to-register-link')?.addEventListener('click', goRegister);

    container.querySelectorAll('#pin-channel-switch button').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.identifier = container.querySelector('#pin-identifier')?.value.trim() || state.identifier;
        state.channel = btn.dataset.channel;
        state.noPinPrompt = false;
        draw();
      });
    });

    container.querySelector('#forgot-pin-btn')?.addEventListener('click', () => {
      const typed = container.querySelector('#pin-identifier')?.value.trim() || state.identifier;
      openOtpMode({ prefill: typed });
    });

    container.querySelector('#inline-goto-otp')?.addEventListener('click', () => {
      openOtpMode({ prefill: state.identifier });
    });

    container.querySelector('#back-to-pin-btn')?.addEventListener('click', () => {
      state.identifier = container.querySelector('#login-identifier')?.value.trim() || state.identifier;
      state.view = 'pin';
      state.otpSent = false;
      state.smsInfoVisible = false;
      state.challengeToken = null;
      draw();
    });

    container.querySelectorAll('#otp-channel-grid button').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.identifier = container.querySelector('#login-identifier')?.value.trim() || state.identifier;
        if (btn.dataset.channel === 'phone' && !phoneEnabled) {
          state.smsInfoVisible = true;
          showToast('SMS OTP is not enabled yet. Please use Email OTP for now.', 'error');
          draw();
          return;
        }
        state.channel = btn.dataset.channel;
        state.smsInfoVisible = false;
        state.otpSent = false;
        state.challengeToken = null;
        draw();
      });
    });

    container.querySelector('#otp-change-contact-btn')?.addEventListener('click', () => {
      state.otpSent = false;
      state.challengeToken = null;
      draw();
    });

    // PIN Sign In Submit
    container.querySelector('#pin-login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const identifier = container.querySelector('#pin-identifier').value.trim();
      const pin = container.querySelector('#pin-code').value.trim();
      state.identifier = identifier;
      state.noPinPrompt = false;

      if (!/^\d{4}$/.test(pin)) {
        showToast('Please enter your 4-digit PIN.', 'error');
        return;
      }

      const btn = container.querySelector('#pin-login-btn');
      btn.disabled = true;
      btn.textContent = 'Signing in…';
      try {
        const res = await apiRequest('/api/auth/login-pin', {
          method: 'POST',
          body: { channel: state.channel, identifier, pin },
        });
        showToast(`Welcome back! Signed in as ${res.role}.`, 'success');
        onAuthSuccess(res, { forcePinPrompt: false });
      } catch (err) {
        showToast(err.message, 'error');
        if (err.status === 400 && /no 4-digit pin/i.test(err.message || '')) {
          state.noPinPrompt = true;
          draw();
          return;
        }
        btn.disabled = false;
        btn.textContent = 'Sign In with PIN';
      }
    });

    // Forgot PIN OTP Send
    container.querySelector('#login-send-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const identifier = container.querySelector('#login-identifier').value.trim();
      state.identifier = identifier;
      const btn = container.querySelector('#login-send-btn');
      btn.disabled = true;
      btn.textContent = 'Sending OTP…';
      try {
        const res = await apiRequest('/api/auth/send-otp', {
          method: 'POST',
          body: { channel: state.channel, identifier, intent: 'login' },
        });
        state.challengeToken = res.challenge_token || null;
        state.lastIdentifier = res.identifier || identifier;
        state.otpMessage = res.message || `OTP sent to ${state.lastIdentifier}.`;
        state.otpSent = true;
        showToast(state.otpMessage, 'success');
        draw();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = `Send ${state.channel === 'phone' ? 'SMS' : 'Email'} OTP`;
      }
    });

    // Forgot PIN OTP Verify -> immediately prompt to reset/create PIN
    container.querySelector('#login-verify-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = container.querySelector('#login-verify-btn');
      btn.disabled = true;
      btn.textContent = 'Verifying…';
      try {
        const res = await apiRequest('/api/auth/verify-otp', {
          method: 'POST',
          body: {
            channel: state.channel,
            identifier: authIdentifier(),
            code: container.querySelector('#login-otp-code').value.trim(),
            challenge_token: state.challengeToken,
            intent: 'login',
          },
        });
        showToast(
          res.has_pin
            ? 'OTP verified! Set a new 4-digit login PIN.'
            : 'OTP verified! Please create your 4-digit login PIN.',
          'success'
        );
        onAuthSuccess(res, {
          forcePinPrompt: true,
          pinPromptMode: res.has_pin ? 'reset' : 'create',
        });
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Verify OTP & Sign In';
      }
    });
  }

  function authIdentifier() {
    return state.lastIdentifier || state.identifier;
  }

  draw();
}

export function renderRegisterPage(
  container,
  {
    integrations = {},
    otpChannels = ['email'],
    onNavigate,
    onAuthSuccess,
  }
) {
  const phoneEnabled = otpChannels.includes('phone');
  const state = {
    channel: 'email',
    fullName: '',
    identifier: '',
    challengeToken: null,
    lastIdentifier: '',
    otpSent: false,
    otpMessage: '',
    smsInfoVisible: false,
  };

  function draw() {
    const isEmail = state.channel === 'email';
    const idLabel = isEmail ? 'Email Address' : 'Phone Number (10 digits or +91...)';
    const idType = isEmail ? 'email' : 'tel';
    const idPlaceholder = isEmail ? 'you@example.com' : '+91 98765 43210';

    container.innerHTML = `
      <div class="auth-page">
        ${renderAuthTopbar({
          rightHtml: `<a href="/signin" class="btn btn-primary btn-sm" id="topbar-signin-link">Sign In</a>`,
        })}

        <main class="auth-page-main">
          <div class="auth-card stack-md">
            <div>
              <h1 style="font-family:var(--font-display);font-size:28px">Create account</h1>
              <p class="card-subtitle" style="margin-top:4px">
                Verify with OTP first. You'll create your 4-digit PIN right after signing in.
              </p>
            </div>

            <div class="channel-grid" id="reg-channel-grid">
              <button type="button" data-channel="email" class="channel-pill ${state.channel === 'email' ? 'active' : ''}">
                <strong>✉ Email OTP</strong>
                <small>Active now</small>
              </button>
              <button type="button" data-channel="phone" class="channel-pill ${state.channel === 'phone' ? 'active' : ''} ${!phoneEnabled ? 'inactive' : ''}">
                <strong>📱 SMS OTP</strong>
                <small>${phoneEnabled ? (integrations?.android_sms_gateway ? 'Android Gateway live' : 'Active now') : 'Not enabled yet'}</small>
              </button>
            </div>

            ${
              state.smsInfoVisible && !phoneEnabled
                ? `<div class="notice warn" style="font-size:12.5px">
                     SMS OTP is currently disabled while Email OTP is active. To enable SMS via Android SMS Gateway, add
                     <code class="mono">ANDROID_SMS_USERNAME</code>, <code class="mono">ANDROID_SMS_PASSWORD</code>, and
                     <code class="mono">ENABLE_PHONE_OTP=true</code> to <code class="mono">.env</code> and restart the server.
                   </div>`
                : ''
            }

            ${
              !state.otpSent
                ? `
                  <form id="register-send-form" class="stack-sm">
                    <div class="form-field">
                      <label for="reg-fullname">Full Name</label>
                      <input
                        id="reg-fullname"
                        class="input"
                        type="text"
                        value="${esc(state.fullName)}"
                        placeholder="e.g. Aarav Mehta"
                        autocomplete="name"
                        required
                      />
                    </div>
                    <div class="form-field">
                      <label for="reg-identifier">${esc(idLabel)}</label>
                      <input
                        id="reg-identifier"
                        class="input"
                        type="${idType}"
                        value="${esc(state.identifier)}"
                        placeholder="${esc(idPlaceholder)}"
                        autocomplete="email"
                        required
                      />
                    </div>
                    <button type="submit" class="btn btn-primary btn-lg" id="reg-send-btn">
                      Send Verification OTP
                    </button>
                  </form>
                `
                : `
                  <div class="notice success">${esc(state.otpMessage)}</div>
                  <form id="register-verify-form" class="stack-sm">
                    <div class="form-field">
                      <label for="reg-otp-code">6-Digit Verification OTP</label>
                      <input
                        id="reg-otp-code"
                        class="input mono pin-input"
                        type="text"
                        inputmode="numeric"
                        maxlength="10"
                        placeholder="123456"
                        autocomplete="one-time-code"
                        required
                      />
                    </div>
                    <div class="row-wrap">
                      <button type="submit" class="btn btn-accent btn-lg" style="flex:1" id="reg-verify-btn">
                        Verify OTP &amp; Continue →
                      </button>
                      <button type="button" class="btn btn-ghost" id="reg-back-btn">Back</button>
                    </div>
                  </form>
                `
            }
          </div>

          <div class="auth-below-card">
            <div class="auth-footer-switch">
              Already registered?
              <a href="/signin" id="switch-to-signin-link">Sign in with your 4-digit PIN →</a>
            </div>
          </div>
        </main>
      </div>
    `;

    bindEvents();
  }

  function bindEvents() {
    const goHome = (e) => {
      e.preventDefault();
      onNavigate('/');
    };
    const goSignIn = (e) => {
      e.preventDefault();
      onNavigate('/signin');
    };
    container.querySelector('#auth-brand-link')?.addEventListener('click', goHome);
    container.querySelector('#auth-back-home')?.addEventListener('click', goHome);
    container.querySelector('#topbar-signin-link')?.addEventListener('click', goSignIn);
    container.querySelector('#switch-to-signin-link')?.addEventListener('click', goSignIn);

    container.querySelectorAll('#reg-channel-grid button').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.fullName = container.querySelector('#reg-fullname')?.value.trim() || state.fullName;
        state.identifier = container.querySelector('#reg-identifier')?.value.trim() || state.identifier;
        if (btn.dataset.channel === 'phone' && !phoneEnabled) {
          state.smsInfoVisible = true;
          showToast('SMS OTP is not enabled yet. Please register with Email OTP for now.', 'error');
          draw();
          return;
        }
        state.channel = btn.dataset.channel;
        state.smsInfoVisible = false;
        state.otpSent = false;
        state.challengeToken = null;
        draw();
      });
    });

    container.querySelector('#reg-back-btn')?.addEventListener('click', () => {
      state.otpSent = false;
      state.challengeToken = null;
      draw();
    });

    container.querySelector('#register-send-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fullName = container.querySelector('#reg-fullname').value.trim();
      const identifier = container.querySelector('#reg-identifier').value.trim();
      state.fullName = fullName;
      state.identifier = identifier;

      const btn = container.querySelector('#reg-send-btn');
      btn.disabled = true;
      btn.textContent = 'Sending OTP…';
      try {
        const res = await apiRequest('/api/auth/send-otp', {
          method: 'POST',
          body: {
            channel: state.channel,
            identifier,
            full_name: fullName,
            intent: 'register',
          },
        });
        state.challengeToken = res.challenge_token || null;
        state.lastIdentifier = res.identifier || identifier;
        state.otpMessage = res.message || `OTP sent to ${state.lastIdentifier}.`;
        state.otpSent = true;
        showToast(state.otpMessage, 'success');
        draw();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Send Verification OTP';
      }
    });

    container.querySelector('#register-verify-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = container.querySelector('#reg-verify-btn');
      btn.disabled = true;
      btn.textContent = 'Verifying…';
      try {
        const res = await apiRequest('/api/auth/verify-otp', {
          method: 'POST',
          body: {
            channel: state.channel,
            identifier: state.lastIdentifier || state.identifier,
            code: container.querySelector('#reg-otp-code').value.trim(),
            challenge_token: state.challengeToken,
            full_name: state.fullName,
            intent: 'register',
          },
        });
        showToast('Account verified! Next, create your 4-digit login PIN.', 'success');
        onAuthSuccess(res, { forcePinPrompt: true, pinPromptMode: 'create' });
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Verify OTP & Continue →';
      }
    });
  }

  draw();
}

export function renderSetupPinPage(
  container,
  {
    session,
    mode = 'create',
    canSkip = false,
    onComplete,
    onSkip,
    onLogout,
  }
) {
  const isReset = mode === 'reset';
  const name = session?.profile?.full_name || session?.user?.email || session?.user?.phone || 'User';

  container.innerHTML = `
    <div class="auth-page">
      <header class="auth-topbar">
        <div class="auth-topbar-inner">
          <div class="brand-lockup">
            <span class="brand-name">Tenura</span>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" id="setup-pin-logout">Sign Out</button>
        </div>
      </header>

      <main class="auth-page-main">
        <div class="auth-card stack-md">
            <div>
              <h1 style="font-family:var(--font-display);font-size:28px">
                ${isReset ? 'Set a new 4-digit PIN' : 'Create your 4-digit PIN'}
              </h1>
              <p class="card-subtitle" style="margin-top:4px">
                Welcome, <strong>${esc(name)}</strong>. ${
                  isReset
                    ? 'Choose a new PIN for future sign-ins.'
                    : 'Set a 4-digit PIN for faster sign-ins. Edit it anytime in Profile Settings.'
                }
              </p>
            </div>

          <form id="setup-pin-form" class="stack-sm">
            <div class="form-field">
              <label for="setup-pin-new">${isReset ? 'New 4-Digit PIN' : 'Create 4-Digit PIN'}</label>
              <div class="pin-input-wrap">
                <input
                  id="setup-pin-new"
                  class="input mono pin-input"
                  type="password"
                  inputmode="numeric"
                  maxlength="4"
                  pattern="\\d{4}"
                  data-pin-digits
                  placeholder="••••"
                  autocomplete="new-password"
                  required
                />
                <button type="button" class="pin-toggle-btn" data-target="setup-pin-new" aria-label="Show PIN digits">Show</button>
              </div>
            </div>

            <div class="form-field">
              <label for="setup-pin-confirm">Confirm 4-Digit PIN</label>
              <div class="pin-input-wrap">
                <input
                  id="setup-pin-confirm"
                  class="input mono pin-input"
                  type="password"
                  inputmode="numeric"
                  maxlength="4"
                  pattern="\\d{4}"
                  data-pin-digits
                  placeholder="••••"
                  autocomplete="new-password"
                  required
                />
                <button type="button" class="pin-toggle-btn" data-target="setup-pin-confirm" aria-label="Show PIN digits">Show</button>
              </div>
            </div>

            <button type="submit" class="btn btn-accent btn-lg" id="setup-pin-submit">
              ${isReset ? 'Save New PIN & Enter Dashboard →' : 'Save 4-Digit PIN & Enter Dashboard →'}
            </button>
          </form>

          ${
            canSkip
              ? `<button type="button" class="btn btn-ghost btn-sm" id="setup-pin-skip" style="align-self:center">
                   Keep existing PIN &amp; go to dashboard
                 </button>`
              : ''
          }
        </div>
      </main>
    </div>
  `;

  wirePinVisibilityToggles(container);
  wireNumericOnlyInputs(container);

  container.querySelector('#setup-pin-logout')?.addEventListener('click', onLogout);
  container.querySelector('#setup-pin-skip')?.addEventListener('click', onSkip);

  container.querySelector('#setup-pin-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = container.querySelector('#setup-pin-new').value.trim();
    const confirmPin = container.querySelector('#setup-pin-confirm').value.trim();
    if (!/^\d{4}$/.test(pin)) {
      showToast('PIN must be exactly 4 digits (0-9).', 'error');
      return;
    }
    if (pin !== confirmPin) {
      showToast('PIN and Confirm PIN do not match.', 'error');
      return;
    }

    const btn = container.querySelector('#setup-pin-submit');
    btn.disabled = true;
    btn.textContent = 'Saving PIN…';
    try {
      const res = await apiRequest('/api/auth/pin/set', {
        method: 'POST',
        body: { pin, confirm_pin: confirmPin },
      });
      showToast(res.message || '4-digit login PIN saved!', 'success');
      onComplete(res);
    } catch (err) {
      showToast(err.message, 'error');
      btn.disabled = false;
      btn.textContent = isReset
        ? 'Save New PIN & Enter Dashboard →'
        : 'Save 4-Digit PIN & Enter Dashboard →';
    }
  });
}
