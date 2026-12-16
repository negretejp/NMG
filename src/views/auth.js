import { icon } from '../icons.js?v=27';
import { buildPrivacyNoticeModalHtml, PRIVACY_NOTICE_VERSION } from '../privacy-notice.js?v=43';
import { ASSIGNABLE_CATEGORIES, getClubSettings, login, register, requestPasswordReset } from '../store.js?v=39';
import { buildWhatsappUrl, esc, logoTag, openModal, withLoading } from '../utils.js?v=27';

let portalType = 'members'; // 'members' | 'staff'
let authMode = 'login'; // 'login' | 'register'
let authError = '';
let submitting = false;

const POSITIONS = ['Por definir', 'Base / PG', 'Escolta / SG', 'Alero / SF', 'Ala-Pívot / PF', 'Pívot / C'];

const formDraft = {
  loginEmail: '',
  regName: '',
  regEmail: '',
  regPhone: '',
  regRole: 'parent',
  regCat: 'Por definir',
  regChild: '',
  regBirthDate: '',
  regPosition: 'Por definir',
  regJersey: '',
  regGuardianName: '',
  regGuardianPhone: '',
  regMedical: '',
  regPrivacyAccepted: false,
  children: [
    { name: '', birthDate: '', category: 'Por definir', position: 'Por definir', jersey: '', medicalNotes: '' },
  ],
};

function suggestCategoryFromBirthDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const now = new Date();
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) {
    age -= 1;
  }
  if (age <= 10) return 'U10';
  if (age <= 12) return 'U12';
  if (age <= 14) return 'U14';
  if (age <= 16) return 'U16';
  return 'U18';
}

export function resetAuthMode() {
  authMode = 'login';
  authError = '';
  formDraft.loginEmail = '';
}

function buildLogoWallHtml() {
  const rowConfigs = [
    { dir: 'left', dur: '34s', delay: '-4s' },
    { dir: 'right', dur: '40s', delay: '-15s' },
    { dir: 'left', dur: '30s', delay: '-9s' },
    { dir: 'right', dur: '36s', delay: '-21s' },
    { dir: 'left', dur: '38s', delay: '-12s' },
    { dir: 'right', dur: '32s', delay: '-6s' },
    { dir: 'left', dur: '35s', delay: '-18s' },
  ];
  const setItems = Array.from(
    { length: 12 },
    () => `<span class="logo-circle auth-bg-badge"><img src="./assets/nmg-logo.jpg" alt="" /></span>`
  ).join('');

  return `
    <div class="auth-logo-bg" aria-hidden="true">
      <div class="auth-logo-bg-glow"></div>
      <div class="auth-logo-wall">
        ${rowConfigs
          .map(
            (r) => `
          <div class="auth-logo-row dir-${r.dir}" style="--row-dur:${r.dur};--row-delay:${r.delay};">
            <div class="auth-logo-set">${setItems}</div>
            <div class="auth-logo-set">${setItems}</div>
          </div>
        `
          )
          .join('')}
      </div>
      <div class="auth-logo-bg-vignette"></div>
    </div>
  `;
}

