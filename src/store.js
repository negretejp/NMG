import { sortSessionsChronologically } from './utils.js?v=26';

export const CATEGORIES = ['U10', 'U12', 'U14', 'U16', 'U18'];
export const ASSIGNABLE_CATEGORIES = [...CATEGORIES, 'Por definir'];

let appState = null;
let publicSettings = null;
let loadingAuth = true;
let activeTab = 'home';
let selectedSessionId = null;
let selectedParentChildId = null;
let draftRollCall = {};
let dirtyRollCallSessions = new Set();
let lastStateSyncAt = 0;

const ROLLCALL_STORAGE_PREFIX = 'nmg_rollcall_draft_';

function rollCallStorageKey(userId, sessionId) {
  return `${ROLLCALL_STORAGE_PREFIX}${userId || 'anon'}_${sessionId}`;
}

function readStoredRollCallDraft(userId, sessionId) {
  if (!userId || !sessionId) return null;
  try {
    const raw = window.localStorage?.getItem(rollCallStorageKey(userId, sessionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
}

function writeStoredRollCallDraft(userId, sessionId, records) {
  if (!userId || !sessionId) return;
  try {
    window.localStorage?.setItem(rollCallStorageKey(userId, sessionId), JSON.stringify(records || {}));
  } catch (_) {}
}

function removeStoredRollCallDraft(userId, sessionId) {
  if (!userId || !sessionId) return;
  try {
    window.localStorage?.removeItem(rollCallStorageKey(userId, sessionId));
  } catch (_) {}
}

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  listeners.forEach((fn) => fn());
}

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !url.includes('/auth/login')) {
      appState = null;
      notify();
    }
    throw new ApiError(data.error || 'Error de comunicación con el servidor', res.status);
  }
  return data;
}

async function runSafeAction(fn) {
  try {
    return await fn();
  } catch (err) {
    showToast(err.message || 'No se pudo completar la acción.', 'error');
    return null;
  }
}

function applyServerState(nextState) {
  appState = nextState;
  if (nextState?.settings) {
    publicSettings = {
      clubName: nextState.settings.clubName,
      legalName: nextState.settings.legalName,
      monthlyFee: nextState.settings.monthlyFee,
      siblingDiscount: nextState.settings.siblingDiscount,
      siblingFee: nextState.settings.siblingFee,
    };
  }
  lastStateSyncAt = Date.now();
  const uid = appState?.user?.id;
  if (appState?.sessions?.length) {
    if (!selectedSessionId || !appState.sessions.some((s) => s.id === selectedSessionId)) {
      const ordered = sortSessionsChronologically(appState.sessions);
      selectedSessionId = ordered[0].id;
    }
    appState.sessions.forEach((s) => {
      const savedLocal = readStoredRollCallDraft(uid, s.id);
      if (dirtyRollCallSessions.has(s.id) && draftRollCall[s.id]) {
        return;
      }
      if (savedLocal) {
        draftRollCall[s.id] = { ...(s.records || {}), ...savedLocal };
        dirtyRollCallSessions.add(s.id);
      } else {
        draftRollCall[s.id] = { ...(s.records || {}) };
      }
    });
  }
  if (appState?.players?.length) {
    if (!selectedParentChildId || !appState.players.some((p) => p.id === selectedParentChildId)) {
      selectedParentChildId = appState.user?.playerId || appState.players[0].id;
    }
  }
  notify();
}

export function getLastStateSyncAt() {
  return lastStateSyncAt;
}

export function hasUnsavedRollCallDraft() {
  return dirtyRollCallSessions.size > 0;
}

export async function refreshStateSilently() {
  if (!appState?.user) return false;
  try {
    const res = await apiFetch('/api/me');
    if (res.authenticated && res.state) {
      applyServerState(res.state);
      return true;
    }
  } catch (_) {}
  return false;
}

export async function bootstrapAuth() {
  loadingAuth = true;
  notify();
  try {
    const res = await apiFetch('/api/me');
    if (res.settings) {
      publicSettings = res.settings;
    }
    if (res.authenticated && res.state) {
      applyServerState(res.state);
    } else {
      appState = null;
    }
  } catch (_) {
    appState = null;
  } finally {
    loadingAuth = false;
    notify();
  }
}

export function isAuthLoading() {
  return loadingAuth;
}

export function getState() {
  return appState;
}

