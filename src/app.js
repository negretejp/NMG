import { icon } from './icons.js?v=28';
import { buildPrivacyNoticeModalHtml } from './privacy-notice.js?v=43';
import {
  bootstrapAuth,
  changePassword,
  disablePushNotifications,
  enablePushNotifications,
  fetchPushHistory,
  getActiveTab,
  getClubSettings,
  getLastStateSyncAt,
  getLinkedChildren,
  getPushStatus,
  getSelectedParentChildId,
  getState,
  hasUnsavedRollCallDraft,
  initialsFor,
  isApprovedCoach,
  isAuthLoading,
  logout,
  refreshStateSilently,
  sendBroadcastPush,
  sendTestPushNotification,
  setTab,
  showToast,
  subscribe,
} from './store.js?v=39';
import { esc, logoTag, openModal, todayIso, withLoading } from './utils.js?v=27';
import { renderAttendance } from './views/attendance.js?v=42';
import { renderAuth, resetAuthMode } from './views/auth.js?v=41';
import { renderFeed } from './views/feed.js?v=41';
import { renderHome } from './views/home.js?v=47';
import { renderPayments } from './views/payments.js?v=39';
import { renderRegistrations } from './views/registrations.js?v=39';
import { openSelfEditProfileModal, renderRoster } from './views/roster.js?v=39';
import { renderSettings } from './views/settings.js?v=40';
import { renderTournaments } from './views/tournaments.js?v=39';

let deferredInstallPrompt = null;

function getCurrentTheme() {
  return localStorage.getItem('nmg_theme') === 'light' ? 'light' : 'dark';
}

function applyTheme(theme) {
  const clean = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', clean);
  localStorage.setItem('nmg_theme', clean);
}

applyTheme(getCurrentTheme());

function toggleTheme() {
  const next = getCurrentTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  renderApp();
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
});

export function openInstallAppModal() {
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  openModal(
    `
      <div class="modal-header">
        <div style="display:flex;align-items:center;gap:10px;">
          ${logoTag(38)}
          <strong style="font-size:18px;">Instalar NMG Academy</strong>
        </div>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>

      ${isStandalone ? `
        <div style="background:var(--success-bg);color:var(--success-text);padding:14px;border-radius:12px;font-size:14px;font-weight:600;">
          Ya estás utilizando NMG Academy como aplicación instalada.
        </div>
      ` : `
        <p style="margin:0 0 16px;font-size:14px;color:var(--ink-secondary);">
          Usa NMG Academy como una aplicación independiente en pantalla completa desde tu teléfono, sin barras del navegador:
        </p>

        ${deferredInstallPrompt ? `
          <button class="btn btn-primary" id="btn-trigger-pwa" style="width:100%;margin-bottom:16px;">
            ${icon('smartphone', 16)} Instalar ahora en este dispositivo
          </button>
        ` : ''}

        <div style="display:grid;gap:12px;font-size:13.5px;">
          <div style="border:1px solid var(--border);border-radius:12px;padding:14px;background:var(--surface-subtle);">
            <strong style="display:block;margin-bottom:4px;color:var(--ink);">En iPhone / iPad (Safari)</strong>
            <span style="color:var(--ink-secondary);">1. Toca el botón <strong>Compartir</strong> en la barra inferior de Safari.<br/>2. Selecciona <strong>"Agregar a pantalla de inicio"</strong>.</span>
          </div>
          <div style="border:1px solid var(--border);border-radius:12px;padding:14px;background:var(--surface-subtle);">
            <strong style="display:block;margin-bottom:4px;color:var(--ink);">En Android (Chrome)</strong>
            <span style="color:var(--ink-secondary);">1. Toca el menú de tres puntos arriba a la derecha.<br/>2. Elige <strong>"Instalar aplicación"</strong> o <strong>"Agregar a pantalla principal"</strong>.</span>
          </div>
        </div>
      `}

      <div style="display:flex;justify-content:flex-end;margin-top:16px;">
        <button type="button" class="btn btn-light" id="btn-install-understood" data-close-modal>Entendido</button>
      </div>
    `,
    (root, close) => {
      root.querySelector('#btn-install-understood')?.addEventListener('click', close);
      root.querySelector('#btn-trigger-pwa')?.addEventListener('click', async () => {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice.catch(() => {});
        deferredInstallPrompt = null;
        close();
      });
    }
  );
}

