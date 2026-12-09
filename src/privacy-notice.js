import { icon } from './icons.js?v=26';
import { esc } from './utils.js?v=26';

export const PRIVACY_NOTICE_VERSION = '2026-12-BORRADOR-v1';

export function buildPrivacyNoticeModalHtml(legalResponsible) {
  return `
    <div class="modal-header">
      <strong style="font-size:17px;">Aviso de Privacidad · BORRADOR</strong>
      <button class="icon-btn" data-close-modal>${icon('close', 15)}</button>
    </div>
    <div style="display:grid;gap:10px;font-size:13.5px;line-height:1.55;color:var(--ink-secondary);max-height:62vh;overflow-y:auto;">
      <div class="badge badge-warning" style="justify-self:start;white-space:normal;max-width:100%;line-height:1.35;">BORRADOR SUJETO A REVISIÓN LEGAL (${esc(PRIVACY_NOTICE_VERSION)})</div>
      <p style="margin:0;"><strong>Responsable:</strong> ${esc(legalResponsible)}.</p>
      <p style="margin:0;"><strong>Datos recabados:</strong> nombre del alumno y del padre/madre o tutor, número de WhatsApp/contacto de emergencia, fecha de nacimiento, categoría, notas médicas o alergias de emergencia y registro interno de asistencias y pagos.</p>
      <p style="margin:0;"><strong>Finalidades primarias:</strong> gestionar la inscripción, entrenamientos, convocatorias a torneos, atención de emergencias en cancha y control administrativo interno de mensualidades.</p>
      <p style="margin:0;"><strong>Visibilidad interna entre miembros del club:</strong> el nombre del alumno y su desempeño deportivo (puntos, asistencia, racha y sección de su categoría) se muestran a otros miembros aprobados del club dentro de la plataforma. Los datos médicos, teléfonos y pagos son privados y solo visibles para el titular/tutor vinculado y el cuerpo técnico autorizado.</p>
      <p style="margin:0;"><strong>Menores de edad y derechos ARCO:</strong> el tratamiento de datos de menores requiere el consentimiento de su padre, madre o tutor legal, quien podrá solicitar acceso, rectificación, cancelación u oposición directamente ante la administración de ${esc(legalResponsible)}.</p>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px;">
      <button type="button" class="btn btn-primary" data-close-modal>Entendido</button>
    </div>
  `;
}
