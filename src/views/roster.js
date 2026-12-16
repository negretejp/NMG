import { icon } from '../icons.js?v=26';
import {
  addPlayer,
  ASSIGNABLE_CATEGORIES,
  CATEGORIES,
  deletePlayer,
  formatMXN,
  getClubSettings,
  getLinkedChildren,
  getPlayerById,
  getState,
  isApprovedCoach,
  saveEvaluation,
  setTournamentCallup,
  updateOwnPlayerProfile,
  updatePlayer,
} from '../store.js?v=39';
import { buildWhatsappUrl, cleanJersey, esc, logoTag, openModal, scoreRingSvg, withLoading } from '../utils.js?v=27';

let categoryFilter = 'Todas';
let rosterSearch = '';

const SKILL_LABELS = [
  ['drible', 'Drible y control', 'Drible'],
  ['tiro', 'Mecánica de tiro', 'Tiro'],
  ['pases', 'Pases y visión', 'Pases'],
  ['defensa', 'Defensa', 'Defensa'],
  ['fisico', 'Condición física', 'Físico'],
  ['decisiones', 'Toma de decisiones', 'IQ Juego'],
];

function renderSkillRadarMap(skills = {}) {
  const cx = 140;
  const cy = 128;
  const maxR = 78;
  const angles = SKILL_LABELS.map((_, i) => -Math.PI / 2 + (i * 2 * Math.PI) / 6);

  const ringPoints = (scale) =>
    angles
      .map((a) => `${(cx + Math.cos(a) * maxR * scale).toFixed(1)},${(cy + Math.sin(a) * maxR * scale).toFixed(1)}`)
      .join(' ');

  const dataPts = SKILL_LABELS.map(([key], i) => {
    const val = Math.max(15, Math.min(100, Number(skills?.[key]) || 75)) / 100;
    const x = cx + Math.cos(angles[i]) * maxR * val;
    const y = cy + Math.sin(angles[i]) * maxR * val;
    return { x, y, val: Math.round(val * 100), short: SKILL_LABELS[i][2], angle: angles[i] };
  });

  const polyStr = dataPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  return `
    <div class="skill-radar-box">
      <svg viewBox="0 0 280 256" width="100%" style="max-width:290px;display:block;margin:0 auto;">
        <defs>
          <linearGradient id="nmgRadarGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#6d28d9" stop-opacity="0.46" />
            <stop offset="100%" stop-color="#4f46e5" stop-opacity="0.32" />
          </linearGradient>
        </defs>
        <polygon points="${ringPoints(1)}" fill="var(--surface-subtle)" stroke="var(--border-strong)" stroke-width="1.5" />
        <polygon points="${ringPoints(0.68)}" fill="none" stroke="var(--border)" stroke-width="1.2" stroke-dasharray="3 3" />
        <polygon points="${ringPoints(0.36)}" fill="none" stroke="var(--border)" stroke-width="1.2" stroke-dasharray="3 3" />
        ${angles
          .map(
            (a) =>
              `<line x1="${cx}" y1="${cy}" x2="${(cx + Math.cos(a) * maxR).toFixed(1)}" y2="${(cy + Math.sin(a) * maxR).toFixed(1)}" stroke="var(--border)" stroke-width="1.2" />`
          )
          .join('')}
        <polygon points="${polyStr}" fill="url(#nmgRadarGrad)" stroke="var(--brand)" stroke-width="2.6" stroke-linejoin="round" />
        ${dataPts
          .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.2" fill="var(--brand)" stroke="var(--surface)" stroke-width="1.6" />`)
          .join('')}
        ${dataPts
          .map((p) => {
            const lx = cx + Math.cos(p.angle) * (maxR + 26);
            const ly = cy + Math.sin(p.angle) * (maxR + 20);
            return `
              <text x="${lx.toFixed(1)}" y="${(ly - 4).toFixed(1)}" text-anchor="middle" fill="var(--ink)" font-family="Plus Jakarta Sans, sans-serif" font-size="11" font-weight="800">${esc(p.short)}</text>
              <text x="${lx.toFixed(1)}" y="${(ly + 9).toFixed(1)}" text-anchor="middle" fill="var(--brand)" font-family="Outfit, sans-serif" font-size="11.5" font-weight="800">${p.val}</text>
            `;
          })
          .join('')}
      </svg>
      <div class="skill-radar-center-logo" aria-hidden="true">
        ${logoTag(28)}
      </div>
    </div>
  `;
}

function deltaBadgeHtml(delta) {
  const d = Number(delta) || 0;
  if (d === 0) return '';
  if (d > 0) return `<span class="badge badge-success" style="padding:1px 7px;font-size:11px;">+${d}</span>`;
  return `<span class="badge badge-danger" style="padding:1px 7px;font-size:11px;">${d}</span>`;
}

export function renderRoster(container) {
  const state = getState();
  if (state.user.role === 'player') {
    const me = getPlayerById(state.user.playerId) || state.players[0];
    if (!me) {
      container.innerHTML = `<div class="card-spacious">Tu ficha técnica estará disponible cuando tu maestro apruebe tu registro.</div>`;
      return;
    }
    renderStudentProgressView(container, me, state);
    return;
  }

  const isCoach = isApprovedCoach();
  const basePlayers = isCoach ? state.players : getLinkedChildren();
  const club = getClubSettings();

  container.innerHTML = `
    <div class="section-stack">
      <div class="page-header" style="margin-bottom:0;">
        <div>
          <h1 class="page-title">${isCoach ? 'Plantel y Evaluaciones' : 'Progreso Deportivo'}</h1>
          <p class="page-subtitle">Fichas, tutores y nivel técnico.</p>
        </div>
        ${isCoach ? `<button class="btn btn-primary" id="btn-add-player">${icon('plus', 15)} Nuevo alumno</button>` : ''}
      </div>

      ${isCoach ? `
        <div class="card" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
          <div class="pill-bar">
            ${['Todas', ...ASSIGNABLE_CATEGORIES, 'Bajas'].map((cat) => `
              <button class="filter-pill ${categoryFilter === cat ? 'active' : ''}" data-roster-cat="${cat}">${cat}</button>
            `).join('')}
          </div>
          <div style="position:relative;min-width:240px;">
            <input class="input" id="roster-search" value="${esc(rosterSearch)}" placeholder="Buscar jugador o tutor..." style="padding-left:36px;" />
            <span style="position:absolute;left:11px;top:11px;color:var(--ink-muted);">${icon('search', 15)}</span>
          </div>
        </div>
      ` : ''}

      <div class="players-grid" id="roster-grid-body"></div>
    </div>
  `;

  const gridEl = container.querySelector('#roster-grid-body');
  const paintCards = () => {
    const q = rosterSearch.trim().toLowerCase();
    const filtered = basePlayers.filter((p) => {
      const isInactive = p.activeStatus === 'Baja';
      if (isCoach) {
        if (categoryFilter === 'Bajas' && !isInactive) return false;
        if (categoryFilter !== 'Bajas' && isInactive) return false;
        if (categoryFilter !== 'Todas' && categoryFilter !== 'Bajas' && p.category !== categoryFilter) return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.position.toLowerCase().includes(q) ||
        p.guardianName.toLowerCase().includes(q)
      );
    });

    gridEl.innerHTML = filtered.length === 0
      ? `<div class="card" style="grid-column:1/-1;text-align:center;color:var(--ink-muted);padding:32px;">No se encontraron jugadores con este filtro.</div>`
      : filtered.map((p) => {
          const pendingAmt = state.payments
            .filter((pay) => pay.playerId === p.id && pay.status !== 'Pagado' && pay.status !== 'Condonado')
            .reduce((s, pay) => s + (pay.amount - (pay.paidAmount || 0)), 0);
          const waUrl = buildWhatsappUrl(
            p.guardianPhone,
            `Hola ${p.guardianName}, te escribimos de ${club.clubName} respecto a ${p.name} (${p.category}).`
          );

          return `
            <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:16px;opacity:${p.activeStatus === 'Baja' ? '0.72' : '1'};">
              <div>
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:14px;">
                  <div style="display:flex;align-items:center;gap:12px;">
                    <span class="avatar">${esc(p.initials)}</span>
                    <div>
                      <strong style="font-size:15.5px;display:block;">${esc(p.name)}</strong>
                      <span style="font-size:12.5px;color:var(--ink-muted);">${cleanJersey(p.jersey) ? `#${esc(cleanJersey(p.jersey))} · ` : ''}${esc(p.position)}</span>
                    </div>
                  </div>
                  <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;justify-content:flex-end;">
                    ${p.activeStatus === 'Baja' ? '<span class="badge badge-danger">Baja</span>' : ''}
                    ${p.isSibling ? `<span class="badge badge-success" title="${esc((p.siblingNames || []).join(', '))}">Hermanos · ${formatMXN(club.siblingFee ?? 300)}</span>` : ''}
                    <span class="badge badge-purple">${esc(p.category)}</span>
                  </div>
                </div>

                <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;background:var(--surface-subtle);border:1px solid var(--border);padding:10px;border-radius:10px;text-align:center;margin-bottom:12px;">
                  <div>
                    <strong class="tabular" style="display:block;font-size:16px;">${p.rating}</strong>
                    <span style="font-size:11.5px;color:var(--ink-muted);">Nivel</span>
                  </div>
                  <div>
                    <strong class="tabular" style="display:block;font-size:16px;">${p.attendanceRate}%</strong>
                    <span style="font-size:11.5px;color:var(--ink-muted);">Asist.</span>
                  </div>
                  <div>
                    <strong class="tabular" style="display:block;font-size:15px;color:${pendingAmt > 0 ? 'var(--warning-solid)' : 'var(--success-solid)'};">${pendingAmt > 0 ? formatMXN(pendingAmt) : '$0'}</strong>
                    <span style="font-size:11.5px;color:var(--ink-muted);">Saldo</span>
                  </div>
                </div>

                <div style="font-size:13px;color:var(--ink-secondary);display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <span>Tutor: <strong>${esc(p.guardianName)}</strong>${p.siblingNames?.length ? ` <span style="font-size:11.5px;color:var(--brand);font-weight:700;">· Hno(a): ${esc(p.siblingNames.join(', '))}</span>` : ''}</span>
                  ${isCoach && waUrl ? `<a href="${esc(waUrl)}" target="_blank" rel="noopener" class="badge badge-success" style="text-decoration:none;" title="Enviar WhatsApp al tutor">${icon('phone', 11)} WhatsApp</a>` : ''}
                </div>
                ${p.medicalNotes ? `
                  <div style="margin-top:8px;font-size:12px;color:var(--ink-muted);display:flex;align-items:center;gap:5px;">
                    ${icon('heartPulse', 13)} <span>${esc(p.medicalNotes)}</span>
                  </div>
                ` : ''}
              </div>

              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button class="btn btn-light btn-sm" style="flex:1;" data-view-player="${esc(p.id)}">Ficha</button>
                ${isCoach ? `
                  <button class="btn btn-light btn-sm" data-edit-player="${esc(p.id)}" title="Editar datos">${icon('edit', 14)}</button>
                  <button class="btn btn-primary btn-sm" data-eval-player="${esc(p.id)}">Evaluar</button>
                ` : `
                  <button class="btn btn-soft btn-sm" data-self-edit-player="${esc(p.id)}">${icon('edit', 14)} Editar ficha</button>
                `}
              </div>
            </div>
          `;
        }).join('');

    gridEl.querySelectorAll('[data-view-player]').forEach((btn) => {
      btn.addEventListener('click', () => openPlayerDetailModal(btn.getAttribute('data-view-player')));
    });
    gridEl.querySelectorAll('[data-edit-player]').forEach((btn) => {
      btn.addEventListener('click', () => openEditPlayerModal(btn.getAttribute('data-edit-player')));
    });
    gridEl.querySelectorAll('[data-eval-player]').forEach((btn) => {
      btn.addEventListener('click', () => openEvaluateModal(btn.getAttribute('data-eval-player')));
    });
    gridEl.querySelectorAll('[data-self-edit-player]').forEach((btn) => {
      btn.addEventListener('click', () => openSelfEditProfileModal(btn.getAttribute('data-self-edit-player')));
    });
  };

  paintCards();

  container.querySelectorAll('[data-roster-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      categoryFilter = btn.getAttribute('data-roster-cat');
      renderRoster(container);
    });
  });

  container.querySelector('#roster-search')?.addEventListener('input', (e) => {
    rosterSearch = e.target.value;
    paintCards();
  });

  container.querySelector('#btn-add-player')?.addEventListener('click', () => openAddPlayerModal());
}

function renderStudentProgressView(container, player, state) {
  const myTournaments = state.tournaments.filter((t) => t.categories.includes(player.category));
  const history = player.evaluations || [];
  const squadMates = (state.teamMates || state.leaderboard || []).filter(
    (m) => m.category === player.category
  );

  container.innerHTML = `
    <div class="section-stack">
      <div class="page-header" style="margin-bottom:0;align-items:center;">
        <div>
          <h1 class="page-title">Mi Progreso y Sección (${esc(player.category)})</h1>
          <p class="page-subtitle">${esc(player.name)} · Categoría ${esc(player.category)}${cleanJersey(player.jersey) ? ` · Jersey #${esc(cleanJersey(player.jersey))}` : ''} · ${esc(player.position)}</p>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <button type="button" class="btn btn-light btn-sm" id="btn-self-edit-profile">
            ${icon('edit', 14)} Editar mi categoría / ficha
          </button>
          <div style="display:flex;align-items:center;gap:12px;background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:10px 18px;">
            ${scoreRingSvg(player.rating, 52, false)}
            <div>
              <strong style="display:block;font-size:14px;">Nivel General</strong>
              <span style="font-size:12px;color:var(--ink-muted);">${esc(player.level)}</span>
            </div>
          </div>
        </div>
      </div>

      <section class="section-block">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div>
            <div class="section-eyebrow">Mi Sección del Equipo</div>
            <h2 class="section-title">Plantel Categoría ${esc(player.category)} (${squadMates.length} ${squadMates.length === 1 ? 'integrante' : 'integrantes'})</h2>
          </div>
          <span class="badge badge-purple">Sección ${esc(player.category)} activa</span>
        </div>

        <div class="card" style="padding:16px 20px;">
          ${squadMates.length === 0 ? `
            <p style="margin:0;color:var(--ink-muted);">Eres el primer integrante registrado en la categoría ${esc(player.category)}.</p>
          ` : `
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;">
              ${squadMates.map((m) => {
                const isMe = m.id === player.id;
                return `
                  <div style="display:flex;align-items:center;gap:12px;padding:11px 14px;border-radius:12px;border:1.5px solid ${isMe ? 'var(--brand)' : 'var(--border)'};background:${isMe ? 'var(--brand-soft)' : 'var(--surface-subtle)'};">
                    <span class="avatar avatar-sm">${esc(m.initials)}</span>
                    <div style="min-width:0;flex:1;">
                      <strong style="display:block;font-size:14px;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                        ${esc(m.name)} ${isMe ? '<span class="badge badge-purple" style="padding:1px 6px;font-size:10px;margin-left:4px;">Tú</span>' : ''}
                      </strong>
                      <span style="font-size:12px;color:var(--ink-secondary);display:block;">
                        ${cleanJersey(m.jersey) ? `#${esc(cleanJersey(m.jersey))} · ` : ''}${esc(m.position)} · Nivel ${m.rating}
                      </span>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>
      </section>

      <section class="section-block">
        <div style="display:flex;align-items:center;gap:10px;">
          ${logoTag(30)}
          <div>
            <div class="section-eyebrow">Evaluación técnica</div>
            <h2 class="section-title">Mapa de habilidades y avance reciente</h2>
          </div>
        </div>

        <div class="card-spacious skill-map-layout">
          ${renderSkillRadarMap(player.skills)}
          <div style="display:grid;gap:14px;align-content:center;">
            ${SKILL_LABELS.map(([key, label]) => {
              const val = player.skills?.[key] ?? 75;
              const delta = player.skillDeltas?.[key] ?? 0;
              return `
                <div>
                  <div style="display:flex;justify-content:space-between;align-items:center;font-size:14px;font-weight:700;margin-bottom:6px;">
                    <span>${label}</span>
                    <span style="display:inline-flex;align-items:center;gap:6px;">
                      ${deltaBadgeHtml(delta)}
                      <span class="tabular accent-violet-text" style="font-weight:800;">${val}/100</span>
                    </span>
                  </div>
                  <div class="skill-bar-track" style="height:10px;"><div class="skill-bar-fill" style="width:${val}%;"></div></div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </section>

      <section class="section-block">
        <div>
          <div class="section-eyebrow">Retroalimentación e historial</div>
          <h2 class="section-title">Evaluaciones de mi maestro</h2>
        </div>

        <div class="card-spacious" style="display:grid;gap:14px;">
          <p style="font-size:16px;line-height:1.65;color:var(--ink);margin:0;">
            "${esc(player.coachNote)}"
          </p>
          ${history.length > 1 ? `
            <div style="padding-top:12px;border-top:1px solid var(--border);">
              <span style="font-size:12px;font-weight:700;text-transform:uppercase;color:var(--ink-muted);display:block;margin-bottom:8px;">Historial de revisiones</span>
              <div style="display:grid;gap:8px;">
                ${history.slice(0, 4).map((ev) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;font-size:13.5px;background:var(--surface-subtle);padding:8px 12px;border-radius:8px;">
                    <span><strong>${esc(ev.date)}</strong> · ${esc(ev.coachName)}</span>
                    <strong class="tabular" style="color:var(--brand);">${ev.rating}/100</strong>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      </section>

      <section class="section-block">
        <div>
          <div class="section-eyebrow">Competición</div>
          <h2 class="section-title">Mis torneos y convocatorias</h2>
        </div>

        ${myTournaments.length === 0 ? `
          <div class="card">No hay torneos activos para tu categoría en este momento.</div>
        ` : `
          <div style="display:grid;gap:16px;">
            ${myTournaments.map((t) => {
              const myCallup = t.callups[player.id] || 'Pendiente';
              const catMatches = t.matches.filter((m) => m.category === player.category);
              return `
                <div class="card-spacious">
                  <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px;padding-bottom:16px;border-bottom:1px solid var(--border);margin-bottom:16px;">
                    <div>
                      <span class="badge badge-purple" style="margin-bottom:6px;">${esc(t.status)}</span>
                      <h3 style="margin:0;font-size:20px;font-weight:700;">${esc(t.name)}</h3>
                      <span style="font-size:13.5px;color:var(--ink-muted);">${esc(t.dates)} · ${esc(t.venue)}</span>
                    </div>
                    <div>
                      <span style="font-size:12px;color:var(--ink-muted);display:block;margin-bottom:6px;">Tu asistencia al torneo:</span>
                      <div class="pill-bar">
                        ${['Confirmado', 'Pendiente', 'Baja'].map((st) => `
                          <button class="filter-pill ${myCallup === st ? 'active' : ''}" data-callup-t="${esc(t.id)}" data-callup-st="${st}">${st}</button>
                        `).join('')}
                      </div>
                    </div>
                  </div>

                  <div class="list-stack">
                    ${catMatches.length === 0 ? `<span style="color:var(--ink-muted);font-size:13.5px;">Horarios de partidos por confirmar.</span>` : catMatches.map((m) => `
                      <div class="list-item-card">
                        <div>
                          <strong style="font-size:15px;display:block;">NMG vs ${esc(m.rival)}</strong>
                          <span style="font-size:13px;color:var(--ink-muted);">${esc(m.date)} · ${esc(m.time)} · ${esc(m.court)}</span>
                        </div>
                        ${m.nmgScore !== null
                          ? `<strong class="tabular" style="font-size:18px;">${m.nmgScore} – ${m.rivalScore}</strong>`
                          : `<span class="badge badge-warning">${esc(m.status)}</span>`}
                      </div>
                    `).join('')}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `}
      </section>
    </div>
  `;

  container.querySelector('#btn-self-edit-profile')?.addEventListener('click', () => {
    openSelfEditProfileModal(player.id);
  });

  container.querySelectorAll('[data-callup-t]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setTournamentCallup(
        btn.getAttribute('data-callup-t'),
        player.id,
        btn.getAttribute('data-callup-st')
      );
    });
  });
}

export function openSelfEditProfileModal(playerId) {
  const player = getPlayerById(playerId);
  if (!player) return;
  const coachCanEditCat = isApprovedCoach();
  const positions = ['Base / PG', 'Escolta / SG', 'Alero / SF', 'Ala-Pívot / PF', 'Pívot / C', 'Por definir'];

  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Mi Ficha Deportiva · ${esc(player.name)}</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <p style="margin:0 0 14px;font-size:13.5px;color:var(--ink-secondary);">
        Actualiza tus datos de cancha y contacto de emergencia. La categoría oficial es asignada únicamente por el entrenador.
      </p>
      <form id="self-profile-form" style="display:grid;gap:12px;">
        <div class="form-grid">
          <div>
            <label class="field-label" for="sp-cat">Categoría del equipo</label>
            <select class="select" id="sp-cat" ${coachCanEditCat ? '' : 'disabled'}>
              ${ASSIGNABLE_CATEGORIES.map((c) => `<option value="${c}" ${player.category === c ? 'selected' : ''}>${c === 'Por definir' ? 'Por definir' : `Categoría ${c}`}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="field-label" for="sp-pos">Posición en cancha</label>
            <select class="select" id="sp-pos">
              ${positions.map((pos) => `<option value="${pos}" ${player.position === pos ? 'selected' : ''}>${pos}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label" for="sp-jersey">Número de Jersey #</label>
            <input class="input tabular" id="sp-jersey" maxlength="4" value="${esc(cleanJersey(player.jersey))}" placeholder="Ej. 23" />
          </div>
          <div>
            <label class="field-label" for="sp-birth">Fecha de nacimiento</label>
            <input class="input" type="date" id="sp-birth" value="${esc(player.birthDate || '')}" />
          </div>
        </div>
        <div class="${isApprovedCoach() ? 'form-grid' : ''}">
          <div>
            <label class="field-label" for="sp-gname">Padre / Contacto emergencia</label>
            <input class="input" id="sp-gname" maxlength="100" value="${esc(player.guardianName || '')}" />
          </div>
          ${isApprovedCoach() ? `
            <div>
              <label class="field-label" for="sp-gphone">Teléfono / WhatsApp emergencia</label>
              <input class="input tabular" id="sp-gphone" maxlength="30" value="${esc(player.guardianPhone || '')}" />
            </div>
          ` : ''}
        </div>
        <div>
          <label class="field-label" for="sp-med">Notas médicas / alergias / tipo de sangre</label>
          <input class="input" id="sp-med" maxlength="250" value="${esc(player.medicalNotes || '')}" placeholder="Ej. Sin alergias · Sangre O+" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
          <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
          <button type="submit" class="btn btn-primary" id="sp-submit">Guardar mi ficha</button>
        </div>
      </form>
    `,
    (root, close) => {
      root.querySelector('#self-profile-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        withLoading(root.querySelector('#sp-submit'), async () => {
          const ok = await updateOwnPlayerProfile(player.id, {
            category: root.querySelector('#sp-cat').value,
            position: root.querySelector('#sp-pos').value,
            jersey: root.querySelector('#sp-jersey').value,
            birthDate: root.querySelector('#sp-birth').value,
            guardianName: root.querySelector('#sp-gname').value,
            ...(root.querySelector('#sp-gphone') ? { guardianPhone: root.querySelector('#sp-gphone').value } : {}),
            medicalNotes: root.querySelector('#sp-med').value,
          });
          if (ok) close();
        });
      });
    }
  );
}

function openPlayerDetailModal(playerId) {
  const player = getPlayerById(playerId);
  if (!player) return;
  const history = player.evaluations || [];

  openModal(`
    <div class="modal-header">
      <div style="display:flex;align-items:center;gap:12px;">
        ${scoreRingSvg(player.rating, 52, false)}
        <div>
          <strong style="font-size:18px;display:block;">${esc(player.name)}</strong>
          <span style="font-size:13px;color:var(--ink-muted);">${esc(player.category)}${cleanJersey(player.jersey) ? ` · #${esc(cleanJersey(player.jersey))}` : ''} · ${esc(player.position)}</span>
        </div>
      </div>
      <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
    </div>

    ${player.medicalNotes ? `
      <div style="background:var(--info-bg);color:var(--info-text);padding:10px 12px;border-radius:10px;font-size:13px;margin-bottom:14px;display:flex;align-items:center;gap:8px;">
        ${icon('heartPulse', 15)} <span><strong>Ficha médica:</strong> ${esc(player.medicalNotes)}</span>
      </div>
    ` : ''}

    <div style="margin-bottom:10px;">
      ${renderSkillRadarMap(player.skills)}
    </div>

    <div style="display:grid;gap:12px;margin-bottom:16px;">
      ${SKILL_LABELS.map(([key, label]) => {
        const val = player.skills?.[key] ?? 75;
        const delta = player.skillDeltas?.[key] ?? 0;
        return `
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:13.5px;font-weight:600;margin-bottom:4px;">
              <span>${label}</span>
              <span style="display:inline-flex;align-items:center;gap:6px;">
                ${deltaBadgeHtml(delta)}
                <span class="tabular">${val}/100</span>
              </span>
            </div>
            <div class="skill-bar-track"><div class="skill-bar-fill" style="width:${val}%;"></div></div>
          </div>
        `;
      }).join('')}
    </div>

    <div style="background:var(--surface-subtle);border:1px solid var(--border);padding:14px;border-radius:10px;font-size:13.5px;color:var(--ink-secondary);margin-bottom:14px;">
      "${esc(player.coachNote)}"
    </div>

    ${history.length > 0 ? `
      <div>
        <strong style="font-size:12.5px;text-transform:uppercase;color:var(--ink-muted);display:block;margin-bottom:6px;">Historial de evaluaciones</strong>
        <div style="display:grid;gap:6px;">
          ${history.slice(0, 3).map((ev) => `
            <div style="display:flex;justify-content:space-between;font-size:12.5px;padding:6px 10px;background:var(--surface-subtle);border-radius:8px;">
              <span>${esc(ev.date)} · ${esc(ev.coachName)}</span>
              <strong class="tabular">${ev.rating}/100</strong>
            </div>
          `).join('')}
        </div>
      </div>
    ` : ''}
  `);
}

function openEditPlayerModal(playerId) {
  const player = getPlayerById(playerId);
  if (!player) return;
  const club = getClubSettings();
  const parentAccounts = (getState().registrations || []).filter(
    (r) => r.role === 'parent' && r.status === 'approved'
  );

  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Editar ficha · ${esc(player.name)}</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <form id="edit-player-form" style="display:grid;gap:12px;">
        <div class="form-grid">
          <div>
            <label class="field-label">Nombre completo</label>
            <input class="input" id="ep-name" maxlength="100" value="${esc(player.name)}" required />
          </div>
          <div>
            <label class="field-label">Jersey #</label>
            <input class="input tabular" id="ep-jersey" maxlength="4" value="${esc(cleanJersey(player.jersey))}" placeholder="Ej. 23" />
          </div>
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label">Categoría</label>
            <select class="select" id="ep-cat">
              ${ASSIGNABLE_CATEGORIES.map((c) => `<option value="${c}" ${player.category === c ? 'selected' : ''}>${c}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="field-label">Estado en academia</label>
            <select class="select" id="ep-active">
              <option value="Activo" ${player.activeStatus !== 'Baja' ? 'selected' : ''}>Activo</option>
              <option value="Baja" ${player.activeStatus === 'Baja' ? 'selected' : ''}>Baja temporal / inactivo</option>
            </select>
          </div>
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label">Plan mensual (sin clases sueltas)</label>
            <select class="select" id="ep-plan">
              <option value="Mensualidad Individual" ${!player.isSibling && player.rawPlan !== 'Plan Hermanos' ? 'selected' : ''}>Mensualidad Individual ($${club.monthlyFee ?? 400})</option>
              <option value="Plan Hermanos" ${player.isSibling || player.rawPlan === 'Plan Hermanos' ? 'selected' : ''}>Plan Hermanos ($${club.siblingFee ?? 300} c/u)</option>
            </select>
          </div>
          <div>
            <label class="field-label">Posición</label>
            <input class="input" id="ep-pos" maxlength="40" value="${esc(player.position)}" />
          </div>
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label">Nivel</label>
            <select class="select" id="ep-level">
              ${['Inicial', 'Intermedio', 'Avanzado'].map((l) => `<option value="${l}" ${player.level === l ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="field-label">Fecha de nacimiento</label>
            <input class="input" type="date" id="ep-birth" value="${esc(player.birthDate || '')}" />
          </div>
        </div>
        <div>
          <label class="field-label">Cuenta familiar vinculada (agrupa hermanos bajo el mismo papá/mamá)</label>
          <select class="select" id="ep-guardian-uid">
            <option value="">Sin cuenta familiar vinculada (independiente o por WhatsApp)</option>
            ${parentAccounts.map((u) => `<option value="${esc(u.id)}" data-uname="${esc(u.name)}" data-uphone="${esc(u.phone || '')}" ${player.guardianUserId === u.id ? 'selected' : ''}>${esc(u.name)} (${esc(u.email)})</option>`).join('')}
          </select>
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label">Nombre del padre / tutor</label>
            <input class="input" id="ep-gname" maxlength="100" value="${esc(player.guardianName)}" />
          </div>
          <div>
            <label class="field-label">WhatsApp tutor (si coincide entre 2 alumnos, aplica tarifa hermanos)</label>
            <input class="input" id="ep-gphone" maxlength="30" value="${esc(player.guardianPhone)}" />
          </div>
        </div>
        <div>
          <label class="field-label">Notas médicas / alergias / tipo de sangre</label>
          <input class="input" id="ep-med" maxlength="250" value="${esc(player.medicalNotes || '')}" placeholder="Ej. Sin alergias · Sangre O+" />
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:4px;flex-wrap:wrap;">
          <button type="button" class="btn btn-danger-soft btn-sm" id="ep-delete-btn">${icon('trash', 14)} Eliminar alumno</button>
          <div style="display:flex;gap:10px;">
            <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
            <button type="submit" class="btn btn-primary" id="ep-submit">Guardar cambios</button>
          </div>
        </div>
      </form>
    `,
    (root, close) => {
      const guidSel = root.querySelector('#ep-guardian-uid');
      guidSel?.addEventListener('change', () => {
        const opt = guidSel.selectedOptions?.[0];
        if (opt && opt.value) {
          const gNameInp = root.querySelector('#ep-gname');
          const gPhoneInp = root.querySelector('#ep-gphone');
          if (gNameInp && (!gNameInp.value || gNameInp.value === 'Por definir')) {
            gNameInp.value = opt.getAttribute('data-uname') || '';
          }
          if (gPhoneInp && !gPhoneInp.value) {
            gPhoneInp.value = opt.getAttribute('data-uphone') || '';
          }
        }
      });
      root.querySelector('#ep-delete-btn')?.addEventListener('click', (ev) => {
        if (!window.confirm(`¿Eliminar definitivamente a ${player.name} del plantel?`)) return;
        withLoading(ev.currentTarget, async () => {
          const ok = await deletePlayer(player.id);
          if (ok) close();
        });
      });
      root.querySelector('#edit-player-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        withLoading(root.querySelector('#ep-submit'), async () => {
          const ok = await updatePlayer(player.id, {
            name: root.querySelector('#ep-name').value,
            jersey: root.querySelector('#ep-jersey').value,
            category: root.querySelector('#ep-cat').value,
            activeStatus: root.querySelector('#ep-active').value,
            plan: root.querySelector('#ep-plan').value,
            position: root.querySelector('#ep-pos').value,
            level: root.querySelector('#ep-level').value,
            birthDate: root.querySelector('#ep-birth').value,
            guardianUserId: root.querySelector('#ep-guardian-uid').value,
            guardianName: root.querySelector('#ep-gname').value,
            guardianPhone: root.querySelector('#ep-gphone').value,
            medicalNotes: root.querySelector('#ep-med').value,
          });
          if (ok) close();
        });
      });
    }
  );
}

function openEvaluateModal(playerId) {
  const player = getPlayerById(playerId);
  if (!player) return;

  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Evaluar a ${esc(player.name)}</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <form id="eval-form" style="display:grid;gap:12px;">
        ${SKILL_LABELS.map(([key, label]) => {
          const val = player.skills?.[key] ?? 75;
          return `
            <div>
              <div style="display:flex;justify-content:space-between;font-size:13.5px;font-weight:600;">
                <label for="sk-${key}">${label}</label>
                <span class="tabular" id="val-${key}">${val}</span>
              </div>
              <input type="range" min="40" max="99" value="${val}" id="sk-${key}" style="width:100%;accent-color:var(--brand);" />
            </div>
          `;
        }).join('')}
        <div>
          <label class="field-label">Comentarios para alumno y padres</label>
          <textarea class="textarea" id="eval-note" maxlength="600">${esc(player.coachNote)}</textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
          <button type="submit" class="btn btn-primary" id="eval-submit">Guardar evaluación</button>
        </div>
      </form>
    `,
    (root, close) => {
      SKILL_LABELS.forEach(([key]) => {
        const slider = root.querySelector(`#sk-${key}`);
        const readout = root.querySelector(`#val-${key}`);
        slider?.addEventListener('input', () => {
          if (readout) readout.textContent = slider.value;
        });
      });

      root.querySelector('#eval-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        withLoading(root.querySelector('#eval-submit'), async () => {
          const skills = {};
          SKILL_LABELS.forEach(([key]) => {
            skills[key] = Number(root.querySelector(`#sk-${key}`).value);
          });
          const ok = await saveEvaluation(player.id, skills, root.querySelector('#eval-note').value);
          if (ok) close();
        });
      });
    }
  );
}