function openChangePasswordModal() {
  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Cambiar contraseña</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <form id="pw-form" style="display:grid;gap:14px;">
        <div>
          <label class="field-label" for="pw-cur">Contraseña actual</label>
          <input class="input" id="pw-cur" type="password" required />
        </div>
        <div>
          <label class="field-label" for="pw-new">Nueva contraseña (mín. 6 caracteres)</label>
          <input class="input" id="pw-new" type="password" minlength="6" required />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
          <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
          <button type="submit" class="btn btn-primary" id="pw-submit">Actualizar contraseña</button>
        </div>
      </form>
    `,
    (root, close) => {
      root.querySelector('#pw-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        withLoading(root.querySelector('#pw-submit'), async () => {
          const ok = await changePassword(
            root.querySelector('#pw-cur').value,
            root.querySelector('#pw-new').value
          );
          if (ok) close();
        });
      });
    }
  );
}

function renderPushHistoryListHtml(items = []) {
  if (!items || items.length === 0) {
    return `<div style="padding:14px;border-radius:12px;background:var(--surface-subtle);border:1px solid var(--border);font-size:13px;color:var(--ink-muted);text-align:center;">Aún no hay notificaciones enviadas.</div>`;
  }
  return `
    <div style="display:grid;gap:8px;max-height:220px;overflow-y:auto;">
      ${items.map((n) => `
        <div style="padding:11px 13px;border-radius:12px;background:var(--surface-subtle);border:1px solid var(--border);">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:3px;">
            <strong style="font-size:13.5px;color:var(--ink);">${esc(n.title)}</strong>
            <span style="font-size:11.5px;color:var(--ink-muted);white-space:nowrap;">${esc(n.timeLabel || '')}</span>
          </div>
          <p style="margin:0;font-size:13px;color:var(--ink-secondary);line-height:1.4;">${esc(n.body)}</p>
        </div>
      `).join('')}
    </div>
  `;
}

async function openPushNotifModal() {
  const [status, history] = await Promise.all([getPushStatus(), fetchPushHistory()]);
  const statusLabel = !status.supported
    ? 'No compatible en este navegador'
    : status.permission === 'denied'
      ? 'Bloqueadas en ajustes del navegador'
      : status.subscribed
        ? 'Activas en este dispositivo'
        : 'Desactivadas';
  const badgeCls = status.subscribed ? 'badge-success' : status.permission === 'denied' ? 'badge-danger' : 'badge-muted';

  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Notificaciones</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <div style="display:grid;gap:16px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;border-radius:12px;background:var(--surface-subtle);border:1px solid var(--border);">
          <span style="font-size:14px;font-weight:600;">Estado en este celular</span>
          <span class="badge ${badgeCls}">${statusLabel}</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;">
          ${status.subscribed ? `
            <button type="button" class="btn btn-light" id="push-disable-btn">Desactivar</button>
            <button type="button" class="btn btn-primary" id="push-test-btn">${icon('bell', 15)} Enviar prueba</button>
          ` : `
            <button type="button" class="btn btn-primary" style="width:100%;" id="push-enable-btn" ${!status.supported ? 'disabled' : ''}>
              ${icon('bell', 15)} Activar notificaciones
            </button>
          `}
        </div>
        ${!status.supported ? `
          <div style="padding:11px 13px;border-radius:12px;background:var(--brand-soft);border:1px solid var(--brand-border);font-size:12.5px;color:var(--ink-secondary);">
            <strong>iPhone:</strong> toca <em>Compartir → Agregar a pantalla de inicio</em> y ábrela desde ahí para activarlas.
          </div>
        ` : ''}
        <div style="border-top:1px solid var(--border);padding-top:14px;">
          <strong style="display:block;font-size:13.5px;color:var(--ink);margin-bottom:10px;">Notificaciones pasadas</strong>
          ${renderPushHistoryListHtml(history)}
        </div>
      </div>
    `,
    (root, close) => {
      root.querySelector('#push-enable-btn')?.addEventListener('click', async (e) => {
        await withLoading(e.currentTarget, async () => {
          const ok = await enablePushNotifications();
          if (ok) {
            close();
            openPushNotifModal();
          }
        });
      });
      root.querySelector('#push-test-btn')?.addEventListener('click', async (e) => {
        await withLoading(e.currentTarget, () => sendTestPushNotification());
      });
      root.querySelector('#push-disable-btn')?.addEventListener('click', async (e) => {
        await withLoading(e.currentTarget, async () => {
          await disablePushNotifications();
          close();
          openPushNotifModal();
        });
      });
    }
  );
}

