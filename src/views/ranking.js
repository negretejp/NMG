import { icon } from '../icons.js?v=26';
import {
  CATEGORIES,
  getLinkedChildren,
  getSelectedParentChildId,
  getState,
  isApprovedCoach,
  setSelectedParentChildId,
  setTab,
} from '../store.js?v=38';
import { esc } from '../utils.js?v=26';

let selectedCategory = 'General';
let selectedMetric = 'points';

const METRICS = [
  { id: 'points', label: 'Puntos NMG', unit: 'pts' },
  { id: 'rating', label: 'Nivel técnico', unit: '/100' },
  { id: 'consistency', label: 'Constancia', unit: '%' },
  { id: 'tiro', label: 'Mejor tiro', unit: '/100' },
  { id: 'defensa', label: 'Mejor defensa', unit: '/100' },
];

function computePoints(p) {
  if (typeof p.points === 'number') return p.points;
  return (Number(p.rating) || 0) * 10 + (Number(p.attendanceRate) || 0) * 3 + (Number(p.streak) || 0) * 15;
}

function getMetricValue(p, metricId) {
  switch (metricId) {
    case 'rating':
      return Number(p.rating) || 0;
    case 'consistency':
      return Number(p.attendanceRate) || 0;
    case 'tiro':
      return Number(p.skills?.tiro) || 0;
    case 'defensa':
      return Number(p.skills?.defensa) || 0;
    default:
      return computePoints(p);
  }
}

function formatMetricDisplay(val, metricId) {
  if (metricId === 'points') return `${val.toLocaleString('es-MX')} pts`;
  if (metricId === 'consistency') return `${val}%`;
  return `${val}/100`;
}

function sortLeaderboard(entries, metricId) {
  return [...entries].sort((a, b) => {
    const diff = getMetricValue(b, metricId) - getMetricValue(a, metricId);
    if (diff !== 0) return diff;
    if (metricId === 'consistency' && (b.streak || 0) !== (a.streak || 0)) {
      return (b.streak || 0) - (a.streak || 0);
    }
    const ptsDiff = computePoints(b) - computePoints(a);
    if (ptsDiff !== 0) return ptsDiff;
    return String(a.name).localeCompare(String(b.name), 'es');
  });
}

