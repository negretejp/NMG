import { icon } from '../icons.js?v=26';
import {
  bulkDraftRollCall,
  CATEGORIES,
  createSession,
  deleteSession,
  getClubSettings,
  getDraftRollCall,
  getLinkedChildren,
  getPlayerById,
  getSelectedParentChildId,
  getSelectedSessionId,
  getState,
  isApprovedCoach,
  saveRollCall,
  setDraftRollCallStatus,
  setPlayerRsvp,
  setSelectedParentChildId,
  setSelectedSessionId,
  updateSessionStatus,
} from '../store.js?v=39';
import { esc, formatDisplayName, openModal, sessionMatchesCategory, sortSessionsChronologically, streakFlameHtml, todayIso, withLoading } from '../utils.js?v=26';

let attendanceMode = 'rollcall';
let memberAttMonthCursor = '';
let memberAttSelectedDate = '';

export function renderAttendance(container) {
  const state = getState();
  if (!isApprovedCoach()) {
    renderMemberAttendance(container, state);
    return;
  }

  const today = todayIso();
  const orderedSessions = sortSessionsChronologically(state.sessions || [], today);
  const activeSessionId = getSelectedSessionId();
  const defaultSession = orderedSessions.find((s) => s.status !== 'Completada' && s.status !== 'Cancelada') || orderedSessions[0];
  const activeSession = orderedSessions.find((s) => s.id === activeSessionId) || defaultSession;
  const quickSessions = orderedSessions.slice(0, 3);
  const sessionPlayers = activeSession
    ? state.players.filter(
        (p) =>
          p.activeStatus !== 'Baja' &&
          sessionMatchesCategory(activeSession.category, p.category)
      )
    : [];

  const draft = activeSession ? getDraftRollCall(activeSession.id) : {};
  const counts = { present: 0, late: 0, absent: 0, excused: 0, unmarked: 0 };
  const rsvpCounts = { going: 0, notGoing: 0 };
  sessionPlayers.forEach((p) => {
    const st = draft[p.id] || '';
    if (st && counts[st] !== undefined) counts[st] += 1;
    else counts.unmarked += 1;
    const r = activeSession?.rsvps?.[p.id];
    if (r === 'going') rsvpCounts.going += 1;
    else if (r === 'not_going') rsvpCounts.notGoing += 1;
  });

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Pase de lista</h1>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <div class="pill-bar">
          <button class="filter-pill ${attendanceMode === 'rollcall' ? 'active' : ''}" data-att-mode="rollcall">Pase de lista</button>
          <button class="filter-pill ${attendanceMode === 'history' ? 'active' : ''}" data-att-mode="history">Reportes</button>
        </div>
        <button class="btn btn-primary" id="btn-new-session">${icon('plus', 15)} Nueva sesión</button>
      </div>
    </div>

    ${attendanceMode === 'history' ? renderAttendanceHistory(state) : `
      <div class="section-stack" style="gap:14px;">
        <div class="card" style="padding:14px 16px;display:grid;gap:10px;">
          ${quickSessions.length > 0 ? `
            <div class="pill-bar">
              ${quickSessions.map((s) => {
                const isActive = activeSession && s.id === activeSession.id;
                const shortDate = s.date === today ? 'Hoy' : s.dateLabel.replace(/^Hoy · /, '');
                const shortTime = String(s.time || '').split('–')[0].trim();
                return `
                  <button type="button" class="filter-pill ${isActive ? 'active' : ''}" data-pick-session="${esc(s.id)}">
                    ${esc(shortDate)}${shortTime ? ` · ${esc(shortTime)}` : ''}
                  </button>
                `;
              }).join('')}
            </div>
          ` : ''}
          <select class="select" id="att-session-select" aria-label="Elegir entrenamiento">
            ${orderedSessions.map((s) => {
              const isActive = activeSession && s.id === activeSession.id;
              const statusSuffix = s.status === 'Completada' ? ' (✓)' : s.status === 'Cancelada' ? ' (Cancelada)' : '';
              return `<option value="${esc(s.id)}" ${isActive ? 'selected' : ''}>${esc(s.dateLabel)} · ${esc(s.time)} — ${esc(s.title)}${statusSuffix}</option>`;
            }).join('')}
          </select>
        </div>

        <div class="card" id="rollcall-panel">
          ${activeSession ? `
            <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:14px;padding-bottom:16px;border-bottom:1px solid var(--border);margin-bottom:14px;">
              <div>
                <h2 style="margin:0;font-size:20px;font-weight:700;">${esc(activeSession.title)}</h2>
                <div style="font-size:13px;color:var(--ink-muted);margin-top:4px;">
                  ${esc(activeSession.dateLabel)} · ${esc(activeSession.time)}
                </div>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                ${activeSession.status !== 'Cancelada' ? `
                  <button class="btn btn-soft btn-sm" id="btn-mark-all-present">${icon('check', 14)} Todos presentes</button>
                  <button class="btn btn-light btn-sm" id="btn-clear-all">Limpiar</button>
                  <button class="btn btn-danger-soft btn-sm" id="btn-cancel-session">Cancelar sesión</button>
                ` : `
                  <button class="btn btn-soft btn-sm" id="btn-reactivate-session">Reactivar sesión</button>
                `}
                <button class="icon-btn" id="btn-delete-session" title="Eliminar sesión">${icon('trash', 15)}</button>
              </div>
            </div>

            <div style="font-size:12.5px;color:var(--ink-muted);margin-bottom:14px;display:flex;flex-wrap:wrap;align-items:center;gap:10px;" class="tabular">
              <span>${counts.present} presentes · ${counts.late} retardos · ${counts.absent} ausentes · ${counts.unmarked} sin marcar</span>
              ${rsvpCounts.going > 0 || rsvpCounts.notGoing > 0 ? `
                <span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  ${rsvpCounts.going > 0 ? `<span class="badge badge-success" style="font-size:11.5px;padding:2px 8px;">${icon('check', 11)} ${rsvpCounts.going} ${rsvpCounts.going === 1 ? 'confirmó' : 'confirmaron'}</span>` : ''}
                  ${rsvpCounts.notGoing > 0 ? `<span class="badge badge-danger" style="font-size:11.5px;padding:2px 8px;">${rsvpCounts.notGoing} ${rsvpCounts.notGoing === 1 ? 'avisó falta' : 'avisaron falta'}</span>` : ''}
                </span>
              ` : ''}
            </div>

            ${activeSession.status === 'Cancelada' ? `
              <p style="margin:0;padding:12px 14px;border-radius:12px;background:var(--surface-subtle);border:1px solid var(--border);font-size:13.5px;color:var(--ink-secondary);">
                Esta sesión está cancelada. Pulsa <strong>Reactivar sesión</strong> si deseas pasar lista.
              </p>
            ` : `
            <div>
              ${sessionPlayers.length === 0 ? `
                <p style="color:var(--ink-muted);">No hay alumnos registrados en la categoría ${esc(activeSession.category)}.</p>
              ` : sessionPlayers.map((p) => {
                const current = draft[p.id] || '';
                const rsvp = activeSession.rsvps?.[p.id];
                const rsvpNote = activeSession.rsvpNotes?.[p.id];
                return `
                  <div class="rollcall-row">
                    <div style="display:flex;align-items:center;gap:12px;">
                      <span class="avatar">${esc(p.initials)}</span>
                      <div>
                        <strong style="font-size:15px;display:block;">${esc(formatDisplayName(p.name))}</strong>
                        ${rsvp === 'going' ? `
                          <div style="margin-top:4px;">
                            <span class="badge badge-success" style="font-size:11.5px;padding:2px 8px;display:inline-flex;align-items:center;gap:4px;">
                              ${icon('check', 11)} Confirmó asistencia
                            </span>
                          </div>
                        ` : (rsvp === 'not_going' || rsvp === 'excuse_request' || rsvpNote ? `
                          <div style="margin-top:4px;">
                            <span class="badge ${rsvp === 'not_going' ? 'badge-danger' : 'badge-warning'}" style="font-size:11.5px;padding:2px 8px;">
                              ${rsvp === 'not_going' ? 'Avisó falta' : rsvp === 'excuse_request' ? 'Justificante' : 'Aviso'}${rsvpNote ? ` · ${esc(rsvpNote)}` : ''}
                            </span>
                          </div>
                        ` : '')}
                      </div>
                    </div>

                    <div class="status-toggle-group">
                      <button type="button" class="status-toggle ${current === 'present' ? 'active-present' : ''}" data-mark-player="${esc(p.id)}" data-mark-status="present">Presente</button>
                      <button type="button" class="status-toggle ${current === 'late' ? 'active-late' : ''}" data-mark-player="${esc(p.id)}" data-mark-status="late">Retardo</button>
                      <button type="button" class="status-toggle ${current === 'absent' ? 'active-absent' : ''}" data-mark-player="${esc(p.id)}" data-mark-status="absent">Ausente</button>
                      <button type="button" class="status-toggle ${current === 'excused' ? 'active-excused' : ''}" data-mark-player="${esc(p.id)}" data-mark-status="excused">Justif.</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>

            <div style="margin-top:22px;padding-top:18px;border-top:1px solid var(--border);display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:14px;">
              <button class="btn btn-primary" id="btn-save-rollcall">
                ${icon('checkSquare', 15)} Guardar pase de lista
              </button>
            </div>
            `}
          ` : `<p>No hay sesiones programadas.</p>`}
        </div>
      </div>
    `}
  `;

  container.querySelectorAll('[data-att-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      attendanceMode = btn.getAttribute('data-att-mode');
      renderAttendance(container);
    });
  });

  container.querySelectorAll('[data-pick-session]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSelectedSessionId(btn.getAttribute('data-pick-session'));
    });
  });

  container.querySelector('#att-session-select')?.addEventListener('change', (e) => {
    if (e.target.value) setSelectedSessionId(e.target.value);
  });

  container.querySelectorAll('[data-mark-player]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.getAttribute('data-mark-player');
      const nextSt = btn.getAttribute('data-mark-status');
      const curSt = getDraftRollCall(activeSession.id)[pid] || '';
      setDraftRollCallStatus(activeSession.id, pid, curSt === nextSt ? '' : nextSt);
    });
  });

  container.querySelector('#btn-mark-all-present')?.addEventListener('click', () => {
    bulkDraftRollCall(
      activeSession.id,
      sessionPlayers.map((p) => p.id),
      'present'
    );
  });
  container.querySelector('#btn-clear-all')?.addEventListener('click', () => {
    bulkDraftRollCall(
      activeSession.id,
      sessionPlayers.map((p) => p.id),
      ''
    );
  });

  container.querySelector('#btn-cancel-session')?.addEventListener('click', (e) => {
    withLoading(e.currentTarget, () => updateSessionStatus(activeSession.id, 'Cancelada'));
  });
  container.querySelector('#btn-reactivate-session')?.addEventListener('click', (e) => {
    withLoading(e.currentTarget, () => updateSessionStatus(activeSession.id, 'Pendiente de lista'));
  });
  container.querySelector('#btn-delete-session')?.addEventListener('click', (e) => {
    withLoading(e.currentTarget, () => deleteSession(activeSession.id));
  });

  const saveBtn = container.querySelector('#btn-save-rollcall');
  saveBtn?.addEventListener('click', () => {
    withLoading(saveBtn, () => saveRollCall(activeSession.id, false));
  });

  container.querySelector('#btn-new-session')?.addEventListener('click', () => openNewSessionModal());
}

