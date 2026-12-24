import {
  apiRequest,
  closeModal,
  copyText,
  esc,
  formatDate,
  formatINR,
  openModal,
  showToast,
} from './api.js?v=20261224-4';

export function createTenantDashboard(container, { onGoLanding, onLogout, authMethod = null, onPinChanged }) {
  const state = {
    activeTab: 'overview',
    data: null,
    aiSummary: null,
    aiLoading: false,
    scanFile: null,
    scanPreviewUrl: null,
    scanResult: null,
    scanning: false,
    lastShareResult: null,
    qrMode: 'dynamic',
    pinStatus: { has_pin: false },
    tabsIntro: true,
    lastTab: null,
  };

  async function loadDashboard() {
    try {
      const [dash, pinStat] = await Promise.all([
        apiRequest('/api/tenant/dashboard'),
        apiRequest('/api/auth/pin/status').catch(() => ({ has_pin: false })),
      ]);
      state.data = dash;
      state.pinStatus = pinStat;
      if (state.data?.owner_settings?.qr_code_url) {
        state.qrMode = 'uploaded';
      } else {
        state.qrMode = 'dynamic';
      }
      render();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function render() {
    if (!state.data) {
      container.innerHTML = `<div class="boot-screen"><div class="boot-wordmark">Tenura</div><p>Loading your resident portal…</p></div>`;
      return;
    }

    const playTabsIntro = state.tabsIntro;
    state.tabsIntro = false;
    const animateTab = state.lastTab !== state.activeTab;
    state.lastTab = state.activeTab;

    const { profile, current_bill: bill, announcements, complaints, dependents, id_documents } = state.data;
    const displayName = profile.full_name || profile.email || profile.phone || 'Resident';
    const initials = displayName.slice(0, 1).toUpperCase();
    const propName = profile.property ? `${profile.property.name}${profile.property.unit_number ? ` · ${profile.property.unit_number}` : ''}` : 'House Pending Assignment';
    const residingText = profile.residing_since
      ? `Residing since ${formatDate(profile.residing_since)} (${profile.residing_duration})`
      : 'Residing date pending owner assignment';

    const tabs = [
      { id: 'overview', label: 'Overview & AI Digest' },
      { id: 'pay-rent', label: 'Pay Monthly Rent' },
      { id: 'dependents', label: `Dependants (${dependents.length})` },
      { id: 'id-proofs', label: `ID Proofs (${id_documents.length})` },
      { id: 'complaints', label: `Complaints (${complaints.length})` },
      { id: 'announcements', label: `Announcements (${announcements.length})` },
      { id: 'profile', label: 'My Profile' },
    ];

    container.innerHTML = `
      <div class="tenant-shell">
        <header class="tenant-topbar">
          <div class="tenant-topbar-inner">
            <div class="tenant-identity">
              <a href="/" class="brand-lockup" id="tenant-home-link" title="Back to Landing Page">
                <span class="brand-name" style="font-size:21px">Tenura</span>
              </a>
              ${
                profile.avatar_url
                  ? `<img src="${esc(profile.avatar_url)}" alt="${esc(displayName)}" class="avatar" />`
                  : `<div class="avatar">${esc(initials)}</div>`
              }
              <div>
                <div class="row-wrap" style="gap:8px">
                  <strong style="font-size:15.5px">${esc(displayName)}</strong>
                  <span class="badge badge-terracotta">Tenant Portal</span>
                </div>
                <div class="row-wrap" style="gap:8px;margin-top:3px">
                  <span style="font-size:12.5px;color:var(--ink-secondary)">🏠 ${esc(propName)}</span>
                  <span class="residing-pill">📅 ${esc(residingText)}</span>
                </div>
              </div>
            </div>
            <div class="row-wrap">
              <button class="btn btn-outline btn-sm" id="tenant-landing-btn">Landing Page</button>
              <button class="btn btn-ghost btn-sm" id="tenant-logout-btn">Sign Out</button>
            </div>
          </div>

          <div class="tenant-tabs ${playTabsIntro ? 'tabs-intro' : ''}" role="tablist">
            ${tabs
              .map(
                (t, idx) =>
                  `<button class="tenant-tab tab-flip-btn ${state.activeTab === t.id ? 'active' : ''}" data-tab="${t.id}" type="button" style="--stagger:${idx}">
                    <span class="tab-flip-inner">
                      <span class="tab-flip-face tab-flip-front">${esc(t.label)}</span>
                      <span class="tab-flip-face tab-flip-back" aria-hidden="true">${esc(t.label)}</span>
                    </span>
                  </button>`
              )
              .join('')}
          </div>
        </header>

        <main class="tenant-main">
          <div class="section-flip-stage ${animateTab ? 'section-flip-in' : ''}">
            ${renderActiveTab(bill)}
          </div>
        </main>
      </div>
    `;

    container.querySelector('#tenant-home-link')?.addEventListener('click', (e) => {
      e.preventDefault();
      onGoLanding();
    });
    container.querySelector('#tenant-landing-btn')?.addEventListener('click', onGoLanding);
    container.querySelector('#tenant-logout-btn')?.addEventListener('click', onLogout);
    container.querySelectorAll('.tenant-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.dataset.tab;
        render();
      });
    });

    bindTabEvents();
  }

  function renderActiveTab(bill) {
    switch (state.activeTab) {
      case 'pay-rent':
        return renderPayRentTab(bill);
      case 'dependents':
        return renderDependentsTab();
      case 'id-proofs':
        return renderIdProofsTab();
      case 'complaints':
        return renderComplaintsTab();
      case 'announcements':
        return renderAnnouncementsTab();
      case 'profile':
        return renderProfileTab();
      default:
        return renderOverviewTab(bill);
    }
  }

  function renderOverviewTab(bill) {
    const { profile, announcements, complaints, dependents, id_documents } = state.data;
    const rem = Number(bill?.remaining_amount || 0);
    const total = Number(bill?.total_due || 0);
    const paid = Number(bill?.amount_paid || 0);
    const statusBadge =
      bill?.status === 'paid'
        ? 'badge-sage'
        : bill?.status === 'partial'
          ? 'badge-amber'
          : 'badge-red';

    return `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Remaining Rent (${esc(bill?.billing_month || state.data.current_month)})</div>
          <div class="kpi-value mono">${formatINR(rem)}</div>
          <div class="kpi-meta"><span class="badge ${statusBadge}">${esc((bill?.status || 'unpaid').toUpperCase())}</span></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Monthly Bill</div>
          <div class="kpi-value mono">${formatINR(total)}</div>
          <div class="kpi-meta">Paid so far: <strong class="mono">${formatINR(paid)}</strong></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Family Dependants</div>
          <div class="kpi-value">${dependents.length}</div>
          <div class="kpi-meta">Living inside property</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">ID Proofs &amp; Complaints</div>
          <div class="kpi-value">${id_documents.length} / ${complaints.filter((c) => c.status === 'open' || c.status === 'in_progress').length}</div>
          <div class="kpi-meta">Uploaded IDs / Open complaints</div>
        </div>
      </div>

      <div class="two-col">
        <div class="card stack-md">
          <div class="card-header">
            <div>
              <div class="card-title">Monthly Rent Breakdown</div>
              <div class="card-subtitle">Updated by your property owner · Month ${esc(bill?.billing_month || state.data.current_month)}</div>
            </div>
            <button class="btn btn-accent btn-sm" id="goto-pay-rent">Pay via UPI QR →</button>
          </div>
          ${
            bill
              ? `
                <div class="stack-sm">
                  <div class="copy-row"><span>Base Monthly Rent</span><strong class="mono">${formatINR(bill.base_rent)}</strong></div>
                  <div class="copy-row"><span>Electricity Bill</span><strong class="mono">${formatINR(bill.electricity_bill)}</strong></div>
                  <div class="copy-row"><span>Water Usage Bill</span><strong class="mono">${formatINR(bill.water_bill)}</strong></div>
                  ${Number(bill.other_charges) > 0 ? `<div class="copy-row"><span>Other Charges</span><strong class="mono">${formatINR(bill.other_charges)}</strong></div>` : ''}
                  <div class="copy-row" style="background:var(--accent-sage-soft);border-color:#c2ddd0">
                    <strong>Remaining Balance Due</strong>
                    <strong class="mono" style="font-size:16px">${formatINR(bill.remaining_amount)}</strong>
                  </div>
                </div>
              `
              : `<div class="notice">No bill generated for this month yet.</div>`
          }
          <div class="notice">
            <strong>Residency Record:</strong>
            ${
              profile.residing_since
                ? `Residing since <strong>${esc(formatDate(profile.residing_since))}</strong> (${esc(profile.residing_duration)}).`
                : 'Your move-in date will appear once set by the owner or during profile setup.'
            }
          </div>
        </div>

        <div class="ai-card stack-md">
          <div class="card-header" style="margin-bottom:0">
            <div>
              <div class="card-title">✨ AI Residency Summarisation</div>
              <div class="card-subtitle">Instant AI digest of rent dues, announcements &amp; complaints</div>
            </div>
            <button class="btn btn-primary btn-sm" id="run-tenant-ai" ${state.aiLoading ? 'disabled' : ''}>
              ${state.aiLoading ? 'Summarising…' : 'Generate AI Summary'}
            </button>
          </div>
          <div class="form-field">
            <input id="tenant-ai-focus" class="input" type="text" placeholder="Optional focus (e.g. Summarize unpaid rent and recent notices)" />
          </div>
          ${renderAISummaryBlock(state.aiSummary)}
        </div>
      </div>

      <div class="two-col" style="margin-top:20px">
        <div class="card">
          <div class="card-header">
            <div class="card-title">Latest Announcements</div>
            <button class="btn btn-ghost btn-sm" id="goto-announcements">View All</button>
          </div>
          ${
            announcements.length
              ? `<div class="stack-sm">${announcements
                  .slice(0, 3)
                  .map(
                    (a) => `
                    <div class="notice">
                      <div class="row-wrap" style="justify-content:space-between">
                        <strong>${esc(a.title)}</strong>
                        <span class="badge ${a.scope === 'individual' ? 'badge-terracotta' : 'badge-sage'}">${esc(a.scope)}</span>
                      </div>
                      <p style="margin:6px 0 0">${esc(a.ai_summary || a.body)}</p>
                    </div>`
                  )
                  .join('')}</div>`
              : `<p class="card-subtitle">No announcements from your owner yet.</p>`
          }
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title">Recent Complaints</div>
            <button class="btn btn-ghost btn-sm" id="goto-complaints">Manage</button>
          </div>
          ${
            complaints.length
              ? `<div class="stack-sm">${complaints
                  .slice(0, 3)
                  .map(
                    (c) => `
                    <div class="notice">
                      <div class="row-wrap" style="justify-content:space-between">
                        <strong>${esc(c.title)}</strong>
                        <span class="badge">${esc(c.status)}</span>
                      </div>
                      <p style="margin:6px 0 0">${esc(c.ai_summary || c.description)}</p>
                    </div>`
                  )
                  .join('')}</div>`
              : `<p class="card-subtitle">No complaints submitted yet.</p>`
          }
        </div>
      </div>
    `;
  }

  function renderAISummaryBlock(summary) {
    if (!summary) {
      return `<div class="notice">Click <strong>Generate AI Summary</strong> to summarise your current monthly rent, owner announcements, and complaint updates.</div>`;
    }
    return `
      <div class="stack-sm">
        <div class="row-wrap" style="justify-content:space-between">
          <strong>${esc(summary.headline || 'AI Summary')}</strong>
          <span class="badge ${summary.ai_mode === 'vercel_ai_gateway' ? 'badge-sage' : 'badge-amber'}">
            ${summary.ai_mode === 'vercel_ai_gateway' ? 'AI Gateway Live' : 'Structured Summary'}
          </span>
        </div>
        <p style="margin:0;font-size:14px">${esc(summary.summary)}</p>
        ${
          summary.highlights?.length
            ? `<ul class="ai-list">${summary.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>`
            : ''
        }
        ${
          summary.action_items?.length
            ? `<div class="notice success"><strong>Next Actions:</strong><ul class="ai-list">${summary.action_items.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>`
            : ''
        }
        ${summary.note ? `<div class="notice warn">${esc(summary.note)}</div>` : ''}
      </div>
    `;
  }

  function renderPayRentTab(currentBill) {
    const { owner_settings: owner, bills, payments } = state.data;
    const selectedBill = currentBill || bills[0];
    const rem = Number(selectedBill?.remaining_amount || 0);
    const dynamicQrUrl = `/api/files/upi-qr?amount=${encodeURIComponent(rem > 0 ? rem : '')}&month=${encodeURIComponent(selectedBill?.billing_month || state.data.current_month)}`;
    const hasUploadedQr = Boolean(owner?.qr_code_url);
    const shownQrUrl = state.qrMode === 'uploaded' && hasUploadedQr ? owner.qr_code_url : dynamicQrUrl;
    const ext = state.scanResult?.extracted;

    return `
      <div class="split-layout">
        <div class="card stack-md">
          <div class="card-header" style="margin-bottom:0">
            <div>
              <div class="card-title">Owner's Bank QR &amp; UPI Details</div>
              <div class="card-subtitle">Pay using any UPI app (GPay, PhonePe, Paytm, BHIM), then upload your screenshot</div>
            </div>
          </div>

          ${
            hasUploadedQr
              ? `<div class="segmented" id="qr-mode-switch">
                   <button type="button" data-mode="uploaded" class="${state.qrMode === 'uploaded' ? 'active' : ''}">Owner Bank QR</button>
                   <button type="button" data-mode="dynamic" class="${state.qrMode === 'dynamic' ? 'active' : ''}">Auto-Amount UPI QR</button>
                 </div>`
              : ''
          }

          <div class="qr-box">
            ${
              owner?.upi_id || hasUploadedQr
                ? `<img src="${esc(shownQrUrl)}" alt="Owner Bank UPI QR Code" />`
                : `<div class="notice warn">Owner has not configured UPI ID or QR yet.</div>`
            }
            <div style="font-size:13px;color:var(--ink-secondary)">
              Account: <strong>${esc(owner?.bank_account_name || owner?.owner_name || 'Property Owner')}</strong>
              ${rem > 0 ? ` · Remaining Due: <strong class="mono">${formatINR(rem)}</strong>` : ''}
            </div>
          </div>

          <div class="stack-sm">
            <div class="copy-row">
              <div>
                <div style="font-size:11.5px;color:var(--ink-muted)">Owner UPI ID</div>
                <strong class="mono">${esc(owner?.upi_id || 'Not configured')}</strong>
              </div>
              ${owner?.upi_id ? `<button type="button" class="btn btn-outline btn-sm" id="copy-upi-id">Copy UPI ID</button>` : ''}
            </div>
            <div class="copy-row">
              <div>
                <div style="font-size:11.5px;color:var(--ink-muted)">Owner UPI / Phone Number</div>
                <strong class="mono">${esc(owner?.upi_phone || owner?.owner_phone || 'Not configured')}</strong>
              </div>
              ${owner?.upi_phone || owner?.owner_phone ? `<button type="button" class="btn btn-outline btn-sm" id="copy-upi-phone">Copy Number</button>` : ''}
            </div>
          </div>
        </div>

        <div class="card stack-md">
          <div>
            <div class="card-title">Upload Screenshot · AI Scan · Share &amp; Update Balance</div>
            <div class="card-subtitle">AI scans the payment image for real payment date, time &amp; amount, then shares it via WhatsApp &amp; Email</div>
          </div>

          <form id="payment-submit-form" class="stack-md">
            <div class="form-field">
              <label for="pay-bill-select">Billing Month &amp; Remaining Balance</label>
              <select id="pay-bill-select" name="bill_id">
                ${
                  bills.length
                    ? bills
                        .map(
                          (b) =>
                            `<option value="${b.id}" data-month="${esc(b.billing_month)}" ${selectedBill?.id === b.id ? 'selected' : ''}>
                              ${esc(b.billing_month)} — Total ${formatINR(b.total_due)} · Remaining ${formatINR(b.remaining_amount)}
                            </option>`
                        )
                        .join('')
                    : `<option value="">${esc(state.data.current_month)} (Current Month)</option>`
                }
              </select>
            </div>

            <div class="upload-zone" id="screenshot-dropzone">
              <input type="file" id="screenshot-input" accept="image/png,image/jpeg,image/webp" class="hidden" />
              ${
                state.scanPreviewUrl
                  ? `<img src="${esc(state.scanPreviewUrl)}" alt="Payment Screenshot Preview" class="screenshot-thumb" />
                     <div style="margin-top:8px;font-size:12.5px;color:var(--ink-secondary)">Click to replace screenshot</div>`
                  : `<strong>Click to upload UPI Payment Screenshot</strong>
                     <div style="font-size:12.5px;color:var(--ink-muted);margin-top:4px">PNG, JPG, or WEBP (max 10 MB)</div>`
              }
            </div>

            ${
              state.scanFile
                ? `<button type="button" class="btn btn-primary" id="ai-scan-btn" ${state.scanning ? 'disabled' : ''}>
                     ${state.scanning ? '🔍 Scanning screenshot with AI…' : '✨ Re-Scan Screenshot with AI'}
                   </button>`
                : ''
            }

            ${
              state.scanResult
                ? `<div class="notice ${state.scanResult.ai_scanned ? 'success' : 'warn'}">
                     <strong>${state.scanResult.ai_scanned ? 'AI Extraction Complete' : 'AI Gateway Fallback'}:</strong>
                     ${esc(state.scanResult.ai_scanned ? ext?.summary : state.scanResult.ai_error)}
                     ${ext?.transaction_ref ? `<div class="mono" style="margin-top:4px;font-size:12px">UTR/Ref: ${esc(ext.transaction_ref)} · App: ${esc(ext.upi_app || 'UPI')}</div>` : ''}
                   </div>`
                : ''
            }

            <div class="form-grid">
              <div class="form-field">
                <label for="pay-amount">Payment Amount (INR)</label>
                <input id="pay-amount" class="input mono" type="number" step="0.01" min="1" value="${esc(ext?.amount ?? (rem > 0 ? rem : ''))}" required />
              </div>
              <div class="form-field">
                <label for="pay-date">Payment Date (AI Scanned)</label>
                <input id="pay-date" class="input" type="text" placeholder="YYYY-MM-DD" value="${esc(ext?.payment_date || '')}" />
              </div>
              <div class="form-field">
                <label for="pay-time">Payment Time (AI Scanned)</label>
                <input id="pay-time" class="input" type="text" placeholder="e.g. 07:45 PM" value="${esc(ext?.payment_time || '')}" />
              </div>
              <div class="form-field">
                <label for="pay-notes">Note to Owner (optional)</label>
                <input id="pay-notes" class="input" type="text" placeholder="Paid via GPay" />
              </div>
            </div>

            <div class="row-wrap">
              <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer">
                <input type="checkbox" id="share-email-cb" checked /> Share screenshot via Email to Owner
              </label>
              <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer">
                <input type="checkbox" id="share-wa-cb" checked /> Share via WhatsApp to Owner
              </label>
            </div>

            <button type="submit" class="btn btn-sage btn-lg" id="confirm-payment-btn">
              Confirm Payment, Share &amp; Update Remaining Rent
            </button>
          </form>

          ${renderLastSharePanel()}
        </div>
      </div>

      <div class="card" style="margin-top:22px">
        <div class="card-header">
          <div>
            <div class="card-title">Your Rent Payment History</div>
            <div class="card-subtitle">All submitted screenshots, AI-verified dates/times, and sharing status</div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Submitted</th>
                <th>Amount</th>
                <th>AI Date &amp; Time</th>
                <th>UTR / App</th>
                <th>Status</th>
                <th>Shared</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                payments.length
                  ? payments
                      .map(
                        (p) => `
                        <tr>
                          <td>${esc(formatDate(p.created_at))}</td>
                          <td class="mono"><strong>${formatINR(p.confirmed_amount)}</strong></td>
                          <td>${esc(p.confirmed_payment_date || p.ai_payment_date || '—')} <span style="color:var(--ink-muted)">${esc(p.confirmed_payment_time || p.ai_payment_time || '')}</span></td>
                          <td class="mono" style="font-size:12px">${esc(p.ai_transaction_ref || '—')}</td>
                          <td><span class="badge ${p.status === 'verified' ? 'badge-sage' : p.status === 'flagged' ? 'badge-red' : 'badge-amber'}">${esc(p.status)}</span></td>
                          <td style="font-size:12px">
                            Email: ${p.shared_via_email ? '✓' : esc(p.email_share_status || 'pending')}<br/>
                            WhatsApp: ${p.shared_via_whatsapp ? '✓' : esc(p.whatsapp_share_status || 'pending')}
                          </td>
                          <td>
                            <div class="row-wrap" style="gap:6px">
                              <button type="button" class="btn btn-outline btn-sm view-ss-btn" data-url="${esc(p.screenshot_url)}">Screenshot</button>
                              <button type="button" class="btn btn-ghost btn-sm reshare-btn" data-id="${p.id}">Re-Share</button>
                            </div>
                          </td>
                        </tr>`
                      )
                      .join('')
                  : `<tr><td colspan="7" style="color:var(--ink-muted)">No payments submitted yet.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderLastSharePanel() {
    const res = state.lastShareResult;
    if (!res) return '';
    return `
      <div class="notice success stack-sm">
        <strong>Payment Saved! Updated Remaining Rent: <span class="mono">${formatINR(res.remaining_amount)}</span></strong>
        ${res.email_share ? `<div>Email: ${esc(res.email_share.message)}</div>` : ''}
        ${res.whatsapp_share ? `<div>WhatsApp: ${esc(res.whatsapp_share.message)}</div>` : ''}
        <div class="row-wrap" style="margin-top:4px">
          ${res.whatsapp_share?.whatsapp_url ? `<a class="btn btn-sage btn-sm" target="_blank" rel="noopener" href="${esc(res.whatsapp_share.whatsapp_url)}">Open WhatsApp Share →</a>` : ''}
          ${res.email_share?.mailto_url ? `<a class="btn btn-outline btn-sm" href="${esc(res.email_share.mailto_url)}">Open Email Client</a>` : ''}
        </div>
      </div>
    `;
  }

  function renderDependentsTab() {
    const { dependents } = state.data;
    return `
      <div class="two-col">
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Family Dependants Inside Property</div>
              <div class="card-subtitle">Manage everyone residing with you in this property</div>
            </div>
          </div>
          ${
            dependents.length
              ? `<div class="stack-sm">
                  ${dependents
                    .map(
                      (d) => `
                      <div class="copy-row" style="align-items:flex-start">
                        <div>
                          <strong>${esc(d.full_name)}</strong> <span class="badge">${esc(d.relationship)}</span>
                          <div style="font-size:12.5px;color:var(--ink-secondary);margin-top:4px">
                            ${d.age !== null && d.age !== undefined ? `Age: ${esc(d.age)} · ` : ''}
                            ${d.phone ? `Phone: ${esc(d.phone)} · ` : ''}
                            ${d.id_number_last4 ? `ID Last 4: •••• ${esc(d.id_number_last4)}` : ''}
                          </div>
                          ${d.notes ? `<div style="font-size:12px;color:var(--ink-muted)">${esc(d.notes)}</div>` : ''}
                        </div>
                        <div class="row-wrap" style="gap:6px">
                          <button class="btn btn-outline btn-sm edit-dep-btn" data-id="${d.id}" type="button">Edit</button>
                          <button class="btn btn-danger btn-sm del-dep-btn" data-id="${d.id}" type="button">Remove</button>
                        </div>
                      </div>`
                    )
                    .join('')}
                 </div>`
              : `<div class="notice">No family dependants added yet.</div>`
          }
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title">Add Dependant</div>
          </div>
          <form id="add-dep-form" class="form-grid">
            <div class="form-field span-2">
              <label for="dep-name">Full Name</label>
              <input id="dep-name" class="input" required placeholder="e.g. Meera Mehta" />
            </div>
            <div class="form-field">
              <label for="dep-rel">Relationship</label>
              <select id="dep-rel" required>
                <option value="Spouse">Spouse</option>
                <option value="Child">Child</option>
                <option value="Parent">Parent</option>
                <option value="Sibling">Sibling</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div class="form-field">
              <label for="dep-age">Age</label>
              <input id="dep-age" class="input" type="number" min="0" max="130" placeholder="32" />
            </div>
            <div class="form-field">
              <label for="dep-phone">Phone (optional)</label>
              <input id="dep-phone" class="input" type="tel" placeholder="+91 ..." />
            </div>
            <div class="form-field">
              <label for="dep-id4">ID Last 4 Digits (optional)</label>
              <input id="dep-id4" class="input mono" maxlength="10" placeholder="4821" />
            </div>
            <div class="form-field span-2">
              <label for="dep-notes">Notes (optional)</label>
              <input id="dep-notes" class="input" placeholder="e.g. Working remote / School student" />
            </div>
            <div class="form-field span-2">
              <button type="submit" class="btn btn-primary">Add Dependant</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  function renderIdProofsTab() {
    const { id_documents: docs } = state.data;
    return `
      <div class="two-col">
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Uploaded Government ID Proofs</div>
              <div class="card-subtitle">Stored privately — accessible only to you and the property owner</div>
            </div>
          </div>
          ${
            docs.length
              ? `<div class="stack-sm">
                  ${docs
                    .map(
                      (doc) => `
                      <div class="copy-row">
                        <div>
                          <strong>${esc(doc.document_type)}</strong>
                          <span class="badge ${doc.verification_status === 'verified' ? 'badge-sage' : doc.verification_status === 'rejected' ? 'badge-red' : 'badge-amber'}">
                            ${esc(doc.verification_status)}
                          </span>
                          <div style="font-size:12.5px;color:var(--ink-secondary);margin-top:4px">
                            ${esc(doc.file_name)} ${doc.document_number_masked ? `· ${esc(doc.document_number_masked)}` : ''}
                          </div>
                          ${doc.reviewer_notes ? `<div style="font-size:12px;color:var(--ink-muted)">Owner note: ${esc(doc.reviewer_notes)}</div>` : ''}
                        </div>
                        <div class="row-wrap" style="gap:6px">
                          <a class="btn btn-outline btn-sm" href="${esc(doc.preview_url)}" target="_blank" rel="noopener">View</a>
                          <button type="button" class="btn btn-danger btn-sm del-doc-btn" data-id="${doc.id}">Remove</button>
                        </div>
                      </div>`
                    )
                    .join('')}
                 </div>`
              : `<div class="notice">No government ID proofs uploaded yet.</div>`
          }
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title">Upload Government ID Proof</div>
          </div>
          <form id="upload-id-form" class="stack-md">
            <div class="form-field">
              <label for="id-type">Document Type</label>
              <select id="id-type" required>
                <option value="Aadhaar Card">Aadhaar Card</option>
                <option value="PAN Card">PAN Card</option>
                <option value="Passport">Passport</option>
                <option value="Driving License">Driving License</option>
                <option value="Voter ID">Voter ID</option>
                <option value="Other">Other Government ID</option>
              </select>
            </div>
            <div class="form-field">
              <label for="id-masked">Masked Document Number (optional)</label>
              <input id="id-masked" class="input mono" placeholder="e.g. XXXX-XXXX-1234" />
            </div>
            <div class="form-field">
              <label for="id-file">ID Proof File (JPG, PNG, WEBP, or PDF)</label>
              <input id="id-file" class="input" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required />
            </div>
            <button type="submit" class="btn btn-primary" id="upload-id-btn">Upload ID Proof</button>
          </form>
        </div>
      </div>
    `;
  }

  function renderComplaintsTab() {
    const { complaints } = state.data;
    return `
      <div class="two-col">
        <div class="card">
          <div class="card-header">
            <div class="card-title">Your Complaints &amp; Maintenance Requests</div>
          </div>
          ${
            complaints.length
              ? `<div class="stack-sm">
                  ${complaints
                    .map(
                      (c) => `
                      <div class="notice stack-sm">
                        <div class="row-wrap" style="justify-content:space-between">
                          <strong>${esc(c.title)}</strong>
                          <div class="row-wrap" style="gap:6px">
                            <span class="badge">${esc(c.category)}</span>
                            <span class="badge ${c.priority === 'urgent' || c.priority === 'high' ? 'badge-red' : 'badge-amber'}">${esc(c.priority)}</span>
                            <span class="badge ${c.status === 'resolved' || c.status === 'closed' ? 'badge-sage' : ''}">${esc(c.status)}</span>
                          </div>
                        </div>
                        <p style="margin:0">${esc(c.description)}</p>
                        ${c.ai_summary ? `<div style="font-size:12.5px;color:var(--accent-sage)"><strong>AI Summary:</strong> ${esc(c.ai_summary)}</div>` : ''}
                        ${c.owner_response ? `<div class="notice success" style="padding:8px 10px"><strong>Owner Response:</strong> ${esc(c.owner_response)}</div>` : ''}
                      </div>`
                    )
                    .join('')}
                 </div>`
              : `<div class="notice">No complaints raised yet.</div>`
          }
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title">Raise a Complaint</div>
          </div>
          <form id="complaint-form" class="stack-md">
            <div class="form-field">
              <label for="comp-title">Subject / Title</label>
              <input id="comp-title" class="input" required placeholder="e.g. Kitchen sink leakage" />
            </div>
            <div class="form-grid">
              <div class="form-field">
                <label for="comp-cat">Category</label>
                <select id="comp-cat">
                  <option>Plumbing</option>
                  <option>Electrical</option>
                  <option>Water</option>
                  <option>Maintenance</option>
                  <option>Security</option>
                  <option>Billing</option>
                  <option>General</option>
                </select>
              </div>
              <div class="form-field">
                <label for="comp-pri">Priority</label>
                <select id="comp-pri">
                  <option value="low">Low</option>
                  <option value="medium" selected>Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
            </div>
            <div class="form-field">
              <label for="comp-desc">Description</label>
              <textarea id="comp-desc" required placeholder="Describe the issue clearly so the owner can arrange help…"></textarea>
            </div>
            <button type="submit" class="btn btn-accent" id="comp-submit-btn">Submit Complaint</button>
          </form>
        </div>
      </div>
    `;
  }

  function renderAnnouncementsTab() {
    const { announcements } = state.data;
    return `
      <div class="card stack-md">
        <div class="card-header" style="margin-bottom:0">
          <div>
            <div class="card-title">Announcements from Owner</div>
            <div class="card-subtitle">Includes broadcast announcements, house notices, and personal messages to you</div>
          </div>
        </div>
        ${
          announcements.length
            ? `<div class="stack-sm">
                ${announcements
                  .map(
                    (a) => `
                    <div class="notice stack-sm">
                      <div class="row-wrap" style="justify-content:space-between">
                        <div class="row-wrap" style="gap:8px">
                          <strong style="font-size:15px">${esc(a.title)}</strong>
                          <span class="badge ${a.scope === 'individual' ? 'badge-terracotta' : 'badge-sage'}">${esc(a.scope.toUpperCase())}</span>
                          <span class="badge">${esc(a.priority)}</span>
                        </div>
                        <span style="font-size:12px;color:var(--ink-muted)">${esc(formatDate(a.created_at))}</span>
                      </div>
                      <p style="margin:0;white-space:pre-wrap">${esc(a.body)}</p>
                      <div class="row-wrap" style="justify-content:space-between">
                        ${a.ai_summary ? `<span style="font-size:12.5px;color:var(--accent-sage)"><strong>AI Summary:</strong> ${esc(a.ai_summary)}</span>` : '<span></span>'}
                        <button class="btn btn-outline btn-sm summarize-ann-btn" data-id="${a.id}" type="button">✨ Summarise</button>
                      </div>
                    </div>`
                  )
                  .join('')}
               </div>`
            : `<div class="notice">No announcements available.</div>`
        }
      </div>
    `;
  }

  function renderProfileTab() {
    const { profile } = state.data;
    const displayName = profile.full_name || profile.email || profile.phone || 'Tenant';
    const initials = displayName.slice(0, 1).toUpperCase();
    return `
      <div class="two-col">
        <div class="card stack-md">
          <div class="card-header" style="margin-bottom:0">
            <div class="card-title">Your Profile &amp; Residency Details</div>
          </div>

          <div class="row-wrap" style="gap:16px">
            ${
              profile.avatar_url
                ? `<img src="${esc(profile.avatar_url)}" alt="${esc(displayName)}" class="avatar avatar-lg" />`
                : `<div class="avatar avatar-lg">${esc(initials)}</div>`
            }
            <div class="stack-sm">
              <strong>Profile Picture</strong>
              <form id="avatar-upload-form" class="row-wrap">
                <input id="avatar-file-input" type="file" accept="image/jpeg,image/png,image/webp" class="input" style="max-width:250px" required />
                <button type="submit" class="btn btn-outline btn-sm" id="avatar-upload-btn">Upload Photo</button>
              </form>
            </div>
          </div>

          <div class="notice success">
            <strong>Residing Since:</strong>
            <div style="font-size:16px;margin-top:4px">
              ${
                profile.residing_since
                  ? `${esc(formatDate(profile.residing_since))} · <strong>${esc(profile.residing_duration)}</strong>`
                  : 'Pending assignment (you can set your initial move-in date on the right if not yet set)'
              }
            </div>
            ${
              profile.property
                ? `<div style="margin-top:6px;font-size:13px">🏠 ${esc(profile.property.name)} — ${esc(profile.property.address)}</div>`
                : ''
            }
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title">Edit Profile Information</div>
          </div>
          <form id="tenant-profile-form" class="form-grid">
            <div class="form-field span-2">
              <label for="prof-name">Full Name</label>
              <input id="prof-name" class="input" value="${esc(profile.full_name || '')}" required />
            </div>
            <div class="form-field">
              <label for="prof-email">Email</label>
              <input id="prof-email" class="input" value="${esc(profile.email || '—')}" disabled />
            </div>
            <div class="form-field">
              <label for="prof-phone">Phone Number</label>
              <input id="prof-phone" class="input" type="tel" value="${esc(profile.phone || '')}" placeholder="+91 ..." />
            </div>
            <div class="form-field">
              <label for="prof-occ">Occupation</label>
              <input id="prof-occ" class="input" value="${esc(profile.occupation || '')}" placeholder="e.g. Software Engineer" />
            </div>
            <div class="form-field">
              <label for="prof-emerg">Emergency Contact</label>
              <input id="prof-emerg" class="input" value="${esc(profile.emergency_contact || '')}" placeholder="Name & phone" />
            </div>
            ${
              !profile.residing_since
                ? `<div class="form-field span-2">
                     <label for="prof-residing">Residing Since Date</label>
                     <input id="prof-residing" class="input" type="date" />
                   </div>`
                : ''
            }
            <div class="form-field span-2">
              <button type="submit" class="btn btn-primary" id="save-profile-btn">Save Profile</button>
            </div>
          </form>
        </div>
      </div>

      <div class="card stack-md" style="margin-top:20px">
        <div class="card-header" style="margin-bottom:0">
          <div>
            <div class="card-title">🔐 Login 4-Digit PIN</div>
            <div class="card-subtitle">
              ${
                state.pinStatus?.has_pin
                  ? `Edit your quick login PIN anytime${state.pinStatus?.pin_updated_at ? ` · Last updated ${esc(formatDate(state.pinStatus.pin_updated_at))}` : ''}.`
                  : 'Create a 4-digit PIN for faster sign-in.'
              }
            </div>
          </div>
          <div class="row-wrap" style="gap:6px">
            ${authMethod === 'otp' ? `<span class="badge badge-sage">OTP Verified</span>` : ''}
            <span class="badge ${state.pinStatus?.has_pin ? 'badge-sage' : 'badge-amber'}">
              ${state.pinStatus?.has_pin ? 'PIN Active' : 'Not Set'}
            </span>
          </div>
        </div>
        <form id="tenant-pin-form" class="form-grid" style="max-width:560px">
          ${
            state.pinStatus?.has_pin && authMethod === 'pin'
              ? `<div class="form-field span-2">
                   <label for="t-pin-current">Current 4-Digit PIN</label>
                   <div class="pin-input-wrap">
                     <input id="t-pin-current" class="input mono pin-input" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="••••" autocomplete="current-password" required />
                     <button type="button" class="pin-toggle-btn" data-pin-toggle="t-pin-current">Show</button>
                   </div>
                 </div>`
              : ''
          }
          <div class="form-field">
            <label for="t-pin-new">${state.pinStatus?.has_pin ? 'New 4-Digit PIN' : 'Create 4-Digit PIN'}</label>
            <div class="pin-input-wrap">
              <input id="t-pin-new" class="input mono pin-input" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="••••" autocomplete="new-password" required />
              <button type="button" class="pin-toggle-btn" data-pin-toggle="t-pin-new">Show</button>
            </div>
          </div>
          <div class="form-field">
            <label for="t-pin-confirm">Confirm 4-Digit PIN</label>
            <div class="pin-input-wrap">
              <input id="t-pin-confirm" class="input mono pin-input" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="••••" autocomplete="new-password" required />
              <button type="button" class="pin-toggle-btn" data-pin-toggle="t-pin-confirm">Show</button>
            </div>
          </div>
          <div class="form-field span-2">
            <div class="row-wrap">
              <button type="submit" class="btn btn-primary">${state.pinStatus?.has_pin ? 'Update 4-Digit PIN' : 'Save 4-Digit PIN'}</button>
              ${state.pinStatus?.has_pin ? `<button type="button" class="btn btn-danger" id="tenant-pin-delete">Remove PIN</button>` : ''}
            </div>
          </div>
        </form>
        <div style="font-size:12px;color:var(--ink-muted)">
          ${
            state.pinStatus?.has_pin && authMethod === 'pin'
              ? 'Forgot your current PIN? Sign out and use "Forgot PIN? Login through OTP via SMS or email" on the Sign In page.'
              : 'Removing your PIN will prompt you to create a new PIN the next time you sign in.'
          }
        </div>
      </div>
    `;
  }

  function bindTabEvents() {
    container.querySelector('#goto-pay-rent')?.addEventListener('click', () => {
      state.activeTab = 'pay-rent';
      render();
    });
    container.querySelector('#goto-announcements')?.addEventListener('click', () => {
      state.activeTab = 'announcements';
      render();
    });
    container.querySelector('#goto-complaints')?.addEventListener('click', () => {
      state.activeTab = 'complaints';
      render();
    });

    // Overview AI Summary
    container.querySelector('#run-tenant-ai')?.addEventListener('click', async () => {
      const focus = container.querySelector('#tenant-ai-focus')?.value.trim() || null;
      state.aiLoading = true;
      render();
      try {
        state.aiSummary = await apiRequest('/api/tenant/ai-summary', {
          method: 'POST',
          body: { focus_prompt: focus },
        });
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        state.aiLoading = false;
        render();
      }
    });

    // Pay Rent QR switches & copy
    container.querySelectorAll('#qr-mode-switch button').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.qrMode = btn.dataset.mode;
        render();
      });
    });
    container.querySelector('#copy-upi-id')?.addEventListener('click', () =>
      copyText(state.data.owner_settings.upi_id, 'UPI ID copied')
    );
    container.querySelector('#copy-upi-phone')?.addEventListener('click', () =>
      copyText(
        state.data.owner_settings.upi_phone || state.data.owner_settings.owner_phone,
        'Number copied'
      )
    );

    // Payment screenshot upload + auto AI scan
    const dropzone = container.querySelector('#screenshot-dropzone');
    const ssInput = container.querySelector('#screenshot-input');
    dropzone?.addEventListener('click', () => ssInput?.click());
    ssInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      state.scanFile = file;
      state.scanPreviewUrl = URL.createObjectURL(file);
      state.scanResult = null;
      await runAIScan();
    });
    container.querySelector('#ai-scan-btn')?.addEventListener('click', runAIScan);

    // Payment Submit
    container.querySelector('#payment-submit-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.scanFile) {
        showToast('Please upload your UPI payment screenshot first.', 'error');
        return;
      }
      const btn = container.querySelector('#confirm-payment-btn');
      btn.disabled = true;
      btn.textContent = 'Submitting & Sharing…';
      try {
        const billSelect = container.querySelector('#pay-bill-select');
        const billId = billSelect?.value || '';
        const billingMonth =
          billSelect?.selectedOptions?.[0]?.dataset.month || state.data.current_month;
        const ext = state.scanResult?.extracted || {};

        const fd = new FormData();
        fd.append('screenshot', state.scanFile);
        fd.append('confirmed_amount', container.querySelector('#pay-amount').value);
        fd.append('confirmed_payment_date', container.querySelector('#pay-date').value);
        fd.append('confirmed_payment_time', container.querySelector('#pay-time').value);
        fd.append('billing_month', billingMonth);
        if (billId) fd.append('bill_id', billId);
        if (ext.amount !== null && ext.amount !== undefined)
          fd.append('ai_extracted_amount', String(ext.amount));
        if (ext.payment_date) fd.append('ai_payment_date', ext.payment_date);
        if (ext.payment_time) fd.append('ai_payment_time', ext.payment_time);
        if (ext.transaction_ref) fd.append('ai_transaction_ref', ext.transaction_ref);
        if (ext.payer_name) fd.append('ai_payer_name', ext.payer_name);
        if (ext.payee_info) fd.append('ai_payee_info', ext.payee_info);
        if (ext.confidence) fd.append('ai_confidence', ext.confidence);
        if (ext.summary) fd.append('ai_raw_summary', ext.summary);
        fd.append('share_email', container.querySelector('#share-email-cb').checked ? 'true' : 'false');
        fd.append('share_whatsapp', container.querySelector('#share-wa-cb').checked ? 'true' : 'false');
        fd.append('notes', container.querySelector('#pay-notes').value);

        const res = await apiRequest('/api/tenant/payments/submit', {
          method: 'POST',
          body: fd,
        });
        state.lastShareResult = res;
        state.scanFile = null;
        state.scanPreviewUrl = null;
        state.scanResult = null;
        showToast(`Payment recorded! Remaining rent updated to ${formatINR(res.remaining_amount)}.`, 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Confirm Payment, Share & Update Remaining Rent';
      }
    });

    // Payment screenshot modal & re-share
    container.querySelectorAll('.view-ss-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        openModal(
          'Payment Screenshot',
          `<div style="text-align:center"><img src="${esc(btn.dataset.url)}" style="max-width:100%;max-height:70vh;border-radius:10px" /></div>`
        );
      });
    });
    container.querySelectorAll('.reshare-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const fd = new FormData();
          fd.append('channel', 'both');
          const res = await apiRequest(`/api/tenant/payments/${btn.dataset.id}/share`, {
            method: 'POST',
            body: fd,
          });
          openModal(
            'Share Payment Receipt',
            `<div class="stack-md">
              ${res.email_share ? `<div class="notice">${esc(res.email_share.message)}</div>` : ''}
              ${res.whatsapp_share ? `<div class="notice">${esc(res.whatsapp_share.message)}</div>` : ''}
              <div class="row-wrap">
                ${res.whatsapp_share?.whatsapp_url ? `<a class="btn btn-sage" target="_blank" rel="noopener" href="${esc(res.whatsapp_share.whatsapp_url)}">Open WhatsApp Share →</a>` : ''}
                ${res.email_share?.mailto_url ? `<a class="btn btn-outline" href="${esc(res.email_share.mailto_url)}">Open Email Client</a>` : ''}
              </div>
            </div>`
          );
          await loadDashboard();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Dependants
    container.querySelector('#add-dep-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiRequest('/api/tenant/dependents', {
          method: 'POST',
          body: {
            full_name: container.querySelector('#dep-name').value,
            relationship: container.querySelector('#dep-rel').value,
            age: container.querySelector('#dep-age').value ? Number(container.querySelector('#dep-age').value) : null,
            phone: container.querySelector('#dep-phone').value || null,
            id_number_last4: container.querySelector('#dep-id4').value || null,
            notes: container.querySelector('#dep-notes').value || null,
          },
        });
        showToast('Dependant added!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    container.querySelectorAll('.del-dep-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/tenant/dependents/${btn.dataset.id}`, { method: 'DELETE' });
          showToast('Dependant removed.', 'success');
          await loadDashboard();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
    container.querySelectorAll('.edit-dep-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dep = state.data.dependents.find((d) => String(d.id) === btn.dataset.id);
        if (!dep) return;
        openModal(
          'Edit Dependant',
          `<form id="edit-dep-modal-form" class="form-grid">
            <div class="form-field span-2"><label>Full Name</label><input id="ed-name" class="input" value="${esc(dep.full_name)}" required /></div>
            <div class="form-field"><label>Relationship</label><input id="ed-rel" class="input" value="${esc(dep.relationship)}" required /></div>
            <div class="form-field"><label>Age</label><input id="ed-age" class="input" type="number" value="${esc(dep.age ?? '')}" /></div>
            <div class="form-field"><label>Phone</label><input id="ed-phone" class="input" value="${esc(dep.phone ?? '')}" /></div>
            <div class="form-field"><label>ID Last 4</label><input id="ed-id4" class="input mono" value="${esc(dep.id_number_last4 ?? '')}" /></div>
            <div class="form-field span-2"><label>Notes</label><input id="ed-notes" class="input" value="${esc(dep.notes ?? '')}" /></div>
            <div class="form-field span-2"><button class="btn btn-primary" type="submit">Save Changes</button></div>
          </form>`
        );
        document.getElementById('edit-dep-modal-form')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          try {
            await apiRequest(`/api/tenant/dependents/${dep.id}`, {
              method: 'PATCH',
              body: {
                full_name: document.getElementById('ed-name').value,
                relationship: document.getElementById('ed-rel').value,
                age: document.getElementById('ed-age').value ? Number(document.getElementById('ed-age').value) : null,
                phone: document.getElementById('ed-phone').value || null,
                id_number_last4: document.getElementById('ed-id4').value || null,
                notes: document.getElementById('ed-notes').value || null,
              },
            });
            closeModal();
            showToast('Dependant updated!', 'success');
            await loadDashboard();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    });

    // ID Proofs
    container.querySelector('#upload-id-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = container.querySelector('#id-file').files?.[0];
      if (!file) return;
      const btn = container.querySelector('#upload-id-btn');
      btn.disabled = true;
      btn.textContent = 'Uploading…';
      try {
        const fd = new FormData();
        fd.append('document_type', container.querySelector('#id-type').value);
        fd.append('document_number_masked', container.querySelector('#id-masked').value);
        fd.append('file', file);
        await apiRequest('/api/tenant/id-documents', { method: 'POST', body: fd });
        showToast('Government ID proof uploaded!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Upload ID Proof';
      }
    });
    container.querySelectorAll('.del-doc-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/tenant/id-documents/${btn.dataset.id}`, { method: 'DELETE' });
          showToast('ID document removed.', 'success');
          await loadDashboard();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Complaints
    container.querySelector('#complaint-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = container.querySelector('#comp-submit-btn');
      btn.disabled = true;
      btn.textContent = 'Submitting…';
      try {
        await apiRequest('/api/tenant/complaints', {
          method: 'POST',
          body: {
            title: container.querySelector('#comp-title').value,
            category: container.querySelector('#comp-cat').value,
            priority: container.querySelector('#comp-pri').value,
            description: container.querySelector('#comp-desc').value,
          },
        });
        showToast('Complaint submitted to owner!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Submit Complaint';
      }
    });

    // Announcement AI summary
    container.querySelectorAll('.summarize-ann-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await apiRequest('/api/tenant/ai-summary', {
            method: 'POST',
            body: { item_type: 'announcement', item_id: Number(btn.dataset.id) },
          });
          openModal('AI Announcement Summary', `<div class="ai-card"><p style="margin:0">${esc(res.summary)}</p></div>`);
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Profile & Avatar
    container.querySelector('#avatar-upload-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = container.querySelector('#avatar-file-input').files?.[0];
      if (!file) return;
      const btn = container.querySelector('#avatar-upload-btn');
      btn.disabled = true;
      btn.textContent = 'Uploading…';
      try {
        const fd = new FormData();
        fd.append('file', file);
        await apiRequest('/api/tenant/profile/avatar', { method: 'POST', body: fd });
        showToast('Profile picture updated!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Upload Photo';
      }
    });
    container.querySelector('#tenant-profile-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = container.querySelector('#save-profile-btn');
      btn.disabled = true;
      btn.textContent = 'Saving…';
      try {
        const payload = {
          full_name: container.querySelector('#prof-name').value,
          phone: container.querySelector('#prof-phone').value || null,
          occupation: container.querySelector('#prof-occ').value || null,
          emergency_contact: container.querySelector('#prof-emerg').value || null,
        };
        const resEl = container.querySelector('#prof-residing');
        if (resEl && resEl.value) payload.residing_since = resEl.value;
        await apiRequest('/api/tenant/profile', { method: 'PATCH', body: payload });
        showToast('Profile saved!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Save Profile';
      }
    });

    // Tenant 4-Digit Quick Login PIN
    container.querySelectorAll('#tenant-pin-form [data-pin-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = container.querySelector(`#${btn.dataset.pinToggle}`);
        if (!input) return;
        const reveal = input.type === 'password';
        input.type = reveal ? 'text' : 'password';
        btn.textContent = reveal ? 'Hide' : 'Show';
      });
    });
    container.querySelectorAll('#tenant-pin-form input[inputmode="numeric"]').forEach((input) => {
      input.addEventListener('input', () => {
        input.value = input.value.replace(/\D+/g, '').slice(0, 4);
      });
    });
    container.querySelector('#tenant-pin-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const payload = {
          pin: container.querySelector('#t-pin-new').value.trim(),
          confirm_pin: container.querySelector('#t-pin-confirm').value.trim(),
        };
        const currentEl = container.querySelector('#t-pin-current');
        if (currentEl) payload.current_pin = currentEl.value.trim();
        const res = await apiRequest('/api/auth/pin/set', {
          method: 'POST',
          body: payload,
        });
        state.pinStatus = res;
        if (onPinChanged) onPinChanged(Boolean(res.has_pin));
        showToast(res.message || '4-digit PIN saved!', 'success');
        render();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    container.querySelector('#tenant-pin-delete')?.addEventListener('click', async () => {
      try {
        const res = await apiRequest('/api/auth/pin', { method: 'DELETE' });
        state.pinStatus = res;
        if (onPinChanged) onPinChanged(false);
        showToast(res.message || 'PIN removed.', 'success');
        render();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  async function runAIScan() {
    if (!state.scanFile) return;
    state.scanning = true;
    render();
    try {
      const fd = new FormData();
      fd.append('screenshot', state.scanFile);
      const billId = container.querySelector('#pay-bill-select')?.value;
      if (billId) fd.append('bill_id', billId);
      state.scanResult = await apiRequest('/api/tenant/payments/scan', {
        method: 'POST',
        body: fd,
      });
      if (state.scanResult.ai_scanned) {
        showToast('AI extracted payment amount, date & time!', 'success');
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      state.scanning = false;
      render();
    }
  }

  return { loadDashboard };
}
