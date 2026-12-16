import { icon } from '../icons.js?v=26';
import {
  adminResetUserPassword,
  ASSIGNABLE_CATEGORIES,
  CATEGORIES,
  deleteUserAccount,
  getState,
  showToast,
  updateRegistrationStatus,
} from '../store.js?v=39';
import { buildWhatsappUrl, esc, openModal, withLoading } from '../utils.js?v=26';

let regFilter = 'Todos';
let regSearch = '';

export function setRegistrationsFilter(nextFilter) {
  regFilter = nextFilter || 'Todos';
}

export function renderRegistrations(container) {
  const state = getState();
  const regs = state.registrations || [];
  const players = state.players || [];
  const pendingCount = regs.filter((r) => r.status === 'pending').length;
  const resetRegs = regs.filter((r) => r.resetRequested);
  const resetCount = resetRegs.length;

  container.innerHTML = `
    <div class="section-stack">
      <div class="page-header" style="margin-bottom:0;">
        <div>
          <h1 class="page-title">Usuarios y Solicitudes</h1>
          <p class="page-subtitle">Aprobación de cuentas y claves.</p>
        </div>
        <button class="btn btn-light btn-sm" id="btn-export-regs">${icon('download', 15)} Exportar CSV</button>
      </div>

      <div class="kpi-grid-3">
        <div class="kpi-card">
          <div class="kpi-label">Pendientes de aprobación</div>
          <div class="kpi-value tabular" style="color:${pendingCount > 0 ? 'var(--warning-solid)' : 'var(--ink)'};">${pendingCount}</div>
          <div class="kpi-meta">${resetCount > 0 ? `${resetCount} solicitaron cambio de clave` : 'Sin alertas de clave'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Cuentas aprobadas</div>
          <div class="kpi-value tabular">${regs.filter((r) => r.status === 'approved').length}</div>
          <div class="kpi-meta">Con acceso activo al portal</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total registrados</div>
          <div class="kpi-value tabular">${regs.length}</div>
          <div class="kpi-meta">Maestros, padres y alumnos</div>
        </div>
      </div>

      ${resetCount > 0 ? `
        <div class="card" style="border-color:rgba(124,58,237,0.45);background:rgba(124,58,237,0.08);">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px;">
            <div>
              <strong style="font-size:15px;display:block;">${icon('key', 15)} ${resetCount} ${resetCount === 1 ? 'cuenta pidió recuperar contraseña' : 'cuentas pidieron recuperar contraseña'}</strong>
              <span style="font-size:13px;color:var(--ink-secondary);">Asigna una clave temporal y compártela con el usuario para que vuelva a entrar.</span>
            </div>
          </div>
          <div style="display:grid;gap:8px;">
            ${resetRegs.map((r) => `
              <div class="list-item-card" style="padding:10px 14px;">
                <div>
                  <strong style="font-size:14px;">${esc(r.name)}</strong>
                  <span style="font-size:12.5px;color:var(--ink-muted);margin-left:8px;">${esc(r.phone || r.email)}</span>
                </div>
                <button class="btn btn-primary btn-sm" data-reset-pw="${esc(r.id)}">${icon('key', 13)} Asignar clave</button>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <div class="card">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:18px;">
          <div class="pill-bar">
            ${['Todos', 'Pendientes', 'Claves', 'Aprobados', 'Rechazados'].map((f) => `
              <button class="filter-pill ${regFilter === f ? 'active' : ''}" data-reg-filter="${f}">
                ${f === 'Claves' && resetCount > 0 ? `Claves (${resetCount})` : f}
              </button>
            `).join('')}
          </div>
          <div style="position:relative;min-width:260px;flex:1;max-width:340px;">
            <input class="input" id="reg-search-input" value="${esc(regSearch)}" placeholder="Buscar por nombre, WhatsApp o correo..." style="padding-left:36px;" />
            <span style="position:absolute;left:11px;top:11px;color:var(--ink-muted);">${icon('search', 15)}</span>
          </div>
        </div>

        <div class="table-wrap">
          <table class="data-table reg-table" style="font-size:13px;">
            <thead>
              <tr>
                <th>Usuario</th>
                <th>Contacto</th>
                <th>Perfil</th>
                <th>Vinculación / Categoría</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>
            <tbody id="regs-tbody"></tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  const tbody = container.querySelector('#regs-tbody');
  const paintRows = () => {
    const q = regSearch.trim().toLowerCase();
    const filtered = regs.filter((r) => {
      if (regFilter === 'Pendientes' && r.status !== 'pending' && !r.resetRequested) return false;
      if (regFilter === 'Claves' && !r.resetRequested) return false;
      if (regFilter === 'Aprobados' && r.status !== 'approved') return false;
      if (regFilter === 'Rechazados' && r.status !== 'rejected') return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        (r.phone || '').toLowerCase().includes(q) ||
        (r.childName || '').toLowerCase().includes(q)
      );
    }).sort((a, b) => Number(Boolean(b.resetRequested)) - Number(Boolean(a.resetRequested)));

    tbody.innerHTML = filtered.length === 0
      ? `<tr><td colspan="6" style="text-align:center;padding:28px;color:var(--ink-muted);">Sin registros que coincidan con la búsqueda.</td></tr>`
      : filtered.map((r) => {
          const roleLabel = r.role === 'coach' ? 'Maestro / Staff' : r.role === 'parent' ? 'Cuenta Familiar (Tutor)' : 'Jugador Independiente';
          const badgeCls = r.status === 'approved' ? 'badge-success' : r.status === 'rejected' ? 'badge-danger' : 'badge-warning';
          const statusTxt = r.status === 'approved' ? 'Aprobado' : r.status === 'rejected' ? 'Rechazado' : 'Pendiente';
          const regChildren = Array.isArray(r.children) && r.children.length > 0 ? r.children : [];
          return `
            <tr>
              <td data-label="Usuario">
                <div>
                  <strong style="display:block;">${esc(r.name)}</strong>
                  ${regChildren.length > 1
                    ? `<span style="font-size:12px;color:var(--brand);font-weight:700;">Hermanos (${regChildren.length}): ${esc(regChildren.map((c) => `${c.name} (${c.category || 'Por definir'})`).join(' · '))}</span>`
                    : r.childName
                      ? `<span style="font-size:12px;color:var(--brand);font-weight:600;">Hijo(a): ${esc(r.childName)}</span>`
                      : `<span style="font-size:11.5px;color:var(--ink-muted);">ID: ${esc(r.id)}</span>`}
                  ${r.resetRequested ? `<div style="margin-top:4px;"><span class="badge badge-danger">Pidió nueva clave</span></div>` : ''}
                </div>
              </td>
              <td data-label="Contacto">
                <div>
                  <div style="font-size:13px;white-space:nowrap;font-weight:600;">${esc(r.phone || (String(r.email || '').endsWith('@wa.nmg.local') ? 'Sin teléfono' : r.email))}</div>
                  ${r.email && !String(r.email).endsWith('@wa.nmg.local') ? `<div style="font-size:12px;color:var(--ink-muted);">${esc(r.email)}</div>` : ''}
                </div>
              </td>
              <td data-label="Perfil"><span class="badge badge-purple">${roleLabel}</span></td>
              <td data-label="Asignación">
                ${r.status === 'pending' && r.role !== 'coach' ? `
                  <div style="display:grid;gap:6px;min-width:170px;">
                    <select class="select" data-link-for="${esc(r.id)}" style="padding:6px 8px;font-size:12.5px;">
                      <option value="new">${regChildren.length > 1 ? `+ Crear ${regChildren.length} fichas de hermanos` : '+ Crear ficha nueva en plantel'}</option>
                      ${players.map((p) => `<option value="${esc(p.id)}">Vincular a existente: ${esc(p.name)} (${esc(p.category)})</option>`).join('')}
                    </select>
                    <div style="display:flex;gap:6px;">
                      <select class="select" data-cat-for="${esc(r.id)}" style="width:82px;padding:6px 8px;font-size:12.5px;">
                        ${ASSIGNABLE_CATEGORIES.map((c) => `<option value="${c}" ${r.categoryRequested === c ? 'selected' : ''}>${c}</option>`).join('')}
                      </select>
                      <select class="select" data-plan-for="${esc(r.id)}" style="flex:1;padding:6px 8px;font-size:12.5px;">
                        <option value="Mensualidad Individual" ${regChildren.length <= 1 ? 'selected' : ''}>Individual ($${state.settings?.monthlyFee ?? 400})</option>
                        <option value="Plan Hermanos" ${regChildren.length > 1 ? 'selected' : ''}>Hermanos ($${state.settings?.siblingFee ?? 300} c/u)</option>
                      </select>
                    </div>
                  </div>
                ` : `<span class="badge badge-muted">${esc(r.categoryRequested || 'General')}</span>`}
              </td>
              <td data-label="Estado"><span class="badge ${badgeCls}">${statusTxt}</span></td>
              <td class="td-stack" data-label="Acciones">
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  ${r.status === 'pending' ? `
                    <button class="btn btn-primary btn-sm" data-approve-reg="${esc(r.id)}">Aprobar</button>
                    <button class="btn btn-danger-soft btn-sm" data-reject-reg="${esc(r.id)}">Rechazar</button>
                  ` : ''}
                  <button class="btn ${r.resetRequested ? 'btn-primary' : 'btn-light'} btn-sm" data-reset-pw="${esc(r.id)}" title="Asignar contraseña temporal">
                    ${icon('key', 13)} ${r.resetRequested ? 'Asignar clave' : 'Clave'}
                  </button>
                  ${r.id !== state.user?.id ? `
                    <button class="icon-btn" style="width:30px;height:30px;" data-del-user="${esc(r.id)}" title="Eliminar cuenta de usuario">
                      ${icon('trash', 13)}
                    </button>
                  ` : ''}
                </div>
              </td>
            </tr>
          `;
        }).join('');

    tbody.querySelectorAll('[data-approve-reg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.getAttribute('data-approve-reg');
        const cat = tbody.querySelector(`[data-cat-for="${uid}"]`)?.value || 'U14';
        const plan = tbody.querySelector(`[data-plan-for="${uid}"]`)?.value || 'Mensualidad Individual';
        const linkPid = tbody.querySelector(`[data-link-for="${uid}"]`)?.value || 'new';
        withLoading(btn, () => updateRegistrationStatus(uid, 'approved', cat, plan, linkPid));
      });
    });

    tbody.querySelectorAll('[data-reject-reg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.getAttribute('data-reject-reg');
        withLoading(btn, () => updateRegistrationStatus(uid, 'rejected'));
      });
    });

    tbody.querySelectorAll('[data-reset-pw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const userObj = regs.find((x) => x.id === btn.getAttribute('data-reset-pw'));
        if (userObj) openAdminResetModal(userObj);
      });
    });

    tbody.querySelectorAll('[data-del-user]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.getAttribute('data-del-user');
        const userObj = regs.find((x) => x.id === uid);
        if (!window.confirm(`¿Eliminar la cuenta de acceso de ${userObj?.name || uid}?`)) return;
        withLoading(btn, () => deleteUserAccount(uid));
      });
    });
  };

  paintRows();

  container.querySelectorAll('[data-reset-pw]').forEach((btn) => {
    if (btn.closest('#regs-tbody')) return;
    btn.addEventListener('click', () => {
      const userObj = regs.find((x) => x.id === btn.getAttribute('data-reset-pw'));
      if (userObj) openAdminResetModal(userObj);
    });
  });

  container.querySelectorAll('[data-reg-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      regFilter = btn.getAttribute('data-reg-filter');
      renderRegistrations(container);
    });
  });

  container.querySelector('#reg-search-input')?.addEventListener('input', (e) => {
    regSearch = e.target.value;
    paintRows();

  container.querySelectorAll('[data-reset-pw]').forEach((btn) => {
    if (btn.closest('#regs-tbody')) return;
    btn.addEventListener('click', () => {
      const userObj = regs.find((x) => x.id === btn.getAttribute('data-reset-pw'));
      if (userObj) openAdminResetModal(userObj);
    });
  });
  });

  container.querySelector('#btn-export-regs')?.addEventListener('click', () => {
    const header = ['Nombre,Correo,Telefono,Perfil,Categoria,Hijo,Estado,Fecha'];
    const lines = regs.map((r) =>
      [r.name, r.email, r.phone, r.role, r.categoryRequested, r.childName, r.status, r.createdAt]
        .map((v) => `"${String(v || '').replace(/"/g, '""')}"`)
        .join(',')
    );
    const blob = new Blob([[...header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'registros-nmg-academy.csv';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Archivo CSV descargado.', 'info');
  });
}