function renderAttendanceHistory(state) {
  const sorted = state.players.filter((p) => p.activeStatus !== 'Baja').sort((a, b) => a.attendanceRate - b.attendanceRate);
  return `
    <div class="card">
      <div style="margin-bottom:16px;">
        <strong style="font-size:16px;">Asistencia acumulada por jugador</strong>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Jugador</th>
              <th>Categoría</th>
              <th>Plan</th>
              <th>Asistencia 30d</th>
              <th>Racha</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            ${sorted.map((p) => {
              const risk = p.attendanceRate < 75;
              return `
                <tr>
                  <td data-label="Jugador"><strong>${esc(p.name)}</strong></td>
                  <td data-label="Categoría"><span class="badge badge-purple">${esc(p.category)}</span></td>
                  <td data-label="Plan">${esc(p.plan)}</td>
                  <td data-label="Asistencia 30d">
                    <div style="display:flex;align-items:center;gap:10px;">
                      <div class="skill-bar-track" style="width:96px;"><div class="skill-bar-fill" style="width:${p.attendanceRate}%;"></div></div>
                      <strong class="tabular">${p.attendanceRate}%</strong>
                    </div>
                  </td>
                  <td data-label="Racha" class="tabular">${streakFlameHtml(p.streak, p.streak === 1 ? 'sesión' : 'sesiones')}</td>
                  <td data-label="Estado"><span class="badge ${risk ? 'badge-danger' : 'badge-success'}">${risk ? 'Seguimiento' : 'Regular'}</span></td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function openAbsenceExcuseModal(session, playerId, mode = 'not_going') {
  const isExcuse = mode === 'excuse_request';
  const presets = ['Enfermedad', 'Escuela / Examen', 'Viaje familiar', 'Lesión', 'Otro compromiso'];
  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">${isExcuse ? 'Justificar falta' : 'Avisar ausencia al coach'}</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <form id="absence-excuse-form" style="display:grid;gap:14px;">
        <div style="padding:10px 14px;border-radius:12px;background:var(--surface-soft);border:1px solid var(--border);font-size:13.5px;">
          <strong style="display:block;color:var(--ink);">${esc(session.title)}</strong>
          <span style="color:var(--ink-muted);">${esc(session.dateLabel)} · ${esc(session.time)}</span>
        </div>
        <div>
          <label class="field-label">Motivo rápido</label>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${presets.map((p) => `<button type="button" class="filter-pill" data-excuse-preset="${esc(p)}">${esc(p)}</button>`).join('')}
          </div>
        </div>
        <div>
          <label class="field-label" for="excuse-note-input">Detalle para el coach</label>
          <textarea class="input" id="excuse-note-input" rows="3" maxlength="240" placeholder="Ej. Tiene gripa / examen escolar..." required style="min-height:80px;resize:vertical;"></textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
          <button type="submit" class="btn btn-primary">${isExcuse ? 'Enviar justificante' : 'Enviar aviso'}</button>
        </div>
      </form>
    `,
    (root, close) => {
      const inp = root.querySelector('#excuse-note-input');
      root.querySelectorAll('[data-excuse-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          root.querySelectorAll('[data-excuse-preset]').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          inp.value = btn.getAttribute('data-excuse-preset');
          inp.focus();
        });
      });
      root.querySelector('#absence-excuse-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const note = inp.value.trim();
        if (!note) return;
        const submitBtn = root.querySelector('button[type="submit"]');
        await withLoading(submitBtn, async () => {
          await setPlayerRsvp(session.id, playerId, mode, note);
          close();
        });
      });
    }
  );
}

function shiftMonthIso(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthTitle(ym) {
  const [y, m] = ym.split('-').map(Number);
  const months = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
  return `${months[(m - 1) % 12] || ''} ${y}`;
}

function renderMemberAttendance(container, state) {
  const isParent = state.user.role === 'parent';
  const linkedChildren = isParent ? getLinkedChildren() : [];
  const targetId = isParent ? getSelectedParentChildId() : state.user.playerId;
  const targetPlayer =
    (isParent ? linkedChildren.find((c) => c.id === targetId) || linkedChildren[0] : null) ||
    getPlayerById(targetId) ||
    state.players[0];

  if (!targetPlayer) {
    container.innerHTML = `
      <div class="card-spacious">
        <strong>Cuenta en revisión</strong>
        <p style="margin:6px 0 0;color:var(--ink-secondary);">Cuando tu maestro asigne tu categoría aparecerán aquí tus entrenamientos.</p>
      </div>
    `;
    return;
  }

  const realToday = todayIso();
  if (!memberAttMonthCursor) memberAttMonthCursor = realToday.slice(0, 7);

  const sessions = sortSessionsChronologically(
    state.sessions.filter((s) => sessionMatchesCategory(s.category, targetPlayer.category)),
    realToday
  );
  const nextSession = sessions.find((s) => s.status !== 'Completada' && s.status !== 'Cancelada');
  const past = sessions.filter((s) => s.status === 'Completada');

  let presentCount = 0;
  let lateCount = 0;
  let absentCount = 0;
  let excusedCount = 0;
  sessions.forEach((s) => {
    const r = s.records?.[targetPlayer.id];
    if (r === 'present') presentCount += 1;
    else if (r === 'late') lateCount += 1;
    else if (r === 'absent') absentCount += 1;
    else if (r === 'excused') excusedCount += 1;
  });

  const recLabels = {
    present: ['Asistió', 'badge-success'],
    late: ['Retardo', 'badge-warning'],
    absent: ['Falta', 'badge-danger'],
    excused: ['Justificada', 'badge-info'],
  };

  const monthSessionsByDate = new Map();
  sessions.forEach((s) => {
    if (!s.date || !s.date.startsWith(memberAttMonthCursor)) return;
    if (!monthSessionsByDate.has(s.date)) monthSessionsByDate.set(s.date, []);
    monthSessionsByDate.get(s.date).push(s);
  });

  const [cy, cm] = memberAttMonthCursor.split('-').map(Number);
  const firstDow = (new Date(cy, cm - 1, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(cy, cm, 0).getDate();
  const dayCells = [];
  for (let i = 0; i < firstDow; i += 1) dayCells.push('');
  for (let d = 1; d <= daysInMonth; d += 1) {
    dayCells.push(`${memberAttMonthCursor}-${String(d).padStart(2, '0')}`);
  }

  const dayVisualFor = (iso) => {
    const list = monthSessionsByDate.get(iso) || [];
    if (list.length === 0) return null;
    const s = list[0];
    const rec = s.records?.[targetPlayer.id];
    const rsvp = s.rsvps?.[targetPlayer.id];
    if (rec === 'present') return { cls: 'att-present', bg: '#dcfce7', color: '#15803d', border: '#86efac', label: 'Asistió' };
    if (rec === 'late') return { cls: 'att-late', bg: '#fef3c7', color: '#b45309', border: '#fcd34d', label: 'Retardo' };
    if (rec === 'absent') return { cls: 'att-absent', bg: '#fee2e2', color: '#b91c1c', border: '#fca5a5', label: rsvp === 'excuse_request' ? 'Justif.' : 'Falta' };
    if (rec === 'excused') return { cls: 'att-excused', bg: '#dbeafe', color: '#1d4ed8', border: '#93c5fd', label: 'Justificada' };
    if (rsvp === 'going') return { cls: 'att-going', bg: '#ede9fe', color: '#6d28d9', border: '#c4b5fd', label: 'Confirmada' };
    if (rsvp === 'not_going') return { cls: 'att-none', bg: '#f1f5f9', color: '#64748b', border: '#cbd5e1', label: 'Aviso' };
    if (s.status === 'Cancelada') return { cls: 'att-none', bg: '#f1f5f9', color: '#94a3b8', border: '#e2e8f0', label: 'Cancelada' };
    return { cls: 'att-training', bg: '#f5f3ff', color: '#7c3aed', border: '#ddd6fe', label: 'Práctica' };
  };

  const selectedDaySessions = memberAttSelectedDate ? (monthSessionsByDate.get(memberAttSelectedDate) || []) : [];
  const nextRsvp = nextSession?.rsvps?.[targetPlayer.id];
  const nextNote = nextSession?.rsvpNotes?.[targetPlayer.id];

  container.innerHTML = `
    <div class="section-stack">
      <div class="page-header" style="margin-bottom:0;">
        <div>
          <h1 class="page-title">${isParent ? `Asistencias de ${esc(formatDisplayName(targetPlayer.name.split(' ')[0]))}` : 'Mis Prácticas'}</h1>
        </div>
        ${linkedChildren.length > 1 ? `
          <div class="pill-bar">
            ${linkedChildren.map((c) => `
              <button class="filter-pill ${c.id === targetPlayer.id ? 'active' : ''}" data-select-child="${esc(c.id)}">
                ${esc(formatDisplayName(c.name))} (${esc(c.category)})
              </button>
            `).join('')}
          </div>
        ` : ''}
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
        <div class="card" style="padding:20px 18px;display:flex;flex-direction:column;justify-content:center;">
          <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--ink-muted);display:block;margin-bottom:6px;">Asistencia</span>
          <strong class="tabular" style="font-size:clamp(34px,8vw,44px);font-weight:900;color:var(--brand);display:block;line-height:1;">${targetPlayer.attendanceRate}%</strong>
        </div>
        <div class="card" style="padding:20px 18px;display:flex;flex-direction:column;justify-content:center;">
          <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--ink-muted);display:block;margin-bottom:6px;">Racha</span>
          <div style="display:flex;align-items:center;gap:8px;">
            <svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true" style="flex-shrink:0;filter:${targetPlayer.streak > 0 ? 'drop-shadow(0 2px 8px rgba(249,115,22,0.55))' : 'none'};">
              <path fill="${targetPlayer.streak > 0 ? '#f97316' : '#64748b'}" d="M12.7 2.2c.3 2.3-.7 3.8-2 5.2-1.4 1.5-2.7 2.8-2.7 5 0 1.1.4 2.1 1.1 2.9-.3-.9-.2-1.9.4-2.8.5-.8 1.2-1.5 1.4-2.5 1.7 1.3 3.1 3.3 3.1 5.7 0 2.5-1.7 4.4-4 4.8 3.6.5 7-2 7-6.1 0-3.5-2.2-6.4-4.3-8.7-.5-.6-.9-1.9 0-3.5z"/>
              ${targetPlayer.streak > 0 ? '<path fill="#fde047" d="M12.2 13.2c-.8.9-1.3 1.7-1.3 2.8 0 1.4 1 2.4 2.3 2.4 1.4 0 2.3-1.1 2.3-2.5 0-1.7-1.1-3-2.3-4-.2.5-.5.9-1 1.3z"/>' : ''}
            </svg>
            <strong class="tabular" style="font-size:clamp(34px,8vw,44px);font-weight:900;color:${targetPlayer.streak > 0 ? '#fb923c' : 'var(--ink-muted)'};line-height:1;">${targetPlayer.streak}</strong>
          </div>
          <span style="font-size:12px;color:var(--ink-muted);margin-top:4px;">${targetPlayer.streak === 1 ? 'práctica seguida' : 'seguidas'}</span>
        </div>
      </div>

      ${nextSession ? `
        <div class="card" style="padding:18px 20px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px;">
          <div>
            <span style="font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--brand);display:block;margin-bottom:4px;">Siguiente entrenamiento</span>
            <strong style="font-size:16.5px;display:block;margin-bottom:3px;color:var(--ink);">${esc(nextSession.title)}</strong>
            <span style="font-size:13px;color:var(--ink-muted);">${esc(nextSession.dateLabel)} · ${esc(nextSession.time)}</span>
            ${nextRsvp === 'not_going' && nextNote ? `<div style="margin-top:6px;font-size:12.5px;color:var(--danger-solid);font-weight:600;">Aviso: ${esc(nextNote)}</div>` : ''}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm ${nextRsvp === 'going' ? 'btn-success' : 'btn-primary'}" data-rsvp-going="${esc(nextSession.id)}">
              ${icon('check', 14)} ${nextRsvp === 'going' ? 'Confirmado' : 'Voy a asistir'}
            </button>
            <button class="btn btn-sm ${nextRsvp === 'not_going' ? 'btn-danger-soft' : 'btn-light'}" data-rsvp-excuse="${esc(nextSession.id)}" data-excuse-mode="not_going">
              Avisar falta
            </button>
          </div>
        </div>
      ` : ''}

      <section class="card-spacious calendar-card-graphic">
        <div class="calendar-head" style="margin-bottom:16px;">
          <div>
            <h2 style="margin:0 0 2px;font-size:20px;font-weight:800;line-height:1.1;color:var(--ink);">Control de Asistencias</h2>
            <span style="font-size:12.5px;color:var(--ink-muted);">Toca un día para ver o justificar</span>
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-light btn-sm" data-att-month="prev">‹</button>
            <button type="button" class="btn btn-light btn-sm" data-att-month="today">Hoy</button>
            <button type="button" class="btn btn-light btn-sm" data-att-month="next">›</button>
          </div>
        </div>

        <div class="calendar-weekdays" style="margin-bottom:8px;">
          <span>LUN</span><span>MAR</span><span>MIÉ</span><span>JUE</span><span>VIE</span><span>SÁB</span><span>DOM</span>
        </div>
        <div class="calendar-grid" style="gap:8px;">
          ${dayCells.map((iso) => {
            if (!iso) return `<div></div>`;
            const dayNum = Number(iso.slice(8, 10));
            const vis = dayVisualFor(iso);
            const isToday = iso === realToday;
            const isSelected = iso === memberAttSelectedDate;
            return `
              <button type="button" class="att-cal-day ${vis ? vis.cls : ''}" data-att-day="${esc(iso)}"
                style="min-height:56px;border-radius:14px;padding:6px 4px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;cursor:${vis ? 'pointer' : 'default'};border:${isSelected ? '2px solid var(--brand)' : isToday ? '2px solid #7c3aed' : `1px solid ${vis ? vis.border : 'var(--border)'}`};background:${vis ? vis.bg : 'var(--surface-subtle)'};">
                <span class="tabular" style="font-size:14px;font-weight:${isToday || vis ? '800' : '600'};color:${vis ? vis.color : 'var(--ink)'};">${dayNum}</span>
                ${vis ? `<span style="width:7px;height:7px;border-radius:999px;background:${vis.color};display:block;" title="${esc(vis.label)}"></span>` : ''}
              </button>
            `;
          }).join('')}
        </div>
        <div style="display:flex;justify-content:flex-end;margin-top:12px;">
          <span style="font-size:13px;font-weight:700;color:var(--brand);">${esc(formatMonthTitle(memberAttMonthCursor))}</span>
        </div>

        <div class="calendar-legend" style="margin-top:18px;padding-top:16px;border-top:1px solid var(--border);font-size:12.5px;color:var(--ink-muted);">
          <span><strong style="color:#15803d;">●</strong> Asistió</span>
          <span><strong style="color:#b45309;">●</strong> Retardo</span>
          <span><strong style="color:#b91c1c;">●</strong> Falta</span>
          <span><strong style="color:#1d4ed8;">●</strong> Justificada</span>
          <span><strong style="color:#6d28d9;">●</strong> Práctica</span>
        </div>
      </section>

      <section class="section-block">
        <div>
          <div class="section-eyebrow">Historial de pases de lista</div>
          <h2 class="section-title">Sesiones anteriores</h2>
        </div>

        ${past.length === 0 ? `
          <div class="card">Aún no hay sesiones completadas registradas en tu categoría.</div>
        ` : `
          <div style="display:grid;gap:12px;">
            ${past.map((s) => {
              const rec = s.records?.[targetPlayer.id];
              const rsvp = s.rsvps?.[targetPlayer.id];
              const note = s.rsvpNotes?.[targetPlayer.id];
              const badge = recLabels[rec] || ['Sin registro', 'badge-muted'];
              return `
                <div class="card" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
                  <div>
                    <strong style="font-size:15.5px;display:block;margin-bottom:2px;">${esc(s.title)}</strong>
                    <span style="font-size:13.5px;color:var(--ink-muted);">${esc(s.dateLabel)} · ${esc(s.venue)}</span>
                    ${note ? `<div style="font-size:12.5px;color:var(--brand);font-weight:600;margin-top:3px;">Justificante: ${esc(note)}</div>` : ''}
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                    <span class="badge ${badge[1]}">${badge[0]}</span>
                    ${rsvp === 'excuse_request' ? `<span class="badge badge-info">Justificante enviado</span>` : ''}
                    ${rec === 'absent' && rsvp !== 'excuse_request' ? `
                      <button type="button" class="btn btn-soft btn-sm" data-rsvp-excuse="${esc(s.id)}" data-excuse-mode="excuse_request">
                        Justificar falta
                      </button>
                    ` : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `}
      </section>
    </div>
  `;

  container.querySelectorAll('[data-select-child]').forEach((btn) => {
    btn.addEventListener('click', () => setSelectedParentChildId(btn.getAttribute('data-select-child')));
  });

  container.querySelectorAll('[data-att-month]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.getAttribute('data-att-month');
      if (act === 'today') memberAttMonthCursor = realToday.slice(0, 7);
      else if (act === 'prev') memberAttMonthCursor = shiftMonthIso(memberAttMonthCursor, -1);
      else if (act === 'next') memberAttMonthCursor = shiftMonthIso(memberAttMonthCursor, 1);
      memberAttSelectedDate = '';
      renderMemberAttendance(container, getState());
    });
  });

  const openAttendanceDayCloud = (iso) => {
    const list = monthSessionsByDate.get(iso) || [];
    if (list.length === 0) return;
    openModal(
      `
        <div class="modal-header" style="align-items:flex-start;">
          <div>
            <div class="section-eyebrow" style="margin-bottom:2px;">Detalle del día</div>
            <strong style="font-size:18px;display:block;color:var(--ink);">${esc(list[0].dateLabel || iso)}</strong>
          </div>
          <button type="button" class="icon-btn" data-close-modal aria-label="Cerrar">${icon('close', 15)}</button>
        </div>
        <div style="display:grid;gap:12px;">
          ${list.map((s) => {
            const rec = s.records?.[targetPlayer.id];
            const badge = recLabels[rec];
            const rsvp = s.rsvps?.[targetPlayer.id];
            const note = s.rsvpNotes?.[targetPlayer.id];
            return `
              <div style="padding:14px;border-radius:14px;background:var(--surface-soft);border:1px solid var(--border);display:grid;gap:10px;">
                <div>
                  <strong style="font-size:15px;display:block;">${esc(s.title)}</strong>
                  <span style="font-size:13px;color:var(--ink-muted);">${esc(s.time)} · ${esc(s.venue)} · ${esc(s.coach)}</span>
                  ${note ? `<div style="font-size:12.5px;color:var(--brand);font-weight:600;margin-top:4px;">Motivo: ${esc(note)}</div>` : ''}
                </div>
                <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                  ${badge ? `<span class="badge ${badge[1]}">${badge[0]}</span>` : ''}
                  ${rsvp === 'excuse_request' ? `<span class="badge badge-info">Justificante enviado</span>` : ''}
                  ${s.status !== 'Completada' && s.status !== 'Cancelada' ? `
                    <button type="button" class="btn btn-sm ${rsvp === 'going' ? 'btn-success' : 'btn-primary'}" data-cloud-going="${esc(s.id)}">${rsvp === 'going' ? 'Confirmado' : 'Voy a asistir'}</button>
                    <button type="button" class="btn btn-sm btn-light" data-cloud-excuse="${esc(s.id)}" data-excuse-mode="not_going">Avisar falta</button>
                  ` : ''}
                  ${rec === 'absent' && rsvp !== 'excuse_request' ? `
                    <button type="button" class="btn btn-sm btn-soft" data-cloud-excuse="${esc(s.id)}" data-excuse-mode="excuse_request">Justificar falta</button>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `,
      (root, close) => {
        root.querySelectorAll('[data-cloud-going]').forEach((btn) => {
          btn.addEventListener('click', () => {
            withLoading(btn, async () => {
              await setPlayerRsvp(btn.getAttribute('data-cloud-going'), targetPlayer.id, 'going', '');
              close();
            });
          });
        });
        root.querySelectorAll('[data-cloud-excuse]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const sid = btn.getAttribute('data-cloud-excuse');
            const mode = btn.getAttribute('data-excuse-mode') || 'not_going';
            const s = sessions.find((item) => item.id === sid);
            close();
            if (s) openAbsenceExcuseModal(s, targetPlayer.id, mode);
          });
        });
      }
    );
  };

  container.querySelectorAll('[data-att-day]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const iso = btn.getAttribute('data-att-day');
      if (!monthSessionsByDate.has(iso)) return;
      memberAttSelectedDate = iso;
      renderMemberAttendance(container, getState());
      openAttendanceDayCloud(iso);
    });
  });

  container.querySelectorAll('[data-rsvp-going]').forEach((btn) => {
    btn.addEventListener('click', () => {
      withLoading(btn, () =>
        setPlayerRsvp(btn.getAttribute('data-rsvp-going'), targetPlayer.id, 'going', '')
      );
    });
  });

  container.querySelectorAll('[data-rsvp-excuse]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sid = btn.getAttribute('data-rsvp-excuse');
      const mode = btn.getAttribute('data-excuse-mode') || 'not_going';
      const s = sessions.find((item) => item.id === sid);
      if (s) openAbsenceExcuseModal(s, targetPlayer.id, mode);
    });
  });
}

