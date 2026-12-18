import { icon } from '../icons.js?v=26';
import {
  CATEGORIES,
  formatMXN,
  getClubSettings,
  getLinkedChildren,
  getPlayerById,
  getSelectedParentChildId,
  getState,
  isApprovedCoach,
  parentAddChild,
  setSelectedParentChildId,
  showToast,
  togglePlayerPaymentAgenda,
  updatePlayerAgendaMeta,
} from '../store.js?v=39';
import { buildWhatsappUrl, esc, formatDisplayName, logoTag, openModal, scoreRingSvg, todayIso, withLoading } from '../utils.js?v=26';

const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
const MONTHS_SHORT = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

const initNow = new Date();
let calYear = initNow.getFullYear();
let calMonth = initNow.getMonth(); // 0-indexed
let selectedCalDayIso = todayIso();

let statusFilter = 'Todos';
let categoryFilter = 'Todas';
let searchTerm = '';
let quickPhoneDraft = '';
let quickMsgDraft = 'Hola, te escribe el Coach de NMG Academy respecto al pago de mensualidad.';

export const PAYMENT_CYCLE_DAYS = 30;

export function addCycleDaysIso(iso, days = PAYMENT_CYCLE_DAYS) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function addOneMonthIso(iso) {
  return addCycleDaysIso(iso, PAYMENT_CYCLE_DAYS);
}