function openAdminResetModal(userObj) {
  const tempSuggested = `NMG${Math.floor(1000 + Math.random() * 9000)}`;

  openModal(
    `
      <div class="modal-header">
        <strong style="font-size:18px;">Restablecer clave · ${esc(userObj.name)}</strong>
        <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
      </div>
      <div id="ar-body">
        <p style="margin:0 0 14px;font-size:13.5px;color:var(--ink-secondary);">
          Por seguridad la contraseña actual no se puede consultar. Aquí puedes asignar una nueva clave temporal para <strong>${esc(userObj.phone || userObj.email)}</strong> (no cambia nada hasta que presiones guardar).
        </p>
        <form id="admin-reset-form" style="display:grid;gap:14px;">
          <div>
            <label class="field-label" for="ar-pw">Nueva contraseña temporal</label>
            <input class="input tabular" id="ar-pw" minlength="6" value="${tempSuggested}" required />
          </div>
          <div style="display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;">
            <button type="button" class="btn btn-light" data-close-modal>Cancelar</button>
            <button type="submit" class="btn btn-primary" id="ar-submit">Guardar nueva clave</button>
          </div>
        </form>
      </div>
    `,
    (root, close) => {
      root.querySelector('#admin-reset-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const newPw = root.querySelector('#ar-pw').value.trim();
        withLoading(root.querySelector('#ar-submit'), async () => {
          const ok = await adminResetUserPassword(userObj.id, newPw);
          if (!ok) return;
          const wa = buildWhatsappUrl(
            userObj.phone,
            `Hola ${userObj.name}, tu clave de acceso en NMG Academy ha sido restablecida a: ${newPw}`
          );
          const body = root.querySelector('#ar-body');
          if (!body) {
            close();
            return;
          }
          body.innerHTML = `
            <div style="padding:14px;border-radius:12px;background:var(--surface-subtle);border:1px solid var(--border);margin-bottom:16px;">
              <div style="font-size:12.5px;color:var(--ink-muted);margin-bottom:4px;">Nueva clave guardada</div>
              <div style="font-size:20px;font-weight:800;letter-spacing:0.04em;" class="tabular">${esc(newPw)}</div>
            </div>
            <div style="display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;">
              <button type="button" class="btn btn-light" id="ar-copy">Copiar clave</button>
              ${wa ? `<a class="btn btn-light" href="${esc(wa)}" target="_blank" rel="noopener">Enviar por WhatsApp</a>` : ''}
              <button type="button" class="btn btn-primary" data-close-modal>Listo</button>
            </div>
          `;
          body.querySelector('[data-close-modal]')?.addEventListener('click', close);
          body.querySelector('#ar-copy')?.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(newPw);
              showToast('Clave copiada al portapapeles.', 'success');
            } catch {
              showToast(`Clave: ${newPw}`, 'info');
            }
          });
        });
      });
    }
  );
}
