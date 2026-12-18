import { icon } from '../icons.js?v=26';
import {
  addComment,
  createPost,
  deleteComment,
  deletePost,
  getState,
  initialsFor,
  isApprovedCoach,
  showToast,
  togglePinPost,
  toggleReaction,
  votePoll,
} from '../store.js?v=39';
import { esc, safeDataImageUrl, sortSessionsChronologically, todayIso, withLoading } from '../utils.js?v=26';

let activeFilter = 'Todo';
let showPollFields = false;
let pendingImageDataUrl = null;

/** Resize and compress a feed photo client-side (max 1600px, JPEG 0.82) to save disk and bandwidth. */
function compressFeedImage(file, maxSide = 1600, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
        const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Invalid image'));
    };
    img.src = objectUrl;
  });
}

export function renderFeed(container) {
  const state = getState();
  const user = state.user;
  const isCoach = isApprovedCoach();

  const filters = ['Todo', 'Aviso Oficial', 'Entrenamiento', 'Partido', 'Comunidad'];
  const filteredPosts =
    activeFilter === 'Todo' ? state.posts : state.posts.filter((p) => p.tag === activeFilter);
  const safePreview = safeDataImageUrl(pendingImageDataUrl);

  const feedColumnHtml = `
    <div>
      <form class="card composer-card" id="post-composer-form">
        <div style="display:flex;gap:14px;align-items:flex-start;margin-bottom:14px;">
          <span class="avatar">${esc(initialsFor(user.name))}</span>
          <div style="flex:1;">
            <textarea
              class="textarea"
              id="post-body"
              maxlength="3000"
              placeholder="${isCoach
                ? 'Escribe un aviso o crónica para el equipo...'
                : 'Comparte algo con el equipo...'}"
              required
            ></textarea>
          </div>
        </div>

        ${safePreview ? `
          <div style="position:relative;margin-bottom:14px;">
            <img src="${safePreview}" alt="Vista previa" class="post-image" style="max-height:240px;" />
            <button type="button" class="btn btn-light btn-sm" id="remove-image-btn" style="position:absolute;top:10px;right:10px;">Quitar foto</button>
          </div>
        ` : ''}

        ${isCoach && showPollFields ? `
          <div class="poll-box">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <strong style="font-size:13.5px;">Encuesta para el equipo</strong>
              <button type="button" class="btn btn-light btn-sm" id="remove-poll-btn">Quitar</button>
            </div>
            <input class="input" id="poll-question" maxlength="220" placeholder="Pregunta de la encuesta" style="margin-bottom:10px;" />
            <div class="form-grid">
              <input class="input" id="poll-opt-1" maxlength="120" placeholder="Opción 1" />
              <input class="input" id="poll-opt-2" maxlength="120" placeholder="Opción 2" />
            </div>
          </div>
        ` : ''}

        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;">
          <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
            ${isCoach ? `
              <select class="select" id="post-tag" style="width:auto;padding:7px 12px;font-size:13px;">
                <option value="Aviso Oficial">Aviso Oficial</option>
                <option value="Entrenamiento">Entrenamiento</option>
                <option value="Partido">Partido</option>
                <option value="Comunidad">Comunidad</option>
              </select>
            ` : `<input type="hidden" id="post-tag" value="Comunidad" />`}

            <label class="btn btn-light btn-sm" style="cursor:pointer;">
              ${icon('image', 15)} Subir foto
              <input type="file" id="post-image-input" accept="image/png,image/jpeg,image/webp" hidden />
            </label>

            ${isCoach ? `
              <button type="button" class="btn btn-light btn-sm" id="toggle-poll-btn">
                ${showPollFields ? 'Ocultar encuesta' : '+ Encuesta'}
              </button>
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--ink-secondary);cursor:pointer;">
                <input type="checkbox" id="post-pinned" /> Fijar arriba
              </label>
            ` : ''}
          </div>

          <button type="submit" class="btn btn-primary btn-sm" id="post-submit-btn">
            ${icon('send', 14)} Publicar
          </button>
        </div>
      </form>

      ${filteredPosts.length === 0 ? `
        <div class="empty-state-block">
          <div class="empty-state-icon">${icon('feed', 22)}</div>
          <strong>Todavía no hay publicaciones</strong>
          <span>Sé el primero en compartir una foto o aviso con el equipo.</span>
        </div>
      ` : filteredPosts.map((post) => renderPostCard(post, user, isCoach)).join('')}
    </div>
  `;

  container.innerHTML = `
    <div class="page-header feed-hero-banner">
      <div>
        <h1 class="page-title">Muro del Club</h1>
      </div>
      <div class="pill-bar">
        ${filters.map((f) => `
          <button class="filter-pill ${activeFilter === f ? 'active' : ''}" data-feed-filter="${esc(f)}">${esc(f)}</button>
        `).join('')}
      </div>
    </div>

    ${isCoach ? `
      <div class="feed-layout">
        ${feedColumnHtml}
        <aside style="display:flex;flex-direction:column;gap:20px;">
          <div class="card">
            <strong style="font-size:15px;display:block;margin-bottom:12px;">Próximas prácticas</strong>
            <div style="display:flex;flex-direction:column;gap:12px;">
              ${sortSessionsChronologically(state.sessions, todayIso()).filter((s) => s.status !== 'Completada' && s.status !== 'Cancelada').slice(0, 3).map((s) => `
                <div style="padding-bottom:12px;border-bottom:1px solid var(--border);">
                  <strong style="font-size:13.5px;display:block;margin-bottom:2px;">${esc(s.title)}</strong>
                  <span style="font-size:12.5px;color:var(--ink-muted);">${esc(s.dateLabel)} · ${esc(s.time)}</span>
                </div>
              `).join('')}
            </div>
          </div>
        </aside>
      </div>
    ` : `
      <div class="feed-single-col">
        ${feedColumnHtml}
      </div>
    `}
  `;

  container.querySelectorAll('[data-feed-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFilter = btn.getAttribute('data-feed-filter');
      renderFeed(container);
    });
  });

  container.querySelector('#post-image-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 20_000_000) {
      showToast('La imagen no debe superar 20 MB.', 'error');
      e.target.value = '';
      return;
    }
    try {
      const compressed = await compressFeedImage(file);
      if (!compressed || compressed.length > 6_500_000) {
        showToast('La imagen es demasiado grande incluso optimizada.', 'error');
        e.target.value = '';
        return;
      }
      pendingImageDataUrl = safeDataImageUrl(compressed);
      renderFeed(container);
    } catch {
      showToast('No se pudo procesar esa imagen. Prueba con JPG, PNG o WebP.', 'error');
      e.target.value = '';
    }
  });

  container.querySelector('#remove-image-btn')?.addEventListener('click', () => {
    pendingImageDataUrl = null;
    renderFeed(container);
  });

  container.querySelector('#toggle-poll-btn')?.addEventListener('click', () => {
    showPollFields = !showPollFields;
    renderFeed(container);
  });
  container.querySelector('#remove-poll-btn')?.addEventListener('click', () => {
    showPollFields = false;
    renderFeed(container);
  });

  container.querySelector('#post-composer-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const submitBtn = container.querySelector('#post-submit-btn');
    withLoading(submitBtn, async () => {
      const body = container.querySelector('#post-body')?.value || '';
      const tag = container.querySelector('#post-tag')?.value || 'Comunidad';
      const pinned = container.querySelector('#post-pinned')?.checked || false;
      const pollQuestion = container.querySelector('#poll-question')?.value || '';
      const pollOpt1 = container.querySelector('#poll-opt-1')?.value || '';
      const pollOpt2 = container.querySelector('#poll-opt-2')?.value || '';
      const img = safeDataImageUrl(pendingImageDataUrl) || null;

      pendingImageDataUrl = null;
      showPollFields = false;

      await createPost({
        body,
        tag,
        pinned,
        imageDataUrl: img,
        pollQuestion,
        pollOptions: [pollOpt1, pollOpt2],
      });
    });
  });

  container.querySelectorAll('[data-react-post]').forEach((btn) => {
    btn.addEventListener('click', () => {
      toggleReaction(btn.getAttribute('data-react-post'), btn.getAttribute('data-react-key'));
    });
  });

  container.querySelectorAll('[data-vote-post]').forEach((btn) => {
    btn.addEventListener('click', () => {
      votePoll(btn.getAttribute('data-vote-post'), btn.getAttribute('data-vote-opt'));
    });
  });

  container.querySelectorAll('[data-pin-post]').forEach((btn) => {
    btn.addEventListener('click', () => togglePinPost(btn.getAttribute('data-pin-post')));
  });

  container.querySelectorAll('[data-delete-post]').forEach((btn) => {
    btn.addEventListener('click', () => deletePost(btn.getAttribute('data-delete-post')));
  });

  container.querySelectorAll('[data-delete-comment]').forEach((btn) => {
    btn.addEventListener('click', () =>
      deleteComment(btn.getAttribute('data-post-id'), btn.getAttribute('data-delete-comment'))
    );
  });

  container.querySelectorAll('[data-comment-form]').forEach((form) => {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const postId = form.getAttribute('data-comment-form');
      const input = form.querySelector('input');
      const btn = form.querySelector('button[type="submit"]');
      if (input && input.value.trim()) {
        const val = input.value;
        withLoading(btn, async () => {
          await addComment(postId, val);
        });
      }
    });
  });
}