async function openCoachNotifCenterModal(pendingRegs, pendingCharges) {
  const history = await fetchPushHistory();

  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Notificaciones</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <div style="display:grid;gap:16px;">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <button type="button" class="btn btn-light" style="justify-content:space-between;padding:10px 12px;" id="cn-go-regs">
            <span style="font-size:12.5px;">Solicitudes</span>
            <span class="badge ${pendingRegs > 0 ? 'badge-warning' : 'badge-muted'}">${pendingRegs}</span>
          </button>
          <button type="button" class="btn btn-light" style="justify-content:space-between;padding:10px 12px;" id="cn-go-pay">
            <span style="font-size:12.5px;">Cobros abiertos</span>
            <span class="badge ${pendingCharges > 0 ? 'badge-warning' : 'badge-muted'}">${pendingCharges}</span>
          </button>
        </div>

        <form id="cn-broadcast-form" style="display:grid;gap:10px;padding:14px;border-radius:14px;background:var(--surface-subtle);border:1px solid var(--border);">
          <strong style="font-size:14px;color:var(--ink);">Enviar notificación a todos</strong>
          <input class="input" id="cn-title" maxlength="100" placeholder="Título (ej. Cambio de horario)" required />
          <textarea class="textarea" id="cn-body" rows="2" maxlength="320" placeholder="Escribe el aviso para todos los celulares..." required style="min-height:68px;"></textarea>
          <button type="submit" class="btn btn-primary" id="cn-send-btn">${icon('send', 15)} Enviar a todos</button>
        </form>

        <div>
          <strong style="display:block;font-size:13.5px;color:var(--ink);margin-bottom:8px;">Notificaciones pasadas</strong>
          <div id="cn-history-box">${renderPushHistoryListHtml(history)}</div>
        </div>
      </div>
    `,
    (root, close) => {
      root.querySelector('#cn-go-regs')?.addEventListener('click', () => {
        close();
        setTab('registrations');
      });
      root.querySelector('#cn-go-pay')?.addEventListener('click', () => {
        close();
        setTab('payments');
      });
      root.querySelector('#cn-broadcast-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const titleEl = root.querySelector('#cn-title');
        const bodyEl = root.querySelector('#cn-body');
        withLoading(root.querySelector('#cn-send-btn'), async () => {
          const res = await sendBroadcastPush(titleEl.value, bodyEl.value);
          if (res?.ok) {
            titleEl.value = '';
            bodyEl.value = '';
            const box = root.querySelector('#cn-history-box');
            if (box) box.innerHTML = renderPushHistoryListHtml(res.history || []);
          }
        });
      });
    }
  );
}

function openPrivacyNoticeModal() {
  openModal(buildPrivacyNoticeModalHtml(getClubSettings()));
}

function openCoachMobileSheet(state) {
  const activeTab = getActiveTab();
  const pendingRegs = (state.registrations || []).filter((r) => r.status === 'pending' || r.resetRequested).length;

  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Menú de Maestros</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <div style="display:grid;gap:8px;">
        <button class="btn ${activeTab === 'roster' ? 'btn-soft' : 'btn-light'}" style="justify-content:space-between;" data-sheet-tab="roster">
          <span style="display:inline-flex;align-items:center;gap:10px;">${icon('users', 17)} Plantel y Nivel</span>
        </button>
        <button class="btn ${activeTab === 'registrations' ? 'btn-soft' : 'btn-light'}" style="justify-content:space-between;" data-sheet-tab="registrations">
          <span style="display:inline-flex;align-items:center;gap:10px;">${icon('userCheck', 17)} Solicitudes y Usuarios</span>
          ${pendingRegs > 0 ? `<span class="sidebar-count">${pendingRegs}</span>` : ''}
        </button>
        <button class="btn ${activeTab === 'tournaments' ? 'btn-soft' : 'btn-light'}" style="justify-content:space-between;" data-sheet-tab="tournaments">
          <span style="display:inline-flex;align-items:center;gap:10px;">${icon('trophy', 17)} Torneos y Juegos</span>
        </button>
        <button class="btn ${activeTab === 'settings' ? 'btn-soft' : 'btn-light'}" style="justify-content:space-between;" data-sheet-tab="settings">
          <span style="display:inline-flex;align-items:center;gap:10px;">${icon('settings', 17)} Configuración del Club</span>
        </button>
        <hr style="border:none;border-top:1px solid var(--border);margin:6px 0;" />
        <button class="btn btn-light" style="justify-content:flex-start;" id="sheet-theme-btn">
          ${icon(getCurrentTheme() === 'dark' ? 'sun' : 'moon', 17)} ${getCurrentTheme() === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
        </button>
        <button class="btn btn-light" style="justify-content:flex-start;" id="sheet-push-btn">
          ${icon('bell', 17)} Notificaciones Push
        </button>
        <button class="btn btn-light" style="justify-content:flex-start;" id="sheet-install-btn">
          ${icon('smartphone', 17)} Instalar App en celular
        </button>
        <button class="btn btn-light" style="justify-content:flex-start;" id="sheet-pw-btn">
          ${icon('key', 17)} Cambiar mi contraseña
        </button>
        <button class="btn btn-light" style="justify-content:flex-start;" id="sheet-privacy-btn">
          ${icon('shield', 17)} Aviso de Privacidad
        </button>
        <button class="btn btn-danger-soft" style="justify-content:flex-start;" id="sheet-logout-btn">
          ${icon('logout', 17)} Cerrar sesión
        </button>
      </div>
    `,
    (root, close) => {
      root.querySelectorAll('[data-sheet-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          setTab(btn.getAttribute('data-sheet-tab'));
          close();
        });
      });
      root.querySelector('#sheet-theme-btn')?.addEventListener('click', () => {
        close();
        toggleTheme();
      });
      root.querySelector('#sheet-push-btn')?.addEventListener('click', () => {
        close();
        openPushNotifModal();
      });
      root.querySelector('#sheet-install-btn')?.addEventListener('click', () => {
        close();
        openInstallAppModal();
      });
      root.querySelector('#sheet-pw-btn')?.addEventListener('click', () => {
        close();
        openChangePasswordModal();
      });
      root.querySelector('#sheet-privacy-btn')?.addEventListener('click', () => {
        close();
        openPrivacyNoticeModal();
      });
      root.querySelector('#sheet-logout-btn')?.addEventListener('click', () => {
        close();
        resetAuthMode();
        logout();
      });
    }
  );
}

