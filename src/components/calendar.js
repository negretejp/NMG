import { icon } from '../icons.js?v=26';
import { formatMXN, getClubSettings, setTab } from '../store.js?v=38';
import { esc, logoTag, openModal, sessionMatchesCategory, todayIso } from '../utils.js?v=26';

const MONTHS_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

const MONTH_MAP = {
  ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5,
  jul: 6, ago: 7, sep: 8, oct: 9, nov: 10, dic: 11,
};

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

const initialDate = new Date();
let viewYear = initialDate.getFullYear();
let viewMonth = initialDate.getMonth();
let selectedIso = todayIso();

export function parseEventIsoDate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const mFull = s.match(/(\d{1,2})\s+([A-Za-zÁÉÍÓÚáéíóú]{3})\s+(\d{4})$/);
  if (mFull) {
    const day = String(Number(mFull[1])).padStart(2, '0');
    const mon = MONTH_MAP[mFull[2].toLowerCase()];
    if (mon !== undefined) {
      return `${mFull[3]}-${String(mon + 1).padStart(2, '0')}-${day}`;
    }
  }

  const mShort = s.match(/(\d{1,2})\s+([A-Za-zÁÉÍÓÚáéíóú]{3})$/);
  if (mShort) {
    const day = String(Number(mShort[1])).padStart(2, '0');
    const mon = MONTH_MAP[mShort[2].toLowerCase()];
    if (mon !== undefined) {
      return `${viewYear}-${String(mon + 1).padStart(2, '0')}-${day}`;
    }
  }
  return '';
}