function openAddPlayerModal() {
  const club = getClubSettings();
  const parentAccounts = (getState().registrations || []).filter(
    (r) => r.role === 'parent' && r.status === 'approved'
  );

  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Registrar alumno</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <form id="add-player-form" style="display:grid;gap:12px;">
        <div class="form-grid">
          <div>
            <label class="field-label">Nombre completo</label>
            <input class="input" id="ap-name" maxlength="100" placeholder="Ej. Santiago Morales" required />
          </div>
          <div>
            <label class="field-label">Jersey #</label>
            <input class="input tabular" id="ap-jersey" maxlength="4" placeholder="Ej. 23" />
          </div>
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label">Categoría</label>
            <select class="select" id="ap-cat">
              ${CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="field-label">Plan mensual</label>
            <select class="select" id="ap-plan">
              <option value="Mensualidad Individual">Mensualidad Individual ($${club.monthlyFee ?? 400})</option>
              <option value="Plan Hermanos">Plan Hermanos ($${club.siblingFee ?? 300} c/u)</option>
            </select>
          </div>
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label">Posición</label>
            <input class="input" id="ap-pos" maxlength="40" value="Alero / SF" />
          </div>
          <div>
            <label class="field-label">Nivel</label>
            <select class="select" id="ap-level">
              <option value="Inicial">Inicial</option>
              <option value="Intermedio" selected>Intermedio</option>
              <option value="Avanzado">Avanzado</option>
            </select>
          </div>
        </div>
        ${parentAccounts.length > 0 ? `
          <div>
            <label class="field-label">Vincular a cuenta familiar existente (opcional, para hermanos)</label>
            <select class="select" id="ap-guardian-uid">
              <option value="">Sin vincular / Capturar datos del tutor abajo</option>
              ${parentAccounts.map((u) => `<option value="${esc(u.id)}" data-uname="${esc(u.name)}" data-uphone="${esc(u.phone || '')}">${esc(u.name)} (${esc(u.email)})</option>`).join('')}
            </select>
          </div>
        ` : ''}
        <div class="form-grid">
          <div>
            <label class="field-label">Padre / tutor</label>
            <input class="input" id="ap-gname" maxlength="100" placeholder="Nombre del tutor" />
          </div>
          <div>
            <label class="field-label">WhatsApp tutor (10 dígitos)</label>
            <input class="input" id="ap-gphone" maxlength="30" placeholder="55 1234 5678" />
          </div>
        </div>
        <div>
          <label class="field-label">Notas médicas / alergias</label>
          <input class="input" id="ap-med" maxlength="250" placeholder="Ej. Sin alergias · Sangre O+" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
          <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
          <button type="submit" class="btn btn-primary" id="ap-submit">Guardar alumno</button>
        </div>
      </form>
    `,
    (root, close) => {
      const guidSel = root.querySelector('#ap-guardian-uid');
      guidSel?.addEventListener('change', () => {
        const opt = guidSel.selectedOptions?.[0];
        if (opt && opt.value) {
          root.querySelector('#ap-gname').value = opt.getAttribute('data-uname') || '';
          root.querySelector('#ap-gphone').value = opt.getAttribute('data-uphone') || '';
        }
      });
      root.querySelector('#add-player-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        withLoading(root.querySelector('#ap-submit'), async () => {
          const ok = await addPlayer({
            name: root.querySelector('#ap-name').value,
            jersey: root.querySelector('#ap-jersey').value,
            category: root.querySelector('#ap-cat').value,
            plan: root.querySelector('#ap-plan').value,
            position: root.querySelector('#ap-pos').value,
            level: root.querySelector('#ap-level').value,
            guardianUserId: root.querySelector('#ap-guardian-uid')?.value || '',
            guardianName: root.querySelector('#ap-gname').value,
            guardianPhone: root.querySelector('#ap-gphone').value,
            medicalNotes: root.querySelector('#ap-med').value,
          });
          if (ok) close();
        });
      });
    }
  );
}