function getMemberTabs(role) {
  if (role === 'parent') {
    return [
      { id: 'home', label: 'Inicio', icon: 'home' },
      { id: 'attendance', label: 'Asistencias', icon: 'calendar' },
      { id: 'tournaments', label: 'Juegos y Torneos', icon: 'trophy' },
      { id: 'payments', label: 'Pagos', icon: 'creditCard' },
      { id: 'feed', label: 'Muro', icon: 'feed' },
    ];
  }
  return [
    { id: 'home', label: 'Mi Inicio', icon: 'home' },
    { id: 'attendance', label: 'Prácticas', icon: 'calendar' },
    { id: 'tournaments', label: 'Juegos y Torneos', icon: 'trophy' },
    { id: 'payments', label: 'Pagos', icon: 'creditCard' },
    { id: 'feed', label: 'Muro', icon: 'feed' },
  ];
}

function renderApp() {
  const root = document.getElementById('app');
  if (!root) return;

  if (isAuthLoading()) {
    root.innerHTML = `<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;color:var(--ink-muted);font-weight:500;">Cargando NMG Academy...</div>`;
    return;
  }

  const state = getState();
  if (!state || !state.user) {
    renderAuth(root, openInstallAppModal);
    return;
  }

  if (state.user.status === 'rejected') {
    renderRestrictedStatusScreen(root, state.user, 'rejected');
    return;
  }

  if (state.user.status !== 'approved') {
    renderRestrictedStatusScreen(root, state.user, state.user.role === 'coach' ? 'pending_coach' : 'pending_member');
    return;
  }

  if (isApprovedCoach()) {
    renderCoachWorkspace(root, state);
  } else {
    renderMemberWorkspace(root, state);
  }
}