export function renderAuth(container, onOpenInstall) {
  const isStaff = portalType === 'staff';
  const club = getClubSettings();
  const baseFee = club.monthlyFee ?? 400;
  const sibFee = club.siblingFee ?? 300;
  const isParentMode = !isStaff && formDraft.regRole === 'parent';

  let cardSlot = container.querySelector('.auth-card-slot');
  if (!cardSlot) {
    container.innerHTML = `
      <div class="auth-minimal-shell">
        ${buildLogoWallHtml()}
        <div class="auth-minimal-wrap">
          <div class="auth-minimal-brand">
            <div class="auth-brand-emblem">
              ${logoTag(64)}
            </div>
            <h1 class="auth-minimal-title">NMG Academy</h1>
            <p class="auth-minimal-sub" id="auth-sub-text"></p>
          </div>
          <div class="auth-card-slot"></div>
        </div>
      </div>
    `;
    cardSlot = container.querySelector('.auth-card-slot');
  }

  const subEl = container.querySelector('#auth-sub-text');
  if (subEl) {
    subEl.textContent = isStaff
      ? 'Acceso exclusivo para Maestros / Staff'
      : authMode === 'login'
        ? 'Inicia sesión para continuar'
        : 'Registra tu cuenta en 1 minuto';
  }

  cardSlot.innerHTML = `

        <div class="auth-minimal-card">
          ${!isStaff ? `
            <div class="segmented" style="margin-bottom:18px;">
              <button type="button" class="segmented-btn ${authMode === 'login' ? 'active' : ''}" data-auth-tab="login">Ya tengo cuenta</button>
              <button type="button" class="segmented-btn ${authMode === 'register' ? 'active' : ''}" data-auth-tab="register">Soy nuevo · Crear cuenta</button>
            </div>
          ` : `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding-bottom:14px;margin-bottom:16px;border-bottom:1px solid var(--border);">
              <span class="badge badge-purple">Portal de Maestros</span>
              <button type="button" class="auth-text-btn" data-portal-switch="members" style="font-size:12.5px;font-weight:700;">← Alumnos y Familias</button>
            </div>
          `}

          ${authError ? `<div class="auth-error">${esc(authError)}</div>` : ''}

          ${authMode === 'login' ? `
            <form id="login-form" style="display:grid;gap:14px;">
              <div>
                <label class="field-label" for="login-email">${isStaff ? 'Correo o WhatsApp' : 'Número de WhatsApp (10 dígitos)'}</label>
                <input
                  class="input tabular"
                  id="login-email"
                  type="${isStaff ? 'text' : 'tel'}"
                  autocomplete="username"
                  value="${esc(formDraft.loginEmail)}"
                  placeholder="${isStaff ? 'leo@nmgacademy.mx' : 'Ej. 55 1234 5678'}"
                  required
                />
              </div>
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
                  <label class="field-label" for="login-pass" style="margin:0;">Contraseña</label>
                  <button type="button" id="forgot-pw-btn" class="auth-text-btn">¿Olvidaste tu clave?</button>
                </div>
                <input class="input" id="login-pass" type="text" autocomplete="current-password" placeholder="Tu contraseña" required />
              </div>
              <button type="submit" class="btn btn-primary" style="width:100%;padding:11px;margin-top:4px;" ${submitting ? 'disabled' : ''}>
                ${submitting ? 'Entrando...' : 'Entrar'}
              </button>
              ${!isStaff ? `
                <div style="margin-top:4px;padding:11px 12px;border-radius:12px;background:var(--surface-subtle);border:1px solid var(--border);text-align:center;font-size:13px;color:var(--ink-secondary);">
                  ¿Es tu primera vez aquí?
                  <button type="button" class="auth-text-btn" data-auth-tab="register" style="font-size:13px;font-weight:800;color:var(--brand);margin-left:4px;text-decoration:underline;">
                    Crear cuenta nueva
                  </button>
                </div>
              ` : ''}
            </form>
          ` : `
            <form id="register-form" style="display:grid;gap:12px;">
              ${!isStaff ? `
                <div>
                  <label class="field-label" style="margin-bottom:6px;">¿Quién va a administrar esta cuenta?</label>
                  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                    <button
                      type="button"
                      data-pick-reg-role="parent"
                      style="text-align:left;padding:10px 12px;border-radius:12px;cursor:pointer;border:1.5px solid ${isParentMode ? 'var(--brand)' : 'var(--border)'};background:${isParentMode ? 'var(--brand-soft)' : 'var(--surface)'};"
                    >
                      <strong style="display:block;font-size:13px;color:var(--ink);">Papá / Mamá / Tutor</strong>
                      <span style="display:block;font-size:11.5px;color:var(--ink-secondary);line-height:1.35;margin-top:2px;">1 sola cuenta para ver a 1 o varios hijos/hermanos</span>
                    </button>
                    <button
                      type="button"
                      data-pick-reg-role="player"
                      style="text-align:left;padding:10px 12px;border-radius:12px;cursor:pointer;border:1.5px solid ${!isParentMode ? 'var(--brand)' : 'var(--border)'};background:${!isParentMode ? 'var(--brand-soft)' : 'var(--surface)'};"
                    >
                      <strong style="display:block;font-size:13px;color:var(--ink);">Jugador Independiente</strong>
                      <span style="display:block;font-size:11.5px;color:var(--ink-secondary);line-height:1.35;margin-top:2px;">Llevo mi propia cuenta y pagos en mi celular</span>
                    </button>
                  </div>
                  <input type="hidden" id="reg-role" value="${esc(formDraft.regRole)}" />
                </div>

                <div style="padding:9px 12px;border-radius:10px;background:var(--surface-subtle);border:1px solid var(--border);font-size:12px;color:var(--ink-secondary);line-height:1.45;">
                  Mensualidad única: <strong style="color:var(--ink);">$${baseFee} MXN</strong> por alumno · Si son hermanos: <strong style="color:var(--brand);">$${sibFee} MXN cada uno</strong> (sin cobro por clases sueltas).
                </div>
              ` : `
                <input type="hidden" id="reg-role" value="coach" />
              `}

              <div class="form-grid">
                <div>
                  <label class="field-label" for="reg-name">${isParentMode ? 'Nombre del Papá / Mamá / Tutor' : 'Nombre completo'}</label>
                  <input class="input" id="reg-name" value="${esc(formDraft.regName)}" placeholder="${isParentMode ? 'Ej. Laura Gómez' : 'Tu nombre completo'}" required />
                </div>
                <div>
                  <label class="field-label" for="reg-phone">Número de WhatsApp (10 dígitos)</label>
                  <input class="input tabular" id="reg-phone" type="tel" autocomplete="tel" value="${esc(formDraft.regPhone)}" placeholder="Ej. 55 1234 5678" required />
                </div>
              </div>
              <span style="font-size:11.5px;color:var(--ink-muted);margin-top:-6px;">
                Con este número de WhatsApp y tu contraseña entrarás a la app (no necesitas correo).
              </span>

              ${isStaff ? `
                <div>
                  <label class="field-label" for="reg-cat">Categoría a cargo</label>
                  <select class="select" id="reg-cat">
                    ${ASSIGNABLE_CATEGORIES.map((c) => `<option value="${c}" ${formDraft.regCat === c ? 'selected' : ''}>${c === 'Por definir' ? 'Por definir' : c}</option>`).join('')}
                  </select>
                </div>
              ` : isParentMode ? `
                <div style="display:grid;gap:10px;padding-top:4px;border-top:1px solid var(--border);">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                    <span class="field-label" style="margin:0;">
                      Hijos a inscribir (${formDraft.children.length > 1 ? `Plan Hermanos · $${sibFee} c/u` : `1 hijo · $${baseFee}`})
                    </span>
                    <button type="button" class="auth-text-btn" id="btn-reg-add-child" style="font-size:12px;font-weight:700;">
                      + Agregar hermano(a) ($${sibFee} c/u)
                    </button>
                  </div>

                  ${formDraft.children.map((ch, idx) => `
                    <div data-child-block="${idx}" style="padding:11px;border-radius:12px;border:1px solid var(--border);background:var(--surface-subtle);display:grid;gap:9px;">
                      <div style="display:flex;justify-content:space-between;align-items:center;">
                        <strong style="font-size:12.5px;color:var(--brand);">Hijo(a) #${idx + 1}</strong>
                        ${formDraft.children.length > 1 ? `
                          <button type="button" class="auth-text-btn" data-remove-child="${idx}" style="font-size:11.5px;color:var(--danger-solid);">Quitar</button>
                        ` : ''}
                      </div>
                      <div>
                        <label class="field-label">Nombre completo del jugador(a)</label>
                        <input class="input" data-ch-field="name" data-ch-idx="${idx}" value="${esc(ch.name)}" placeholder="Ej. Mateo Gómez" required />
                      </div>
                      <div class="form-grid">
                        <div>
                          <label class="field-label">Fecha nacimiento (opcional)</label>
                          <input class="input" type="date" data-ch-field="birthDate" data-ch-idx="${idx}" value="${esc(ch.birthDate)}" />
                        </div>
                        <div>
                          <label class="field-label">Categoría</label>
                          <select class="select" data-ch-field="category" data-ch-idx="${idx}">
                            ${ASSIGNABLE_CATEGORIES.map((c) => `<option value="${c}" ${ch.category === c ? 'selected' : ''}>${c === 'Por definir' ? 'Por definir' : `Categoría ${c}`}</option>`).join('')}
                          </select>
                        </div>
                      </div>
                      <div>
                        <label class="field-label">Posición</label>
                        <select class="select" data-ch-field="position" data-ch-idx="${idx}">
                          ${POSITIONS.map((p) => `<option value="${p}" ${ch.position === p ? 'selected' : ''}>${p}</option>`).join('')}
                        </select>
                      </div>
                    </div>
                  `).join('')}
                  <span style="font-size:11.5px;color:var(--ink-muted);">
                    Si otro hermano entra en meses futuros, podrás agregarlo desde adentro de esta misma cuenta.
                  </span>
                </div>
              ` : `
                <div class="form-grid">
                  <div>
                    <label class="field-label" for="reg-birth">Fecha nacimiento (opcional)</label>
                    <input class="input" type="date" id="reg-birth" value="${esc(formDraft.regBirthDate)}" />
                  </div>
                  <div>
                    <label class="field-label" for="reg-cat">Categoría del equipo</label>
                    <select class="select" id="reg-cat">
                      ${ASSIGNABLE_CATEGORIES.map((c) => `<option value="${c}" ${formDraft.regCat === c ? 'selected' : ''}>${c === 'Por definir' ? 'Por definir (aún no sé)' : `Categoría ${c}`}</option>`).join('')}
                    </select>
                  </div>
                </div>

                <div class="form-grid">
                  <div>
                    <label class="field-label" for="reg-pos">Posición en cancha</label>
                    <select class="select" id="reg-pos">
                      ${POSITIONS.map((p) => `<option value="${p}" ${formDraft.regPosition === p ? 'selected' : ''}>${p}</option>`).join('')}
                    </select>
                  </div>
                  <div>
                    <label class="field-label" for="reg-jersey">Jersey # (opcional)</label>
                    <input class="input tabular" id="reg-jersey" maxlength="12" value="${esc(formDraft.regJersey)}" placeholder="Ej. 23" />
                  </div>
                </div>

                <div class="form-grid">
                  <div>
                    <label class="field-label" for="reg-guardian">Contacto emergencia / Tutor (opc.)</label>
                    <input class="input" id="reg-guardian" value="${esc(formDraft.regGuardianName)}" placeholder="Opcional" />
                  </div>
                  <div>
                    <label class="field-label" for="reg-guardian-phone">WhatsApp familiar (opc. · hermanos)</label>
                    <input class="input" id="reg-guardian-phone" value="${esc(formDraft.regGuardianPhone)}" placeholder="10 díg. si tienes hermano en el club" />
                  </div>
                </div>
              `}

              <div>
                <label class="field-label" for="reg-pass">Contraseña (mín. 6 caracteres)</label>
                <input class="input" id="reg-pass" type="text" autocomplete="new-password" minlength="6" placeholder="Crea una contraseña" required />
              </div>
              <label style="display:flex;align-items:flex-start;gap:8px;font-size:12.5px;line-height:1.45;color:var(--ink-secondary);cursor:pointer;">
                <input type="checkbox" id="reg-privacy" ${formDraft.regPrivacyAccepted ? 'checked' : ''} style="margin-top:3px;" required />
                <span>
                  He leído y acepto el <button type="button" id="open-privacy-modal" class="auth-text-btn" style="font-size:12.5px;text-decoration:underline;">Aviso de Privacidad (BORRADOR)</button> y autorizo el uso de datos de contacto, deportivos y médicos de emergencia (si el alumno es menor de edad, declaro ser su padre/madre o tutor o contar con su autorización).
                </span>
              </label>
              <button type="submit" class="btn btn-primary" style="width:100%;padding:11px;margin-top:4px;" ${submitting ? 'disabled' : ''}>
                ${submitting ? 'Creando cuenta...' : isStaff ? 'Solicitar acceso de Maestro' : 'Crear cuenta y entrar'}
              </button>
            </form>
          `}
        </div>

        <div class="auth-minimal-footer">
          <div style="display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;">
            <button type="button" class="auth-text-btn" id="auth-theme-btn" style="display:inline-flex;align-items:center;gap:5px;">
              ${icon(document.documentElement.getAttribute('data-theme') === 'dark' ? 'sun' : 'moon', 14)}
              <span>${document.documentElement.getAttribute('data-theme') === 'dark' ? 'Modo claro' : 'Modo oscuro'}</span>
            </button>
            <span>·</span>
            <button type="button" class="auth-text-btn" id="auth-install-btn">Instalar App</button>
            <span>·</span>
            <button type="button" class="auth-text-btn" id="auth-footer-privacy-btn">Privacidad</button>
          </div>
          <div style="margin-top:6px;text-align:center;">
            ${isStaff ? `
              <button type="button" class="auth-text-btn" data-portal-switch="members">Volver a Alumnos / Familias</button>
            ` : `
              <button type="button" class="auth-text-btn" data-portal-switch="staff">Acceso Maestros</button>
            `}
          </div>
        </div>
  `;

  container.querySelector('#auth-theme-btn')?.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('nmg_theme', next);
    renderAuth(container, onOpenInstall);
  });

  container.querySelector('#auth-install-btn')?.addEventListener('click', () => {
    if (onOpenInstall) onOpenInstall();
  });

  container.querySelector('#reg-privacy')?.addEventListener('change', (e) => {
    formDraft.regPrivacyAccepted = Boolean(e.target.checked);
  });

  const showPrivacy = (e) => {
    e?.preventDefault();
    openModal(buildPrivacyNoticeModalHtml(getClubSettings()));
  };
  container.querySelector('#open-privacy-modal')?.addEventListener('click', showPrivacy);
  container.querySelector('#auth-footer-privacy-btn')?.addEventListener('click', showPrivacy);

  container.querySelector('#forgot-pw-btn')?.addEventListener('click', () => {
    const club = getClubSettings();
    openModal(
      `
        <div class="modal-header">
          <strong style="font-size:18px;">Recuperar contraseña</strong>
          <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
        </div>
        <div id="forgot-body">
          <p style="margin:0 0 14px;font-size:13.5px;color:var(--ink-secondary);line-height:1.5;">
            Ingresa tu WhatsApp (o correo) con el que te registraste. Tu cuenta le aparecerá al Coach en <strong>Solicitudes → Clave</strong> para que te asigne una nueva contraseña temporal.
          </p>
          <form id="forgot-form" style="display:grid;gap:14px;">
            <div>
              <label class="field-label" for="fp-email">WhatsApp registrado (10 dígitos) o correo</label>
              <input class="input tabular" id="fp-email" type="text" value="${esc(formDraft.loginEmail)}" placeholder="Ej. 55 1234 5678" required />
            </div>
            <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:4px;">
              <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
              <button type="submit" class="btn btn-primary" id="fp-submit">Enviar solicitud al Coach</button>
            </div>
          </form>
        </div>
      `,
      (root, close) => {
        root.querySelector('#forgot-form')?.addEventListener('submit', (e) => {
          e.preventDefault();
          const identifier = root.querySelector('#fp-email').value.trim();
          withLoading(root.querySelector('#fp-submit'), async () => {
            const ok = await requestPasswordReset(identifier, '');
            if (!ok) return;
            const body = root.querySelector('#forgot-body');
            if (!body) {
              close();
              return;
            }
            const wa = buildWhatsappUrl(
              club.clubWhatsapp,
              `Hola Coach, solicité recuperar mi contraseña en NMG Academy. Mi usuario es: ${identifier}`
            );
            body.innerHTML = `
              <div style="padding:14px;border-radius:12px;background:var(--surface-subtle);border:1px solid var(--border);margin-bottom:16px;">
                <span class="badge badge-success" style="margin-bottom:8px;">Solicitud enviada al Coach</span>
                <p style="margin:6px 0 0;font-size:13.5px;color:var(--ink-secondary);line-height:1.5;">
                  Tu cuenta ya le apareció al Coach en <strong>Solicitudes → Clave</strong>. Pídele tu nueva clave temporal al Coach para volver a iniciar sesión.
                </p>
              </div>
              <div style="display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;">
                ${wa ? `<a class="btn btn-light" href="${esc(wa)}" target="_blank" rel="noopener">${icon('phone', 14)} Avisar por WhatsApp</a>` : ''}
                <button type="button" class="btn btn-primary" data-close-modal>Entendido</button>
              </div>
            `;
            body.querySelector('[data-close-modal]')?.addEventListener('click', close);
          });
        });
      }
    );
  });

  const syncRegisterDraftFromDom = () => {
    formDraft.regName = container.querySelector('#reg-name')?.value ?? formDraft.regName;
    formDraft.regPhone = container.querySelector('#reg-phone')?.value ?? formDraft.regPhone;
    formDraft.regRole = container.querySelector('#reg-role')?.value ?? formDraft.regRole;
    if ( container.querySelector('#reg-cat') ) formDraft.regCat = container.querySelector('#reg-cat').value;
    if ( container.querySelector('#reg-birth') ) formDraft.regBirthDate = container.querySelector('#reg-birth').value;
    if ( container.querySelector('#reg-pos') ) formDraft.regPosition = container.querySelector('#reg-pos').value;
    if ( container.querySelector('#reg-jersey') ) formDraft.regJersey = container.querySelector('#reg-jersey').value;
    if ( container.querySelector('#reg-guardian') ) formDraft.regGuardianName = container.querySelector('#reg-guardian').value;
    if ( container.querySelector('#reg-guardian-phone') ) formDraft.regGuardianPhone = container.querySelector('#reg-guardian-phone').value;
    formDraft.regPrivacyAccepted = Boolean(container.querySelector('#reg-privacy')?.checked);

    container.querySelectorAll('[data-ch-field]').forEach((el) => {
      const idx = Number(el.getAttribute('data-ch-idx'));
      const field = el.getAttribute('data-ch-field');
      if (formDraft.children[idx] && field) {
        formDraft.children[idx][field] = el.value;
      }
    });
  };

  container.querySelectorAll('[data-portal-switch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncRegisterDraftFromDom();
      portalType = btn.getAttribute('data-portal-switch');
      authError = '';
      if (portalType === 'staff') {
        authMode = 'login';
      } else if (portalType === 'members' && formDraft.regRole === 'coach') {
        formDraft.regRole = 'parent';
      }
      renderAuth(container, onOpenInstall);
    });
  });

  container.querySelectorAll('[data-auth-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      authMode = btn.getAttribute('data-auth-tab');
      authError = '';
      renderAuth(container, onOpenInstall);
    });
  });

  container.querySelectorAll('[data-pick-reg-role]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncRegisterDraftFromDom();
      formDraft.regRole = btn.getAttribute('data-pick-reg-role');
      authError = '';
      renderAuth(container, onOpenInstall);
    });
  });

  container.querySelector('#btn-reg-add-child')?.addEventListener('click', () => {
    syncRegisterDraftFromDom();
    if (formDraft.children.length < 6) {
      formDraft.children.push({
        name: '',
        birthDate: '',
        category: 'Por definir',
        position: 'Por definir',
        jersey: '',
        medicalNotes: '',
      });
      renderAuth(container, onOpenInstall);
    }
  });

  container.querySelectorAll('[data-remove-child]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncRegisterDraftFromDom();
      const idx = Number(btn.getAttribute('data-remove-child'));
      if (formDraft.children.length > 1) {
        formDraft.children.splice(idx, 1);
        renderAuth(container, onOpenInstall);
      }
    });
  });

  container.querySelectorAll('[data-ch-field="birthDate"]').forEach((inp) => {
    inp.addEventListener('change', () => {
      const idx = Number(inp.getAttribute('data-ch-idx'));
      const suggested = suggestCategoryFromBirthDate(inp.value);
      const catEl = container.querySelector(`[data-ch-field="category"][data-ch-idx="${idx}"]`);
      if (suggested && catEl) {
        catEl.value = suggested;
        if (formDraft.children[idx]) formDraft.children[idx].category = suggested;
      }
    });
  });

  const birthInput = container.querySelector('#reg-birth');
  const catSel = container.querySelector('#reg-cat');
  birthInput?.addEventListener('change', () => {
    formDraft.regBirthDate = birthInput.value;
    const suggested = suggestCategoryFromBirthDate(birthInput.value);
    if (suggested && catSel) {
      catSel.value = suggested;
      formDraft.regCat = suggested;
    }
  });

  container.querySelector('#login-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    authError = '';
    const email = (container.querySelector('#login-email')?.value || '').trim();
    const pass = container.querySelector('#login-pass')?.value || '';
    formDraft.loginEmail = email;
    submitting = true;
    renderAuth(container, onOpenInstall);
    try {
      await login(email, pass);
    } catch (err) {
      authError = err.message;
      submitting = false;
      renderAuth(container, onOpenInstall);
    } finally {
      submitting = false;
    }
  });

  container.querySelector('#register-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    authError = '';
    syncRegisterDraftFromDom();
    formDraft.regName = formDraft.regName.trim();
    formDraft.regPhone = formDraft.regPhone.trim();
    formDraft.loginEmail = formDraft.regPhone;
    const password = container.querySelector('#reg-pass').value;
    const cleanChildren = formDraft.regRole === 'parent'
      ? formDraft.children
          .map((c) => ({
            name: (c.name || '').trim(),
            birthDate: c.birthDate || '',
            category: c.category || 'Por definir',
            position: c.position || 'Por definir',
            jersey: (c.jersey || '').trim(),
            medicalNotes: (c.medicalNotes || '').trim(),
          }))
          .filter((c) => c.name.length > 0)
      : [];

    submitting = true;
    renderAuth(container, onOpenInstall);
    try {
      await register({
        name: formDraft.regName,
        email: '',
        phone: formDraft.regPhone,
        role: isStaff ? 'coach' : formDraft.regRole,
        category: cleanChildren[0]?.category || formDraft.regCat,
        childName: cleanChildren[0]?.name || '',
        children: cleanChildren,
        birthDate: formDraft.regBirthDate,
        position: formDraft.regPosition,
        jersey: formDraft.regJersey,
        guardianName: formDraft.regGuardianName.trim(),
        guardianPhone: formDraft.regGuardianPhone.trim(),
        medicalNotes: cleanChildren[0]?.medicalNotes || formDraft.regMedical,
        privacyAccepted: formDraft.regPrivacyAccepted,
        privacyVersion: PRIVACY_NOTICE_VERSION,
        password,
      });
    } catch (err) {
      authError = err.message;
      submitting = false;
      renderAuth(container, onOpenInstall);
    } finally {
      submitting = false;
    }
  });
}