export function renderRanking(container) {
  const state = getState();
  const isCoach = isApprovedCoach();
  const role = state.user?.role;

  const rawSource =
    Array.isArray(state.leaderboard) && state.leaderboard.length > 0
      ? state.leaderboard
      : (state.players || []).filter((p) => p.activeStatus !== 'Baja');

  const linkedChildren = role === 'parent' ? getLinkedChildren() : [];
  const activeChild =
    role === 'parent'
      ? linkedChildren.find((c) => c.id === getSelectedParentChildId()) || linkedChildren[0]
      : null;

  const highlightIds = new Set();
  let focusPlayerId = null;
  if (role === 'player' && state.user.playerId) {
    highlightIds.add(state.user.playerId);
    focusPlayerId = state.user.playerId;
  } else if (role === 'parent') {
    linkedChildren.forEach((c) => highlightIds.add(c.id));
    focusPlayerId = activeChild?.id || null;
  }

  const filtered =
    selectedCategory === 'General'
      ? rawSource
      : rawSource.filter((p) => p.category === selectedCategory);

  const ranked = sortLeaderboard(filtered, selectedMetric);
  const activeMetricMeta = METRICS.find((m) => m.id === selectedMetric) || METRICS[0];
  const topVal = ranked.length > 0 ? Math.max(1, getMetricValue(ranked[0], selectedMetric)) : 1;

  // Compute personal competitive standing across the current view (or fallback to General if filtered out)
  const globalRanked = sortLeaderboard(rawSource, selectedMetric);
  const inCurrentIdx = focusPlayerId ? ranked.findIndex((p) => p.id === focusPlayerId) : -1;
  const standingList = inCurrentIdx >= 0 ? ranked : globalRanked;
  const myIdx = focusPlayerId ? standingList.findIndex((p) => p.id === focusPlayerId) : -1;
  const myEntry = myIdx >= 0 ? standingList[myIdx] : null;
  const standingScopeLabel =
    inCurrentIdx >= 0 && selectedCategory !== 'General' ? selectedCategory : 'General';

  let challengeHtml = '';
  if (myEntry) {
    const myRank = myIdx + 1;
    const myVal = getMetricValue(myEntry, selectedMetric);
    let rivalMsg = '';
    if (myRank === 1) {
      const runnerUp = standingList[1];
      if (runnerUp) {
        const lead = Math.max(0, myVal - getMetricValue(runnerUp, selectedMetric));
        rivalMsg = `Líder actual · Ventaja de +${lead.toLocaleString('es-MX')} ${activeMetricMeta.unit === 'pts' ? 'pts' : 'pts'} sobre #2 ${esc(runnerUp.name.split(' ')[0])}`;
      } else {
        rivalMsg = 'Líder actual de esta categoría';
      }
    } else {
      const ahead = standingList[myIdx - 1];
      const diff = Math.max(1, getMetricValue(ahead, selectedMetric) - myVal + 1);
      const unitWord = selectedMetric === 'points' ? 'pts' : selectedMetric === 'consistency' ? '% de asistencia' : 'pts de nivel';
      rivalMsg = `A solo <strong>${diff.toLocaleString('es-MX')} ${unitWord}</strong> de superar a <strong>#${myRank - 1} ${esc(ahead.name)}</strong>`;
    }

    challengeHtml = `
      <div class="ranking-my-banner">
        <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
          <span class="ranking-my-pos">#${myRank}</span>
          <div>
            <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--brand);">
              ${role === 'player' ? 'Tu posición' : 'Posición de tu hijo(a)'} · Ranking ${esc(standingScopeLabel)}
            </div>
            <strong style="font-size:17px;color:var(--ink);">${esc(myEntry.name)}</strong>
            <span style="font-size:13.5px;color:var(--ink-muted);margin-left:6px;">${esc(myEntry.category)} · #${esc(myEntry.jersey)}</span>
          </div>
        </div>
        <div class="ranking-my-target">
          <span class="tabular" style="font-size:18px;font-weight:800;color:var(--ink);display:block;">
            ${formatMetricDisplay(myVal, selectedMetric)}
          </span>
          <span style="font-size:13px;color:var(--ink-secondary);">${rivalMsg}</span>
        </div>
      </div>
    `;
  }

  const podiumItems = ranked.slice(0, 3);

  container.innerHTML = `
    <div class="section-stack">
      <div class="page-header" style="margin-bottom:0;">
        <div>
          <h1 class="page-title">Ranking de Jugadores</h1>
          <p class="page-subtitle">
            Clasificación pública de NMG Academy. Asiste sin faltar y mejora tus evaluaciones para subir posiciones.
          </p>
        </div>
        ${isCoach ? `
          <button class="btn btn-primary btn-sm" id="ranking-eval-btn">
            ${icon('trophy', 15)} Evaluar plantel
          </button>
        ` : `
          <span class="badge badge-purple" style="padding:6px 12px;font-size:12px;">
            Fórmula: Nivel×10 + Asist.×3 + Seguidas×15
          </span>
        `}
      </div>

      ${role === 'parent' && linkedChildren.length > 1 ? `
        <div class="pill-bar">
          ${linkedChildren.map((c) => `
            <button class="filter-pill ${c.id === activeChild?.id ? 'active' : ''}" data-rank-child="${esc(c.id)}">
              ${esc(c.name)} · ${esc(c.category)}
            </button>
          `).join('')}
        </div>
      ` : ''}

      ${challengeHtml}

      <div class="card ranking-controls">
        <div class="pill-bar" aria-label="Filtrar por categoría">
          ${['General', ...CATEGORIES].map((cat) => `
            <button class="filter-pill ${selectedCategory === cat ? 'active' : ''}" data-rank-cat="${esc(cat)}">
              ${cat === 'General' ? 'General (Todos)' : esc(cat)}
            </button>
          `).join('')}
        </div>

        <div class="pill-bar" aria-label="Criterio de competencia">
          ${METRICS.map((m) => `
            <button class="ranking-metric-btn ${selectedMetric === m.id ? 'active' : ''}" data-rank-metric="${esc(m.id)}">
              ${esc(m.label)}
            </button>
          `).join('')}
        </div>
      </div>

      ${ranked.length === 0 ? `
        <div class="card" style="text-align:center;padding:36px 20px;color:var(--ink-muted);">
          Aún no hay jugadores activos registrados en la categoría <strong>${esc(selectedCategory)}</strong>.
        </div>
      ` : `
        <section class="ranking-podium ranking-podium-count-${podiumItems.length}" aria-label="Podio Top 3">
          ${podiumItems.map((p, idx) => {
            const rank = idx + 1;
            const val = getMetricValue(p, selectedMetric);
            const isMine = highlightIds.has(p.id);
            return `
              <article class="ranking-podium-card rank-${rank} ${isMine ? 'is-mine' : ''}">
                <div class="ranking-podium-top">
                  <span class="ranking-medal medal-${rank}">#${rank}</span>
                  <span class="badge badge-muted">${esc(p.category)} · #${esc(p.jersey)}</span>
                </div>
                <div class="ranking-podium-avatar">${esc(p.initials)}</div>
                <strong class="ranking-podium-name">
                  ${esc(p.name)}
                  ${isMine ? `<span class="ranking-you-tag">${role === 'player' ? 'Tú' : 'Tu hijo(a)'}</span>` : ''}
                </strong>
                <span style="font-size:12.5px;color:var(--ink-muted);display:block;margin-bottom:10px;">
                  ${esc(p.position)} · ${esc(p.level)}
                </span>
                <div class="ranking-podium-score tabular">${formatMetricDisplay(val, selectedMetric)}</div>
                <div class="ranking-podium-stats">
                  <span>Nivel <strong>${p.rating}</strong></span>
                  <span>Asist. <strong>${p.attendanceRate}%</strong></span>
                  <span>Seguidas <strong>${p.streak}</strong></span>
                </div>
              </article>
            `;
          }).join('')}
        </section>

        <section class="card" style="padding:0;overflow:hidden;">
          <div class="ranking-table-head">
            <span>Pos.</span>
            <span>Jugador</span>
            <span class="hide-on-mobile" style="text-align:center;">Nivel</span>
            <span class="hide-on-mobile" style="text-align:center;">Asistencia</span>
            <span class="hide-on-mobile" style="text-align:center;">Seguidas</span>
            <span style="text-align:right;">${esc(activeMetricMeta.label)}</span>
          </div>

          <div class="ranking-rows">
            ${ranked.map((p, idx) => {
              const rank = idx + 1;
              const val = getMetricValue(p, selectedMetric);
              const pct = Math.max(8, Math.round((val / topVal) * 100));
              const isMine = highlightIds.has(p.id);
              const prevVal = idx > 0 ? getMetricValue(ranked[idx - 1], selectedMetric) : val;
              const gapFromPrev = Math.max(0, prevVal - val);

              let gapLabel = 'Líder';
              if (rank > 1) {
                gapLabel = gapFromPrev === 0 ? 'Empatado' : `-${gapFromPrev.toLocaleString('es-MX')} vs #${rank - 1}`;
              }

              return `
                <div class="ranking-row ${isMine ? 'is-mine' : ''}">
                  <div class="ranking-pos-cell">
                    <span class="ranking-pos-num ${rank <= 3 ? `top-${rank}` : ''}">${rank}</span>
                  </div>

                  <div class="ranking-player-cell">
                    <span class="avatar avatar-sm">${esc(p.initials)}</span>
                    <div style="min-width:0;">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <strong style="font-size:14.5px;color:var(--ink);">${esc(p.name)}</strong>
                        ${isMine ? `<span class="ranking-you-tag">${role === 'player' ? 'Tú' : 'Tu hijo(a)'}</span>` : ''}
                      </div>
                      <span style="font-size:12.5px;color:var(--ink-muted);display:block;">
                        ${esc(p.category)} · ${esc(p.position)} · Jersey #${esc(p.jersey)}
                        <span class="ranking-mobile-inline-stats"> · Nivel ${p.rating} · ${p.attendanceRate}% asist.</span>
                      </span>
                    </div>
                  </div>

                  <div class="hide-on-mobile tabular" style="text-align:center;font-weight:700;color:var(--ink);">
                    ${p.rating}/100
                  </div>

                  <div class="hide-on-mobile tabular" style="text-align:center;color:var(--ink-secondary);font-weight:600;">
                    ${p.attendanceRate}%
                  </div>

                  <div class="hide-on-mobile tabular" style="text-align:center;color:var(--ink-secondary);font-weight:600;">
                    ${p.streak}
                  </div>

                  <div class="ranking-score-cell">
                    <strong class="tabular" style="font-size:15px;color:var(--ink);display:block;">
                      ${formatMetricDisplay(val, selectedMetric)}
                    </strong>
                    <span class="ranking-gap-label ${rank === 1 ? 'is-leader' : ''}">${esc(gapLabel)}</span>
                    <div class="ranking-mini-bar">
                      <div class="ranking-mini-fill" style="width:${pct}%;"></div>
                    </div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </section>
      `}
    </div>
  `;

  container.querySelector('#ranking-eval-btn')?.addEventListener('click', () => setTab('roster'));

  container.querySelectorAll('[data-rank-child]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSelectedParentChildId(btn.getAttribute('data-rank-child'));
    });
  });

  container.querySelectorAll('[data-rank-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedCategory = btn.getAttribute('data-rank-cat');
      renderRanking(container);
    });
  });

  container.querySelectorAll('[data-rank-metric]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedMetric = btn.getAttribute('data-rank-metric');
      renderRanking(container);
    });
  });
}