function renderRestrictedStatusScreen(root, user, reason) {
  const isPendingCoach = reason === 'pending_coach';
  const isPendingMember = reason === 'pending_member';
  const isPending = isPendingCoach || isPendingMember;
  root.innerHTML = `
    <div class="member-shell">
      <header class="member-header">
        <div class="member-header-inner">
          <div class="member-brand">
            ${logoTag(40)}
            <span style="font-family:var(--font-display);font-style:italic;font-weight:800;font-size:21px;">NMG ACADEMY</span>
          </div>
          <button class="btn btn-light btn-sm" id="btn-logout">${icon('logout', 14)} Salir</button>
        </div>
      </header>
      <main class="member-main">
        <div class="card-spacious" style="max-width:600px;margin:24px auto;">
          <span class="badge ${isPending ? 'badge-warning' : 'badge-danger'}" style="margin-bottom:12px;">
            ${isPendingCoach ? 'Validación de Staff pendiente' : isPendingMember ? 'Validación pendiente' : 'Acceso restringido'}
          </span>
          <h1 class="page-title" style="margin-bottom:10px;">
            ${isPending ? `Hola, ${esc(user.name)}` : 'Cuenta sin autorización activa'}
          </h1>
          <p style="font-size:15px;color:var(--ink-secondary);margin:0;">
            ${isPendingCoach
              ? 'Tu registro como Maestro / Staff fue guardado en la base de datos. Por seguridad, un director o entrenador titular debe aprobar tu acceso antes de habilitar el panel administrativo.'
              : isPendingMember
                ? 'Tu solicitud de registro fue recibida. Por seguridad y privacidad de los alumnos, el entrenador debe aprobar y vincular tu cuenta antes de mostrar información del club.'
                : 'Esta solicitud fue marcada como no autorizada. Contacta directamente a la administración de NMG Academy.'}
          </p>
        </div>
      </main>
    </div>
  `;
  root.querySelector('#btn-logout')?.addEventListener('click', () => {
    resetAuthMode();
    logout();
  });
}

