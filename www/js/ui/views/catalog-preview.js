/**
 * Vista de Validação de Catálogo (Etapa 2)
 * Permite navegar nas categorias, testar lazy loading Xtream, pesquisar no IndexedDB
 * e inspecionar o URL de stream normalizado antes da integração do leitor na Etapa 3.
 */

import { getCategories, getItemsByCategory, searchItems } from '../../core/db.js';
import { loadXtreamCategoryItems } from '../../providers/xtream-adapter.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function renderCatalogPreviewView(container, profile, ctx) {
  let activeSection = 'live';
  let activeCategory = null;
  let currentItems = [];

  container.innerHTML = `
    <div class="catalog-toolbar">
      <div class="tabs" role="tablist">
        <button type="button" class="tab-btn active" data-section="live">TV em Direto</button>
        <button type="button" class="tab-btn" data-section="movie">Filmes</button>
        <button type="button" class="tab-btn" data-section="series">Séries</button>
      </div>
      <div class="field search-box">
        <input id="catalog-search" type="search" placeholder="Pesquisar na secção atual (IndexedDB)..." />
      </div>
    </div>

    <div class="catalog-layout">
      <section class="card">
        <div class="card-header">
          <h2>Categorias</h2>
          <span id="cat-count" class="badge">0</span>
        </div>
        <div id="cat-list" class="scroll-panel"></div>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 id="items-heading">Seleciona uma categoria</h2>
          <span id="items-count" class="badge">0</span>
        </div>
        <div id="items-list" class="scroll-panel">
          <div class="empty-state">Escolhe uma categoria à esquerda para listar os streams.</div>
        </div>
        <div id="stream-inspector" class="inspector-box hidden"></div>
      </section>
    </div>
  `;

  const catListEl = container.querySelector('#cat-list');
  const catCountEl = container.querySelector('#cat-count');
  const itemsListEl = container.querySelector('#items-list');
  const itemsCountEl = container.querySelector('#items-count');
  const itemsHeadingEl = container.querySelector('#items-heading');
  const inspectorEl = container.querySelector('#stream-inspector');
  const searchInput = container.querySelector('#catalog-search');

  container.querySelectorAll('[data-section]').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('[data-section]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeSection = btn.dataset.section;
      activeCategory = null;
      searchInput.value = '';
      inspectorEl.classList.add('hidden');
      loadCategories();
    });
  });

  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const q = searchInput.value.trim();
      if (!q) {
        if (activeCategory) {
          await openCategory(activeCategory);
        } else {
          itemsHeadingEl.textContent = 'Seleciona uma categoria';
          itemsCountEl.textContent = '0';
          itemsListEl.innerHTML = '<div class="empty-state">Escolhe uma categoria à esquerda.</div>';
        }
        return;
      }

      const found = await searchItems(profile.id, activeSection, q, 150);
      itemsHeadingEl.textContent = `Resultados para "${q}"`;
      paintItems(found);
    }, 220);
  });

  async function loadCategories() {
    const categories = await getCategories(profile.id, activeSection);
    catCountEl.textContent = String(categories.length);

    if (categories.length === 0) {
      catListEl.innerHTML = '<div class="empty-state">Sem categorias nesta secção.</div>';
      itemsHeadingEl.textContent = 'Sem conteúdos';
      itemsCountEl.textContent = '0';
      itemsListEl.innerHTML = '<div class="empty-state">Nenhum item disponível.</div>';
      return;
    }

    catListEl.innerHTML = categories
      .map(
        (cat) => `
          <button type="button" class="cat-btn" data-cat-id="${escapeHtml(cat.id)}">
            <span>${escapeHtml(cat.name)}</span>
          </button>
        `
      )
      .join('');

    catListEl.querySelectorAll('.cat-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        catListEl.querySelectorAll('.cat-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const cat = categories.find((c) => c.id === btn.dataset.catId);
        if (cat) openCategory(cat);
      });
    });

    itemsHeadingEl.textContent = 'Seleciona uma categoria';
    itemsCountEl.textContent = '0';
    itemsListEl.innerHTML = '<div class="empty-state">Escolhe uma categoria à esquerda para carregar os canais.</div>';
  }

  async function openCategory(category) {
    activeCategory = category;
    itemsHeadingEl.textContent = category.name;
    inspectorEl.classList.add('hidden');

    try {
      if (profile.type === 'xtream') {
        itemsListEl.innerHTML = '<div class="empty-state">A carregar categoria do servidor Xtream...</div>';
        const { items, fromCache } = await loadXtreamCategoryItems(profile, activeSection, category);
        paintItems(items);
        if (!fromCache) {
          ctx.toast(`${items.length} itens guardados em cache local.`);
        }
      } else {
        const items = await getItemsByCategory(profile.id, activeSection, category.id, 500);
        paintItems(items);
      }
    } catch (err) {
      itemsListEl.innerHTML = `<div class="empty-state">Erro ao carregar: ${escapeHtml(err.message)}</div>`;
    }
  }

  function paintItems(items) {
    currentItems = items;
    itemsCountEl.textContent = String(items.length);

    if (items.length === 0) {
      itemsListEl.innerHTML = '<div class="empty-state">Sem itens nesta categoria.</div>';
      return;
    }

    // Limita a pré-visualização da Etapa 2 a 200 linhas visíveis (na Etapa 3 entra a Virtual List)
    const slice = items.slice(0, 200);
    itemsListEl.innerHTML = slice
      .map(
        (item, idx) => `
          <button type="button" class="item-row" data-idx="${idx}">
            ${
              item.logo
                ? `<img class="item-logo" src="${escapeHtml(item.logo)}" alt="" loading="lazy" onerror="this.style.display='none'" />`
                : '<div class="item-logo"></div>'
            }
            <div class="item-info">
              <div class="item-name">${escapeHtml(item.name)}</div>
              <div class="item-sub">${escapeHtml(item.tvgId || item.containerExt || activeSection)}</div>
            </div>
          </button>
        `
      )
      .join('');

    if (items.length > 200) {
      itemsListEl.insertAdjacentHTML(
        'beforeend',
        `<div class="muted" style="text-align:center;font-size:0.82rem;padding:8px;">
          A mostrar os primeiros 200 de ${items.length} itens (lista virtualizada na Etapa 3).
        </div>`
      );
    }

    itemsListEl.querySelectorAll('.item-row').forEach((row) => {
      row.addEventListener('click', () => {
        const item = currentItems[Number(row.dataset.idx)];
        if (!item) return;
        inspectorEl.classList.remove('hidden');
        inspectorEl.innerHTML = `
          <div><strong>${escapeHtml(item.name)}</strong> <span class="badge">${escapeHtml(item.section)}</span></div>
          <div class="mono muted">Stream ID: ${escapeHtml(item.streamId)} · EPG ID: ${escapeHtml(item.tvgId || 'N/D')}</div>
          <div class="mono">${escapeHtml(item.streamUrl)}</div>
          <div class="muted" style="font-size:0.8rem;">Pronto para reprodução no motor de vídeo da Etapa 3.</div>
        `;
      });
    });
  }

  await loadCategories();
}