function openNewSessionModal() {
  const club = getClubSettings();
  const venues = club.venues?.length ? club.venues : ['Cancha Deportivo Sedena Huizachal', 'Gimnasio Norte'];

  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Programar entrenamiento</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <form id="new-session-form" style="display:grid;gap:14px;">
        <div>
          <label class="field-label">Título</label>
          <input class="input" id="ns-title" maxlength="120" placeholder="Ej. Tiro en movimiento y Pick & Roll" required />
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label">Categoría o grupo</label>
            <select class="select" id="ns-cat">
              <option value="U10, U12">Mini Femenil y Varonil (&lt;13 · U10, U12)</option>
              <option value="U14, U16, U18">Varonil Exclusivo (14 a +18 · U14, U16, U18)</option>
              ${CATEGORIES.map((c) => `<option value="${c}">${c}</option>`).join('')}
              <option value="Todas">Todas</option>
            </select>
          </div>
          <div>
            <label class="field-label">Fecha</label>
            <input class="input" type="date" id="ns-date" value="${todayIso()}" required />
          </div>
        </div>
        <div class="form-grid">
          <div>
            <label class="field-label">Horario</label>
            <input class="input" id="ns-time" maxlength="40" value="17:30 – 19:00" required />
          </div>
          <div>
            <label class="field-label">Sede</label>
            <select class="select" id="ns-venue">
              ${venues.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:6px;">
          <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
          <button type="submit" class="btn btn-primary" id="ns-submit">Crear sesión</button>
        </div>
      </form>
    `,
    (root, close) => {
      root.querySelector('#new-session-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        withLoading(root.querySelector('#ns-submit'), async () => {
          const ok = await createSession({
            title: root.querySelector('#ns-title').value,
            category: root.querySelector('#ns-cat').value,
            date: root.querySelector('#ns-date').value,
            time: root.querySelector('#ns-time').value,
            venue: root.querySelector('#ns-venue').value,
          });
          if (ok) close();
        });
      });
    }
  );
}
