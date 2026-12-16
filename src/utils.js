let activeEscHandler = null;

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeDataImageUrl(str) {
  const s = String(str ?? '');
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/.test(s) ? s : '';
}

export function cleanJersey(raw) {
  const cleaned = String(raw ?? '').replace(/-+/g, '').trim();
  if (!cleaned || cleaned.toLowerCase() === 'por definir') return '';
  return cleaned;
}

export function closeActiveModal() {
  const root = document.getElementById('modal-root');
  if (root) root.innerHTML = '';
  if (activeEscHandler) {
    document.removeEventListener('keydown', activeEscHandler);
    activeEscHandler = null;
  }
}

export function openModal(html, onBind) {
  const root = document.getElementById('modal-root');
  if (!root) return;
  closeActiveModal();

  root.innerHTML = `<div class="modal-backdrop" id="modal-backdrop">
    <div class="modal-card" role="dialog" aria-modal="true">${html}</div>
  </div>`;

  activeEscHandler = (e) => {
    if (e.key === 'Escape') closeActiveModal();
  };
  document.addEventListener('keydown', activeEscHandler);

  root.querySelector('#modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeActiveModal();
  });
  root.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', closeActiveModal);
  });

  if (onBind) onBind(root, closeActiveModal);
}

export async function withLoading(btn, fn) {
  if (!btn || btn.disabled) return;
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.style.opacity = '0.68';
  try {
    await fn();
  } finally {
    if (btn.isConnected) {
      btn.disabled = false;
      btn.style.opacity = '';
      btn.innerHTML = originalHtml;
    }
  }
}

export function paymentBadgeClass(status) {
  switch (status) {
    case 'Pagado':
      return 'badge-success';
    case 'En revisión':
      return 'badge-purple';
    case 'Pendiente':
      return 'badge-warning';
    case 'Parcial':
      return 'badge-info';
    case 'Vencido':
      return 'badge-danger';
    default:
      return 'badge-muted';
  }
}

export function logoTag(size = 44) {
  return `<span class="logo-circle" style="width:${size}px;height:${size}px;">
    <img src="./assets/nmg-logo.jpg" alt="NMG Academy" />
  </span>`;
}

export function todayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function buildWhatsappUrl(phone, text) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) digits = `52${digits}`;
  if (digits.length < 10) return '';
  const query = text ? `?text=${encodeURIComponent(text)}` : '';
  return `https://wa.me/${digits}${query}`;
}

export function scoreRingSvg(score, size = 76, darkBg = false) {
  const clamped = Math.max(0, Math.min(100, Number(score) || 0));
  const stroke = 6;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (clamped / 100) * c;
  const trackColor = darkBg ? 'rgba(255,255,255,0.16)' : 'rgba(139,92,246,0.16)';
  const barColor = darkBg ? '#c084fc' : 'var(--brand, #541b8f)';
  const textColor = darkBg ? '#ffffff' : 'var(--ink, #101828)';

  return `
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="flex-shrink:0;">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${trackColor}" stroke-width="${stroke}" />
      <circle
        cx="${size / 2}"
        cy="${size / 2}"
        r="${r}"
        fill="none"
        stroke="${barColor}"
        stroke-width="${stroke}"
        stroke-linecap="round"
        stroke-dasharray="${c.toFixed(1)}"
        stroke-dashoffset="${offset.toFixed(1)}"
        transform="rotate(-90 ${size / 2} ${size / 2})"
      />
      <text
        x="50%"
        y="50%"
        dominant-baseline="central"
        text-anchor="middle"
        fill="${textColor}"
        font-family="Outfit, Plus Jakarta Sans, sans-serif"
        font-weight="800"
        font-size="${Math.round(size * 0.29)}"
      >${clamped}</text>
    </svg>
  `;
}

export function sessionMatchesCategory(sessionCat, playerCat) {
  const sc = String(sessionCat || '').trim();
  if (!sc) return false;
  if (sc === 'Todas') return true;
  return sc.split(',').map((s) => s.trim()).includes(String(playerCat || '').trim());
}

export function sortSessionsChronologically(sessions = [], today = todayIso()) {
  const rank = (s) => {
    if (s.status === 'Cancelada') return 3;
    if (s.status === 'Completada') return 2;
    if ((s.date || '') >= today) return 0;
    return 1;
  };
  return [...sessions].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    const da = String(a.date || '');
    const db = String(b.date || '');
    if (ra <= 1) {
      if (da !== db) return da.localeCompare(db);
      return String(a.time || '').localeCompare(String(b.time || ''));
    }
    if (da !== db) return db.localeCompare(da);
    return String(b.id || '').localeCompare(String(a.id || ''));
  });
}

export function formatDisplayName(str) {
  const s = String(str ?? '').trim();
  if (!s) return '';
  const minor = new Set(['de', 'del', 'la', 'las', 'los', 'y']);
  return s
    .split(/\s+/)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && minor.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

export function streakFlameHtml(streak = 0, label = '') {
  const n = Number(streak) || 0;
  const active = n > 0;
  const uid = active ? 'flame-grad-on' : 'flame-grad-off';
  const svg = `
    <svg class="streak-flame ${active ? 'active' : 'muted'}" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="flame-grad-on" x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stop-color="#ff2d55"/>
          <stop offset="55%" stop-color="#ff7a00"/>
          <stop offset="100%" stop-color="#ffd60a"/>
        </linearGradient>
        <linearGradient id="flame-grad-off" x1="0%" y1="100%" x2="0%" y2="0%">
          <stop offset="0%" stop-color="#94a3b8"/>
          <stop offset="100%" stop-color="#cbd5e1"/>
        </linearGradient>
      </defs>
      <path fill="url(#${uid})" d="M12.5 2.2c.3 2.7-1.1 4.6-2.5 6.1-1.3 1.4-2.3 2.6-2.3 4.4 0 2.6 2 4.6 4.4 4.6 2.7 0 4.6-2.1 4.6-4.9 0-2.1-1-3.8-2.2-5.1-.1 1.3-.8 2.2-1.7 2.7.4-1.9.1-4.9-.3-7.8zM12 22c-4.4 0-7.7-3.2-7.7-7.7 0-3 1.7-5.5 3.6-7.6 1.5-1.6 3-3.2 3.1-5.4 0-.4.5-.6.8-.3 3.4 2.7 6.9 6.7 6.9 12.1C18.7 18.6 15.8 22 12 22z"/>
      ${active ? `<path class="streak-flame-core" fill="#fff7cc" d="M12 19.6c-1.8 0-3.1-1.3-3.1-3.1 0-1.4.8-2.4 1.7-3.4.6-.7 1.2-1.4 1.3-2.4 1.2 1.1 2.9 2.9 2.9 5.3 0 2-1.2 3.6-2.8 3.6z"/>` : ''}
    </svg>
  `;
  return `
    <span class="streak-badge ${active ? 'is-active' : ''}">
      ${svg}
      <strong class="tabular">${n}</strong>${label ? ` <span>${esc(label)}</span>` : ''}
    </span>
  `;
}