export function collectCalendarEvents(state, { role, player } = {}) {
  const events = [];
  const filterCat = player ? player.category : null;

  // 1. Entrenamientos
  (state.sessions || []).forEach((s) => {
    if (s.status === 'Cancelada') return;
    if (filterCat && !sessionMatchesCategory(s.category, filterCat)) return;
    const iso = parseEventIsoDate(s.date);
    if (!iso) return;
    events.push({
      id: `ev-ses-${s.id}`,
      date: iso,
      type: 'training',
      shortTag: 'Entrenamiento',
      typeLabel: 'Entrenamiento',
      title: s.title,
      timeLabel: s.time || '',
      venue: s.venue || 'Cancha Deportivo Sedena Huizachal',
      meta: `${s.time} · ${s.venue}`,
      actionLabel: role === 'coach' ? 'Pasar lista' : 'Ver asistencia',
      tab: 'attendance',
    });
  });

  // 2. Torneos y Partidos (vinculados al calendario de Inicio con fechas ISO y descripciones opcionales)
  (state.tournaments || []).forEach((t) => {
    const tourMatchesDates = new Set();

    (t.matches || []).forEach((m) => {
      if (filterCat && m.category !== filterCat) return;
      const iso = parseEventIsoDate(m.dateIso || m.date);
      if (!iso) return;
      tourMatchesDates.add(iso);
      const score = m.nmgScore !== null ? ` · ${m.nmgScore}–${m.rivalScore}` : '';
      events.push({
        id: `ev-mat-${m.id}`,
        date: iso,
        type: 'match',
        shortTag: 'Partido',
        typeLabel: t.organizer === 'Juegos Amistosos NMG' ? 'Partido' : 'Partido Oficial',
        title: `NMG vs ${m.rival}${score}`,
        timeLabel: m.time || '',
        venue: `${m.court}${t.venue && t.venue !== m.court ? ` · ${t.venue}` : ''}`,
        meta: `${m.time} · ${m.court}`,
        description: m.description || t.description || '',
        actionLabel: 'Ver partido',
        tab: 'tournaments',
      });
    });

    // Vincular también las fechas del torneo en sí (día único o rango inicio–cierre, máx. 14 días)
    const startIso = parseEventIsoDate(t.startDate || t.dates);
    if (startIso && (!filterCat || (t.categories || []).includes(filterCat))) {
      const endIso = parseEventIsoDate(t.endDate) || startIso;
      const [sy, sm, sd] = startIso.split('-').map(Number);
      const [ey, em, ed] = endIso.split('-').map(Number);
      const startMs = Date.UTC(sy, sm - 1, sd);
      const endMs = Math.max(startMs, Date.UTC(ey, em - 1, ed));
      const spanDays = Math.min(14, Math.floor((endMs - startMs) / 86400000) + 1);

      for (let i = 0; i < spanDays; i += 1) {
        const dt = new Date(startMs + i * 86400000);
        const dayIso = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
        if (tourMatchesDates.has(dayIso)) continue;
        events.push({
          id: `ev-tour-${t.id}-${dayIso}`,
          date: dayIso,
          type: 'match',
          shortTag: 'Torneo',
          typeLabel: 'Torneo Oficial',
          title: t.name,
          timeLabel: t.feePerPlayer > 0 ? `Cuota ${formatMXN(t.feePerPlayer)}` : '',
          venue: t.venue || 'Cancha Deportivo Sedena Huizachal',
          meta: `${t.organizer}${t.feePerPlayer > 0 ? ` · Cuota ${formatMXN(t.feePerPlayer)}` : ''}`,
          description: t.description || '',
          actionLabel: 'Ver torneo',
          tab: 'tournaments',
        });
      }
    }
  });

  // 3. Fechas de pago del ciclo activo de 30 días (solo en calendario de alumnos/tutores; el coach ya tiene Agenda de Pagos)
  const seenPlayerPay = new Set();
  if (role !== 'coach') (state.payments || []).forEach((p) => {
    if (player && p.playerId !== player.id) return;
    if (p.status === 'Condonado' || String(p.concept || '').startsWith('Sesión ')) return;
    if (seenPlayerPay.has(p.playerId)) return;
    seenPlayerPay.add(p.playerId);

    const iso = parseEventIsoDate(p.dueDate);
    if (!iso) return;
    const plObj = (state.players || []).find((x) => x.id === p.playerId);
    if (!player && plObj && plObj.activeStatus === 'Baja') return;
    const who = !player && plObj ? `${plObj.name} · ` : '';
    const lastPaid = (state.payments || []).find(
      (x) => x.playerId === p.playerId && x.status === 'Pagado' && x.paidAt && !String(x.concept || '').startsWith('Sesión ')
    );
    events.push({
      id: `ev-pay-${p.id}`,
      date: iso,
      type: 'payment',
      shortTag: 'Pago',
      typeLabel: role === 'coach'
        ? (p.status === 'Pagado' ? 'Próximo cobro' : 'Toca cobrar mensualidad')
        : (p.status === 'Pagado' ? 'Próxima mensualidad' : 'Mensualidad pendiente'),
      title: `${who}Mensualidad ${formatMXN(p.amount)}`,
      actionLabel: 'Ver pagos',
      venue: '',
      meta: `${formatMXN(p.amount)}${lastPaid?.paidAt ? ` · Último pago: ${lastPaid.paidAt}` : ''}`,
      tab: 'payments',
    });
  });

  return events;
}

function renderCourtMapBanner(dayEvents) {
  const club = getClubSettings();
  const defaultVenue = club?.venues?.[0] || 'Cancha Deportivo Sedena Huizachal';
  const courtEvent = dayEvents.find((e) => e.venue);
  const activeVenue = courtEvent ? courtEvent.venue : defaultVenue;
  const activeSubtitle = courtEvent
    ? `${courtEvent.typeLabel} · ${courtEvent.title}`
    : 'Sede principal para prácticas y partidos';

  return `
    <div class="nmg-venue-banner">
      <div class="nmg-venue-icon" aria-hidden="true">
        ${icon('pin', 18)}
      </div>
      <div style="min-width:0;flex:1;">
        <span class="nmg-venue-eyebrow">Sede del día</span>
        <strong class="nmg-venue-title">${esc(activeVenue)}</strong>
        <span class="nmg-venue-sub">${esc(activeSubtitle)}</span>
      </div>
    </div>
  `;
}

function formatLongDateEs(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const days = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  return `${days[dt.getDay()]} ${d} de ${MONTHS_ES[m - 1]} ${y}`;
}

