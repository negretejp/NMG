import { icon } from '../icons.js?v=26';
import {
  CATEGORIES,
  createMatch,
  createTournament,
  deleteMatch,
  deleteTournament,
  formatMXN,
  getLinkedChildren,
  getPlayerById,
  getSelectedParentChildId,
  getState,
  isApprovedCoach,
  setSelectedParentChildId,
  setTournamentCallup,
  updateMatchScore,
} from '../store.js?v=39';
import { esc, formatDisplayName, openModal, todayIso, withLoading } from '../utils.js?v=26';

export function renderTournaments(container) {
  const state = getState();
  const isCoach = isApprovedCoach();
  const isParent = state.user.role === 'parent';
  const linkedChildren = isParent ? getLinkedChildren() : [];
  const focusPlayerId = isParent
    ? getSelectedParentChildId()
    : state.user.role === 'player'
    ? state.user.playerId
    : null;
  const focusPlayer =
    (isParent ? linkedChildren.find((c) => c.id === focusPlayerId) || linkedChildren[0] : null) ||
    (focusPlayerId ? getPlayerById(focusPlayerId) : null);
  const visibleTournaments =
    !isCoach && focusPlayer
      ? state.tournaments.filter((t) => t.categories.includes(focusPlayer.category))
      : state.tournaments;

  container.innerHTML = `
    <div class="section-stack">
      <div class="page-header tournaments-hero-banner">
        <div>
          <h1 class="page-title">${isCoach ? 'Torneos y Juegos' : 'Juegos y Torneos'}</h1>
          <p class="page-subtitle">Convocatorias y marcadores.</p>
        </div>
        ${isCoach ? `
          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button class="btn btn-light" id="btn-new-friendly-match">${icon('plus', 15)} Programar juego</button>
            <button class="btn btn-primary" id="btn-new-tournament">${icon('plus', 15)} Nuevo torneo</button>
          </div>
        ` : linkedChildren.length > 1 ? `
          <div class="pill-bar">
            ${linkedChildren.map((c) => `
              <button class="filter-pill ${c.id === focusPlayer?.id ? 'active' : ''}" data-select-child="${esc(c.id)}">
                ${esc(formatDisplayName(c.name))} (${esc(c.category)})
              </button>
            `).join('')}
          </div>
        ` : ''}
      </div>

      <div style="display:grid;gap:22px;">
        ${visibleTournaments.length === 0 ? `
          <div class="empty-state-block">
            <div class="empty-state-icon">${icon('trophy', 22)}</div>
            <strong>Sin torneos programados</strong>
            <span>${!isCoach && focusPlayer?.category
              ? `Cuando haya un torneo para ${esc(focusPlayer.category)} aparecerá aquí.`
              : 'Crea un torneo o juego amistoso para empezar.'}</span>
          </div>
        ` : visibleTournaments.map((t) => {
          const myCallup = focusPlayer ? t.callups[focusPlayer.id] || 'Pendiente' : null;
          const visibleMatches = !isCoach && focusPlayer
            ? t.matches.filter((m) => m.category === focusPlayer.category)
            : t.matches;
          return `
            <div class="card-spacious">
              <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:18px;padding-bottom:20px;border-bottom:1px solid var(--border);margin-bottom:22px;">
                <div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
                    <span class="badge badge-purple">${esc(t.status)}</span>
                    ${isCoach ? t.categories.map((c) => `<span class="badge badge-muted">${esc(c)}</span>`).join('') : ''}
                  </div>
                  <h2 style="margin:0;font-size:22px;font-weight:700;">${esc(t.name)}</h2>
                  <div style="font-size:14.5px;color:var(--ink-secondary);margin-top:6px;">
                    ${esc(t.dates)} · ${esc(t.venue)}${t.feePerPlayer > 0 ? ` · Cuota: ${formatMXN(t.feePerPlayer)}` : ''}
                  </div>
                  ${t.description ? `
                    <p style="margin:10px 0 0;font-size:14px;color:var(--ink-secondary);line-height:1.6;white-space:pre-line;max-width:680px;">${esc(t.description)}</p>
                  ` : ''}
                </div>
                <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                  ${isCoach ? `
                    <button class="btn btn-light btn-sm" data-add-match="${esc(t.id)}">${icon('plus', 14)} Agregar partido</button>
                    <button class="icon-btn" title="Eliminar torneo" data-del-tour="${esc(t.id)}">${icon('trash', 15)}</button>
                  ` : ''}
                  ${myCallup ? `
                    <div style="width:100%;">
                      <span style="font-size:12px;font-weight:600;color:var(--ink-muted);display:block;margin-bottom:8px;">Asistencia de ${esc(formatDisplayName(focusPlayer.name.split(' ')[0]))}</span>
                      <div class="callup-seg-bar">
                        ${['Confirmado', 'Pendiente', 'Baja'].map((st) => {
                          const stateCls = myCallup === st
                            ? (st === 'Confirmado' ? 'is-confirmed' : st === 'Baja' ? 'is-out' : 'is-pending')
                            : '';
                          return `<button class="callup-seg-btn ${stateCls}" data-callup-t="${esc(t.id)}" data-callup-p="${esc(focusPlayer.id)}" data-callup-st="${st}">${st === 'Confirmado' ? `${icon('check', 13)} ` : ''}${st}</button>`;
                        }).join('')}
                      </div>
                    </div>
                  ` : ''}
                </div>
              </div>

              <div class="${isCoach ? 'dashboard-grid' : ''}">
                <div>
                  <strong style="font-size:15px;display:block;margin-bottom:14px;">Partidos programados</strong>
                  ${visibleMatches.length === 0 ? `
                    <div class="empty-state-block">
                      <div class="empty-state-icon">${icon('trophy', 20)}</div>
                      <strong>Partidos por confirmar</strong>
                      <span>En cuanto el Coach cargue los horarios aparecerán aquí.</span>
                    </div>
                  ` : visibleMatches.map((m) => `
                    <div class="list-item-card" style="margin-bottom:12px;padding:18px 20px;">
                      <div>
                        <strong style="font-size:16px;display:block;margin-bottom:4px;">NMG vs ${esc(m.rival)}</strong>
                        <span style="font-size:13.5px;color:var(--ink-secondary);display:block;">${esc(m.date)} · ${esc(m.time)} · ${esc(m.court)}</span>
                        ${m.description ? `
                          <p style="margin:6px 0 0;font-size:13.5px;color:var(--ink-secondary);line-height:1.5;white-space:pre-line;">${esc(m.description)}</p>
                        ` : ''}
                      </div>
                      <div style="display:flex;align-items:center;gap:10px;">
                        ${m.nmgScore !== null ? `
                          <strong class="tabular" style="font-size:20px;font-weight:800;">${m.nmgScore} – ${m.rivalScore}</strong>
                        ` : `<span class="badge badge-warning">${esc(m.status)}</span>`}
                        ${isCoach ? `
                          <button class="btn btn-light btn-sm" data-score-t="${esc(t.id)}" data-score-m="${esc(m.id)}">Marcador</button>
                          <button class="icon-btn" style="width:32px;height:32px;" title="Eliminar partido" data-del-match-t="${esc(t.id)}" data-del-match-m="${esc(m.id)}">${icon('trash', 13)}</button>
                        ` : ''}
                      </div>
                    </div>
                  `).join('')}
                </div>

                ${isCoach ? `
                  <div>
                    <strong style="font-size:14px;display:block;margin-bottom:10px;">Convocatoria del plantel</strong>
                    ${Object.keys(t.callups).length === 0 ? `<p style="color:var(--ink-muted);font-size:13.5px;">Sin jugadores convocados todavía.</p>` : Object.entries(t.callups).map(([pid, status]) => {
                      const pl = getPlayerById(pid);
                      if (!pl) return '';
                      return `
                        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);">
                          <span style="font-size:13.5px;font-weight:500;">${esc(formatDisplayName(pl.name))} <span style="color:var(--ink-muted);">(${esc(pl.category)})</span></span>
                          <div style="display:flex;gap:4px;">
                            ${['Confirmado', 'Pendiente', 'Baja'].map((st) => `
                              <button class="filter-pill ${status === st ? 'active' : ''}" style="padding:4px 9px;font-size:11.5px;" data-callup-t="${esc(t.id)}" data-callup-p="${esc(pid)}" data-callup-st="${st}">${st}</button>
                            `).join('')}
                          </div>
                        </div>
                      `;
                    }).join('')}
                  </div>
                ` : ''}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;

  container.querySelector('#btn-new-tournament')?.addEventListener('click', () => openNewTournamentModal());
  container.querySelector('#btn-new-friendly-match')?.addEventListener('click', () => openNewMatchModal(null));
  container.querySelectorAll('[data-select-child]').forEach((btn) => {
    btn.addEventListener('click', () => setSelectedParentChildId(btn.getAttribute('data-select-child')));
  });

  container.querySelectorAll('[data-add-match]').forEach((btn) => {
    btn.addEventListener('click', () => openNewMatchModal(btn.getAttribute('data-add-match')));
  });

  container.querySelectorAll('[data-callup-t]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setTournamentCallup(
        btn.getAttribute('data-callup-t'),
        btn.getAttribute('data-callup-p'),
        btn.getAttribute('data-callup-st')
      );
    });
  });

  container.querySelectorAll('[data-score-t]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openScoreModal(btn.getAttribute('data-score-t'), btn.getAttribute('data-score-m'));
    });
  });

  container.querySelectorAll('[data-del-tour]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tid = btn.getAttribute('data-del-tour');
      if (!window.confirm('¿Eliminar este torneo y sus partidos programados?')) return;
      withLoading(btn, () => deleteTournament(tid));
    });
  });

  container.querySelectorAll('[data-del-match-m]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tid = btn.getAttribute('data-del-match-t');
      const mid = btn.getAttribute('data-del-match-m');
      withLoading(btn, () => deleteMatch(tid, mid));
    });
  });
}