function renderPostCard(post, user, isCoach) {
  const canDelete = isCoach || post.authorId === user.id;
  const totalVotes = post.poll
    ? post.poll.options.reduce((s, o) => s + o.votes, 0)
    : 0;

  return `
    <article class="card post-card ${post.pinned ? 'pinned' : ''}">
      <div class="post-header">
        <div class="post-author-row">
          <span class="avatar">${esc(post.authorInitials)}</span>
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:15px;">${esc(post.authorName)}</strong>
              <span class="badge badge-muted">${esc(post.authorRole)}</span>
              ${post.pinned ? `<span class="badge badge-purple">${icon('pin', 11)} Aviso fijado</span>` : ''}
            </div>
            <span style="font-size:12.5px;color:var(--ink-muted);">${esc(post.createdAt)}</span>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <span class="badge badge-purple">${esc(post.tag)}</span>
          ${isCoach ? `<button class="icon-btn" style="width:32px;height:32px;" title="Fijar/Desfijar" data-pin-post="${esc(post.id)}">${icon('pin', 14)}</button>` : ''}
          ${canDelete ? `<button class="icon-btn" style="width:32px;height:32px;" title="Eliminar" data-delete-post="${esc(post.id)}">${icon('trash', 14)}</button>` : ''}
        </div>
      </div>

      <div class="post-body">${esc(post.body)}</div>

      ${post.imageUrl ? `<img src="${esc(post.imageUrl)}" alt="Foto de publicación" class="post-image" loading="lazy" />` : ''}

      ${post.poll ? `
        <div class="poll-box">
          <strong style="font-size:14px;display:block;margin-bottom:4px;">${esc(post.poll.question)}</strong>
          ${post.poll.options.map((opt) => {
            const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
            const voted = post.poll.userVote === opt.id;
            return `
              <button
                type="button"
                class="poll-option-btn ${voted ? 'voted' : ''}"
                data-vote-post="${esc(post.id)}"
                data-vote-opt="${esc(opt.id)}"
              >
                <div class="poll-bar-fill" style="width:${pct}%;"></div>
                <span>${voted ? '✓ ' : ''}${esc(opt.label)}</span>
                <span class="tabular" style="font-size:12.5px;color:var(--ink-muted);">${pct}% (${opt.votes})</span>
              </button>
            `;
          }).join('')}
          <div style="font-size:12px;color:var(--ink-muted);margin-top:8px;">${totalVotes} respuestas registradas</div>
        </div>
      ` : ''}

      <div class="reactions-bar">
        <div class="reaction-group">
          ${Object.entries(post.reactions).map(([key, r]) => `
            <button
              type="button"
              class="reaction-chip ${r.active ? 'active' : ''}"
              data-react-post="${esc(post.id)}"
              data-react-key="${esc(key)}"
            >
              <span>${r.emoji}</span>
              <span class="tabular">${r.count}</span>
            </button>
          `).join('')}
        </div>
        <span style="font-size:13px;color:var(--ink-muted);">${post.comments.length} ${post.comments.length === 1 ? 'comentario' : 'comentarios'}</span>
      </div>

      <div class="comments-section">
        ${post.comments.map((c) => {
          const canDelComment = isCoach || c.authorId === currentUser.id;
          return `
            <div class="comment-item">
              <span class="avatar avatar-sm">${esc(c.initials)}</span>
              <div class="comment-bubble">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:3px;">
                  <strong>${esc(c.author)} <span style="font-weight:500;color:var(--ink-muted);font-size:12px;">· ${esc(c.role)}</span></strong>
                  <div style="display:inline-flex;align-items:center;gap:6px;">
                    <span style="font-size:11.5px;color:var(--ink-muted);">${esc(c.time)}</span>
                    ${canDelComment ? `<button type="button" class="icon-btn" style="width:24px;height:24px;" title="Eliminar comentario" data-post-id="${esc(post.id)}" data-delete-comment="${esc(c.id)}">${icon('trash', 12)}</button>` : ''}
                  </div>
                </div>
                <div>${esc(c.text)}</div>
              </div>
            </div>
          `;
        }).join('')}

        <form class="comment-form" data-comment-form="${esc(post.id)}">
          <input class="input" maxlength="800" placeholder="Escribe un comentario..." style="padding:8px 12px;font-size:13.5px;" />
          <button type="submit" class="btn btn-light btn-sm">Comentar</button>
        </form>
      </div>
    </article>
  `;
}