function renderCoachWorkspace(root, state) {
  const user = state.user;
  const club = getClubSettings();
  const activeTab = getActiveTab();
  const pendingRegs = (state.registrations || []).filter((r) => r.status === 'pending' || r.resetRequested).length;
  const activePlayers = (state.players || []).filter((p) => p.activeStatus !== 'Baja');
  const today = todayIso();
  const pendingCharges = activePlayers.filter((pl) => {
    const latest = (state.payments || []).find(
      (p) => p.playerId === pl.id && p.status !== 'Condonado' && !String(p.concept || '').startsWith('Sesión ')
    );
    return !(latest?.status === 'Pagado' && latest?.dueDate > today);
  }).length;

  const groups = [
    {
      title: 'Operación diaria',
      items: [
        { id: 'home', label: 'Panel Principal', icon: 'home' },
        { id: 'attendance', label: 'Pase de lista', icon: 'checkSquare' },
        { id: 'feed', label: 'Muro del Club', icon: 'feed' },
      ],
    },
    {
      title: 'Administración',
      items: [
        { id: 'payments', label: 'Agenda de Pagos', icon: 'phone' },
        { id: 'roster', label: 'Plantel y Nivel', icon: 'users' },
        { id: 'registrations', label: 'Solicitudes', icon: 'userCheck', badge: pendingRegs },
        { id: 'settings', label: 'Configuración', icon: 'settings' },
      ],
    },
    {
      title: 'Competición',
      items: [
        { id: 'tournaments', label: 'Torneos y Juegos', icon: 'trophy' },
      ],
    },
  ];

  const allItems = groups.flatMap((g) => g.items);
  const currentMeta = allItems.find((i) => i.id === activeTab) || allItems[0];
  const isSecondaryMobileTab = ['roster', 'registrations', 'tournaments', 'settings'].includes(activeTab);

  const mobilePrimary = [
    { id: 'home', label: 'Inicio', icon: 'home' },
    { id: 'attendance', label: 'Lista', icon: 'checkSquare' },
    { id: 'payments', label: 'Pagos', icon: 'creditCard' },
    { id: 'feed', label: 'Muro', icon: 'feed' },
  ];

  root.innerHTML = `
    <div class="coach-shell">
      <aside class="coach-sidebar">
        <div>
          <div class="coach-sidebar-brand">
            ${logoTag(42)}
            <div>
              <div class="coach-brand-title">${esc(club.clubName.toUpperCase())}</div>
              <span class="coach-brand-badge">Panel Maestros</span>
            </div>
          </div>

          <nav aria-label="Navegación de maestros">
            ${groups.map((grp) => `
              <div class="coach-nav-group-label">${esc(grp.title)}</div>
              <div class="coach-nav">
                ${grp.items.map((t) => `
                  <button class="coach-nav-item ${activeTab === t.id ? 'active' : ''}" data-nav-tab="${t.id}">
                    <span class="coach-nav-item-left">
                      ${icon(t.icon, 17)}
                      <span>${t.label}</span>
                    </span>
                    ${t.badge ? `<span class="sidebar-count">${t.badge}</span>` : ''}
                  </button>
                `).join('')}
              </div>
            `).join('')}
          </nav>
        </div>

        <div class="coach-sidebar-footer">
          <div class="coach-user-row">
            <span class="avatar avatar-sm">${esc(initialsFor(user.name))}</span>
            <div style="min-width:0;flex:1;">
              <strong style="display:block;font-size:13px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(user.name)}</strong>
              <span style="display:block;font-size:11.5px;color:var(--coach-sidebar-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(user.email)}</span>
            </div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:6px;">
            <button class="btn btn-dark-ghost btn-sm" id="btn-push-notif" title="Notificaciones Push">
              ${icon('bell', 14)} Avisos
            </button>
            <button class="btn btn-dark-ghost btn-sm" id="btn-theme-toggle" title="Cambiar tema">
              ${icon(getCurrentTheme() === 'dark' ? 'sun' : 'moon', 14)} ${getCurrentTheme() === 'dark' ? 'Claro' : 'Oscuro'}
            </button>
            <button class="btn btn-dark-ghost btn-sm" id="btn-install-app" title="Instalar App">
              ${icon('smartphone', 14)} App
            </button>
            <button class="btn btn-dark-ghost btn-sm" id="btn-change-pw" title="Cambiar contraseña">
              ${icon('key', 14)} Clave
            </button>
          </div>
          <button class="btn btn-dark-ghost btn-sm" style="width:100%;margin-bottom:6px;" id="btn-privacy-notice">
            ${icon('shield', 14)} Aviso de Privacidad
          </button>
          <button class="btn btn-dark-ghost btn-sm" style="width:100%;" id="btn-logout">
            ${icon('logout', 14)} Cerrar sesión
          </button>
        </div>
      </aside>

      <div class="coach-content">
        <header class="coach-topbar">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
            <span class="topbar-mobile-brand" style="flex-shrink:0;">
              ${logoTag(30)}
              <strong style="font-family:var(--font-display);font-style:italic;font-size:17px;">NMG STAFF</strong>
            </span>
            <span style="font-size:15px;font-weight:700;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(currentMeta.label)}</span>
          </div>

          <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
            <button class="btn btn-light btn-sm" id="btn-theme-toggle-top" title="${getCurrentTheme() === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}" style="gap:6px;padding:6px 10px;">
              ${icon(getCurrentTheme() === 'dark' ? 'sun' : 'moon', 15)}
              <span class="hide-on-mobile">${getCurrentTheme() === 'dark' ? 'Claro' : 'Oscuro'}</span>
            </button>
            <button class="icon-btn" id="notif-btn" title="Resumen de alertas">
              ${icon('bell', 17)}
              ${(pendingCharges + pendingRegs) > 0 ? `<span class="notif-dot">${pendingCharges + pendingRegs}</span>` : ''}
            </button>
          </div>
        </header>

        <main class="coach-main view-fade" id="main-view"></main>
      </div>

      <nav class="mobile-nav" aria-label="Menú móvil maestros">
        ${mobilePrimary.map((t) => `
          <button class="mobile-nav-btn ${activeTab === t.id ? 'active' : ''}" data-nav-tab="${t.id}">
            ${icon(t.icon, 18)}
            <span>${t.label}</span>
          </button>
        `).join('')}
        <button class="mobile-nav-btn ${isSecondaryMobileTab ? 'active' : ''}" id="coach-more-btn">
          ${icon('menu', 18)}
          <span>Más</span>
          ${pendingRegs > 0 ? `<span class="notif-dot" style="top:2px;right:12px;">${pendingRegs}</span>` : ''}
        </button>
      </nav>
    </div>
  `;

  bindCommonShellEvents(root, () => {
    openCoachNotifCenterModal(pendingRegs, pendingCharges);
  });
  root.querySelector('#coach-more-btn')?.addEventListener('click', () => openCoachMobileSheet(state));
  mountView(root.querySelector('#main-view'), activeTab);
}