export function diffDaysIso(fromIso, toIso) {
  if (!fromIso || !toIso || !/^\d{4}-\d{2}-\d{2}$/.test(fromIso) || !/^\d{4}-\d{2}-\d{2}$/.test(toIso)) return null;
  const [y1, m1, d1] = fromIso.split('-').map(Number);
  const [y2, m2, d2] = toIso.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

function formatReadableEsDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS_SHORT[m - 1] || ''} ${y}`;
}

function findLatestTuitionForPlayer(payments, playerId) {
  const candidates = (payments || []).filter(
    (p) =>
      p.playerId === playerId &&
      p.status !== 'Condonado' &&
      !String(p.concept || '').startsWith('Sesión ')
  );
  return (
    candidates.find((c) => String(c.concept || '').toLowerCase().startsWith('mensualidad')) ||
    candidates[0] ||
    null
  );
}

function findLatestPaidTuitionForPlayer(payments, playerId) {
  return (
    (payments || []).find(
      (p) =>
        p.playerId === playerId &&
        p.status === 'Pagado' &&
        p.paidAt &&
        !String(p.concept || '').startsWith('Sesión ')
    ) || null
  );
}

export function renderPayments(container) {
  const state = getState();
  if (!isApprovedCoach()) {
    renderMemberPayments(container, state);
    return;
  }

  const club = getClubSettings();
  const activePlayers = (state.players || []).filter((p) => p.activeStatus !== 'Baja');
  const realToday = todayIso();
  const calMonthPrefix = `${calYear}-${String(calMonth + 1).padStart(2, '0')}`;
  const calMonthLabel = `${MONTHS_ES[calMonth]} ${calYear}`;

  if (!selectedCalDayIso.startsWith(calMonthPrefix)) {
    selectedCalDayIso = realToday.startsWith(calMonthPrefix) ? realToday : `${calMonthPrefix}-01`;
  }

  const rowsData = activePlayers.map((player) => {
    const latest = findLatestTuitionForPlayer(state.payments, player.id);
    const lastPaidRow = findLatestPaidTuitionForPlayer(state.payments, player.id);
    const activePaidAt = latest?.status === 'Pagado' ? latest.paidAt || '' : '';
    const lastPaidAt = activePaidAt || lastPaidRow?.paidAt || '';
    const nextDue = activePaidAt
      ? latest?.dueDate || addCycleDaysIso(activePaidAt)
      : latest?.dueDate || (lastPaidAt ? addCycleDaysIso(lastPaidAt) : '');
    const isUpToDate = Boolean(activePaidAt && nextDue && nextDue > realToday);
    const daysUntilDue = nextDue ? diffDaysIso(realToday, nextDue) : null;
    const amount = latest?.amount || player.effectiveMonthlyFee || club.monthlyFee || 400;

    return {
      player,
      latest,
      isPaid: isUpToDate,
      paidAt: lastPaidAt,
      activePaidAt,
      nextDue,
      daysUntilDue,
      amount,
    };
  });

  const paidCount = rowsData.filter((r) => r.isPaid).length;
  const pendingCount = rowsData.length - paidCount;
  const paidPct = rowsData.length > 0 ? Math.round((paidCount / rowsData.length) * 100) : 100;
  const pendingPct = Math.max(0, 100 - paidPct);
  const paidAmountTotal = rowsData.filter((r) => r.isPaid).reduce((s, r) => s + r.amount, 0);
  const pendingAmountTotal = rowsData.filter((r) => !r.isPaid).reduce((s, r) => s + r.amount, 0);

  // Build Calendar Grid: marks BOTH days students PAID (`paidAt`) and days students MUST PAY AGAIN (`nextDue`)
  const firstDay = new Date(calYear, calMonth, 1);
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
  const startOffset = (firstDay.getDay() + 6) % 7; // Monday = 0

  const paidOnDayMap = {};
  const nextDueOnDayMap = {};
  rowsData.forEach((r) => {
    if (r.paidAt) {
      if (!paidOnDayMap[r.paidAt]) paidOnDayMap[r.paidAt] = [];
      paidOnDayMap[r.paidAt].push(r);
    }
    if (r.nextDue) {
      if (!nextDueOnDayMap[r.nextDue]) nextDueOnDayMap[r.nextDue] = [];
      nextDueOnDayMap[r.nextDue].push(r);
    }
  });

  const calCells = [];
  for (let i = 0; i < startOffset; i += 1) calCells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) {
    const iso = `${calMonthPrefix}-${String(d).padStart(2, '0')}`;
    calCells.push({
      day: d,
      iso,
      paidList: paidOnDayMap[iso] || [],
      dueList: nextDueOnDayMap[iso] || [],
    });
  }

  const paidOnSelectedDay = paidOnDayMap[selectedCalDayIso] || [];
  const dueOnSelectedDay = nextDueOnDayMap[selectedCalDayIso] || [];
  const unpaidStudents = rowsData.filter((r) => !r.isPaid);
  const nextIfPaidOnSelectedDay = addOneMonthIso(selectedCalDayIso);

  const hasUndefinedCat = rowsData.some((r) => r.player.category === 'Por definir');
  const catList = hasUndefinedCat ? ['Todas', ...CATEGORIES, 'Por definir'] : ['Todas', ...CATEGORIES];
  const catCardsData = catList.map((cat) => {
    const items = cat === 'Todas' ? rowsData : rowsData.filter((r) => r.player.category === cat);
    const paid = items.filter((r) => r.isPaid).length;
    const total = items.length;
    const pct = total > 0 ? Math.round((paid / total) * 100) : 0;
    return { cat, items, paid, total, pending: total - paid, pct };
  });

  container.innerHTML = `
    <div class="section-stack">
      <div class="page-header" style="margin-bottom:0;">
        <div style="display:flex;align-items:center;gap:12px;">
          ${logoTag(42)}
          <div>
            <h1 class="page-title">Agenda de Pagos (Ciclo 30 días)</h1>
            <p class="page-subtitle">Registra qué día pagó cada alumno y automáticamente a los 30 días aparecerá por cobrar otra vez.</p>
          </div>
        </div>
      </div>

      <section class="agenda-overview-banner">
        <div class="agenda-overview-main">
          ${scoreRingSvg(paidPct, 82, false)}
          <div style="flex:1;min-width:220px;">
            <div class="section-eyebrow" style="margin-bottom:3px;">Estado general</div>
            <h2 class="section-title" style="font-size:22px;margin-bottom:6px;">
              ${paidCount} al corriente · ${pendingCount} les toca pagar
            </h2>
            <div class="agenda-dual-bar" aria-hidden="true">
              <div class="agenda-dual-paid" style="width:${paidPct}%;"></div>
              <div class="agenda-dual-pending" style="width:${pendingPct}%;"></div>
            </div>
            <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:12.5px;font-weight:700;color:var(--ink-secondary);margin-top:7px;">
              <span><i class="agenda-dot dot-paid"></i> Al corriente (${paidPct}%)</span>
              <span><i class="agenda-dot dot-pending"></i> Le toca pagar (${pendingPct}%)</span>
            </div>
          </div>
        </div>

        <div class="agenda-overview-kpis">
          <button
            type="button"
            class="agenda-stat-tile tile-paid ${statusFilter === 'Pagado' ? 'active' : ''}"
            data-ag-status="${statusFilter === 'Pagado' ? 'Todos' : 'Pagado'}"
          >
            <span class="agenda-stat-label">✓ Al corriente</span>
            <strong class="agenda-stat-num tabular">${paidCount}</strong>
            <span class="agenda-stat-sub tabular">${formatMXN(paidAmountTotal)} al mes</span>
          </button>

          <button
            type="button"
            class="agenda-stat-tile tile-pending ${statusFilter === 'Pendiente' ? 'active' : ''}"
            data-ag-status="${statusFilter === 'Pendiente' ? 'Todos' : 'Pendiente'}"
          >
            <span class="agenda-stat-label">Les toca pagar</span>
            <strong class="agenda-stat-num tabular">${pendingCount}</strong>
            <span class="agenda-stat-sub tabular">${formatMXN(pendingAmountTotal)} pendientes</span>
          </button>
        </div>
      </section>

      <section class="calendar-layout">
        <div class="card calendar-card-graphic">
          <div class="calendar-head">
            <div style="display:flex;align-items:center;gap:10px;">
              ${logoTag(34)}
              <div>
                <span style="display:block;font-size:11px;font-weight:800;letter-spacing:0.07em;text-transform:uppercase;color:var(--brand);">Calendario de Pagos</span>
                <strong style="font-size:18px;font-family:var(--font-heading);color:var(--ink);">${esc(calMonthLabel)}</strong>
              </div>
            </div>

            <div style="display:flex;align-items:center;gap:6px;">
              <button type="button" class="icon-btn" id="pay-prev-month" title="Mes anterior" style="width:34px;height:34px;font-weight:800;">‹</button>
              <button type="button" class="btn btn-soft btn-sm" id="paycal-go-today" style="padding:5px 12px;min-height:34px;">Hoy</button>
              <button type="button" class="icon-btn" id="pay-next-month" title="Mes siguiente" style="width:34px;height:34px;font-weight:800;">›</button>
            </div>
          </div>

          <div class="calendar-weekdays">
            ${WEEKDAYS.map((w) => `<span>${w}</span>`).join('')}
          </div>

          <div class="calendar-grid">
            ${calCells.map((cell) => {
              if (!cell) return `<div class="cal-cell empty"></div>`;
              const isSelected = cell.iso === selectedCalDayIso;
              const isToday = cell.iso === realToday;
              const paidLen = cell.paidList.length;
              const dueLen = cell.dueList.length;
              const stateCls = dueLen > 0 ? 'has-payment' : paidLen > 0 ? 'has-paid-day' : '';

              return `
                <button
                  type="button"
                  class="cal-cell paycal-cell ${stateCls} ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}"
                  data-paycal-date="${cell.iso}"
                >
                  <div class="cal-cell-top">
                    <span class="cal-day-num tabular">${cell.day}</span>
                    ${paidLen > 0 ? `
                      <span class="paycal-avatars">
                        ${cell.paidList
                          .slice(0, 2)
                          .map((r) => `<span class="paycal-mini-av">${esc(r.player.initials)}</span>`)
                          .join('')}
                      </span>
                    ` : ''}
                  </div>
                  ${dueLen > 0 ? `
                    <span class="cal-tag-pill pill-payment">Cobrar (${dueLen})</span>
                  ` : paidLen > 0 ? `
                    <span class="cal-tag-pill pill-training">✓ ${paidLen} ${paidLen === 1 ? 'pagó' : 'pagaron'}</span>
                  ` : `<span class="cal-dots"></span>`}
                </button>
              `;
            }).join('')}
          </div>

          <div class="calendar-legend">
            <span><i class="cal-swatch swatch-training"></i> Día en que pagaron</span>
            <span><i class="cal-swatch swatch-payment"></i> Día en que les toca volver a pagar</span>
          </div>
        </div>

        <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:16px;">
          <div style="display:grid;gap:14px;">
            <div>
              <div class="section-eyebrow">Detalle del día</div>
              <h3 style="margin:0;font-size:19px;font-weight:800;">${esc(formatReadableEsDate(selectedCalDayIso))}</h3>
            </div>

            ${paidOnSelectedDay.length > 0 ? `
              <div>
                <span class="accent-violet-text" style="display:block;font-size:12px;font-weight:800;margin-bottom:6px;">
                  ✓ Pagaron este día (${paidOnSelectedDay.length})
                </span>
                <div class="list-stack">
                  ${paidOnSelectedDay.map((r) => `
                    <div class="cal-event-item ev-border-training">
                      <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                        <span class="avatar avatar-sm">${esc(r.player.initials)}</span>
                        <div style="min-width:0;">
                          <strong style="display:block;font-size:14.5px;color:var(--ink);">${esc(r.player.name)}</strong>
                          <span style="font-size:12px;color:var(--ink-secondary);">
                            Próximo cobro (+30 días): <strong>${esc(formatReadableEsDate(r.nextDue))}</strong> · ${formatMXN(r.amount)}
                          </span>
                        </div>
                      </div>
                      ${r.isPaid && r.activePaidAt === selectedCalDayIso ? `
                        <button type="button" class="btn btn-light btn-sm" data-unmark-day-pay="${esc(r.player.id)}">Quitar</button>
                      ` : ''}
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : ''}

            ${dueOnSelectedDay.length > 0 ? `
              <div>
                <span class="accent-amber-text" style="display:block;font-size:12px;font-weight:800;margin-bottom:6px;">
                  ● Les toca pagar este día (${dueOnSelectedDay.length})
                </span>
                <div class="list-stack">
                  ${dueOnSelectedDay.map((r) => {
                    const wa = buildWhatsappUrl(
                      r.player.guardianPhone,
                      `Hola, te escribe el Coach de ${club.clubName}. Hoy (${formatReadableEsDate(r.nextDue)}) toca la mensualidad de ${r.player.name} (${formatMXN(r.amount)}).`
                    );
                    return `
                      <div class="cal-event-item ev-border-payment">
                        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                          <span class="avatar avatar-sm">${esc(r.player.initials)}</span>
                          <div style="min-width:0;">
                            <strong style="display:block;font-size:14.5px;color:var(--ink);">${esc(r.player.name)}</strong>
                            <span style="font-size:12px;color:var(--ink-secondary);">
                              ${r.paidAt ? `Último pago: ${esc(formatReadableEsDate(r.paidAt))} · ` : ''}${formatMXN(r.amount)}
                            </span>
                          </div>
                        </div>
                        ${wa ? `
                          <a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-wa btn-sm">WhatsApp</a>
                        ` : ''}
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            ` : ''}

            ${paidOnSelectedDay.length === 0 && dueOnSelectedDay.length === 0 ? `
              <div style="padding:14px 16px;border-radius:12px;background:var(--surface-subtle);border:1px dashed var(--border-strong);color:var(--ink-secondary);font-size:13.5px;">
                Sin pagos ni vencimientos en el <strong>${esc(formatReadableEsDate(selectedCalDayIso))}</strong>. Cambia de mes con <strong>‹ ›</strong> para ver los próximos vencimientos o anota un pago abajo.
              </div>
            ` : ''}
          </div>

          <div class="paycal-register-box">
            <span class="section-eyebrow" style="display:block;margin-bottom:4px;">+ Registrar quién pagó el ${esc(formatReadableEsDate(selectedCalDayIso))}</span>
            <span style="display:block;font-size:12px;color:var(--ink-secondary);margin-bottom:8px;">
              A los 30 días volverá a cobrarse el <strong>${esc(formatReadableEsDate(nextIfPaidOnSelectedDay))}</strong>
            </span>
            <form id="paycal-quick-mark-form" style="display:grid;gap:10px;">
              <select class="select" id="paycal-student-sel">
                ${(unpaidStudents.length > 0 ? unpaidStudents : rowsData)
                  .map((r) => `<option value="${esc(r.player.id)}">${esc(r.player.name)} (${esc(r.player.category)} · ${formatMXN(r.amount)})</option>`)
                  .join('')}
              </select>
              <button type="submit" class="btn btn-primary btn-sm" id="paycal-mark-btn" style="width:100%;">
                ${icon('check', 15)} Anotar pago el ${esc(formatReadableEsDate(selectedCalDayIso))}
              </button>
            </form>
          </div>
        </div>
      </section>

      <section class="section-block">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div>
            <div class="section-eyebrow">Por categoría</div>
            <h2 class="section-title">Quién va al corriente en cada grupo</h2>
          </div>
          ${categoryFilter !== 'Todas' ? `
            <button type="button" class="btn btn-light btn-sm" data-pick-cat="Todas">Ver todas las categorías</button>
          ` : ''}
        </div>

        <div class="agenda-cat-grid">
          ${catCardsData.map((c) => `
            <button
              type="button"
              class="agenda-cat-card ${categoryFilter === c.cat ? 'active' : ''}"
              data-pick-cat="${esc(c.cat)}"
            >
              <div style="display:flex;align-items:center;justify-content:space-between;width:100%;margin-bottom:6px;">
                <strong class="agenda-cat-title">${c.cat === 'Todas' ? 'Todas' : esc(c.cat)}</strong>
                <span class="badge ${c.total > 0 && c.pending === 0 ? 'badge-success' : 'badge-purple'}" style="padding:2px 8px;font-size:11px;">
                  ${c.total} ${c.total === 1 ? 'alumno' : 'alumnos'}
                </span>
              </div>

              ${c.total === 0 ? `
                <span style="font-size:12px;color:var(--ink-muted);display:block;margin-top:4px;">Sin inscritos</span>
              ` : `
                <div style="display:flex;align-items:baseline;justify-content:space-between;width:100%;margin-bottom:6px;">
                  <span class="tabular" style="font-family:var(--font-heading);font-size:20px;font-weight:800;color:var(--ink);">
                    ${c.paid}<span style="font-size:13.5px;color:var(--ink-muted);font-weight:700;">/${c.total}</span>
                  </span>
                  <span style="font-size:11.5px;font-weight:700;color:${c.pending > 0 ? '#b45309' : '#027a48'};">
                    ${c.pending > 0 ? `${c.pending} por pagar` : 'Al día'}
                  </span>
                </div>
                <div class="agenda-cat-bar">
                  <div class="agenda-cat-fill" style="width:${c.pct}%;"></div>
                </div>
                <div class="agenda-cat-dots" aria-hidden="true">
                  ${c.items
                    .slice(0, 12)
                    .map((item) => `<span class="agenda-dot ${item.isPaid ? 'dot-paid' : 'dot-pending'}"></span>`)
                    .join('')}
                </div>
              `}
            </button>
          `).join('')}
        </div>
      </section>

      <section class="card">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding-bottom:16px;border-bottom:1px solid var(--border);margin-bottom:18px;">
          <div class="pill-bar">
            <button class="filter-pill ${statusFilter === 'Todos' ? 'active' : ''}" data-ag-status="Todos">
              Todos (${rowsData.length})
            </button>
            <button class="filter-pill ${statusFilter === 'Pendiente' ? 'active' : ''}" data-ag-status="Pendiente">
              Les toca pagar (${pendingCount})
            </button>
            <button class="filter-pill ${statusFilter === 'Pagado' ? 'active' : ''}" data-ag-status="Pagado">
              ✓ Al corriente (${paidCount})
            </button>
          </div>

          <div style="position:relative;min-width:240px;">
            <input class="input" id="ag-search" value="${esc(searchTerm)}" placeholder="Buscar alumno o número..." style="padding:8px 12px 8px 34px;font-size:13.5px;" />
            <span style="position:absolute;left:11px;top:9px;color:var(--ink-muted);">${icon('search', 14)}</span>
          </div>
        </div>

        <div id="agenda-list-body" class="agenda-cards-grid"></div>
      </section>

      <section class="card wa-direct-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
          <div>
            <div class="section-eyebrow" style="margin-bottom:2px;">Contacto directo</div>
            <h2 class="section-title" style="font-size:18px;">Enviar WhatsApp rápido con solo el número</h2>
          </div>
          <span class="badge badge-purple">Enlace directo wa.me</span>
        </div>

        <form id="quick-wa-form" class="wa-direct-grid">
          <div>
            <label class="field-label" for="wa-quick-num">Número de WhatsApp (10 dígitos)</label>
            <input
              class="input tabular"
              id="wa-quick-num"
              type="tel"
              maxlength="20"
              value="${esc(quickPhoneDraft)}"
              placeholder="Ej. 55 4123 9981"
              required
            />
          </div>
          <div>
            <label class="field-label" for="wa-quick-msg">Mensaje para enviar</label>
            <input
              class="input"
              id="wa-quick-msg"
              maxlength="280"
              value="${esc(quickMsgDraft)}"
              placeholder="Escribe un recordatorio breve..."
            />
          </div>
          <div style="display:flex;align-items:flex-end;">
            <button type="submit" class="btn btn-wa" style="width:100%;">
              ${icon('phone', 15)} Mandar WhatsApp
            </button>
          </div>
        </form>
      </section>
    </div>
  `;

  const listEl = container.querySelector('#agenda-list-body');

  const paintAgenda = () => {
    const q = searchTerm.trim().toLowerCase();
    const filtered = rowsData.filter((row) => {
      if (statusFilter === 'Pagado' && !row.isPaid) return false;
      if (statusFilter === 'Pendiente' && row.isPaid) return false;
      if (categoryFilter !== 'Todas' && row.player.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        row.player.name.toLowerCase().includes(q) ||
        String(row.player.guardianPhone || '').toLowerCase().includes(q) ||
        String(row.player.guardianName || '').toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div style="grid-column:1/-1;text-align:center;padding:32px 16px;color:var(--ink-muted);">
          No hay alumnos con este filtro.
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtered
      .map((row) => {
        const p = row.player;
        const phone = p.guardianPhone || '';
        const msgText = row.isPaid
          ? `Hola, quedó registrado el pago de ${p.name} (${formatMXN(row.amount)}) el ${formatReadableEsDate(row.activePaidAt)}. Su próximo cobro a los 30 días será el ${formatReadableEsDate(row.nextDue)}. ¡Gracias!`
          : `Hola, te escribe el Coach de ${club.clubName} para recordarte la mensualidad de ${p.name} (${formatMXN(row.amount)}${row.paidAt ? ` · se cumplieron 30 días desde el ${formatReadableEsDate(row.paidAt)}` : row.nextDue ? ` · fecha ${formatReadableEsDate(row.nextDue)}` : ''}).`;
        const waUrl = buildWhatsappUrl(phone, msgText);
        const dateInputVal = row.isPaid ? row.activePaidAt : realToday;

        let pillLabel = '● Toca cobrar';
        if (row.isPaid) {
          pillLabel =
            row.daysUntilDue !== null
              ? `✓ Al corriente · faltan ${row.daysUntilDue} ${row.daysUntilDue === 1 ? 'día' : 'días'}`
              : `✓ Pagó el ${esc(formatReadableEsDate(row.activePaidAt))}`;
        } else if (row.paidAt && row.daysUntilDue === 0) {
          pillLabel = '● Cumplió 30 días hoy · Cobrar';
        } else if (row.paidAt && row.daysUntilDue !== null && row.daysUntilDue < 0) {
          const overdueDays = Math.abs(row.daysUntilDue);
          pillLabel = `● Cobrar · +${overdueDays} ${overdueDays === 1 ? 'día' : 'días'} vencido`;
        }

        const subLine = row.isPaid
          ? `Pagó: ${esc(formatReadableEsDate(row.activePaidAt))} · Volver a cobrar: ${esc(formatReadableEsDate(row.nextDue))}`
          : row.paidAt
            ? `Último pago: ${esc(formatReadableEsDate(row.paidAt))} · Cobrar desde: ${esc(formatReadableEsDate(row.nextDue))}`
            : 'Primer ciclo de 30 días pendiente de cobro';

        return `
          <article class="agenda-player-card ${row.isPaid ? 'is-paid' : 'is-pending'}">
            <div class="agenda-card-top">
              <span class="agenda-status-pill ${row.isPaid ? 'pill-is-paid' : 'pill-is-pending'}">
                ${pillLabel}
              </span>
              <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;">
                ${p.isSibling ? `<span class="badge badge-success" title="Hermano(a): ${esc((p.siblingNames || []).join(', '))}">Hermanos</span>` : ''}
                <span class="badge badge-purple">${esc(p.category)} · #${esc(p.jersey)}</span>
              </div>
            </div>

            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
              <div style="display:flex;align-items:center;gap:12px;min-width:0;">
                <span class="avatar">${esc(p.initials)}</span>
                <div style="min-width:0;">
                  <strong style="font-size:16px;color:var(--ink);display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(p.name)}</strong>
                  <span style="font-size:12.5px;color:${row.isPaid ? '#5b21b6' : '#b45309'};font-weight:700;display:block;">
                    ${subLine}
                  </span>
                </div>
              </div>
              <div style="text-align:right;flex-shrink:0;">
                <strong class="tabular" style="font-family:var(--font-heading);font-size:20px;font-weight:800;color:var(--ink);display:block;line-height:1.1;">
                  ${formatMXN(row.amount)}
                </strong>
                <button type="button" class="auth-text-btn" style="font-size:11.5px;" data-edit-agenda="${esc(p.id)}">Cambiar monto</button>
              </div>
            </div>

            <div class="agenda-card-inputs-row">
              <div>
                <label class="agenda-mini-label">${row.isPaid ? 'Día en que pagó (solo registro)' : '¿Qué día pagó? (solo registro)'}</label>
                <input
                  class="input tabular agenda-phone-input"
                  type="date"
                  data-paydate-for="${esc(p.id)}"
                  data-is-paid="${row.isPaid ? '1' : '0'}"
                  value="${esc(dateInputVal)}"
                  aria-label="Día de pago de ${esc(p.name)}"
                />
              </div>
              <div>
                <label class="agenda-mini-label">WhatsApp (10 díg.)</label>
                <input
                  class="input tabular agenda-phone-input"
                  type="tel"
                  data-phone-input="${esc(p.id)}"
                  value="${esc(phone)}"
                  placeholder="Ej. 55 1234 5678"
                  aria-label="Número de WhatsApp de ${esc(p.name)}"
                />
              </div>
            </div>

            <div class="agenda-card-actions">
              <button
                type="button"
                class="btn btn-sm ${row.isPaid ? 'btn-light' : 'btn-primary'}"
                style="flex:1;"
                data-toggle-paid="${esc(p.id)}"
              >
                ${icon('check', 14)} ${row.isPaid ? 'Deshacer pago' : 'Ya me pagó'}
              </button>

              ${waUrl ? `
                <a
                  href="${esc(waUrl)}"
                  target="_blank"
                  rel="noopener"
                  class="btn btn-sm ${row.isPaid ? 'btn-soft' : 'btn-wa'}"
                  style="flex:1;"
                  data-wa-link="${esc(p.id)}"
                >
                  ${icon('phone', 14)} ${row.isPaid ? 'Mandar recibo WA' : 'Mandar mensaje'}
                </a>
              ` : `
                <button
                  type="button"
                  class="btn btn-sm btn-wa"
                  style="flex:1;"
                  data-focus-phone="${esc(p.id)}"
                >
                  ${icon('phone', 14)} Mandar mensaje
                </button>
              `}
            </div>
          </article>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-toggle-paid]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.getAttribute('data-toggle-paid');
        const row = rowsData.find((r) => r.player.id === pid);
        const dateEl = listEl.querySelector(`[data-paydate-for="${pid}"]`);
        const chosenPaidAt = dateEl?.value || realToday;
        if (!row?.isPaid && /^\d{4}-\d{2}-\d{2}$/.test(chosenPaidAt)) {
          const [yy, mm] = chosenPaidAt.split('-').map(Number);
          calYear = yy;
          calMonth = mm - 1;
          selectedCalDayIso = chosenPaidAt;
        }
        withLoading(btn, () =>
          togglePlayerPaymentAgenda(pid, {
            paidAt: chosenPaidAt,
            amount: row?.amount || club.monthlyFee,
            forceStatus: row?.isPaid ? 'Pendiente' : 'Pagado',
          })
        );
      });
    });

    listEl.querySelectorAll('[data-paydate-for]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const pid = inp.getAttribute('data-paydate-for');
        const wasPaid = inp.getAttribute('data-is-paid') === '1';
        const val = inp.value;
        if (wasPaid && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
          const [yy, mm] = val.split('-').map(Number);
          calYear = yy;
          calMonth = mm - 1;
          selectedCalDayIso = val;
          updatePlayerAgendaMeta(pid, { paidAt: val });
        }
      });
    });

    listEl.querySelectorAll('[data-phone-input]').forEach((inp) => {
      const pid = inp.getAttribute('data-phone-input');
      const saveIfChanged = () => {
        const row = rowsData.find((r) => r.player.id === pid);
        const nextVal = inp.value.trim();
        if (row && nextVal !== String(row.player.guardianPhone || '').trim()) {
          updatePlayerAgendaMeta(pid, { phone: nextVal });
        }
      };
      inp.addEventListener('change', saveIfChanged);
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          inp.blur();
        }
      });
    });

    listEl.querySelectorAll('[data-focus-phone]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.getAttribute('data-focus-phone');
        const inp = listEl.querySelector(`[data-phone-input="${pid}"]`);
        inp?.focus();
        showToast('Escribe el número de WhatsApp de 10 dígitos para enviarle mensaje.', 'info');
      });
    });

    listEl.querySelectorAll('[data-edit-agenda]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.getAttribute('data-edit-agenda');
        const row = rowsData.find((r) => r.player.id === pid);
        if (row) openEditAmountModal(row);
      });
    });
  };

  paintAgenda();

  container.querySelector('#pay-prev-month')?.addEventListener('click', () => {
    calMonth -= 1;
    if (calMonth < 0) {
      calMonth = 11;
      calYear -= 1;
    }
    renderPayments(container);
  });

  container.querySelector('#pay-next-month')?.addEventListener('click', () => {
    calMonth += 1;
    if (calMonth > 11) {
      calMonth = 0;
      calYear += 1;
    }
    renderPayments(container);
  });

  container.querySelector('#paycal-go-today')?.addEventListener('click', () => {
    const now = new Date();
    calYear = now.getFullYear();
    calMonth = now.getMonth();
    selectedCalDayIso = todayIso();
    renderPayments(container);
  });

  container.querySelectorAll('[data-paycal-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedCalDayIso = btn.getAttribute('data-paycal-date');
      renderPayments(container);
    });
  });

  container.querySelectorAll('[data-unmark-day-pay]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.getAttribute('data-unmark-day-pay');
      withLoading(btn, () =>
        togglePlayerPaymentAgenda(pid, {
          forceStatus: 'Pendiente',
        })
      );
    });
  });

  container.querySelector('#paycal-quick-mark-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const sel = container.querySelector('#paycal-student-sel');
    const btn = container.querySelector('#paycal-mark-btn');
    const pid = sel?.value;
    if (!pid) return;
    const row = rowsData.find((r) => r.player.id === pid);
    withLoading(btn, () =>
      togglePlayerPaymentAgenda(pid, {
        paidAt: selectedCalDayIso,
        forceStatus: 'Pagado',
        amount: row?.amount || club.monthlyFee,
      })
    );
  });

  container.querySelector('#quick-wa-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const num = container.querySelector('#wa-quick-num')?.value || '';
    const msg = container.querySelector('#wa-quick-msg')?.value || '';
    quickPhoneDraft = num;
    quickMsgDraft = msg;
    const url = buildWhatsappUrl(num, msg);
    if (!url) {
      showToast('Ingresa un número válido de al menos 10 dígitos.', 'error');
      return;
    }
    window.open(url, '_blank', 'noopener');
  });

  container.querySelectorAll('[data-ag-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      statusFilter = btn.getAttribute('data-ag-status');
      renderPayments(container);
    });
  });

  container.querySelectorAll('[data-pick-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      categoryFilter = btn.getAttribute('data-pick-cat');
      renderPayments(container);
    });
  });

  container.querySelector('#ag-search')?.addEventListener('input', (e) => {
    searchTerm = e.target.value;
    paintAgenda();
  });
}

function openEditAmountModal(row) {
  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Mensualidad · ${esc(row.player.name)}</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <form id="edit-ag-row-form" style="display:grid;gap:14px;">
        <div>
          <label class="field-label" for="ear-amt">Monto mensual (MXN)</label>
          <input class="input tabular" id="ear-amt" type="number" min="1" max="500000" value="${row.amount}" required />
        </div>
        <div>
          <label class="field-label" for="ear-phone">Número de WhatsApp (10 dígitos)</label>
          <input class="input tabular" id="ear-phone" type="tel" value="${esc(row.player.guardianPhone || '')}" placeholder="55 1234 5678" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
          <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
          <button type="submit" class="btn btn-primary" id="ear-submit">Guardar</button>
        </div>
      </form>
    `,
    (root, close) => {
      root.querySelector('#edit-ag-row-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        withLoading(root.querySelector('#ear-submit'), async () => {
          const ok = await updatePlayerAgendaMeta(row.player.id, {
            amount: root.querySelector('#ear-amt').value,
            phone: root.querySelector('#ear-phone').value,
          });
          if (ok) close();
        });
      });
    }
  );
}

function renderMemberPayments(container, state) {
  const club = getClubSettings();
  const isParent = state.user.role === 'parent';
  const linkedChildren = isParent ? getLinkedChildren() : [];
  const targetId = isParent ? getSelectedParentChildId() : state.user.playerId;
  const player =
    (isParent ? linkedChildren.find((c) => c.id === targetId) || linkedChildren[0] : null) ||
    getPlayerById(targetId) ||
    state.players[0];

  if (!player) {
    container.innerHTML = `<div class="card-spacious">Tu cuenta aún no tiene pagos registrados. Cuando tu maestro apruebe el registro verás aquí tus fechas de pago.</div>`;
    return;
  }

  const realToday = todayIso();
  const latest = findLatestTuitionForPlayer(state.payments, player.id);
  const lastPaidRow = findLatestPaidTuitionForPlayer(state.payments, player.id);
  const activePaidAt = latest?.status === 'Pagado' ? latest.paidAt || '' : '';
  const lastPaidAt = activePaidAt || lastPaidRow?.paidAt || '';
  const nextDue = activePaidAt
    ? latest?.dueDate || addCycleDaysIso(activePaidAt)
    : latest?.dueDate || (lastPaidAt ? addCycleDaysIso(lastPaidAt) : '');
  const isUpToDate = Boolean(activePaidAt && nextDue && nextDue > realToday);
  const daysUntilDue = nextDue ? diffDaysIso(realToday, nextDue) : null;
  const amount = latest?.amount || player.effectiveMonthlyFee || club.monthlyFee || 400;

  const coachWaUrl = buildWhatsappUrl(
    club.clubWhatsapp,
    isParent
      ? `Hola Coach, soy tutor de ${player.name} (${player.category}). Te escribo respecto al pago de su mensualidad.`
      : `Hola Coach, soy ${player.name} (${player.category}). Te escribo respecto al pago de mi mensualidad.`
  );

  container.innerHTML = `
    <div class="section-stack">
      <div class="page-header" style="margin-bottom:0;">
        <div>
          <h1 class="page-title">Pagos</h1>
          <p class="page-subtitle">Mensualidad de <strong>${esc(formatDisplayName(player.name))}</strong> · Categoría ${esc(player.category)}</p>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          ${linkedChildren.length > 1 ? `
            <div class="pill-bar">
              ${linkedChildren.map((c) => `
                <button class="filter-pill ${c.id === player.id ? 'active' : ''}" data-select-child="${esc(c.id)}">
                  ${esc(formatDisplayName(c.name))} (${esc(c.category)})
                </button>
              `).join('')}
            </div>
          ` : ''}
        </div>
      </div>

      <div class="split-2">
        <div class="card-spacious">
          <div class="section-eyebrow">Mensualidad</div>
          <div style="display:flex;align-items:center;gap:10px;margin:8px 0 10px;">
            <span class="badge ${isUpToDate ? 'badge-success' : 'badge-warning'}" style="font-size:13.5px;padding:6px 12px;">
              ${isUpToDate
                ? `✓ Al corriente · Pagó el ${esc(formatReadableEsDate(activePaidAt))}`
                : lastPaidAt
                  ? '● Se cumplieron los 30 días · Toca renovar'
                  : '● Le toca pagar'}
            </span>
          </div>
          <div class="tabular" style="font-size:34px;font-weight:800;font-family:var(--font-heading);color:var(--ink);margin-bottom:8px;">
            ${formatMXN(amount)}
          </div>
          <p style="margin:0;color:var(--ink-secondary);font-size:14.5px;">
            ${isUpToDate
              ? `Próximo pago (a los 30 días): <strong>${esc(formatReadableEsDate(nextDue))}</strong>${daysUntilDue !== null ? ` (en ${daysUntilDue} ${daysUntilDue === 1 ? 'día' : 'días'})` : ''}.`
              : lastPaidAt
                ? `Último pago: <strong>${esc(formatReadableEsDate(lastPaidAt))}</strong> · Renovación programada: <strong>${esc(formatReadableEsDate(nextDue))}</strong>.`
                : nextDue
                  ? `Fecha programada de pago: <strong>${esc(formatReadableEsDate(nextDue))}</strong>.`
                  : 'Comunícate con tu Coach para registrar tu primer pago.'}
          </p>
        </div>

        <div class="card-spacious" style="display:flex;flex-direction:column;justify-content:space-between;gap:16px;">
          <div>
            <div class="section-eyebrow">Contacto directo</div>
            <h2 class="section-title" style="margin-bottom:6px;">Avisar pago por WhatsApp</h2>
            <p style="margin:0;font-size:14px;color:var(--ink-secondary);">
              ¿Ya realizaste tu mensualidad? Escríbele directo al Coach por WhatsApp para que anote qué día pagaste y actualice tu siguiente fecha.
            </p>
            ${club.clubWhatsapp ? `
              <div style="margin-top:10px;font-size:13.5px;color:var(--ink);">
                WhatsApp del Coach: <strong class="tabular">${esc(club.clubWhatsapp)}</strong>
              </div>
            ` : ''}
          </div>
          <div>
            ${coachWaUrl ? `
              <a href="${esc(coachWaUrl)}" target="_blank" rel="noopener" class="btn btn-wa btn-wa-full" style="text-decoration:none;">
                ${icon('phone', 16)} Mandar WhatsApp al Coach
              </a>
            ` : `<span style="font-size:13px;color:var(--ink-muted);">El coach aún no ha registrado número de WhatsApp.</span>`}
          </div>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-select-child]').forEach((btn) => {
    btn.addEventListener('click', () => setSelectedParentChildId(btn.getAttribute('data-select-child')));
  });

  container.querySelector('#btn-pay-add-sibling')?.addEventListener('click', () => {
    openModal(
      `
        <div class="modal-header">
          <strong style="font-size:18px;">Inscribir hermano(a) en esta cuenta</strong>
          <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:var(--surface-subtle);border:1px solid var(--border);font-size:13px;color:var(--ink-secondary);margin-bottom:12px;">
          Cada hermano tiene su propio perfil independiente y su categoría propia. Al tener 2 o más hijos activos, la mensualidad baja automáticamente a <strong style="color:var(--brand);">${formatMXN(club.siblingFee ?? 300)} cada uno</strong>.
        </div>
        <form id="pay-sibling-form" style="display:grid;gap:14px;">
          <div>
            <label class="field-label">Nombre completo del hermano(a)</label>
            <input class="input" id="ps-name" maxlength="100" placeholder="Ej. Valeria Ramírez" required />
          </div>
          <div class="form-grid">
            <div>
              <label class="field-label">Fecha de nacimiento (opcional)</label>
              <input class="input" type="date" id="ps-birth" />
            </div>
            <div>
              <label class="field-label">Categoría</label>
              <select class="select" id="ps-cat">
                ${CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="form-grid">
            <div>
              <label class="field-label">Posición (opcional)</label>
              <input class="input" id="ps-pos" maxlength="40" placeholder="Por definir" />
            </div>
            <div>
              <label class="field-label">Notas médicas / alergias</label>
              <input class="input" id="ps-med" maxlength="250" placeholder="Ej. Sin alergias" />
            </div>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
            <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
            <button type="submit" class="btn btn-primary" id="ps-submit">Agregar hermano(a)</button>
          </div>
        </form>
      `,
      (root, close) => {
        root.querySelector('#pay-sibling-form')?.addEventListener('submit', (e) => {
          e.preventDefault();
          withLoading(root.querySelector('#ps-submit'), async () => {
            const ok = await parentAddChild({
              name: root.querySelector('#ps-name').value,
              birthDate: root.querySelector('#ps-birth').value,
              category: root.querySelector('#ps-cat').value,
              position: root.querySelector('#ps-pos').value,
              medicalNotes: root.querySelector('#ps-med').value,
            });
            if (ok) close();
          });
        });
      }
    );
  });
}