export function getClubSettings() {
  const defaults = {
    clubName: 'NMG Academy',
    legalName: '',
    bankName: 'BBVA México',
    clabe: '012180015542990123',
    monthlyFee: 400,
    siblingDiscount: 100,
    siblingFee: 300,
    dropInFee: 0,
    clubWhatsapp: '5541002200',
    venues: ['Cancha Deportivo Sedena Huizachal', 'Gimnasio Norte'],
  };
  if (appState?.settings) return { ...defaults, ...appState.settings };
  if (publicSettings) return { ...defaults, ...publicSettings };
  return defaults;
}

export function isApprovedCoach() {
  return Boolean(appState?.user?.role === 'coach' && appState?.user?.status === 'approved');
}

export function getActiveTab() {
  return activeTab;
}

export function setTab(tab) {
  activeTab = tab;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  document.querySelector('.coach-main')?.scrollTo({ top: 0, behavior: 'smooth' });
  notify();
  if (appState?.user && Date.now() - lastStateSyncAt > 4000 && !hasUnsavedRollCallDraft()) {
    refreshStateSilently();
  }
}

export function getSelectedSessionId() {
  return selectedSessionId;
}

export function setSelectedSessionId(id) {
  selectedSessionId = id;
  notify();
}

export function getSelectedParentChildId() {
  return selectedParentChildId;
}

export function setSelectedParentChildId(id) {
  selectedParentChildId = id;
  notify();
}

export function getLinkedChildren() {
  if (!appState) return [];
  return appState.players || [];
}

export function getDraftRollCall(sessionId) {
  return draftRollCall[sessionId] || {};
}

export function setDraftRollCallStatus(sessionId, playerId, status) {
  if (!draftRollCall[sessionId]) draftRollCall[sessionId] = {};
  draftRollCall[sessionId][playerId] = status;
  dirtyRollCallSessions.add(sessionId);
  writeStoredRollCallDraft(appState?.user?.id, sessionId, draftRollCall[sessionId]);
  notify();
}

export function bulkDraftRollCall(sessionId, playerIds, status) {
  if (!draftRollCall[sessionId]) draftRollCall[sessionId] = {};
  playerIds.forEach((pid) => {
    draftRollCall[sessionId][pid] = status;
  });
  dirtyRollCallSessions.add(sessionId);
  writeStoredRollCallDraft(appState?.user?.id, sessionId, draftRollCall[sessionId]);
  notify();
}

export function getPlayerById(id) {
  return appState?.players?.find((p) => p.id === id) || null;
}

export function formatMXN(amount) {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    maximumFractionDigits: 0,
  }).format(Number(amount) || 0);
}

export function initialsFor(name) {
  const parts = String(name || '').trim().split(/\s+/);
  return ((parts[0]?.[0] || 'N') + (parts[1]?.[0] || parts[0]?.[1] || 'M')).toUpperCase();
}

export function showToast(message, variant = 'success') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast toast-${variant}`;
  const dot = document.createElement('span');
  dot.className = 'toast-dot';
  const text = document.createElement('span');
  text.textContent = message;
  el.appendChild(dot);
  el.appendChild(text);
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    el.style.transition = 'all 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

// ================= AUTH & SETTINGS API =================
export async function login(email, password) {
  const res = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  activeTab = 'home';
  applyServerState(res.state);
  showToast(`Sesión iniciada · ${res.state.user.name}`, 'success');
}

export async function register(payload) {
  const res = await apiFetch('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  activeTab = 'home';
  applyServerState(res.state);
  const role = res.state?.user?.role;
  if (role === 'coach') {
    showToast('Solicitud de Maestro enviada a validación.', 'success');
  } else {
    showToast('Solicitud enviada · Tu cuenta quedó pendiente de aprobación por el Coach.', 'success');
  }
}

export function requestPasswordReset(email, phone) {
  return runSafeAction(async () => {
    await apiFetch('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email, phone }),
    });
    showToast('Solicitud enviada · El staff te apoyará con tu nueva clave.', 'success');
    return true;
  });
}

export async function logout() {
  await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  appState = null;
  activeTab = 'home';
  selectedSessionId = null;
  selectedParentChildId = null;
  draftRollCall = {};
  dirtyRollCallSessions = new Set();
  notify();
}

export function changePassword(currentPassword, newPassword) {
  return runSafeAction(async () => {
    await apiFetch('/api/account/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    showToast('Contraseña actualizada correctamente.', 'success');
    return true;
  });
}

export function updateClubSettings(payload) {
  return runSafeAction(async () => {
    const res = await apiFetch('/api/settings', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res.state);
    showToast('Configuración del club guardada.', 'success');
    return true;
  });
}

// ================= REGISTRATIONS & FAMILY API =================
export function updateRegistrationStatus(userId, status, category, plan, existingPlayerId = 'new') {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/registrations/${encodeURIComponent(userId)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status, category, plan, existingPlayerId }),
    });
    applyServerState(res.state);
    showToast(status === 'approved' ? 'Solicitud aprobada e integrada al plantel.' : 'Solicitud rechazada.', 'success');
  });
}

export function adminResetUserPassword(userId, newPassword) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/registrations/${encodeURIComponent(userId)}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword }),
    });
    applyServerState(res.state);
    showToast('Contraseña temporal asignada.', 'success');
    return true;
  });
}

export function deleteUserAccount(userId) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/registrations/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    });
    applyServerState(res.state);
    showToast('Cuenta de usuario eliminada.', 'info');
    return true;
  });
}

export function parentAddChild(payload) {
  return runSafeAction(async () => {
    const res = await apiFetch('/api/parent/children', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    selectedParentChildId = res.playerId;
    applyServerState(res.state);
    showToast('Hijo(a) registrado y vinculado a tu cuenta.', 'success');
    return true;
  });
}

// ================= FEED API =================
export function createPost(payload) {
  return runSafeAction(async () => {
    const res = await apiFetch('/api/posts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res.state);
    showToast('Publicación compartida en el muro.', 'success');
  });
}

export function toggleReaction(postId, key) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/posts/${encodeURIComponent(postId)}/react`, {
      method: 'POST',
      body: JSON.stringify({ key }),
    });
    applyServerState(res.state);
  });
}