function renderMemberWorkspace(root, state) {
  const user = state.user;
  const tabs = getMemberTabs(user.role);
  let activeTab = getActiveTab();
  if (!tabs.some((t) => t.id === activeTab)) {
    activeTab = 'home';
  }
  const roleBadge = user.role === 'parent' ? 'Portal Familias' : 'Portal Alumno';

  root.innerHTML = `
    <div class="member-shell">
      <header class="member-header">
        <div class="member-header-inner">
          <div class="member-brand" style="min-width:0;">
            ${logoTag(36)}
            <div style="display:flex;align-items:center;gap:8px;white-space:nowrap;min-width:0;">
              <span class="member-brand-title" style="font-family:var(--font-display);font-style:italic;font-weight:800;font-size:19px;line-height:1;">NMG ACADEMY</span>
              <span class="member-role-pill">${roleBadge}</span>
            </div>
          </div>

          <nav class="member-nav" aria-label="Navegación principal">
            ${tabs.map((t) => `
              <button class="member-nav-btn ${activeTab === t.id ? 'active' : ''}" data-nav-tab="${t.id}">
                ${icon(t.icon, 16)}
                <span>${t.label}</span>
              </button>
            `).join('')}
          </nav>

          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            ${user.status === 'pending' ? `<span class="badge badge-warning">En revisión</span>` : ''}
            <button class="icon-btn header-clean-btn" id="btn-push-notif" title="Notificaciones">
              ${icon('bell', 18)}
            </button>
            <button class="btn btn-light btn-sm header-account-btn" id="btn-member-menu" title="Cuenta y ajustes" aria-label="Cuenta y ajustes">
              <span class="avatar avatar-sm" style="width:26px;height:26px;font-size:11px;">${esc(user.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase())}</span>
              <span class="hide-on-mobile">${esc(user.name.split(' ')[0])}</span>
              ${icon('menu', 14)}
            </button>
          </div>
        </div>
      </header>

      <main class="member-main view-fade" id="main-view"></main>

      <nav class="mobile-nav" aria-label="Navegación móvil">
        ${tabs.map((t) => `
          <button class="mobile-nav-btn ${activeTab === t.id ? 'active' : ''}" data-nav-tab="${t.id}">
            ${icon(t.icon, 18)}
            <span>${t.id === 'tournaments' ? 'Torneos' : t.label}</span>
          </button>
        `).join('')}
      </nav>
    </div>
  `;

  bindCommonShellEvents(root, null);
  mountView(root.querySelector('#main-view'), activeTab);
}

