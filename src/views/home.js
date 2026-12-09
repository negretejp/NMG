import { icon } from '../icons.js?v=26';
import { renderCalendarSection } from '../components/calendar.js?v=38';
import { openSelfEditProfileModal } from './roster.js?v=38';
import {
  CATEGORIES,
  enablePushNotifications,
  formatMXN,
  getClubSettings,
  getLinkedChildren,
  getPlayerById,
  getPushStatus,
  getSelectedParentChildId,
  getState,
  isApprovedCoach,
  parentAddChild,
  setPlayerRsvp,
  setSelectedParentChildId,
  setSelectedSessionId,
  setTab,
} from '../store.js?v=38';
import { buildWhatsappUrl, esc, formatDisplayName, logoTag, openModal, scoreRingSvg, sessionMatchesCategory, sortSessionsChronologically, streakFlameHtml, todayIso, withLoading } from '../utils.js?v=26';

async function mountPushOptInBanner(slot) {
  if (!slot) return;
  const status = await getPushStatus();
  if (!slot.isConnected || status.subscribed) return;

  const isDenied = status.permission === 'denied';
  slot.innerHTML = `
    <div class="card push-optin-banner" style="padding:20px 24px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;">
      <div style="display:flex;align-items:center;gap:14px;min-width:220px;flex:1;">
        <div style="width:42px;height:42px;border-radius:12px;background:var(--brand);color:#fff;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;">
          ${icon('bell', 20)}
        </div>
        <div>
          <strong style="font-size:15.5px;display:block;color:var(--ink);">
            ${isDenied ? 'Notificaciones bloqueadas en el navegador' : 'Activa las notificaciones en tu celular'}
          </strong>
          <span style="font-size:13.5px;color:var(--ink-secondary);display:block;">
            ${isDenied
              ? 'Toca el ícono de ajustes/candado junto a la dirección web y permite Notificaciones para recibir avisos.'
              : status.supported
                ? 'Recibe recordatorios 5 horas antes de entrenar y 5 días antes de tu fecha de pago.'
                : 'En iPhone: toca Compartir → Agregar a pantalla de inicio para recibir recordatorios.'}
          </span>
        </div>
      </div>
      ${status.supported && !isDenied ? `
        <button type="button" class="btn btn-primary btn-sm" id="banner-enable-push">
          ${icon('bell', 14)} Activar notificaciones
        </button>
      ` : ''}
    </div>
  `;

  slot.querySelector('#banner-enable-push')?.addEventListener('click', async (e) => {
    await withLoading(e.currentTarget, async () => {
      const ok = await enablePushNotifications();
      if (ok && slot.isConnected) slot.innerHTML = '';
    });
  });
}

export function renderHome(container) {
  const state = getState();
  const role = state.user.role;
  if (role === 'parent') {
    renderParentHome(container, state);
    return;
  }
  if (role === 'player') {
    renderStudentHome(container, state);
    return;
  }
  if (isApprovedCoach()) {
    renderCoachHome(container, state);
  }
}

function renderInlineProgressBars(player, labelPrefix = 'Evaluación general') {
  const ratingPct = Math.max(0, Math.min(100, Number(player.rating) || 0));
  const attendancePct = Math.max(0, Math.min(100, Number(player.attendanceRate) || 0));
  return `
    <div class="hero-progress-grid">
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:13.5px;margin-bottom:8px;">
          <strong style="color:var(--ink);">${esc(labelPrefix)} (${esc(player.level)})</strong>
          <span class="tabular accent-violet-text" style="font-weight:800;">${ratingPct}/100</span>
        </div>
        <div class="home-progress-track track-violet">
          <div class="home-progress-fill fill-violet" style="width:${ratingPct}%;"></div>
        </div>
      </div>
      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:13.5px;margin-bottom:8px;">
          <strong style="color:var(--ink);display:inline-flex;align-items:center;gap:8px;">
            Asistencia en cancha
            ${player.streak > 0 ? streakFlameHtml(player.streak, 'racha') : ''}
          </strong>
          <span class="tabular accent-indigo-text" style="font-weight:800;">${attendancePct}%</span>
        </div>
        <div class="home-progress-track track-indigo">
          <div class="home-progress-fill fill-indigo" style="width:${attendancePct}%;"></div>
        </div>
      </div>
    </div>
  `;
}