export function addComment(postId, body) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/posts/${encodeURIComponent(postId)}/comment`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
    applyServerState(res.state);
  });
}

export function votePoll(postId, optionId) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/posts/${encodeURIComponent(postId)}/vote`, {
      method: 'POST',
      body: JSON.stringify({ optionId }),
    });
    applyServerState(res.state);
  });
}

export function togglePinPost(postId) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/posts/${encodeURIComponent(postId)}/pin`, {
      method: 'POST',
    });
    applyServerState(res.state);
  });
}

export function deletePost(postId) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/posts/${encodeURIComponent(postId)}`, {
      method: 'DELETE',
    });
    applyServerState(res.state);
    showToast('Publicación eliminada.', 'info');
  });
}

export function deleteComment(postId, commentId) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
    });
    applyServerState(res.state);
    showToast('Comentario eliminado.', 'info');
  });
}

// ================= ATTENDANCE API =================
export function createSession(payload) {
  return runSafeAction(async () => {
    const res = await apiFetch('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    selectedSessionId = res.sessionId;
    applyServerState(res.state);
    showToast('Sesión programada correctamente.', 'success');
    return true;
  });
}

export function updateSessionStatus(sessionId, status) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
    applyServerState(res.state);
    showToast(`Estado de sesión: ${status}.`, 'info');
  });
}

export function deleteSession(sessionId) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
    applyServerState(res.state);
    showToast('Sesión eliminada.', 'info');
  });
}

export function saveRollCall(sessionId, autoBillDropIns) {
  return runSafeAction(async () => {
    const records = draftRollCall[sessionId] || {};
    const uid = appState?.user?.id;
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/rollcall`, {
      method: 'POST',
      body: JSON.stringify({ records, autoBillDropIns }),
    });
    dirtyRollCallSessions.delete(sessionId);
    removeStoredRollCallDraft(uid, sessionId);
    applyServerState(res.state);
    const g = res.generatedCharges || 0;
    if (g > 0) {
      showToast(g === 1 ? 'Lista guardada · 1 cobro por sesión generado.' : `Lista guardada · ${g} cobros por sesión generados.`, 'success');
    } else {
      showToast('Pase de lista guardado.', 'success');
    }
  });
}

export function setPlayerRsvp(sessionId, playerId, rsvp, note = '') {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/rsvp`, {
      method: 'POST',
      body: JSON.stringify({ playerId, rsvp, note }),
    });
    applyServerState(res.state);
    const msg =
      rsvp === 'going'
        ? 'Asistencia confirmada.'
        : rsvp === 'excuse_request'
          ? 'Justificante enviado al coach.'
          : 'Aviso de falta enviado al coach.';
    showToast(msg, 'success');
  });
}

