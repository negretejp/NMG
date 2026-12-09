import { icon } from '../icons.js?v=26';
import { getClubSettings, updateClubSettings } from '../store.js?v=38';
import { esc, withLoading } from '../utils.js?v=26';

export function renderSettings(container) {
  const s = getClubSettings();

  container.innerHTML = `
    <div class="section-stack">
      <div class="page-header" style="margin-bottom:0;">
        <div>
          <h1 class="page-title">Configuración del Club</h1>
          <p class="page-subtitle">Personaliza el nombre de la academia, WhatsApp directo del coach, sedes, tarifas y respaldos.</p>
        </div>
        <a class="btn btn-light btn-sm" href="/api/admin/backup" download style="text-decoration:none;">
          ${icon('download', 15)} Respaldar Base SQLite
        </a>
      </div>

      <form class="card-spacious" id="club-settings-form" style="display:grid;gap:20px;">
        <div>
          <div class="section-eyebrow">Identidad y WhatsApp</div>
          <h2 class="section-title">Contacto directo y canchas</h2>
        </div>

        <div class="form-grid">
          <div>
            <label class="field-label" for="cs-name">Nombre de la academia / club</label>
            <input class="input" id="cs-name" maxlength="100" value="${esc(s.clubName)}" required />
          </div>
          <div>
            <label class="field-label" for="cs-wa">Número de WhatsApp del Coach (10 dígitos)</label>
            <input class="input tabular" id="cs-wa" type="tel" maxlength="20" value="${esc(s.clubWhatsapp)}" placeholder="55 4100 2200" required />
          </div>
        </div>

        <div>
          <label class="field-label" for="cs-legal">Razón social (para el Aviso de Privacidad)</label>
          <input class="input" id="cs-legal" maxlength="160" value="${esc(s.legalName || '')}" placeholder="Opcional · Si se deja vacío se usará el nombre del club" />
        </div>

        <div>
          <label class="field-label" for="cs-venues">Sedes y canchas (separadas por coma)</label>
          <input class="input" id="cs-venues" maxlength="240" value="${esc(s.venues.join(', '))}" placeholder="Cancha Deportivo Sedena Huizachal, Gimnasio Norte" required />
        </div>

        <hr style="border:none;border-top:1px solid var(--border);margin:2px 0;" />

        <div>
          <div class="section-eyebrow">Agenda de Pagos (Ciclo 30 días)</div>
          <h2 class="section-title">Mensualidad única y descuento por hermanos</h2>
          <p style="margin:4px 0 0;font-size:13px;color:var(--ink-secondary);">
            No hay cobro por clases sueltas: todo alumno paga su mensualidad completa cada 30 días. Cuando hay 2 o más hermanos activos en la misma familia, el descuento se aplica automáticamente a cada hermano.
          </p>
        </div>

        <div class="form-grid">
          <div>
            <label class="field-label" for="cs-monthly">Mensualidad por alumno (MXN)</label>
            <input class="input tabular" type="number" id="cs-monthly" min="0" max="500000" value="${s.monthlyFee}" required />
          </div>
          <div>
            <label class="field-label" for="cs-sib-discount">Descuento por hermano (MXN menos a cada uno)</label>
            <input class="input tabular" type="number" id="cs-sib-discount" min="0" max="500000" value="${s.siblingDiscount ?? 100}" required />
          </div>
        </div>

        <div id="cs-fee-preview" style="padding:12px 14px;border-radius:12px;background:var(--surface-subtle);border:1px solid var(--border);font-size:13px;color:var(--ink-secondary);">
          Alumno individual: <strong style="color:var(--ink);">$${s.monthlyFee} MXN</strong> cada 30 días · Hermanos (2 o más): <strong style="color:var(--brand);">$${Math.max(0, (Number(s.monthlyFee) || 400) - (Number(s.siblingDiscount ?? 100) || 0))} MXN cada hermano</strong>.
        </div>

        <div style="display:flex;justify-content:flex-end;padding-top:8px;border-top:1px solid var(--border);">
          <button type="submit" class="btn btn-primary" id="cs-submit">
            ${icon('check', 16)} Guardar configuración
          </button>
        </div>
      </form>
    </div>
  `;

  const monthlyInp = container.querySelector('#cs-monthly');
  const sibInp = container.querySelector('#cs-sib-discount');
  const previewEl = container.querySelector('#cs-fee-preview');
  const refreshPreview = () => {
    if (!previewEl) return;
    const m = Math.max(0, Number(monthlyInp?.value) || 0);
    const d = Math.max(0, Number(sibInp?.value) || 0);
    const sf = Math.max(0, m - d);
    previewEl.innerHTML = `Alumno individual: <strong style="color:var(--ink);">$${m} MXN</strong> cada 30 días · Hermanos (2 o más): <strong style="color:var(--brand);">$${sf} MXN cada hermano</strong>.`;
  };
  monthlyInp?.addEventListener('input', refreshPreview);
  sibInp?.addEventListener('input', refreshPreview);

  container.querySelector('#club-settings-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    withLoading(container.querySelector('#cs-submit'), () =>
      updateClubSettings({
        clubName: container.querySelector('#cs-name').value,
        legalName: container.querySelector('#cs-legal').value,
        clubWhatsapp: container.querySelector('#cs-wa').value,
        venues: container.querySelector('#cs-venues').value,
        monthlyFee: container.querySelector('#cs-monthly').value,
        siblingDiscount: container.querySelector('#cs-sib-discount').value,
      })
    );
  });
}