function renderCoachHome(container, state) {
  const club = getClubSettings();
  const activePlayers = (state.players || []).filter((p) => p.activeStatus !== 'Baja');
  const realToday = todayIso();
  const paidPlayers = activePlayers.filter((pl) => {
    const latest = (state.payments || []).find(
      (pay) =>
        pay.playerId === pl.id &&
        pay.status !== 'Condonado' &&
        !String(pay.concept || '').startsWith('Sesión ')
    );
    return Boolean(latest?.status === 'Pagado' && latest?.dueDate && latest.dueDate > realToday);
  });
  const unpaidPlayers = activePlayers.filter((pl) => !paidPlayers.includes(pl));
  const paidPct = Math.round((paidPlayers.length / Math.max(1, activePlayers.length)) * 100);
  const pendingPct = Math.max(0, 100 - paidPct);

  const avgAttendance = Math.round(
    activePlayers.reduce((s, p) => s + p.attendanceRate, 0) / Math.max(1, activePlayers.length)
  );
  const pendingRegs = (state.registrations || []).filter((r) => r.status === 'pending');
  const orderedCoachSessions = sortSessionsChronologically(state.sessions || [], realToday);
  const upcomingCoachSessions = orderedCoachSessions.filter((s) => s.status !== 'Cancelada' && s.status !== 'Completada');
  const homeCoachSessions = (upcomingCoachSessions.length > 0 ? upcomingCoachSessions : orderedCoachSessions.filter((s) => s.status !== 'Cancelada')).slice(0, 3);

  container.innerHTML = `
    <div class="section-stack">
      <section class="coach-hero-banner">
        <span class="logo-circle hero-watermark-logo" aria-hidden="true"><img src="./assets/nmg-logo.jpg" alt="" /></span>
        <div class="hero-top-row">
          <div style="display:flex;align-items:center;gap:14px;">
            ${logoTag(48)}
            <div>
              <div class="section-eyebrow">Panel de Maestros</div>
              <h1 class="page-title" style="margin-bottom:0;">Hola, ${esc(state.user.name.split(' ')[0])}</h1>
            </div>
          </div>
          <div class="hero-action-row">
            <button class="btn btn-light" data-go-tab="payments">${icon('creditCard', 16)} Pagos</button>
            <button class="btn btn-primary" data-go-tab="attendance">${icon('checkSquare', 16)} Pasar lista</button>
          </div>
        </div>

        <div class="visual-kpi-strip">
          <button type="button" class="visual-kpi-tile" data-go-tab="payments">
            <span class="visual-kpi-num accent-violet-text tabular">${paidPct}%</span>
            <span class="visual-kpi-lbl">Pagos al día (${paidPlayers.length}/${activePlayers.length})</span>
            <div class="home-progress-track track-violet" style="height:6px;margin-top:6px;"><div class="home-progress-fill fill-violet" style="width:${paidPct}%;"></div></div>
          </button>
          <button type="button" class="visual-kpi-tile" data-go-tab="attendance">
            <span class="visual-kpi-num accent-indigo-text tabular">${avgAttendance}%</span>
            <span class="visual-kpi-lbl">Asistencia plantel</span>
            <div class="home-progress-track track-indigo" style="height:6px;margin-top:6px;"><div class="home-progress-fill fill-indigo" style="width:${avgAttendance}%;"></div></div>
          </button>
          <button type="button" class="visual-kpi-tile" data-go-tab="roster">
            <span class="visual-kpi-num tabular">${activePlayers.length}</span>
            <span class="visual-kpi-lbl">Jugadores activos</span>
          </button>
          <button type="button" class="visual-kpi-tile" data-go-tab="attendance">
            <span class="visual-kpi-num tabular">${upcomingCoachSessions.length}</span>
            <span class="visual-kpi-lbl">Prácticas próximas</span>
          </button>
        </div>
      </section>

      <div id="home-push-banner-mount"></div>

      ${pendingRegs.length > 0 ? `
        <div class="pending-banner">
          <div>
            <strong style="display:block;font-size:14.5px;">${pendingRegs.length} ${pendingRegs.length === 1 ? 'solicitud nueva' : 'solicitudes nuevas'}</strong>
          </div>
          <button class="btn btn-primary btn-sm" data-go-tab="registrations">Aprobar</button>
        </div>
      ` : ''}

      <section class="section-block" id="home-calendar-mount"></section>

      <div class="dashboard-grid">
        <section class="section-block">
          <div class="section-heading-row">
            <div>
              <div class="section-eyebrow">Cancha</div>
              <h2 class="section-title">Agenda de entrenamientos</h2>
            </div>
            <button class="btn btn-light btn-sm" data-go-tab="attendance">Ver todos</button>
          </div>

          <div class="card">
            <div class="list-stack">
              ${homeCoachSessions.length === 0 ? `
                <p style="margin:0;color:var(--ink-muted);">No hay prácticas próximas programadas.</p>
              ` : homeCoachSessions.map((s) => `
                <div class="list-item-card">
                  <div>
                    <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap;">
                      <span class="badge badge-purple">${esc(s.category)}</span>
                      ${s.date === realToday ? '<span class="badge badge-success">Hoy</span>' : ''}
                      <span class="badge ${s.status === 'Completada' ? 'badge-success' : 'badge-warning'}">${esc(s.status)}</span>
                    </div>
                    <strong style="font-size:15px;display:block;">${esc(s.title)}</strong>
                    <span style="font-size:13px;color:var(--ink-muted);">${esc(s.dateLabel)} · ${esc(s.time)} · ${esc(s.venue)}</span>
                  </div>
                  <button class="btn btn-soft btn-sm" data-open-session="${esc(s.id)}">Abrir lista</button>
                </div>
              `).join('')}
            </div>
          </div>
        </section>

        <section class="section-block">
          <div class="section-heading-row">
            <div>
              <div class="section-eyebrow">WhatsApp directo</div>
              <h2 class="section-title">Pendientes en agenda de pagos</h2>
            </div>
            <button class="btn btn-light btn-sm" data-go-tab="payments">Abrir Agenda</button>
          </div>

          <div class="card">
            ${unpaidPlayers.length === 0 ? `
              <p style="margin:0;color:var(--ink-muted);">Todos los alumnos activos ya están marcados como pagados.</p>
            ` : `
              <div class="list-stack">
                ${unpaidPlayers.slice(0, 5).map((pl) => {
                  const latestDue = (state.payments || []).find(
                    (pay) =>
                      pay.playerId === pl.id &&
                      pay.status !== 'Condonado' &&
                      !String(pay.concept || '').startsWith('Sesión ')
                  );
                  const lastPaid = (state.payments || []).find(
                    (pay) =>
                      pay.playerId === pl.id &&
                      pay.status === 'Pagado' &&
                      pay.paidAt &&
                      !String(pay.concept || '').startsWith('Sesión ')
                  );
                  const dueInfo = lastPaid
                    ? `Cumplió 30 días el ${latestDue?.dueDate || ''} (último pago ${lastPaid.paidAt})`
                    : 'Primer ciclo de 30 días pendiente';
                  const wa = buildWhatsappUrl(
                    pl.guardianPhone,
                    `Hola, te escribe el Coach de ${club.clubName} para recordarte la mensualidad de ${pl.name}${lastPaid ? ` (se cumplieron 30 días desde su pago del ${lastPaid.paidAt})` : ''}.`
                  );
                  return `
                    <div class="list-item-card">
                      <div>
                        <strong style="font-size:14.5px;display:block;">${esc(pl.name)}</strong>
                        <span class="accent-amber-text" style="font-size:12.5px;font-weight:600;display:block;">${esc(dueInfo)}</span>
                        <span style="font-size:12px;color:var(--ink-muted);">${esc(pl.category)} · ${esc(pl.guardianPhone || 'Sin número WA')}</span>
                      </div>
                      <div style="display:flex;gap:8px;align-items:center;">
                        <button class="btn btn-light btn-sm" data-go-tab="payments">Cobrar</button>
                        ${wa ? `
                          <a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-wa btn-sm" style="text-decoration:none;">
                            ${icon('phone', 13)} WhatsApp
                          </a>
                        ` : ''}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            `}
          </div>
        </section>
      </div>
    </div>
  `;

  mountPushOptInBanner(container.querySelector('#home-push-banner-mount'));
  renderCalendarSection(container.querySelector('#home-calendar-mount'), state, { role: 'coach' });

  container.querySelectorAll('[data-go-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.getAttribute('data-go-tab')));
  });
  container.querySelectorAll('[data-open-session]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSelectedSessionId(btn.getAttribute('data-open-session'));
      setTab('attendance');
    });
  });
}

function renderParentHome(container, state) {
  const linkedChildren = getLinkedChildren();
  const activeChild =
    linkedChildren.find((c) => c.id === getSelectedParentChildId()) || linkedChildren[0];

  if (!activeChild) {
    container.innerHTML = `
      <div class="section-stack">
        <div class="card-spacious">
          <div class="section-eyebrow">Bienvenido a NMG Academy</div>
          <h1 class="page-title" style="margin-bottom:10px;">Hola, ${esc(state.user.name.split(' ')[0])}</h1>
          <p style="font-size:15px;color:var(--ink-secondary);max-width:580px;margin:0 0 22px;">
            Tu registro ya fue recibido por los maestros de la academia. En cuanto asignen la categoría de tu hijo(a), verás aquí sus entrenamientos y estado de cuenta sin complicaciones.
          </p>
          <button class="btn btn-primary" data-go-tab="feed">Ver avisos en el Muro del Club</button>
        </div>
      </div>
    `;
    container.querySelector('[data-go-tab]')?.addEventListener('click', () => setTab('feed'));
    return;
  }

  const club = getClubSettings();
  const realToday = todayIso();
  const latestTuition = (state.payments || []).find(
    (p) =>
      p.playerId === activeChild.id &&
      p.status !== 'Condonado' &&
      !String(p.concept || '').startsWith('Sesión ')
  );
  const isChildUpToDate = Boolean(
    latestTuition?.status === 'Pagado' && latestTuition?.dueDate && latestTuition.dueDate > realToday
  );
  const monthlyAmt = latestTuition?.amount || activeChild.effectiveMonthlyFee || club.monthlyFee;
  const pendingTotal = isChildUpToDate ? 0 : monthlyAmt;

  const orderedParentSessions = sortSessionsChronologically(state.sessions || [], realToday);
  const nextSession = orderedParentSessions.find(
    (s) => sessionMatchesCategory(s.category, activeChild.category) && s.status !== 'Completada' && s.status !== 'Cancelada'
  ) || orderedParentSessions.find((s) => sessionMatchesCategory(s.category, activeChild.category) && s.status !== 'Cancelada');

  const pinnedPost = state.posts[0];

  const cleanChildMeta = [
    `Categoría ${activeChild.category}`,
    activeChild.jersey && activeChild.jersey !== '--' ? `#${activeChild.jersey}` : '',
    activeChild.position && activeChild.position !== 'Por definir' ? activeChild.position.split('/')[0].trim() : '',
  ].filter(Boolean).join(' · ');

  const parentNextRsvp = nextSession?.rsvps?.[activeChild.id];

  container.innerHTML = `
    <div class="section-stack">
      <div style="display:flex;align-items:center;justify-content:${linkedChildren.length > 1 ? 'space-between' : 'flex-end'};flex-wrap:wrap;gap:12px;">
        ${linkedChildren.length > 1 ? `
          <div class="pill-bar">
            ${linkedChildren.map((c) => `
              <button class="filter-pill ${c.id === activeChild.id ? 'active' : ''}" data-select-child="${esc(c.id)}">
                ${esc(formatDisplayName(c.name))} · ${esc(c.category)}
              </button>
            `).join('')}
          </div>
        ` : ''}
        <button class="btn btn-light btn-sm" id="btn-parent-add-child">${icon('plus', 14)} Inscribir hermano(a) (${formatMXN(club.siblingFee ?? 300)} c/u)</button>
      </div>

      <section class="member-hero-banner">
        <span class="logo-circle hero-watermark-logo" aria-hidden="true"><img src="./assets/nmg-logo.jpg" alt="" /></span>
        <div class="hero-top-row">
          <div style="display:flex;align-items:center;gap:22px;flex-wrap:wrap;">
            ${scoreRingSvg(activeChild.rating, 76, false)}
            <div>
              <h1 style="margin:0 0 6px;font-size:30px;font-weight:800;letter-spacing:-0.025em;color:var(--ink);">
                Hola, ${esc(formatDisplayName(state.user.name.split(' ')[0]))}
              </h1>
              <div style="font-size:15.5px;color:var(--ink-secondary);">
                <strong>${esc(formatDisplayName(activeChild.name))}</strong> · ${esc(cleanChildMeta)}
              </div>
            </div>
          </div>

          <button type="button" data-go-tab="payments" style="background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:16px 22px;min-width:200px;text-align:left;cursor:pointer;transition:border-color 0.15s ease;">
            <span style="font-size:12px;font-weight:700;color:var(--ink-muted);display:block;margin-bottom:4px;">Mensualidad</span>
            <strong class="tabular" style="font-size:22px;display:block;color:${pendingTotal > 0 ? 'var(--warning-solid)' : 'var(--success-solid)'};">
              ${pendingTotal > 0 ? `${formatMXN(pendingTotal)} pendiente` : 'Al corriente'}
            </strong>
          </button>
        </div>

        ${renderInlineProgressBars(activeChild, `Avance de ${formatDisplayName(activeChild.name.split(' ')[0])}`)}
      </section>

      <div id="home-push-banner-mount"></div>

      <section class="section-block" id="home-calendar-mount"></section>

      ${nextSession ? `
        <div class="card-spacious" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:20px;">
          <div>
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap;">
              <span class="section-eyebrow" style="margin:0;">Siguiente entrenamiento</span>
              <span class="badge badge-purple">${esc(nextSession.dateLabel)} · ${esc(nextSession.time)}</span>
            </div>
            <strong style="font-size:19px;display:block;margin-bottom:4px;color:var(--ink);">${esc(nextSession.title)}</strong>
            <span style="font-size:14.5px;color:var(--ink-secondary);">${esc(nextSession.venue)}</span>
          </div>
          ${nextSession.status !== 'Completada' ? `
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
              <button type="button" class="btn ${parentNextRsvp === 'going' ? 'btn-success' : 'btn-primary'}" id="parent-home-rsvp-yes">
                ${icon('check', 15)} ${parentNextRsvp === 'going' ? 'Asistencia confirmada' : 'Confirmar asistencia'}
              </button>
              <button type="button" class="btn ${parentNextRsvp === 'not_going' || parentNextRsvp === 'excuse_request' ? 'btn-danger-soft' : 'btn-light'}" data-go-tab="attendance">
                ${parentNextRsvp === 'not_going' || parentNextRsvp === 'excuse_request' ? 'Aviso de falta enviado' : 'Avisar falta'}
              </button>
            </div>
          ` : ''}
        </div>
      ` : ''}
    </div>
  `;

  mountPushOptInBanner(container.querySelector('#home-push-banner-mount'));
  renderCalendarSection(container.querySelector('#home-calendar-mount'), state, {
    role: 'parent',
    player: activeChild,
  });

  container.querySelectorAll('[data-select-child]').forEach((btn) => {
    btn.addEventListener('click', () => setSelectedParentChildId(btn.getAttribute('data-select-child')));
  });
  if (nextSession) {
    container.querySelector('#parent-home-rsvp-yes')?.addEventListener('click', (e) => {
      withLoading(e.currentTarget, () => setPlayerRsvp(nextSession.id, activeChild.id, 'going', ''));
    });
  }
  container.querySelector('#btn-parent-add-child')?.addEventListener('click', () => {
    openModal(
      `
        <div class="modal-header">
          <strong style="font-size:18px;">Inscribir otro hijo / hermano(a)</strong>
          <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:var(--surface-subtle);border:1px solid var(--border);font-size:13px;color:var(--ink-secondary);margin-bottom:12px;">
          Quedará con su propia ficha y categoría independiente en esta misma cuenta familiar, aplicando automáticamente el <strong>Plan Hermanos (${formatMXN(club.siblingFee ?? 300)} c/u)</strong>.
        </div>
        <form id="parent-child-form" style="display:grid;gap:14px;">
          <div>
            <label class="field-label">Nombre completo del jugador(a)</label>
            <input class="input" id="pc-name" maxlength="100" placeholder="Ej. Valeria Ramírez" required />
          </div>
          <div class="form-grid">
            <div>
              <label class="field-label">Fecha de nacimiento (opcional)</label>
              <input class="input" type="date" id="pc-birth" />
            </div>
            <div>
              <label class="field-label">Categoría</label>
              <select class="select" id="pc-cat">
                ${CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="form-grid">
            <div>
              <label class="field-label">Posición (opcional)</label>
              <input class="input" id="pc-pos" maxlength="40" placeholder="Ej. Base / PG" />
            </div>
            <div>
              <label class="field-label">Notas médicas / alergias</label>
              <input class="input" id="pc-med" maxlength="250" placeholder="Ej. Sin alergias · Sangre O+" />
            </div>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
            <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
            <button type="submit" class="btn btn-primary" id="pc-submit">Agregar hermano(a)</button>
          </div>
        </form>
      `,
      (root, close) => {
        root.querySelector('#parent-child-form')?.addEventListener('submit', (e) => {
          e.preventDefault();
          withLoading(root.querySelector('#pc-submit'), async () => {
            const ok = await parentAddChild({
              name: root.querySelector('#pc-name').value,
              birthDate: root.querySelector('#pc-birth').value,
              category: root.querySelector('#pc-cat').value,
              position: root.querySelector('#pc-pos').value,
              medicalNotes: root.querySelector('#pc-med').value,
            });
            if (ok) close();
          });
        });
      }
    );
  });

  container.querySelectorAll('[data-go-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.getAttribute('data-go-tab')));
  });
}