function openDayAgendaCloud(iso, dayEvents) {
  openModal(
    `
      <div class="modal-header" style="align-items:flex-start;margin-bottom:22px;">
        <div>
          <div class="section-eyebrow" style="margin-bottom:4px;">Agenda del día</div>
          <strong style="font-size:22px;display:block;color:var(--ink);line-height:1.2;">${esc(formatLongDateEs(iso))}</strong>
        </div>
        <button type="button" class="icon-btn" data-close-modal aria-label="Cerrar">✕</button>
      </div>

      ${dayEvents.length === 0 ? `
        <div style="padding:28px 24px;border-radius:16px;background:var(--surface-subtle);border:1px solid var(--border);color:var(--ink-secondary);font-size:15px;text-align:center;">
          Día libre sin actividades programadas.
        </div>
      ` : `
        <div style="display:grid;gap:16px;">
          ${dayEvents.map((ev) => `
            <div class="cal-event-item ev-border-${ev.type}" style="padding:22px 24px;border-radius:16px;display:flex;flex-direction:column;align-items:stretch;gap:16px;">
              <div>
                <span class="cal-ev-tag cal-ev-${ev.type}" style="margin-bottom:10px;display:inline-block;">${esc(ev.typeLabel)}</span>
                <strong style="display:block;font-size:17.5px;line-height:1.35;color:var(--ink);margin-bottom:10px;">${esc(ev.title)}</strong>
                <div style="display:grid;gap:6px;font-size:14px;color:var(--ink-secondary);">
                  ${ev.timeLabel ? `<div>Horario: <strong style="color:var(--ink);">${esc(ev.timeLabel)}</strong></div>` : ''}
                  ${ev.venue ? `<div>Lugar: <strong style="color:var(--ink);">${esc(ev.venue)}</strong></div>` : (!ev.timeLabel && ev.meta ? `<div>${esc(ev.meta)}</div>` : '')}
                </div>
                ${ev.description ? `
                  <p style="margin:10px 0 0;font-size:13.5px;color:var(--ink-secondary);line-height:1.55;white-space:pre-line;">${esc(ev.description)}</p>
                ` : ''}
              </div>
              ${ev.tab ? `
                <div style="display:flex;justify-content:flex-end;padding-top:12px;border-top:1px solid rgba(15,23,42,0.07);">
                  <button type="button" class="btn btn-soft btn-sm" style="padding:8px 16px;" data-cloud-go="${esc(ev.tab)}">${esc(ev.actionLabel || 'Abrir')}</button>
                </div>
              ` : ''}
            </div>
          `).join('')}
        </div>
      `}
    `,
    (root, close) => {
      root.querySelectorAll('[data-cloud-go]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tab = btn.getAttribute('data-cloud-go');
          close();
          setTab(tab);
        });
      });
    }
  );
}

