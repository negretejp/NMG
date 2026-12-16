import { icon } from './icons.js?v=27';
import { esc } from './utils.js?v=26';

export const PRIVACY_NOTICE_VERSION = '2026-12-v1';

export function buildPrivacyNoticeModalHtml(clubOrResponsible) {
  const isObj = clubOrResponsible && typeof clubOrResponsible === 'object';
  const club = isObj ? clubOrResponsible : {};
  const responsible = isObj
    ? (club.legalName || '').trim() || club.clubName || 'NMG Academy'
    : String(clubOrResponsible || 'NMG Academy').trim() || 'NMG Academy';

  const customAddress = (club.privacyAddress || '').trim();
  const primaryVenue = Array.isArray(club.venues) && club.venues.length > 0 ? String(club.venues[0]).trim() : '';
  const addressText = customAddress
    || (primaryVenue
      ? `${primaryVenue} (sede deportiva de operación; domicilio fiscal/administrativo disponible con la administración del Club)`
      : 'Sede deportiva de operación de NMG Academy (domicilio administrativo disponible con la administración del Club)');

  const customEmail = (club.privacyEmail || '').trim();
  const waDigits = String(club.clubWhatsapp || '').replace(/\D/g, '');
  const contactText = customEmail && waDigits
    ? `${customEmail} · WhatsApp oficial de administración: ${waDigits}`
    : customEmail
      ? customEmail
      : waDigits
        ? `Administración del Club vía WhatsApp oficial ${waDigits} o directamente en sede`
        : 'Administración del Club directamente en sede deportiva';

  const hStyle = 'margin:8px 0 3px;font-size:13.5px;font-weight:800;color:var(--ink);';
  const pStyle = 'margin:0;';

  return `
    <div class="modal-header">
      <div>
        <strong style="font-size:17px;display:block;">Aviso de Privacidad</strong>
        <span style="font-size:11.5px;color:var(--ink-muted);">Versión ${esc(PRIVACY_NOTICE_VERSION)} · Actualizado el 15 de diciembre de 2026</span>
      </div>
      <button class="icon-btn" data-close-modal aria-label="Cerrar">${icon('close', 15)}</button>
    </div>
    <div style="display:grid;gap:10px;font-size:13px;line-height:1.55;color:var(--ink-secondary);max-height:64vh;overflow-y:auto;padding-right:4px;">
      <div>
        <div style="${hStyle}margin-top:0;">1. Responsable del tratamiento</div>
        <p style="${pStyle}"><strong>${esc(responsible)}</strong> (en adelante, “el Club”) es responsable del tratamiento de tus datos personales y de los de tu hijo(a) o pupilo(a) (“el alumno”), conforme a la Ley Federal de Protección de Datos Personales en Posesión de los Particulares (LFPDPPP).</p>
        <p style="margin:5px 0 0;"><strong>Domicilio:</strong> ${esc(addressText)}.</p>
        <p style="margin:4px 0 0;"><strong>Contacto para privacidad y derechos ARCO:</strong> ${esc(contactText)}.</p>
      </div>

      <div>
        <div style="${hStyle}">2. Datos personales que tratamos</div>
        <ul style="margin:0;padding-left:18px;display:grid;gap:4px;">
          <li><strong>Del padre, madre, tutor o jugador independiente:</strong> nombre, número de WhatsApp o teléfono (y correo electrónico, en caso de proporcionarlo) y contraseña protegida mediante hash criptográfico irreversible (nadie, incluido el Club, puede ver tu contraseña).</li>
          <li><strong>Del alumno:</strong> nombre, fecha de nacimiento, categoría, posición, nivel, plan y número de camiseta.</li>
          <li><strong>Deportivos:</strong> asistencias, avisos de inasistencia, racha, valoraciones y notas de evaluación del cuerpo técnico.</li>
          <li><strong>De pagos:</strong> concepto, monto, fecha de vencimiento, estatus y fecha y método de pago que el Club registra internamente. La plataforma no procesa cobros en línea ni recaba números de tarjeta o cuentas bancarias de las familias.</li>
          <li><strong>Imágenes:</strong> fotografías que se publiquen en el Muro del Club.</li>
          <li><strong>Técnicos:</strong> dirección IP, registros de sesión por seguridad y, si activas notificaciones push, el identificador técnico de suscripción de tu navegador o dispositivo.</li>
        </ul>
        <p style="margin:6px 0 0;padding:8px 10px;border-radius:10px;background:var(--surface-subtle);border:1px solid var(--border);color:var(--ink);">
          <strong>Datos sensibles:</strong> notas médicas o alergias de emergencia del alumno (datos de salud). Capturarlas es opcional; te pedimos únicamente lo indispensable para atender una emergencia en cancha.
        </p>
      </div>

      <div>
        <div style="${hStyle}">3. Para qué usamos tus datos</div>
        <p style="${pStyle}"><strong>Finalidades primarias (necesarias para prestar el servicio):</strong> crear y administrar tu cuenta y vincularla con el alumno; gestionar inscripción, entrenamientos, asistencia y convocatorias a torneos; llevar el control administrativo de mensualidades y enviarte recordatorios; enviarte avisos oficiales y notificaciones del Club; atender emergencias durante entrenamientos o partidos; mantener la seguridad de la plataforma y prevenir accesos no autorizados; y mostrar a compañeros aprobados de su misma categoría la ficha deportiva básica de equipo (ver sección 4).</p>
        <p style="margin:5px 0 0;"><strong>Finalidades secundarias:</strong> ninguna. No usamos tus datos para publicidad, mercadotecnia ni perfilado comercial, y no los vendemos. Si el Club deseara publicar imágenes del alumno fuera de la plataforma (redes sociales o material promocional), solicitará un consentimiento independiente que podrás negar sin afectar su inscripción.</p>
      </div>

      <div>
        <div style="${hStyle}">4. Quién puede ver tus datos dentro de la plataforma</div>
        <p style="${pStyle}">Únicamente los miembros aprobados de la misma categoría del alumno y el cuerpo técnico pueden ver su ficha deportiva básica de equipo (nombre, número de camiseta, categoría, posición, nivel, valoración general, porcentaje de asistencia y racha). Los teléfonos, notas médicas, evaluaciones detalladas y registros de pagos son estrictamente privados: solo los visualizan el titular de la cuenta vinculada y el cuerpo técnico autorizado. Las publicaciones y fotografías del Muro solo son accesibles para miembros con cuenta aprobada.</p>
      </div>

      <div>
        <div style="${hStyle}">5. Transferencias y proveedores</div>
        <p style="${pStyle}">No transferimos tus datos a terceros para fines propios. Para operar técnicamente la plataforma intervienen encargados que actúan por cuenta del Club: infraestructura de alojamiento en la nube (cuyos servidores pueden ubicarse fuera de México) y los servicios de mensajería push del sistema operativo o navegador cuando decides activarlos (Apple, Google, Mozilla o Microsoft). Solo comunicaremos datos a autoridades competentes cuando exista requerimiento legal fundado y motivado.</p>
      </div>

      <div>
        <div style="${hStyle}">6. Medidas de seguridad</div>
        <p style="${pStyle}">Aplicamos medidas administrativas, técnicas y físicas razonables: contraseñas con hash criptográfico (PBKDF2-HMAC-SHA256), transmisión cifrada (HTTPS), control de acceso por roles, límite de intentos contra accesos automatizados, sesiones con expiración y respaldos periódicos. En caso de una vulneración de seguridad que afecte de forma significativa tus derechos patrimoniales o morales, te lo informaremos de inmediato.</p>
      </div>

      <div>
        <div style="${hStyle}">7. Conservación y supresión</div>
        <p style="${pStyle}">Conservamos los datos mientras el alumno permanezca activo y tu cuenta esté vigente. Al pasar un alumno a estatus de Baja o eliminar su cuenta, sus notas médicas se suprimen del sistema (o antes, si lo solicitas), conservando únicamente la información administrativa indispensable para aclaraciones de pagos u obligaciones legales aplicables, tras lo cual se procede a su supresión.</p>
      </div>

      <div>
        <div style="${hStyle}">8. Menores de edad</div>
        <p style="${pStyle}">El tratamiento de datos de menores de edad requiere el consentimiento de quien ejerce la patria potestad o tutela. Al registrarte como padre, madre o tutor declaras contar con dicha representación legal. Si el jugador es menor de edad, su cuenta debe ser registrada o autorizada por su padre, madre o tutor, privilegiando en todo momento el interés superior de la niñez.</p>
      </div>

      <div>
        <div style="${hStyle}">9. Tu consentimiento y revocación</div>
        <p style="${pStyle}">Al marcar la casilla de aceptación en el registro otorgas tu consentimiento expreso para el tratamiento descrito en este aviso, incluidos los datos sensibles de salud que decidas capturar. Puedes revocar tu consentimiento en cualquier momento a través del medio de contacto indicado en la sección 1; ten en cuenta que la revocación respecto de finalidades primarias puede implicar que no podamos seguir prestando el servicio en la plataforma.</p>
      </div>

      <div>
        <div style="${hStyle}">10. Derechos ARCO</div>
        <p style="${pStyle}">Tú o tu representante legal pueden ejercer sin costo los derechos de <strong>Acceso, Rectificación, Cancelación u Oposición (ARCO)</strong> enviando una solicitud al contacto de la sección 1 con: (a) tu nombre y medio para recibir respuesta; (b) identificación oficial —y tratándose de menores, acreditación de patria potestad o tutela—; y (c) descripción clara de los datos y del derecho que deseas ejercer. Responderemos en un plazo máximo de 20 días hábiles y, de resultar procedente, la haremos efectiva dentro de los 15 días hábiles siguientes.</p>
      </div>

      <div>
        <div style="${hStyle}">11. Cómo limitar el uso o divulgación</div>
        <p style="${pStyle}">Puedes desactivar las notificaciones push en cualquier momento desde la campana de la aplicación o en los ajustes de tu navegador/celular. Asimismo, puedes solicitar por el canal de contacto de la sección 1 que el alumno no aparezca en listados de compañeros de categoría o que se retire cualquier fotografía en la que aparezca en el Muro.</p>
      </div>

      <div>
        <div style="${hStyle}">12. Cambios al aviso de privacidad</div>
        <p style="${pStyle}">Cualquier modificación sustancial a este aviso se publicará dentro de la plataforma indicando su nueva versión y fecha de actualización.</p>
      </div>

      <div>
        <div style="${hStyle}">13. Autoridad competente</div>
        <p style="${pStyle}">Si consideras que tu derecho a la protección de datos personales ha sido vulnerado, puedes acudir ante la <strong>Secretaría Anticorrupción y Buen Gobierno</strong>, autoridad federal competente en la materia.</p>
      </div>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px;">
      <button type="button" class="btn btn-primary" data-close-modal>Entendido</button>
    </div>
  `;
}