function renderStudentHome(container, state) {
  const player = getPlayerById(state.user.playerId) || state.players[0];
  if (!player) {
    container.innerHTML = `
      <div class="section-stack">
        <div class="card-spacious">
          <div class="section-eyebrow">Portal del Alumno</div>
          <h1 class="page-title" style="margin-bottom:10px;">Hola, ${esc(state.user.name.split(' ')[0])}</h1>
          <p style="font-size:15px;color:var(--ink-secondary);max-width:560px;margin:0 0 22px;">
            Tu cuenta ya está registrada. En cuanto tu maestro apruebe tu ingreso verás aquí tu próxima práctica y tu progreso técnico.
          </p>
          <button class="btn btn-primary" data-go-tab="feed">Ir al Muro del Equipo</button>
        </div>
      </div>
    `;
    container.querySelector('[data-go-tab]')?.addEventListener('click', () => setTab('feed'));
    return;
  }

  const club = getClubSettings();
  const realToday = todayIso();
  const orderedStudentSessions = sortSessionsChronologically(state.sessions || [], realToday);
  const nextSession = orderedStudentSessions.find(
    (s) => sessionMatchesCategory(s.category, player.category) && s.status !== 'Completada' && s.status !== 'Cancelada'
  ) || orderedStudentSessions.find((s) => sessionMatchesCategory(s.category, player.category) && s.status !== 'Cancelada');

  const latestTuition = (state.payments || []).find(
    (p) =>
      p.playerId === player.id &&
      p.status !== 'Condonado' &&
      !String(p.concept || '').startsWith('Sesión ')
  );
  const isStudentUpToDate = Boolean(
    latestTuition?.status === 'Pagado' && latestTuition?.dueDate && latestTuition.dueDate > realToday
  );
  const studentMonthlyAmt = latestTuition?.amount || player.effectiveMonthlyFee || club.monthlyFee || 400;

  const rsvp = nextSession?.rsvps?.[player.id];
  const attendancePct = Math.max(0, Math.min(100, Number(player.attendanceRate) || 0));
  const cleanStudentMeta = [
    `Categoría ${player.category}`,
    player.jersey && player.jersey !== '--' ? `#${player.jersey}` : '',
    player.position && player.position !== 'Por definir' ? player.position.split('/')[0].trim() : '',
  ].filter(Boolean).join(' · ');

  container.innerHTML = `
    <div class="section-stack">
      <section class="member-hero-banner">
        <span class="logo-circle hero-watermark-logo" aria-hidden="true"><img src="./assets/nmg-logo.jpg" alt="" /></span>
        <div class="hero-top-row">
          <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap;">
            ${scoreRingSvg(attendancePct, 74, false)}
            <div>
              <h1 style="margin:0 0 6px;font-size:28px;font-weight:800;letter-spacing:-0.025em;color:var(--ink);">Hola, ${esc(formatDisplayName(player.name.split(' ')[0]))}</h1>
              <div style="font-size:14px;color:var(--ink-secondary);display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <span class="badge badge-purple">${esc(player.category)}</span>
                ${player.jersey && player.jersey !== '--' ? `<span class="badge badge-muted">#${esc(player.jersey)}</span>` : ''}
                ${player.streak > 0 ? streakFlameHtml(player.streak, 'racha') : ''}
                <button type="button" class="btn btn-light btn-sm" id="btn-home-self-edit" style="padding:4px 10px;min-height:30px;font-size:12px;">
                  ${icon('edit', 12)} Ficha
                </button>
              </div>
            </div>
          </div>

          <button type="button" data-go-tab="payments" class="member-pay-chip">
            <span style="font-size:11.5px;font-weight:700;color:var(--ink-muted);display:block;margin-bottom:3px;">Mensualidad</span>
            <strong class="tabular" style="font-size:20px;display:block;line-height:1.2;color:${isStudentUpToDate ? 'var(--success-solid)' : 'var(--warning-solid)'};">
              ${isStudentUpToDate ? 'Al corriente' : `${formatMXN(studentMonthlyAmt)}`}
            </strong>
            <span style="font-size:11.5px;color:var(--ink-muted);display:block;margin-top:2px;">${isStudentUpToDate ? 'Pagada' : 'Pendiente'}</span>
          </button>
        </div>
      </section>

      <div id="home-push-banner-mount"></div>

      <section class="section-block" id="home-calendar-mount"></section>

      ${nextSession ? `
        <div class="card-spacious" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:20px;">
          <div>
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap;">
              <span class="section-eyebrow" style="margin:0;">Siguiente entrenamiento</span>
              <span class="badge badge-purple">${esc(nextSession.dateLabel)} · ${esc(nextSession.time)}</span>
            </div>
            <strong style="font-size:19px;display:block;margin-bottom:4px;color:var(--ink);">${esc(nextSession.title)}</strong>
            <span style="font-size:14.5px;color:var(--ink-secondary);">${esc(nextSession.venue)}</span>
          </div>
          ${nextSession.status !== 'Completada' ? `
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:8px;">
              <div style="display:flex;gap:10px;flex-wrap:wrap;">
                <button class="btn ${rsvp === 'going' ? 'btn-success' : 'btn-primary'}" id="student-rsvp-yes">
                  ${icon('check', 15)} ${rsvp === 'going' ? 'Asistencia confirmada' : 'Confirmar asistencia'}
                </button>
                <button class="btn ${rsvp === 'not_going' || rsvp === 'excuse_request' ? 'btn-danger-soft' : 'btn-light'}" id="student-rsvp-no">
                  ${rsvp === 'not_going' || rsvp === 'excuse_request' ? 'Aviso de falta enviado' : 'No podré ir'}
                </button>
              </div>
              ${(rsvp === 'not_going' || rsvp === 'excuse_request') && nextSession.rsvpNotes?.[player.id] ? `
                <span style="font-size:12.5px;color:var(--ink-secondary);">Motivo enviado: ${esc(nextSession.rsvpNotes[player.id])}</span>
              ` : ''}
            </div>
          ` : `<span class="badge badge-success">Entrenamiento completado</span>`}
        </div>
      ` : ''}
    </div>
  `;

  mountPushOptInBanner(container.querySelector('#home-push-banner-mount'));
  renderCalendarSection(container.querySelector('#home-calendar-mount'), state, {
    role: 'player',
    player,
  });

  if (nextSession) {
    container.querySelector('#student-rsvp-yes')?.addEventListener('click', () => {
      setPlayerRsvp(nextSession.id, player.id, 'going');
    });
    container.querySelector('#student-rsvp-no')?.addEventListener('click', () => {
      setPlayerRsvp(nextSession.id, player.id, 'not_going');
    });
  }

  container.querySelector('#btn-home-self-edit')?.addEventListener('click', () => {
    openSelfEditProfileModal(player.id);
  });

  container.querySelectorAll('[data-go-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.getAttribute('data-go-tab')));
  });
}