// ================= PAYMENTS AGENDA API =================
export function togglePlayerPaymentAgenda(playerId, payload = {}) {
  return runSafeAction(async () => {
    const res = await apiFetch('/api/payments/agenda-toggle', {
      method: 'POST',
      body: JSON.stringify({ playerId, ...payload }),
    });
    applyServerState(res.state);
    showToast('Estado de pago actualizado en la agenda.', 'success');
    return true;
  });
}

export function updatePlayerAgendaMeta(playerId, payload = {}) {
  return runSafeAction(async () => {
    const res = await apiFetch('/api/payments/agenda-phone', {
      method: 'POST',
      body: JSON.stringify({ playerId, ...payload }),
    });
    applyServerState(res.state);
    showToast('Datos de agenda actualizados.', 'success');
    return true;
  });
}

export function resetPaymentAgendaCycle(payload = {}) {
  return runSafeAction(async () => {
    const res = await apiFetch('/api/payments/agenda-reset', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res.state);
    showToast(`Agenda del mes actualizada para ${res.count} alumnos.`, 'success');
    return true;
  });
}

export function createCharge(payload) {
  return runSafeAction(async () => {
    const res = await apiFetch('/api/payments', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res.state);
    showToast('Cargo individual creado.', 'success');
    return true;
  });
}

export function createBulkCharges(payload) {
  return runSafeAction(async () => {
    const res = await apiFetch('/api/payments/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res.state);
    showToast(`Facturación completada (${res.count} nuevos cobros).`, 'success');
    return true;
  });
}

export function recordPayment(paymentId, amount, method) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/payments/${encodeURIComponent(paymentId)}/record`, {
      method: 'POST',
      body: JSON.stringify({ amount, method }),
    });
    applyServerState(res.state);
    showToast('Pago registrado correctamente.', 'success');
    return true;
  });
}

export function waivePayment(paymentId) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/payments/${encodeURIComponent(paymentId)}/waive`, {
      method: 'POST',
    });
    applyServerState(res.state);
    showToast('Cargo condonado.', 'info');
  });
}

export function sendPaymentReminder(paymentId) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/payments/${encodeURIComponent(paymentId)}/remind`, {
      method: 'POST',
    });
    applyServerState(res.state);
    return true;
  });
}

// ================= ROSTER & TOURNAMENTS API =================
export function addPlayer(payload) {
  return runSafeAction(async () => {
    const res = await apiFetch('/api/players', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res.state);
    showToast(`${payload.name} integrado al plantel.`, 'success');
    return true;
  });
}

export function updatePlayer(playerId, payload) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/players/${encodeURIComponent(playerId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    applyServerState(res.state);
    showToast('Ficha del alumno actualizada.', 'success');
    return true;
  });
}

export function updateOwnPlayerProfile(playerId, payload) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/players/${encodeURIComponent(playerId)}/self-profile`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    applyServerState(res.state);
    showToast('Tu ficha y categoría fueron actualizadas.', 'success');
    return true;
  });
}

export function deletePlayer(playerId) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/players/${encodeURIComponent(playerId)}`, {
      method: 'DELETE',
    });
    applyServerState(res.state);
    showToast('Alumno eliminado del plantel.', 'info');
    return true;
  });
}

export function saveEvaluation(playerId, skills, coachNote) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/players/${encodeURIComponent(playerId)}/evaluate`, {
      method: 'POST',
      body: JSON.stringify({ skills, coachNote }),
    });
    applyServerState(res.state);
    showToast('Evaluación guardada en el historial.', 'success');
    return true;
  });
}

export function createTournament(payload) {
  return runSafeAction(async () => {
    const res = await apiFetch('/api/tournaments', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res.state);
    showToast('Torneo creado.', 'success');
    return true;
  });
}

export function createMatch(tournamentId, payload) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/tournaments/${encodeURIComponent(tournamentId)}/matches`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applyServerState(res.state);
    showToast('Partido agregado al calendario.', 'success');
    return true;
  });
}

export function setTournamentCallup(tournamentId, playerId, status) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/tournaments/${encodeURIComponent(tournamentId)}/callup`, {
      method: 'POST',
      body: JSON.stringify({ playerId, status }),
    });
    applyServerState(res.state);
    showToast(`Convocatoria actualizada: ${status}.`, 'success');
  });
}

export function updateMatchScore(tournamentId, matchId, nmgScore, rivalScore) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/tournaments/${encodeURIComponent(tournamentId)}/matches/${encodeURIComponent(matchId)}/score`, {
      method: 'POST',
      body: JSON.stringify({ nmgScore, rivalScore }),
    });
    applyServerState(res.state);
    showToast('Marcador oficial guardado.', 'success');
    return true;
  });
}

export function deleteTournament(tournamentId) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/tournaments/${encodeURIComponent(tournamentId)}`, {
      method: 'DELETE',
    });
    applyServerState(res.state);
    showToast('Torneo eliminado.', 'info');
    return true;
  });
}