export function renderCalendarSection(container, state, options = {}) {
  if (!container) return;
  const events = collectCalendarEvents(state, options);
  const eventsByDate = {};
  events.forEach((ev) => {
    if (!eventsByDate[ev.date]) eventsByDate[ev.date] = [];
    eventsByDate[ev.date].push(ev);
  });

  const firstDay = new Date(viewYear, viewMonth, 1);
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const startOffset = (firstDay.getDay() + 6) % 7;

  const cells = [];
  for (let i = 0; i < startOffset; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) {
    const iso = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    cells.push({ day: d, iso, items: eventsByDate[iso] || [] });
  }

  const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
  if (!selectedIso.startsWith(monthPrefix)) {
    const firstWithEvent = cells.find((c) => c && c.items.length > 0);
    selectedIso = firstWithEvent ? firstWithEvent.iso : `${monthPrefix}-01`;
  }

  const dayEvents = eventsByDate[selectedIso] || [];

  container.innerHTML = `
    <div class="calendar-layout">
      <div class="card calendar-card-graphic">
        <span class="logo-circle cal-bg-watermark" aria-hidden="true"><img src="./assets/nmg-logo.jpg" alt="" /></span>
        <div class="calendar-head">
          <div style="display:flex;align-items:center;gap:12px;">
            ${logoTag(38)}
            <div>
              <strong style="display:block;font-size:21px;font-weight:800;font-family:var(--font-heading);color:var(--ink);line-height:1.1;margin-bottom:2px;">Calendario del Club</strong>
              <span style="display:block;font-size:13.5px;font-weight:700;color:var(--brand);">${MONTHS_ES[viewMonth]} ${viewYear}</span>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="icon-btn" id="cal-prev" title="Mes anterior" style="width:34px;height:34px;font-weight:800;">‹</button>
            <button type="button" class="btn btn-soft btn-sm" id="cal-today" style="padding:5px 12px;min-height:34px;">Hoy</button>
            <button type="button" class="icon-btn" id="cal-next" title="Mes siguiente" style="width:34px;height:34px;font-weight:800;">›</button>
          </div>
        </div>

        <div class="calendar-weekdays">
          ${WEEKDAYS.map((w) => `<span>${w}</span>`).join('')}
        </div>

        <div class="calendar-grid">
          ${cells.map((cell) => {
            if (!cell) return `<div class="cal-cell empty"></div>`;
            const isSelected = cell.iso === selectedIso;
            const isToday = cell.iso === todayIso();
            const types = [...new Set(cell.items.map((x) => x.type))];
            const primaryItem =
              cell.items.find((x) => x.type === 'match') ||
              cell.items.find((x) => x.type === 'training') ||
              cell.items[0] ||
              null;
            const primaryType = primaryItem ? primaryItem.type : '';
            const tooltip = cell.items.map((x) => x.typeLabel).join(' · ');
            const iconSvgs = {
              training: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="12" rx="2"/><rect x="8.5" y="7" width="7" height="5"/><path d="M8.5 15l1.5 6h4l1.5-6"/></svg>`,
              match: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`,
              payment: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>`,
            };

            return `
              <button
                type="button"
                class="cal-cell ${primaryType ? `has-${primaryType}` : ''} ${isSelected ? 'selected' : ''} ${isToday ? 'today' : ''}"
                data-cal-date="${cell.iso}"
                ${tooltip ? `title="${esc(tooltip)}"` : ''}
              >
                <span class="cal-day-num tabular">${cell.day}</span>
                ${types.length > 0 ? `
                  <span class="cal-icons-row">
                    ${types.slice(0, 2).map((t) => `<span class="cal-icon-pill badge-${t}" aria-hidden="true">${iconSvgs[t] || ''}</span>`).join('')}
                    ${cell.items.length > 1 && types.length === 1 ? `<span class="cal-count-dot tabular">${cell.items.length}</span>` : ''}
                  </span>
                ` : `<span class="cal-dots"></span>`}
              </button>
            `;
          }).join('')}
        </div>

        <div class="calendar-legend">
          <span><i class="cal-swatch swatch-today"></i> Hoy</span>
          <span><span class="cal-legend-icon badge-training"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="12" rx="2"/><rect x="8.5" y="7" width="7" height="5"/><path d="M8.5 15l1.5 6h4l1.5-6"/></svg></span> Entrenamientos</span>
          <span><span class="cal-legend-icon badge-match"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg></span> Partidos y Torneos</span>
          ${options.role !== 'coach' ? '<span><span class="cal-legend-icon badge-payment"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg></span> Fechas de pago</span>' : ''}
        </div>
      </div>
    </div>
  `;

  container.querySelector('#cal-prev')?.addEventListener('click', () => {
    viewMonth -= 1;
    if (viewMonth < 0) {
      viewMonth = 11;
      viewYear -= 1;
    }
    renderCalendarSection(container, state, options);
  });

  container.querySelector('#cal-next')?.addEventListener('click', () => {
    viewMonth += 1;
    if (viewMonth > 11) {
      viewMonth = 0;
      viewYear += 1;
    }
    renderCalendarSection(container, state, options);
  });

  container.querySelector('#cal-today')?.addEventListener('click', () => {
    const now = new Date();
    viewYear = now.getFullYear();
    viewMonth = now.getMonth();
    selectedIso = todayIso();
    renderCalendarSection(container, state, options);
  });

  container.querySelectorAll('[data-cal-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedIso = btn.getAttribute('data-cal-date');
      renderCalendarSection(container, state, options);
      openDayAgendaCloud(selectedIso, eventsByDate[selectedIso] || []);
    });
  });

  container.querySelectorAll('[data-cal-go]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setTab(btn.getAttribute('data-cal-go'));
    });
  });
}