function openNewTournamentModal() {
  const club = getState().settings || {};
  const defaultVenue = club.venues?.[0] || 'Cancha Deportivo Sedena Huizachal';

  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Crear nuevo torneo</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <form id="new-tour-form" style="display:grid;gap:14px;">
        <div>
          <label class="field-label">Nombre del torneo</label>
          <input class="input" id="nt-name" maxlength="120" placeholder="Ej. Liga Invernal CDMX" required />
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label">Fecha de inicio (Calendario)</label>
            <input class="input" type="date" id="nt-start-date" value="${todayIso()}" required />
          </div>
          <div>
            <label class="field-label">Fecha de cierre (opcional)</label>
            <input class="input" type="date" id="nt-end-date" />
          </div>
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label">Sede</label>
            <input class="input" id="nt-venue" maxlength="100" value="${esc(defaultVenue)}" required />
          </div>
          <div>
            <label class="field-label">Cuota por jugador (MXN)</label>
            <input class="input" type="number" id="nt-fee" value="0" min="0" max="50000" />
          </div>
        </div>
        <div>
          <label class="field-label">Organizador</label>
          <input class="input" id="nt-org" maxlength="100" value="NMG Academy" />
        </div>
        <div>
          <label class="field-label">Descripción o indicaciones (opcional)</label>
          <textarea class="input" id="nt-desc" rows="3" maxlength="500" placeholder="Opcional · Uniforme, horarios generales, reglamento o notas para jugadores y familias..." style="resize:vertical;min-height:74px;"></textarea>
        </div>
        <div>
          <label class="field-label">Categorías participantes</label>
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:4px;">
            ${CATEGORIES.map((c) => `
              <label style="display:inline-flex;align-items:center;gap:5px;font-size:13.5px;cursor:pointer;">
                <input type="checkbox" name="nt-cats" value="${c}" ${c === 'U14' ? 'checked' : ''} /> ${c}
              </label>
            `).join('')}
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
          <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
          <button type="submit" class="btn btn-primary" id="nt-submit">Crear torneo</button>
        </div>
      </form>
    `,
    (root, close) => {
      const startEl = root.querySelector('#nt-start-date');
      const endEl = root.querySelector('#nt-end-date');
      startEl?.addEventListener('change', () => {
        if (endEl && endEl.value && endEl.value < startEl.value) {
          endEl.value = startEl.value;
        }
      });
      root.querySelector('#new-tour-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        withLoading(root.querySelector('#nt-submit'), async () => {
          const cats = Array.from(root.querySelectorAll('input[name="nt-cats"]:checked')).map((el) => el.value);
          const ok = await createTournament({
            name: root.querySelector('#nt-name').value,
            organizer: root.querySelector('#nt-org').value,
            feePerPlayer: root.querySelector('#nt-fee').value,
            startDate: root.querySelector('#nt-start-date').value,
            endDate: root.querySelector('#nt-end-date').value,
            description: root.querySelector('#nt-desc').value,
            venue: root.querySelector('#nt-venue').value,
            categories: cats.length ? cats : ['U14'],
          });
          if (ok) close();
        });
      });
    }
  );
}

function openNewMatchModal(tournamentId) {
  const allTournaments = getState().tournaments || [];
  const presetTournament = tournamentId ? allTournaments.find((x) => x.id === tournamentId) : null;
  if (tournamentId && !presetTournament) return;

  const availableCats = presetTournament?.categories?.length ? presetTournament.categories : CATEGORIES;
  const defaultDate = presetTournament?.startDate && /^\d{4}-\d{2}-\d{2}$/.test(presetTournament.startDate)
    ? presetTournament.startDate
    : todayIso();
  const defaultCourt = presetTournament?.venue || getState().settings?.venues?.[0] || 'Cancha Deportivo Sedena Huizachal';

  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">${presetTournament ? `Programar partido · ${esc(presetTournament.name)}` : 'Programar juego / partido'}</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <form id="new-match-form" style="display:grid;gap:14px;">
        ${!presetTournament ? `
          <div>
            <label class="field-label">Torneo o modalidad</label>
            <select class="select" id="nm-tour-sel">
              <option value="__friendly__">Juego amistoso / partido suelto</option>
              ${allTournaments.map((tr) => `<option value="${esc(tr.id)}">${esc(tr.name)}</option>`).join('')}
            </select>
          </div>
        ` : ''}
        <div class="form-grid">
          <div>
            <label class="field-label">Equipo rival</label>
            <input class="input" id="nm-rival" maxlength="100" placeholder="Ej. Águilas Reales" required />
          </div>
          <div>
            <label class="field-label">Categoría</label>
            <select class="select" id="nm-cat">
              ${availableCats.map((c) => `<option value="${c}">${c}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label">Fecha (se vincula al Calendario)</label>
            <input class="input" type="date" id="nm-date" value="${esc(defaultDate)}" required />
          </div>
          <div>
            <label class="field-label">Hora</label>
            <input class="input" id="nm-time" value="11:00" required />
          </div>
        </div>
        <div>
          <label class="field-label">Cancha / Sede</label>
          <input class="input" id="nm-court" maxlength="60" value="${esc(defaultCourt)}" required />
        </div>
        <div>
          <label class="field-label">Descripción o indicaciones del partido (opcional)</label>
          <textarea class="input" id="nm-desc" rows="3" maxlength="500" placeholder="Opcional · Color de uniforme, citación 30 min antes, dirección o notas del rival..." style="resize:vertical;min-height:70px;"></textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
          <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
          <button type="submit" class="btn btn-primary" id="nm-submit">Guardar partido</button>
        </div>
      </form>
    `,
    (root, close) => {
      root.querySelector('#new-match-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        withLoading(root.querySelector('#nm-submit'), async () => {
          const targetTid = presetTournament
            ? presetTournament.id
            : root.querySelector('#nm-tour-sel')?.value || '__friendly__';
          const ok = await createMatch(targetTid, {
            rival: root.querySelector('#nm-rival').value,
            category: root.querySelector('#nm-cat').value,
            date: root.querySelector('#nm-date').value,
            time: root.querySelector('#nm-time').value,
            court: root.querySelector('#nm-court').value,
            description: root.querySelector('#nm-desc').value,
          });
          if (ok) close();
        });
      });
    }
  );
}

function openScoreModal(tournamentId, matchId) {
  const t = getState().tournaments.find((x) => x.id === tournamentId);
  const m = t?.matches.find((x) => x.id === matchId);
  if (!m) return;

  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Marcador · NMG vs ${esc(m.rival)}</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <form id="score-form" style="display:grid;gap:14px;">
        <div class="form-grid">
          <div>
            <label class="field-label">Puntos NMG (${esc(m.category)})</label>
            <input class="input" type="number" id="sc-nmg" value="${m.nmgScore ?? 42}" min="0" max="300" required />
          </div>
          <div>
            <label class="field-label">Puntos ${esc(m.rival)}</label>
            <input class="input" type="number" id="sc-rival" value="${m.rivalScore ?? 38}" min="0" max="300" required />
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
          <button type="submit" class="btn btn-primary" id="sc-submit">Guardar marcador</button>
        </div>
      </form>
    `,
    (root, close) => {
      root.querySelector('#score-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        withLoading(root.querySelector('#sc-submit'), async () => {
          const ok = await updateMatchScore(
            tournamentId,
            matchId,
            root.querySelector('#sc-nmg').value,
            root.querySelector('#sc-rival').value
          );
          if (ok) close();
        });
      });
    }
  );
}