export function deleteMatch(tournamentId, matchId) {
  return runSafeAction(async () => {
    const res = await apiFetch(`/api/tournaments/${encodeURIComponent(tournamentId)}/matches/${encodeURIComponent(matchId)}`, {
      method: 'DELETE',
    });
    applyServerState(res.state);
    showToast('Partido eliminado.', 'info');
    return true;
  });
}

// ================= WEB PUSH NOTIFICATIONS =================
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function getPushStatus() {
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { supported: false, permission: 'unsupported', subscribed: false };
  }
  const permission = Notification.permission;
  try {
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);
    if (!reg || !reg.pushManager) {
      return { supported: true, permission, subscribed: false };
    }
    let sub = await reg.pushManager.getSubscription();
    if (!sub && permission === 'granted') {
      const { publicKey } = await apiFetch('/api/push/vapid-public-key');
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    if (sub && permission === 'granted') {
      const syncedKey = `nmg_push_synced_${appState?.user?.id || ''}`;
      if (sessionStorage.getItem(syncedKey) !== sub.endpoint) {
        apiFetch('/api/push/subscribe', {
          method: 'POST',
          body: JSON.stringify({ subscription: sub.toJSON() }),
        }).then(() => sessionStorage.setItem(syncedKey, sub.endpoint)).catch(() => {});
      }
    }
    return { supported: true, permission, subscribed: Boolean(sub), endpoint: sub?.endpoint || '' };
  } catch {
    return { supported: true, permission, subscribed: false };
  }
}

export async function enablePushNotifications() {
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    showToast('En iPhone: toca Compartir → Agregar a pantalla de inicio y ábrela desde ahí.', 'info');
    return false;
  }
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      showToast('Permiso de notificaciones denegado en el navegador.', 'error');
      return false;
    }
    const { publicKey } = await apiFetch('/api/push/vapid-public-key');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    await apiFetch('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ subscription: sub.toJSON() }),
    });
    showToast('Notificaciones Push activadas en este dispositivo.', 'success');
    return true;
  } catch (err) {
    const rawMsg = String(err?.message || '');
    const friendly = /push service not available|registration failed/i.test(rawMsg)
      ? 'Este navegador o vista previa no tiene servicio Push disponible. Ábrelo en Chrome o Safari (celular).'
      : (rawMsg || 'No se pudieron activar las notificaciones.');
    showToast(friendly, 'error');
    return false;
  }
}

export async function disablePushNotifications() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await apiFetch('/api/push/unsubscribe', {
        method: 'POST',
        body: JSON.stringify({ endpoint: sub.endpoint }),
      });
      await sub.unsubscribe();
    }
    showToast('Notificaciones desactivadas en este dispositivo.', 'info');
    return true;
  } catch (err) {
    showToast(err.message || 'No se pudo desactivar.', 'error');
    return false;
  }
}

export async function sendTestPushNotification() {
  try {
    const res = await apiFetch('/api/push/test', { method: 'POST' });
    if (res.sent > 0) {
      showToast('Notificación de prueba enviada.', 'success');
    } else {
      showToast('Activa primero las notificaciones en este dispositivo.', 'info');
    }
    return res;
  } catch (err) {
    showToast(err.message || 'No se pudo enviar la prueba.', 'error');
    return null;
  }
}

export async function fetchPushHistory() {
  try {
    const res = await apiFetch('/api/push/history');
    return Array.isArray(res.history) ? res.history : [];
  } catch {
    return [];
  }
}

export async function sendBroadcastPush(title, body) {
  try {
    const res = await apiFetch('/api/push/broadcast', {
      method: 'POST',
      body: JSON.stringify({ title, body }),
    });
    const users = Number(res.subscribedUsers ?? res.sentDevices) || 0;
    showToast(
      users > 0
        ? `Notificación enviándose a ${users} ${users === 1 ? 'usuario suscrito' : 'usuarios suscritos'}.`
        : 'Aviso guardado en el historial (sin dispositivos suscritos aún).',
      users > 0 ? 'success' : 'info'
    );
    return res;
  } catch (err) {
    showToast(err.message || 'No se pudo enviar la notificación.', 'error');
    return null;
  }
}
