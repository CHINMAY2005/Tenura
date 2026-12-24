import {
  apiRequest,
  closeModal,
  esc,
  formatDate,
  formatINR,
  openModal,
  showToast,
} from './api.js?v=20261224-4';

export function createOwnerDashboard(container, { onGoLanding, onLogout, authMethod = null, onPinChanged }) {
  const state = {
    activeSection: 'overview',
    selectedMonth: new Date().toISOString().slice(0, 7),
    data: null,
    aiSummary: null,
    aiLoading: false,
    pinStatus: { has_pin: false },
    sidebarIntro: true,
    lastSection: null,
  };

  async function loadDashboard() {
    try {
      const [dash, pinStat] = await Promise.all([
        apiRequest(`/api/owner/dashboard?month=${encodeURIComponent(state.selectedMonth)}`),
        apiRequest('/api/auth/pin/status').catch(() => ({ has_pin: false })),
      ]);
      state.data = dash;
      state.pinStatus = pinStat;
      render();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function render() {
    if (!state.data) {
      container.innerHTML = `<div class="boot-screen"><div class="boot-wordmark">Tenura</div><p>Loading Owner Command Center…</p></div>`;
      return;
    }

    const playSidebarIntro = state.sidebarIntro;
    state.sidebarIntro = false;
    const animateSection = state.lastSection !== state.activeSection;
    state.lastSection = state.activeSection;

    const { stats, owner_settings: settings, properties, tenants, complaints, id_documents, payments, announcements } = state.data;
    const navItems = [
      { id: 'overview', label: 'Portfolio Overview', count: null },
      { id: 'properties', label: 'Houses & Units', count: properties.length },
      { id: 'tenants', label: 'Tenants & Residency', count: tenants.length },
      { id: 'billing', label: 'Monthly Rent Bills', count: null },
      { id: 'payments', label: 'Payments History', count: payments.length },
      { id: 'id-proofs', label: 'Tenant ID Proofs', count: id_documents.length },
      { id: 'complaints', label: 'Complaints Desk', count: stats.open_complaints },
      { id: 'announcements', label: 'Announcements', count: announcements.length },
      { id: 'settings', label: 'Profile & Bank Settings', count: null },
    ];

    container.innerHTML = `
      <div class="owner-shell">
        <aside class="owner-sidebar">
          <div class="owner-brand">
            <div>
              <div class="brand-name" style="color:#fff;font-size:24px;line-height:1.1">Tenura</div>
              <div style="font-size:11.5px;color:#99b3a8;margin-top:2px">Owner Command Center</div>
            </div>
          </div>

          <nav class="owner-nav ${playSidebarIntro ? 'sidebar-intro' : ''}">
            ${navItems
              .map(
                (item, idx) => `
                <button class="owner-nav-btn flip-card-btn ${state.activeSection === item.id ? 'active' : ''}" data-section="${item.id}" type="button" style="--stagger:${idx}">
                  <span class="flip-card-inner">
                    <span class="flip-face flip-front">
                      <span class="flip-label">${esc(item.label)}</span>
                      ${item.count !== null ? `<span class="owner-nav-count">${item.count}</span>` : ''}
                    </span>
                    <span class="flip-face flip-back" aria-hidden="true">
                      <span class="flip-label">${esc(item.label)}</span>
                      ${item.count !== null ? `<span class="owner-nav-count">${item.count}</span>` : ''}
                    </span>
                  </span>
                </button>`
              )
              .join('')}
          </nav>

          <div class="stack-sm" style="border-top:1px solid rgba(255,255,255,0.12);padding-top:14px">
            <div style="font-size:12px;color:#b9c9c2">${esc(settings?.owner_name || 'Owner')}</div>
            <button class="btn btn-outline btn-sm" id="owner-landing-btn">Landing Page</button>
            <button class="btn btn-ghost btn-sm" style="color:#d6e2dc" id="owner-logout-btn">Sign Out</button>
          </div>
        </aside>

        <main class="owner-main">
          <div class="owner-header">
            <div>
              <h1>${esc(navItems.find((n) => n.id === state.activeSection)?.label || 'Overview')}</h1>
              <div style="font-size:13px;color:var(--ink-secondary)">
                Managing ${stats.total_properties} house(s) · ${stats.total_tenants} active tenant(s)
              </div>
            </div>
            <div class="row-wrap">
              <label style="font-size:12.5px;font-weight:600;color:var(--ink-secondary)">Billing Month</label>
              <input id="owner-month-picker" type="month" class="input" style="width:auto" value="${esc(state.selectedMonth)}" />
            </div>
          </div>

          <div class="section-flip-stage ${animateSection ? 'section-flip-in' : ''}">
            ${renderSection()}
          </div>
        </main>
      </div>
    `;

    container.querySelector('#owner-landing-btn')?.addEventListener('click', onGoLanding);
    container.querySelector('#owner-logout-btn')?.addEventListener('click', onLogout);
    container.querySelectorAll('.owner-nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeSection = btn.dataset.section;
        render();
      });
    });
    container.querySelector('#owner-month-picker')?.addEventListener('change', (e) => {
      if (e.target.value) {
        state.selectedMonth = e.target.value;
        loadDashboard();
      }
    });

    bindSectionEvents();
  }

  function renderSection() {
    switch (state.activeSection) {
      case 'properties':
        return renderPropertiesSection();
      case 'tenants':
        return renderTenantsSection();
      case 'billing':
        return renderBillingSection();
      case 'payments':
        return renderPaymentsSection();
      case 'id-proofs':
        return renderIdProofsSection();
      case 'complaints':
        return renderComplaintsSection();
      case 'announcements':
        return renderAnnouncementsSection();
      case 'settings':
        return renderSettingsSection();
      default:
        return renderOverviewSection();
    }
  }

  function renderOverviewSection() {
    const { stats, bills, complaints, payments } = state.data;
    const monthBills = bills.filter((b) => b.billing_month === state.selectedMonth);
    return `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Houses / Properties</div>
          <div class="kpi-value">${stats.total_properties}</div>
          <div class="kpi-meta">${stats.total_tenants} tenants · ${stats.pending_invitations} pending invites</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Collected (${esc(state.selectedMonth)})</div>
          <div class="kpi-value mono">${formatINR(stats.total_collected)}</div>
          <div class="kpi-meta">Billed: <span class="mono">${formatINR(stats.total_billed)}</span></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Remaining Due (${esc(state.selectedMonth)})</div>
          <div class="kpi-value mono" style="color:var(--accent-terracotta-dark)">${formatINR(stats.total_remaining)}</div>
          <div class="kpi-meta">${monthBills.filter((b) => Number(b.remaining_amount) > 0).length} unpaid/partial bills</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Open Complaints &amp; IDs</div>
          <div class="kpi-value">${stats.open_complaints} / ${stats.pending_id_docs}</div>
          <div class="kpi-meta">Open complaints / Pending ID proofs</div>
        </div>
      </div>

      <div class="two-col">
        <div class="ai-card stack-md">
          <div class="card-header" style="margin-bottom:0">
            <div>
              <div class="card-title">✨ AI Portfolio Summarisation</div>
              <div class="card-subtitle">Summarise rent dues, urgent complaints, and pending IDs across all houses</div>
            </div>
            <button class="btn btn-primary btn-sm" id="run-owner-ai" ${state.aiLoading ? 'disabled' : ''}>
              ${state.aiLoading ? 'Summarising…' : 'Generate AI Digest'}
            </button>
          </div>
          <input id="owner-ai-focus" class="input" type="text" placeholder="Optional prompt (e.g. Which tenants have unpaid rent or urgent complaints?)" />
          ${
            state.aiSummary
              ? `<div class="stack-sm">
                   <div class="row-wrap" style="justify-content:space-between">
                     <strong>${esc(state.aiSummary.headline || 'Portfolio Summary')}</strong>
                     <span class="badge ${state.aiSummary.ai_mode === 'vercel_ai_gateway' ? 'badge-sage' : 'badge-amber'}">
                       ${state.aiSummary.ai_mode === 'vercel_ai_gateway' ? 'AI Gateway Live' : 'Structured Summary'}
                     </span>
                   </div>
                   <p style="margin:0">${esc(state.aiSummary.summary)}</p>
                   ${state.aiSummary.highlights?.length ? `<ul class="ai-list">${state.aiSummary.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>` : ''}
                   ${state.aiSummary.action_items?.length ? `<div class="notice success"><strong>Recommended Actions:</strong><ul class="ai-list">${state.aiSummary.action_items.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>` : ''}
                   ${state.aiSummary.note ? `<div class="notice warn">${esc(state.aiSummary.note)}</div>` : ''}
                 </div>`
              : `<div class="notice">Click <strong>Generate AI Digest</strong> to summarize your portfolio performance, overdue balances, and complaints.</div>`
          }
        </div>

        <div class="card stack-md">
          <div class="card-header" style="margin-bottom:0">
            <div class="card-title">Recent Rent Payments &amp; Complaints</div>
          </div>
          ${
            payments.slice(0, 3).length
              ? payments
                  .slice(0, 3)
                  .map(
                    (p) => `
                    <div class="copy-row">
                      <div>
                        <strong>${esc(p.tenant_name)}</strong> · <span class="mono">${formatINR(p.confirmed_amount)}</span>
                        <div style="font-size:12px;color:var(--ink-muted)">${esc(p.property_name)} · ${esc(p.confirmed_payment_date || formatDate(p.created_at))} ${esc(p.confirmed_payment_time || '')}</div>
                      </div>
                      <span class="badge ${p.status === 'verified' ? 'badge-sage' : 'badge-amber'}">${esc(p.status)}</span>
                    </div>`
                  )
                  .join('')
              : `<div class="notice">No recent rent payments recorded yet.</div>`
          }
          ${
            complaints.filter((c) => c.status !== 'closed').slice(0, 2).map(
              (c) => `
              <div class="notice warn">
                <strong>${esc(c.title)}</strong> (${esc(c.tenant_name)}) — <span class="badge">${esc(c.priority)}</span>
                <div style="margin-top:4px">${esc(c.ai_summary || c.description)}</div>
              </div>`
            ).join('')
          }
        </div>
      </div>
    `;
  }

  function renderPropertiesSection() {
    const { properties } = state.data;
    return `
      <div class="two-col">
        <div class="card">
          <div class="card-header">
            <div class="card-title">Your Houses &amp; Rental Units</div>
          </div>
          <div class="stack-sm">
            ${
              properties.length
                ? properties
                    .map(
                      (p) => `
                      <div class="copy-row" style="align-items:flex-start">
                        <div>
                          <strong>${esc(p.name)}</strong> ${p.unit_number ? `<span class="badge">${esc(p.unit_number)}</span>` : ''}
                          <span class="badge badge-sage">${esc(p.house_type)}</span>
                          <div style="font-size:12.5px;color:var(--ink-secondary);margin-top:4px">${esc(p.address)}</div>
                          <div style="font-size:12.5px;margin-top:2px">Default Base Rent: <strong class="mono">${formatINR(p.default_base_rent)}</strong></div>
                        </div>
                        <div class="row-wrap" style="gap:6px">
                          <button type="button" class="btn btn-outline btn-sm edit-prop-btn" data-id="${p.id}">Edit</button>
                          <button type="button" class="btn btn-danger btn-sm del-prop-btn" data-id="${p.id}">Delete</button>
                        </div>
                      </div>`
                    )
                    .join('')
                : `<div class="notice">Add your first house on the right.</div>`
            }
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title">Add New House / Unit</div>
          </div>
          <form id="add-prop-form" class="form-grid">
            <div class="form-field span-2"><label>House / Property Name</label><input id="prop-name" class="input" required placeholder="e.g. Oakwood Villa" /></div>
            <div class="form-field span-2"><label>Address</label><input id="prop-addr" class="input" required placeholder="Street, Area, City" /></div>
            <div class="form-field"><label>Unit / House #</label><input id="prop-unit" class="input" placeholder="e.g. House 3" /></div>
            <div class="form-field"><label>Type</label><input id="prop-type" class="input" value="Independent House" /></div>
            <div class="form-field span-2"><label>Default Monthly Base Rent (INR)</label><input id="prop-rent" class="input mono" type="number" step="0.01" min="0" value="15000" required /></div>
            <div class="form-field span-2"><label>Notes (optional)</label><input id="prop-notes" class="input" placeholder="Meter numbers, parking details…" /></div>
            <div class="form-field span-2"><button type="submit" class="btn btn-primary">Add Property</button></div>
          </form>
        </div>
      </div>
    `;
  }

  function renderTenantsSection() {
    const { tenants, properties, invitations } = state.data;
    return `
      <div class="stack-md">
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Registered Tenants, Houses &amp; Dependants</div>
              <div class="card-subtitle">Assign houses, edit "Residing Since" dates, and inspect family dependants</div>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tenant</th>
                  <th>Contact</th>
                  <th>Assigned House</th>
                  <th>Residing Since</th>
                  <th>Dependants / IDs</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${
                  tenants.length
                    ? tenants
                        .map(
                          (t) => `
                          <tr>
                            <td>
                              <strong>${esc(t.full_name || 'Unnamed Tenant')}</strong>
                              <div style="font-size:12px;color:var(--ink-muted)">${esc(t.occupation || '')}</div>
                            </td>
                            <td style="font-size:12.5px">
                              ${esc(t.email || '—')}<br/>${esc(t.phone || '—')}
                            </td>
                            <td>${esc(t.property?.name || 'Unassigned')}</td>
                            <td>${esc(formatDate(t.residing_since))}</td>
                            <td>
                              <button type="button" class="btn btn-ghost btn-sm view-deps-btn" data-id="${esc(t.id)}">
                                ${t.dependents_count} Dependant(s)
                              </button>
                              <div style="font-size:12px;color:var(--ink-muted)">${t.id_documents_count} ID Proof(s)</div>
                            </td>
                            <td>
                              <button type="button" class="btn btn-outline btn-sm edit-tenant-btn" data-id="${esc(t.id)}">Edit Residency</button>
                            </td>
                          </tr>`
                        )
                        .join('')
                    : `<tr><td colspan="6" style="color:var(--ink-muted)">No tenants registered yet. Pre-register a tenant below or have them sign up with OTP!</td></tr>`
                }
              </tbody>
            </table>
          </div>
        </div>

        <div class="two-col">
          <div class="card">
            <div class="card-header">
              <div>
                <div class="card-title">Pre-Assign Upcoming Tenant</div>
                <div class="card-subtitle">When they log in via Phone/Email OTP, they auto-link to their house, move-in date, and rent</div>
              </div>
            </div>
            <form id="invite-tenant-form" class="form-grid">
              <div class="form-field"><label>Tenant Email</label><input id="inv-email" class="input" type="email" placeholder="tenant@example.com" /></div>
              <div class="form-field"><label>Tenant Phone</label><input id="inv-phone" class="input" type="tel" placeholder="+91 98765 43210" /></div>
              <div class="form-field"><label>Full Name</label><input id="inv-name" class="input" placeholder="e.g. Priya Sharma" /></div>
              <div class="form-field">
                <label>Assign House</label>
                <select id="inv-prop">
                  <option value="">Select house…</option>
                  ${properties.map((p) => `<option value="${p.id}">${esc(p.name)} (${formatINR(p.default_base_rent)})</option>`).join('')}
                </select>
              </div>
              <div class="form-field"><label>Residing Since</label><input id="inv-residing" class="input" type="date" /></div>
              <div class="form-field"><label>Monthly Base Rent (INR)</label><input id="inv-rent" class="input mono" type="number" step="0.01" min="0" value="14500" /></div>
              <div class="form-field span-2"><button type="submit" class="btn btn-primary">Save Tenant Pre-Assignment</button></div>
            </form>
          </div>

          <div class="card">
            <div class="card-header">
              <div class="card-title">Pending Pre-Assignments</div>
            </div>
            <div class="stack-sm">
              ${
                invitations.length
                  ? invitations
                      .map(
                        (inv) => `
                        <div class="copy-row">
                          <div>
                            <strong>${esc(inv.full_name || inv.email || inv.phone)}</strong>
                            <span class="badge ${inv.claimed_by ? 'badge-sage' : 'badge-amber'}">${inv.claimed_by ? 'Claimed' : 'Pending OTP'}</span>
                            <div style="font-size:12px;color:var(--ink-secondary)">
                              ${esc(inv.email || '')} ${esc(inv.phone || '')} · Rent <span class="mono">${formatINR(inv.base_rent)}</span>
                            </div>
                          </div>
                          ${!inv.claimed_by ? `<button type="button" class="btn btn-danger btn-sm del-inv-btn" data-id="${inv.id}">Delete</button>` : ''}
                        </div>`
                      )
                      .join('')
                  : `<div class="notice">No tenant pre-assignments yet.</div>`
              }
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderBillingSection() {
    const { bills, tenants } = state.data;
    const monthBills = bills.filter((b) => b.billing_month === state.selectedMonth);
    return `
      <div class="stack-md">
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Monthly Rent, Electricity &amp; Water Bills (${esc(state.selectedMonth)})</div>
              <div class="card-subtitle">Edit Base Rent, Electricity Bill, Water Usage Bill &amp; track Remaining Balances</div>
            </div>
            <div class="row-wrap">
              <button type="button" class="btn btn-outline btn-sm" id="gen-month-bills-btn">Generate Missing Bills for ${esc(state.selectedMonth)}</button>
              <button type="button" class="btn btn-primary btn-sm" id="new-bill-btn">+ Create / Edit Tenant Bill</button>
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Tenant &amp; House</th>
                  <th>Base Rent</th>
                  <th>Electricity</th>
                  <th>Water</th>
                  <th>Other</th>
                  <th>Total Due</th>
                  <th>Paid</th>
                  <th>Remaining</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                ${
                  monthBills.length
                    ? monthBills
                        .map(
                          (b) => `
                          <tr>
                            <td><strong>${esc(b.tenant_name)}</strong><div style="font-size:12px;color:var(--ink-muted)">${esc(b.property_name)}</div></td>
                            <td class="mono">${formatINR(b.base_rent)}</td>
                            <td class="mono">${formatINR(b.electricity_bill)}</td>
                            <td class="mono">${formatINR(b.water_bill)}</td>
                            <td class="mono">${formatINR(b.other_charges)}</td>
                            <td class="mono"><strong>${formatINR(b.total_due)}</strong></td>
                            <td class="mono">${formatINR(b.amount_paid)}</td>
                            <td class="mono"><strong style="color:${Number(b.remaining_amount) > 0 ? 'var(--accent-terracotta-dark)' : 'var(--accent-sage)'}">${formatINR(b.remaining_amount)}</strong></td>
                            <td><span class="badge ${b.status === 'paid' ? 'badge-sage' : b.status === 'partial' ? 'badge-amber' : 'badge-red'}">${esc(b.status)}</span></td>
                            <td><button type="button" class="btn btn-outline btn-sm edit-bill-btn" data-id="${b.id}">Edit Charges</button></td>
                          </tr>`
                        )
                        .join('')
                    : `<tr><td colspan="10" style="color:var(--ink-muted)">No bills for ${esc(state.selectedMonth)}. ${tenants.length ? 'Click "Generate Missing Bills" above.' : ''}</td></tr>`
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function renderPaymentsSection() {
    const { payments } = state.data;
    return `
      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">Tenant Rent Payment History &amp; AI Receipt Scans</div>
            <div class="card-subtitle">Inspect uploaded UPI screenshots, AI-extracted dates/times/amounts, and verify or flag payments</div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tenant / House</th>
                <th>Confirmed Amount</th>
                <th>AI Extracted (Amt / Date / Time / UTR)</th>
                <th>Share Status</th>
                <th>Status</th>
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
                          <td>
                            <strong>${esc(p.tenant_name)}</strong>
                            <div style="font-size:12px;color:var(--ink-muted)">${esc(p.property_name)} · ${esc(formatDate(p.created_at))}</div>
                          </td>
                          <td class="mono"><strong>${formatINR(p.confirmed_amount)}</strong></td>
                          <td style="font-size:12.5px">
                            Amt: <span class="mono">${p.ai_extracted_amount !== null ? formatINR(p.ai_extracted_amount) : '—'}</span><br/>
                            When: ${esc(p.ai_payment_date || p.confirmed_payment_date || '—')} ${esc(p.ai_payment_time || p.confirmed_payment_time || '')}<br/>
                            UTR: <span class="mono">${esc(p.ai_transaction_ref || '—')}</span>
                          </td>
                          <td style="font-size:12px">
                            Email: ${p.shared_via_email ? '✓' : esc(p.email_share_status || '—')}<br/>
                            WhatsApp: ${p.shared_via_whatsapp ? '✓' : esc(p.whatsapp_share_status || '—')}
                          </td>
                          <td><span class="badge ${p.status === 'verified' ? 'badge-sage' : p.status === 'flagged' ? 'badge-red' : 'badge-amber'}">${esc(p.status)}</span></td>
                          <td>
                            <div class="row-wrap" style="gap:6px">
                              <button type="button" class="btn btn-outline btn-sm owner-view-ss" data-url="${esc(p.screenshot_url)}">Screenshot</button>
                              <button type="button" class="btn btn-sage btn-sm verify-pmt-btn" data-id="${p.id}" data-status="verified">Verify</button>
                              <button type="button" class="btn btn-danger btn-sm verify-pmt-btn" data-id="${p.id}" data-status="flagged">Flag</button>
                            </div>
                          </td>
                        </tr>`
                      )
                      .join('')
                  : `<tr><td colspan="6" style="color:var(--ink-muted)">No rent payments uploaded yet.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderIdProofsSection() {
    const { id_documents: docs } = state.data;
    return `
      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">Tenant Government ID Proofs</div>
            <div class="card-subtitle">View and verify uploaded identity documents</div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Tenant</th>
                <th>Document Type</th>
                <th>Masked Number / File</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                docs.length
                  ? docs
                      .map(
                        (d) => `
                        <tr>
                          <td><strong>${esc(d.tenant_name)}</strong></td>
                          <td>${esc(d.document_type)}</td>
                          <td>
                            <span class="mono">${esc(d.document_number_masked || '—')}</span>
                            <div style="font-size:12px;color:var(--ink-muted)">${esc(d.file_name)}</div>
                          </td>
                          <td><span class="badge ${d.verification_status === 'verified' ? 'badge-sage' : d.verification_status === 'rejected' ? 'badge-red' : 'badge-amber'}">${esc(d.verification_status)}</span></td>
                          <td>
                            <div class="row-wrap" style="gap:6px">
                              <a class="btn btn-outline btn-sm" href="${esc(d.preview_url)}" target="_blank" rel="noopener">View Document</a>
                              <button type="button" class="btn btn-sage btn-sm verify-doc-btn" data-id="${d.id}" data-status="verified">Verify</button>
                              <button type="button" class="btn btn-danger btn-sm verify-doc-btn" data-id="${d.id}" data-status="rejected">Reject</button>
                            </div>
                          </td>
                        </tr>`
                      )
                      .join('')
                  : `<tr><td colspan="5" style="color:var(--ink-muted)">No tenant ID proofs uploaded yet.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderComplaintsSection() {
    const { complaints } = state.data;
    return `
      <div class="card stack-md">
        <div class="card-header" style="margin-bottom:0">
          <div>
            <div class="card-title">Tenant Complaints Desk</div>
            <div class="card-subtitle">Respond to tenant issues, update statuses, or run AI summarisation</div>
          </div>
        </div>
        ${
          complaints.length
            ? `<div class="stack-sm">
                ${complaints
                  .map(
                    (c) => `
                    <div class="notice stack-sm">
                      <div class="row-wrap" style="justify-content:space-between">
                        <div>
                          <strong style="font-size:15px">${esc(c.title)}</strong>
                          <span style="font-size:12.5px;color:var(--ink-secondary)"> · ${esc(c.tenant_name)} (${esc(c.property_name)})</span>
                        </div>
                        <div class="row-wrap" style="gap:6px">
                          <span class="badge">${esc(c.category)}</span>
                          <span class="badge ${c.priority === 'urgent' || c.priority === 'high' ? 'badge-red' : 'badge-amber'}">${esc(c.priority)}</span>
                          <span class="badge ${c.status === 'resolved' || c.status === 'closed' ? 'badge-sage' : ''}">${esc(c.status)}</span>
                        </div>
                      </div>
                      <p style="margin:0">${esc(c.description)}</p>
                      ${c.ai_summary ? `<div style="font-size:12.5px;color:var(--accent-sage)"><strong>AI Summary:</strong> ${esc(c.ai_summary)}</div>` : ''}
                      ${c.owner_response ? `<div class="notice success" style="padding:8px 10px"><strong>Your Response:</strong> ${esc(c.owner_response)}</div>` : ''}
                      <div class="row-wrap">
                        <button type="button" class="btn btn-primary btn-sm manage-comp-btn" data-id="${c.id}">Respond / Update Status</button>
                        <button type="button" class="btn btn-outline btn-sm summarize-comp-btn" data-id="${c.id}">✨ AI Summarise</button>
                      </div>
                    </div>`
                  )
                  .join('')}
               </div>`
            : `<div class="notice">No complaints filed yet.</div>`
        }
      </div>
    `;
  }

  function renderAnnouncementsSection() {
    const { announcements, tenants, properties } = state.data;
    return `
      <div class="two-col">
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Send Broadcast or Individual Announcement</div>
              <div class="card-subtitle">Reach all houses, one house, or a single tenant directly</div>
            </div>
          </div>
          <form id="create-ann-form" class="stack-md">
            <div class="form-grid">
              <div class="form-field">
                <label for="ann-scope">Audience Scope</label>
                <select id="ann-scope">
                  <option value="broadcast">Broadcast (All Tenants)</option>
                  <option value="property">Specific House</option>
                  <option value="individual">Individual Tenant</option>
                </select>
              </div>
              <div class="form-field">
                <label for="ann-pri">Priority</label>
                <select id="ann-pri">
                  <option value="normal">Normal</option>
                  <option value="important">Important</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
            </div>
            <div class="form-field hidden" id="ann-prop-wrap">
              <label for="ann-prop">Target House</label>
              <select id="ann-prop">
                <option value="">Select house…</option>
                ${properties.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-field hidden" id="ann-tenant-wrap">
              <label for="ann-tenant">Target Tenant</label>
              <select id="ann-tenant">
                <option value="">Select tenant…</option>
                ${tenants.map((t) => `<option value="${esc(t.id)}">${esc(t.full_name || t.email || t.phone)}</option>`).join('')}
              </select>
            </div>
            <div class="form-field"><label for="ann-title">Title</label><input id="ann-title" class="input" required placeholder="e.g. Water Tank Cleaning Tomorrow" /></div>
            <div class="form-field"><label for="ann-body">Message</label><textarea id="ann-body" required placeholder="Write the announcement details…"></textarea></div>
            <button type="submit" class="btn btn-accent" id="ann-submit-btn">Publish Announcement</button>
          </form>
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title">Published Announcements</div>
          </div>
          <div class="stack-sm">
            ${
              announcements.length
                ? announcements
                    .map(
                      (a) => `
                      <div class="notice stack-sm">
                        <div class="row-wrap" style="justify-content:space-between">
                          <div>
                            <strong>${esc(a.title)}</strong>
                            <span class="badge ${a.scope === 'individual' ? 'badge-terracotta' : 'badge-sage'}">${esc(a.scope)}</span>
                          </div>
                          <button type="button" class="btn btn-danger btn-sm del-ann-btn" data-id="${a.id}">Delete</button>
                        </div>
                        <p style="margin:0">${esc(a.body)}</p>
                        ${a.ai_summary ? `<div style="font-size:12px;color:var(--accent-sage)"><strong>AI Summary:</strong> ${esc(a.ai_summary)}</div>` : ''}
                      </div>`
                    )
                    .join('')
                : `<div class="notice">No announcements published yet.</div>`
            }
          </div>
        </div>
      </div>
    `;
  }

  function renderSettingsSection() {
    const { owner_settings: s, integrations } = state.data;
    return `
      <div class="two-col">
        <div class="card stack-md">
          <div class="card-header" style="margin-bottom:0">
            <div>
              <div class="card-title">Bank QR Code, UPI ID &amp; Owner Contacts</div>
              <div class="card-subtitle">Tenants see these payment details and share screenshots to this email &amp; WhatsApp</div>
            </div>
          </div>
          <form id="owner-settings-form" class="form-grid">
            <div class="form-field"><label>Owner Name</label><input id="set-name" class="input" value="${esc(s?.owner_name || '')}" required /></div>
            <div class="form-field"><label>Bank Account Name</label><input id="set-bank" class="input" value="${esc(s?.bank_account_name || '')}" /></div>
            <div class="form-field"><label>Owner Email (receives receipts)</label><input id="set-email" class="input" type="email" value="${esc(s?.owner_email || '')}" /></div>
            <div class="form-field"><label>Owner Phone</label><input id="set-phone" class="input" value="${esc(s?.owner_phone || '')}" /></div>
            <div class="form-field"><label>WhatsApp Number (for payment share)</label><input id="set-wa" class="input" value="${esc(s?.whatsapp_number || '')}" placeholder="+91 98765 43210" /></div>
            <div class="form-field"><label>UPI ID</label><input id="set-upi-id" class="input mono" value="${esc(s?.upi_id || '')}" placeholder="name@upi" /></div>
            <div class="form-field span-2"><label>UPI Registered Phone Number</label><input id="set-upi-phone" class="input mono" value="${esc(s?.upi_phone || '')}" placeholder="+91 98765 43210" /></div>
            <div class="form-field span-2"><button type="submit" class="btn btn-primary" id="save-settings-btn">Save Payment &amp; Contact Settings</button></div>
          </form>
        </div>

        <div class="stack-md">
          <div class="card stack-md">
            <div class="card-title">Bank Account QR Code Image</div>
            <div class="qr-box">
              <img src="${esc(s?.qr_code_url || '/api/files/upi-qr')}" alt="Owner Bank QR Code" />
              <div style="font-size:12.5px;color:var(--ink-secondary)">
                ${s?.qr_code_url ? 'Custom Uploaded Bank QR Code' : 'Live Dynamic UPI QR (generated from UPI ID)'}
              </div>
            </div>
            <form id="upload-qr-form" class="row-wrap">
              <input id="qr-file-input" type="file" accept="image/jpeg,image/png,image/webp" class="input" style="flex:1" required />
              <button type="submit" class="btn btn-outline" id="upload-qr-btn">Upload Bank QR</button>
            </form>
          </div>

          <div class="card stack-sm">
            <div class="row-wrap" style="justify-content:space-between">
              <div class="card-title">🔐 Owner Login 4-Digit PIN</div>
              <div class="row-wrap" style="gap:6px">
                ${authMethod === 'otp' ? `<span class="badge badge-sage">OTP Verified</span>` : ''}
                <span class="badge ${state.pinStatus?.has_pin ? 'badge-sage' : 'badge-amber'}">
                  ${state.pinStatus?.has_pin ? 'PIN Active' : 'Not Set'}
                </span>
              </div>
            </div>
            <div class="card-subtitle">
              ${
                state.pinStatus?.has_pin
                  ? `Edit your login PIN anytime${state.pinStatus?.pin_updated_at ? ` · Updated ${esc(formatDate(state.pinStatus.pin_updated_at))}` : ''}.`
                  : 'Create a 4-digit PIN for faster sign-in.'
              }
            </div>
            <form id="owner-pin-form" class="form-grid" style="margin-top:6px">
              ${
                state.pinStatus?.has_pin && authMethod === 'pin'
                  ? `<div class="form-field span-2">
                       <label for="o-pin-current">Current 4-Digit PIN</label>
                       <div class="pin-input-wrap">
                         <input id="o-pin-current" class="input mono pin-input" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="••••" autocomplete="current-password" required />
                         <button type="button" class="pin-toggle-btn" data-pin-toggle="o-pin-current">Show</button>
                       </div>
                     </div>`
                  : ''
              }
              <div class="form-field">
                <label for="o-pin-new">${state.pinStatus?.has_pin ? 'New 4-Digit PIN' : 'Create 4-Digit PIN'}</label>
                <div class="pin-input-wrap">
                  <input id="o-pin-new" class="input mono pin-input" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="••••" autocomplete="new-password" required />
                  <button type="button" class="pin-toggle-btn" data-pin-toggle="o-pin-new">Show</button>
                </div>
              </div>
              <div class="form-field">
                <label for="o-pin-confirm">Confirm PIN</label>
                <div class="pin-input-wrap">
                  <input id="o-pin-confirm" class="input mono pin-input" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="••••" autocomplete="new-password" required />
                  <button type="button" class="pin-toggle-btn" data-pin-toggle="o-pin-confirm">Show</button>
                </div>
              </div>
              <div class="form-field span-2">
                <div class="row-wrap">
                  <button type="submit" class="btn btn-primary btn-sm">${state.pinStatus?.has_pin ? 'Update PIN' : 'Save 4-Digit PIN'}</button>
                  ${state.pinStatus?.has_pin ? `<button type="button" class="btn btn-danger btn-sm" id="owner-pin-delete">Remove PIN</button>` : ''}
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

          <div class="card stack-sm">
            <div class="card-title">External Integration Status</div>
            ${renderStatusRow('Supabase Database & Storage', integrations?.supabase)}
            ${renderStatusRow('Email OTP (Gmail SMTP / Supabase)', integrations?.email_otp)}
            ${renderStatusRow('AI Vision Scan & Summarisation (Gemini / Gateway)', integrations?.ai_gateway)}
            ${renderStatusRow('Email Attachment Delivery (Resend / SMTP)', integrations?.custom_email_delivery)}
            ${renderStatusRow('Android SMS Gateway (Phone OTP)', integrations?.android_sms_gateway ? true : integrations?.phone_otp_enabled ? false : 'disabled')}
            ${renderStatusRow('WhatsApp Business API (Cloud / Twilio)', integrations?.whatsapp_api)}
            ${
              integrations?.whatsapp_api
                ? `<div class="notice warn" style="font-size:12px">
                     If using Meta's test number (+1 555-656-4961), add <strong>${esc(s?.whatsapp_number || 'your WhatsApp number')}</strong> to
                     <strong>Meta Developers → WhatsApp → API Setup → 'To' → Manage phone number list</strong> to avoid error #131030.
                   </div>
                   <button type="button" class="btn btn-outline btn-sm" id="test-whatsapp-btn">Send Test WhatsApp Message</button>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
  }

  function renderStatusRow(label, stateVal) {
    if (stateVal === 'disabled') {
      return `
        <div class="copy-row">
          <span style="font-size:13px">${esc(label)}</span>
          <span class="badge">Email OTP Only</span>
        </div>
      `;
    }
    const enabled = Boolean(stateVal);
    return `
      <div class="copy-row">
        <span style="font-size:13px">${esc(label)}</span>
        <span class="badge ${enabled ? 'badge-sage' : 'badge-amber'}">${enabled ? 'Active' : 'Env Key Needed'}</span>
      </div>
    `;
  }

  function bindSectionEvents() {
    // AI Portfolio Summary
    container.querySelector('#run-owner-ai')?.addEventListener('click', async () => {
      const focus = container.querySelector('#owner-ai-focus')?.value.trim() || null;
      state.aiLoading = true;
      render();
      try {
        state.aiSummary = await apiRequest('/api/owner/ai-summary', {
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

    // Properties CRUD
    container.querySelector('#add-prop-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiRequest('/api/owner/properties', {
          method: 'POST',
          body: {
            name: container.querySelector('#prop-name').value,
            address: container.querySelector('#prop-addr').value,
            unit_number: container.querySelector('#prop-unit').value || null,
            house_type: container.querySelector('#prop-type').value || 'House',
            default_base_rent: Number(container.querySelector('#prop-rent').value || 0),
            notes: container.querySelector('#prop-notes').value || null,
          },
        });
        showToast('House added!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    container.querySelectorAll('.edit-prop-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = state.data.properties.find((item) => String(item.id) === btn.dataset.id);
        if (!p) return;
        openModal(
          `Edit ${p.name}`,
          `<form id="edit-prop-modal" class="form-grid">
            <div class="form-field span-2"><label>Name</label><input id="ep-name" class="input" value="${esc(p.name)}" required /></div>
            <div class="form-field span-2"><label>Address</label><input id="ep-addr" class="input" value="${esc(p.address)}" required /></div>
            <div class="form-field"><label>Unit</label><input id="ep-unit" class="input" value="${esc(p.unit_number || '')}" /></div>
            <div class="form-field"><label>Base Rent (INR)</label><input id="ep-rent" class="input mono" type="number" step="0.01" value="${esc(p.default_base_rent)}" required /></div>
            <div class="form-field span-2"><button type="submit" class="btn btn-primary">Save Property</button></div>
          </form>`
        );
        document.getElementById('edit-prop-modal')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          try {
            await apiRequest(`/api/owner/properties/${p.id}`, {
              method: 'PATCH',
              body: {
                name: document.getElementById('ep-name').value,
                address: document.getElementById('ep-addr').value,
                unit_number: document.getElementById('ep-unit').value || null,
                house_type: p.house_type || 'House',
                default_base_rent: Number(document.getElementById('ep-rent').value || 0),
                notes: p.notes || null,
                is_active: p.is_active,
              },
            });
            closeModal();
            showToast('Property updated!', 'success');
            await loadDashboard();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    });
    container.querySelectorAll('.del-prop-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/owner/properties/${btn.dataset.id}`, { method: 'DELETE' });
          showToast('Property deleted.', 'success');
          await loadDashboard();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Tenant Invitations & Assignment Editing
    container.querySelector('#invite-tenant-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiRequest('/api/owner/invitations', {
          method: 'POST',
          body: {
            email: container.querySelector('#inv-email').value || null,
            phone: container.querySelector('#inv-phone').value || null,
            full_name: container.querySelector('#inv-name').value || null,
            property_id: container.querySelector('#inv-prop').value
              ? Number(container.querySelector('#inv-prop').value)
              : null,
            residing_since: container.querySelector('#inv-residing').value || null,
            base_rent: Number(container.querySelector('#inv-rent').value || 0),
          },
        });
        showToast('Tenant pre-assignment saved!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    container.querySelectorAll('.del-inv-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/owner/invitations/${btn.dataset.id}`, { method: 'DELETE' });
          showToast('Pre-assignment removed.', 'success');
          await loadDashboard();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
    container.querySelectorAll('.view-deps-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = state.data.tenants.find((x) => x.id === btn.dataset.id);
        if (!t) return;
        const list = t.dependents || [];
        openModal(
          `Dependants — ${t.full_name || t.email || 'Tenant'}`,
          list.length
            ? `<div class="stack-sm">${list
                .map(
                  (d) =>
                    `<div class="notice"><strong>${esc(d.full_name)}</strong> (${esc(d.relationship)})${d.age !== null ? ` · Age ${esc(d.age)}` : ''}${d.phone ? ` · ${esc(d.phone)}` : ''}</div>`
                )
                .join('')}</div>`
            : `<div class="notice">No dependants registered by this tenant.</div>`
        );
      });
    });
    container.querySelectorAll('.edit-tenant-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = state.data.tenants.find((x) => x.id === btn.dataset.id);
        if (!t) return;
        openModal(
          `Assign House & Residency — ${t.full_name || t.email || 'Tenant'}`,
          `<form id="edit-tenant-modal" class="stack-md">
            <div class="form-field"><label>Full Name</label><input id="et-name" class="input" value="${esc(t.full_name || '')}" /></div>
            <div class="form-field">
              <label>Assigned House</label>
              <select id="et-prop">
                <option value="">Unassigned</option>
                ${state.data.properties
                  .map(
                    (p) =>
                      `<option value="${p.id}" ${t.property_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="form-field"><label>Residing Since</label><input id="et-residing" class="input" type="date" value="${esc((t.residing_since || '').slice(0, 10))}" /></div>
            <button type="submit" class="btn btn-primary">Save Tenant Assignment</button>
          </form>`
        );
        document.getElementById('edit-tenant-modal')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          try {
            await apiRequest(`/api/owner/tenants/${t.id}`, {
              method: 'PATCH',
              body: {
                full_name: document.getElementById('et-name').value || null,
                property_id: document.getElementById('et-prop').value
                  ? Number(document.getElementById('et-prop').value)
                  : null,
                residing_since: document.getElementById('et-residing').value || null,
              },
            });
            closeModal();
            showToast('Tenant assignment updated!', 'success');
            await loadDashboard();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    });

    // Monthly Billing
    container.querySelector('#gen-month-bills-btn')?.addEventListener('click', async () => {
      try {
        const res = await apiRequest('/api/owner/bills/generate-month', {
          method: 'POST',
          body: { billing_month: state.selectedMonth },
        });
        showToast(`Created ${res.created_count} bill(s) for ${state.selectedMonth}.`, 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    container.querySelector('#new-bill-btn')?.addEventListener('click', () => openBillModal(null));
    container.querySelectorAll('.edit-bill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bill = state.data.bills.find((b) => String(b.id) === btn.dataset.id);
        if (bill) openBillModal(bill);
      });
    });

    // Payments
    container.querySelectorAll('.owner-view-ss').forEach((btn) => {
      btn.addEventListener('click', () => {
        openModal(
          'Tenant Payment Screenshot',
          `<div style="text-align:center"><img src="${esc(btn.dataset.url)}" style="max-width:100%;max-height:70vh;border-radius:10px" /></div>`
        );
      });
    });
    container.querySelectorAll('.verify-pmt-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/owner/payments/${btn.dataset.id}`, {
            method: 'PATCH',
            body: { status: btn.dataset.status },
          });
          showToast(`Payment marked ${btn.dataset.status}.`, 'success');
          await loadDashboard();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // ID Proofs
    container.querySelectorAll('.verify-doc-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/owner/id-documents/${btn.dataset.id}`, {
            method: 'PATCH',
            body: { verification_status: btn.dataset.status },
          });
          showToast(`ID document marked ${btn.dataset.status}.`, 'success');
          await loadDashboard();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Complaints
    container.querySelectorAll('.manage-comp-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const comp = state.data.complaints.find((c) => String(c.id) === btn.dataset.id);
        if (!comp) return;
        openModal(
          `Update Complaint — ${comp.title}`,
          `<form id="comp-modal-form" class="stack-md">
            <div class="form-field">
              <label>Status</label>
              <select id="cm-status">
                ${['open', 'in_progress', 'resolved', 'closed']
                  .map((s) => `<option value="${s}" ${comp.status === s ? 'selected' : ''}>${s}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="form-field">
              <label>Owner Response / Resolution Notes</label>
              <textarea id="cm-resp">${esc(comp.owner_response || '')}</textarea>
            </div>
            <button type="submit" class="btn btn-primary">Save Complaint Update</button>
          </form>`
        );
        document.getElementById('comp-modal-form')?.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          try {
            await apiRequest(`/api/owner/complaints/${comp.id}`, {
              method: 'PATCH',
              body: {
                status: document.getElementById('cm-status').value,
                owner_response: document.getElementById('cm-resp').value || null,
              },
            });
            closeModal();
            showToast('Complaint updated!', 'success');
            await loadDashboard();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
    });
    container.querySelectorAll('.summarize-comp-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await apiRequest('/api/owner/ai-summary', {
            method: 'POST',
            body: { item_type: 'complaint', item_id: Number(btn.dataset.id) },
          });
          openModal('AI Complaint Summary', `<div class="ai-card"><p style="margin:0">${esc(res.summary)}</p></div>`);
          await loadDashboard();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Announcements
    const scopeSel = container.querySelector('#ann-scope');
    scopeSel?.addEventListener('change', () => {
      container.querySelector('#ann-prop-wrap').classList.toggle('hidden', scopeSel.value !== 'property');
      container.querySelector('#ann-tenant-wrap').classList.toggle('hidden', scopeSel.value !== 'individual');
    });
    container.querySelector('#create-ann-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = container.querySelector('#ann-submit-btn');
      btn.disabled = true;
      btn.textContent = 'Publishing…';
      try {
        await apiRequest('/api/owner/announcements', {
          method: 'POST',
          body: {
            scope: scopeSel.value,
            target_property_id: container.querySelector('#ann-prop').value
              ? Number(container.querySelector('#ann-prop').value)
              : null,
            target_tenant_id: container.querySelector('#ann-tenant').value || null,
            title: container.querySelector('#ann-title').value,
            body: container.querySelector('#ann-body').value,
            priority: container.querySelector('#ann-pri').value,
          },
        });
        showToast('Announcement published!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Publish Announcement';
      }
    });
    container.querySelectorAll('.del-ann-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiRequest(`/api/owner/announcements/${btn.dataset.id}`, { method: 'DELETE' });
          showToast('Announcement deleted.', 'success');
          await loadDashboard();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    // Owner Settings & QR Upload
    container.querySelector('#owner-settings-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiRequest('/api/owner/settings', {
          method: 'PUT',
          body: {
            owner_name: container.querySelector('#set-name').value,
            bank_account_name: container.querySelector('#set-bank').value || null,
            owner_email: container.querySelector('#set-email').value || null,
            owner_phone: container.querySelector('#set-phone').value || null,
            whatsapp_number: container.querySelector('#set-wa').value || null,
            upi_id: container.querySelector('#set-upi-id').value || null,
            upi_phone: container.querySelector('#set-upi-phone').value || null,
          },
        });
        showToast('Payment & owner settings saved!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    container.querySelector('#upload-qr-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = container.querySelector('#qr-file-input').files?.[0];
      if (!file) return;
      const btn = container.querySelector('#upload-qr-btn');
      btn.disabled = true;
      btn.textContent = 'Uploading…';
      try {
        const fd = new FormData();
        fd.append('file', file);
        await apiRequest('/api/owner/settings/qr', { method: 'POST', body: fd });
        showToast('Bank QR Code uploaded!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Upload Bank QR';
      }
    });

    // Owner 4-Digit Quick Login PIN & WhatsApp Test
    container.querySelectorAll('#owner-pin-form [data-pin-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = container.querySelector(`#${btn.dataset.pinToggle}`);
        if (!input) return;
        const reveal = input.type === 'password';
        input.type = reveal ? 'text' : 'password';
        btn.textContent = reveal ? 'Hide' : 'Show';
      });
    });
    container.querySelectorAll('#owner-pin-form input[inputmode="numeric"]').forEach((input) => {
      input.addEventListener('input', () => {
        input.value = input.value.replace(/\D+/g, '').slice(0, 4);
      });
    });
    container.querySelector('#owner-pin-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const payload = {
          pin: container.querySelector('#o-pin-new').value.trim(),
          confirm_pin: container.querySelector('#o-pin-confirm').value.trim(),
        };
        const currentEl = container.querySelector('#o-pin-current');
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
    container.querySelector('#owner-pin-delete')?.addEventListener('click', async () => {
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
    container.querySelector('#test-whatsapp-btn')?.addEventListener('click', async () => {
      const btn = container.querySelector('#test-whatsapp-btn');
      btn.disabled = true;
      btn.textContent = 'Testing WhatsApp…';
      try {
        const res = await apiRequest('/api/owner/settings/test-whatsapp', { method: 'POST' });
        showToast(res.message, res.delivered ? 'success' : 'error');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Send Test WhatsApp Message';
      }
    });
  }

  function openBillModal(existingBill) {
    const { tenants } = state.data;
    openModal(
      existingBill ? `Edit Rent Bill (${existingBill.billing_month})` : `Create / Edit Rent Bill (${state.selectedMonth})`,
      `<form id="bill-modal-form" class="form-grid">
        <div class="form-field span-2">
          <label>Tenant</label>
          <select id="bm-tenant" ${existingBill ? 'disabled' : ''} required>
            ${tenants
              .map(
                (t) =>
                  `<option value="${esc(t.id)}" ${existingBill?.tenant_id === t.id ? 'selected' : ''}>${esc(t.full_name || t.email || t.phone)} (${esc(t.property?.name || 'Unassigned')})</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="form-field"><label>Billing Month</label><input id="bm-month" class="input" type="month" value="${esc(existingBill?.billing_month || state.selectedMonth)}" ${existingBill ? 'disabled' : ''} required /></div>
        <div class="form-field"><label>Due Date</label><input id="bm-due" class="input" type="date" value="${esc((existingBill?.due_date || '').slice(0, 10))}" /></div>
        <div class="form-field"><label>Base Rent (INR)</label><input id="bm-base" class="input mono" type="number" step="0.01" min="0" value="${esc(existingBill?.base_rent ?? 0)}" required /></div>
        <div class="form-field"><label>Electricity Bill (INR)</label><input id="bm-elec" class="input mono" type="number" step="0.01" min="0" value="${esc(existingBill?.electricity_bill ?? 0)}" required /></div>
        <div class="form-field"><label>Water Usage Bill (INR)</label><input id="bm-water" class="input mono" type="number" step="0.01" min="0" value="${esc(existingBill?.water_bill ?? 0)}" required /></div>
        <div class="form-field"><label>Other Charges (INR)</label><input id="bm-other" class="input mono" type="number" step="0.01" min="0" value="${esc(existingBill?.other_charges ?? 0)}" /></div>
        <div class="form-field span-2"><label>Notes</label><input id="bm-notes" class="input" value="${esc(existingBill?.notes || '')}" placeholder="Meter readings, period notes…" /></div>
        <div class="form-field span-2"><button type="submit" class="btn btn-primary">Save Monthly Bill</button></div>
      </form>`
    );

    document.getElementById('bill-modal-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await apiRequest('/api/owner/bills', {
          method: 'POST',
          body: {
            tenant_id: existingBill ? existingBill.tenant_id : document.getElementById('bm-tenant').value,
            property_id: existingBill ? existingBill.property_id : null,
            billing_month: existingBill ? existingBill.billing_month : document.getElementById('bm-month').value,
            base_rent: Number(document.getElementById('bm-base').value || 0),
            electricity_bill: Number(document.getElementById('bm-elec').value || 0),
            water_bill: Number(document.getElementById('bm-water').value || 0),
            other_charges: Number(document.getElementById('bm-other').value || 0),
            due_date: document.getElementById('bm-due').value || null,
            notes: document.getElementById('bm-notes').value || null,
          },
        });
        closeModal();
        showToast('Monthly bill updated!', 'success');
        await loadDashboard();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  return { loadDashboard };
}