function bindCommonShellEvents(root, onNotif) {
  root.querySelectorAll('[data-nav-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.getAttribute('data-nav-tab')));
  });

  const doLogout = () => {
    resetAuthMode();
    logout();
  };

  root.querySelector('#btn-logout')?.addEventListener('click', doLogout);
  root.querySelector('#btn-theme-toggle')?.addEventListener('click', toggleTheme);
  root.querySelector('#btn-theme-toggle-top')?.addEventListener('click', toggleTheme);
  root.querySelector('#btn-push-notif')?.addEventListener('click', openPushNotifModal);
  root.querySelector('#btn-install-app')?.addEventListener('click', openInstallAppModal);
  root.querySelector('#btn-change-pw')?.addEventListener('click', openChangePasswordModal);
  root.querySelector('#btn-privacy-notice')?.addEventListener('click', openPrivacyNoticeModal);
  root.querySelector('#btn-member-menu')?.addEventListener('click', () => {
    const st = getState();
    const u = st.user;
    const isDark = getCurrentTheme() === 'dark';
    const linked = u?.role === 'parent' ? getLinkedChildren() : (st.players || []).filter((p) => (p.activeStatus || 'Activo') !== 'Baja');
    const selectedChildId = u?.role === 'parent' ? getSelectedParentChildId() : null;
    const targetFichaPlayer = linked.find((p) => p.id === selectedChildId) || linked[0] || null;
    openModal(
      `
        <div class="modal-header">
          <div>
            <strong style="font-size:18px;display:block;">${esc(u?.name || 'Mi cuenta')}</strong>
            <span style="font-size:12.5px;color:var(--ink-muted);">${esc(u?.phone || u?.email || '')}</span>
          </div>
          <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
        </div>
        <div style="display:grid;gap:10px;">
          ${targetFichaPlayer ? `
            <button type="button" class="btn btn-light" style="justify-content:flex-start;padding:12px 14px;" id="mm-self-profile">
              ${icon('edit', 17)} Modificar ficha de alumno
            </button>
          ` : ''}
          <button type="button" class="btn btn-light" style="justify-content:flex-start;padding:12px 14px;" id="mm-theme">
            ${icon(isDark ? 'sun' : 'moon', 17)} ${isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
          </button>
          <button type="button" class="btn btn-light" style="justify-content:flex-start;padding:12px 14px;" id="mm-install">
            ${icon('smartphone', 17)} Instalar App en celular
          </button>
          <button type="button" class="btn btn-light" style="justify-content:flex-start;padding:12px 14px;" id="mm-pw">
            ${icon('key', 17)} Cambiar contraseña
          </button>
          <button type="button" class="btn btn-light" style="justify-content:flex-start;padding:12px 14px;" id="mm-privacy">
            ${icon('shield', 17)} Aviso de Privacidad
          </button>
          <button type="button" class="btn btn-danger-soft" style="justify-content:flex-start;padding:12px 14px;margin-top:4px;" id="mm-logout">
            ${icon('logout', 17)} Cerrar sesión
          </button>
        </div>
      `,
      (mRoot, close) => {
        mRoot.querySelector('#mm-self-profile')?.addEventListener('click', () => {
          close();
          if (targetFichaPlayer) openSelfEditProfileModal(targetFichaPlayer.id);
        });
        mRoot.querySelector('#mm-theme')?.addEventListener('click', () => {
          close();
          toggleTheme();
        });
        mRoot.querySelector('#mm-install')?.addEventListener('click', () => {
          close();
          openInstallAppModal();
        });
        mRoot.querySelector('#mm-pw')?.addEventListener('click', () => {
          close();
          openChangePasswordModal();
        });
        mRoot.querySelector('#mm-privacy')?.addEventListener('click', () => {
          close();
          openPrivacyNoticeModal();
        });
        mRoot.querySelector('#mm-logout')?.addEventListener('click', () => {
          close();
          doLogout();
        });
      }
    );
  });
  if (onNotif) {
    root.querySelector('#notif-btn')?.addEventListener('click', onNotif);
  }
}

function mountView(main, activeTab) {
  if (!main) return;
  switch (activeTab) {
    case 'feed':
      renderFeed(main);
      break;
    case 'attendance':
      renderAttendance(main);
      break;
    case 'payments':
      renderPayments(main);
      break;
    case 'roster':
      renderRoster(main);
      break;
    case 'registrations':
      renderRegistrations(main);
      break;
    case 'settings':
      renderSettings(main);
      break;
    case 'tournaments':
      renderTournaments(main);
      break;
    default:
      renderHome(main);
  }
}

function isUserTypingOrModalOpen() {
  const modalRoot = document.getElementById('modal-root');
  if (modalRoot && modalRoot.innerHTML.trim() !== '') return true;
  if (hasUnsavedRollCallDraft()) return true;
  const active = document.activeElement;
  if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || active.isContentEditable)) {
    return true;
  }
  return false;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const state = getState();
  if (!state || !state.user) return;
  if (Date.now() - getLastStateSyncAt() <= 60_000) return;
  if (isUserTypingOrModalOpen()) return;
  refreshStateSilently();
});

subscribe(renderApp);
bootstrapAuth();
