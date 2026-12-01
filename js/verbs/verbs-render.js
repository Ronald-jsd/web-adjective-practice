import { store } from '../config.js'
import {
    verbsData, verbCategories,
    currentViewVerbs, currentVerbCategory,
    verbSortState, verbPaginationState,
    setCurrentVerbCategory, setCurrentViewVerbs,
    setPaginationState
} from './verbs-state.js'
import { renderVerbPagination } from './verbs-pagination.js'
import {
    applyVerbSort, applyVerbCategorySort,
    getVerbSortChoice, syncVerbSortState
} from './verbs-sort.js'
import { getFavoriteKey } from '../favorites.js'
import { renderGroupWordButton } from '../word-groups/modal.js'

let showOnlyFavoriteVerbs = false

export function filterFavoriteVerbs(verbs) {
    return showOnlyFavoriteVerbs
        ? (verbs || []).filter(verb => store.favoriteSet.has(getFavoriteKey('verb', verb.id)))
        : (verbs || [])
}

function favoriteButton(verb) {
    const favorite = store.favoriteSet.has(getFavoriteKey('verb', verb.id))
    const id = JSON.stringify(String(verb.id)).replace(/"/g, '&quot;')
    return `<button type="button" class="favorite-toggle ${favorite ? 'is-favorite' : ''}" aria-pressed="${favorite}" title="${favorite ? 'Quitar de Favoritos' : 'Marcar como importante'}" aria-label="${favorite ? 'Quitar de Favoritos' : 'Marcar como importante'}" onclick="event.stopPropagation(); window.toggleVocabularyFavorite('verb', ${id})">${favorite ? '★' : '☆'}</button>`
}

export const VERB_FIELDS = [
    { key: 'category', label: 'Categoría', isCategory: true },
    { key: 'type', label: 'Tipo' },
    { key: 'verb', label: 'Verbo' },
    { key: 'pronunciation', label: 'Pron.' },
    { key: 'translation', label: 'Traducción' },
    { key: 'example_base', label: 'Ejemplo' },
    { key: 'usage', label: 'Uso' },
    { key: 'past_simple', label: 'Past Simple' },
    { key: 'pronunciation_ps', label: 'Pron. P.S.' },
    { key: 'translation_ps', label: 'Trad. P.S.' },
    { key: 'example_ps', label: 'Ej. P.S.' },
    { key: 'past_participle', label: 'Past Part.' },
    { key: 'pronunciation_pp', label: 'Pron. P.P.' },
    { key: 'translation_pp', label: 'Trad. P.P.' },
    { key: 'example_pp', label: 'Ej. P.P.' },
    { key: 'adjective', label: 'Adjetivo' },
    { key: 'pronunciation_adj', label: 'Pron. Adj.' },
    { key: 'translation_adj', label: 'Trad. Adj.' },
    { key: 'example_adj', label: 'Ej. Adj.' },
    { key: 'example_adj_translation', label: 'Trad. Ej. Adj.' },
    { key: 'adverb', label: 'Adverbio' },
    { key: 'pronunciation_adv', label: 'Pron. Adv.' },
    { key: 'translation_adv', label: 'Trad. Adv.' },
    { key: 'example_adv', label: 'Ej. Adv.' },
    { key: 'example_adv_translation', label: 'Trad. Ej. Adv.' },
    { key: 'noun', label: 'Sustantivo' },
    { key: 'pronunciation_noun', label: 'Pron. Sust.' },
    { key: 'translation_noun', label: 'Trad. Sust.' },
    { key: 'example_noun', label: 'Ej. Sust.' },
    { key: 'example_noun_translation', label: 'Trad. Ej. Sust.' },
    { key: 'notes', label: 'Notas' }
]

const SPANISH_FIELDS = new Set([
    'translation', 'translation_ps', 'translation_pp',
    'translation_adj', 'translation_adv', 'translation_noun',
    'example_adj_translation', 'example_adv_translation', 'example_noun_translation'
])

const SORTABLE_FIELDS = new Set(['verb', 'translation', 'category'])

export function buildThead(includeCategory = true) {
    const cols = VERB_FIELDS
        .filter(f => includeCategory || !f.isCategory)
        .map(f => {
            const sortable = SORTABLE_FIELDS.has(f.key)
            const icon = verbSortState.column === f.key
                ? (verbSortState.direction === 'asc' ? ' ▲' : ' ▼')
                : ''
            return sortable
                ? `<th class="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase cursor-pointer hover:text-blue-600 transition-colors"
                       data-sort-column="${f.key}"
                       onclick="window.sortVerbsBy('${f.key}')">
                       ${f.label}<span class="sort-icon">${icon}</span>
                   </th>`
                : `<th class="px-4 py-3 text-left text-xs font-bold text-gray-600 uppercase">${f.label}</th>`
        })
        .join('')

    return `<tr><th class="px-3 py-3 text-center text-xs font-bold text-gray-600 uppercase">Importante</th>${cols}<th class="px-3 py-3 text-center text-xs font-bold text-gray-600 uppercase">Acciones</th></tr>`
}

/* Celda reutilizable por la tabla de categorías y la de búsqueda. El texto
 * largo se recorta a tres líneas y se puede abrir en una ventana flotante. */
export function buildVerbCell(v, f) {
    const value = v[f.key] || ''
    const escaped = String(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    const lang = SPANISH_FIELDS.has(f.key) ? 'es-ES' : 'en-US'

    if (f.key === 'verb') {
        const payload = {
            source: 'verb',
            itemId: v.id ? String(v.id) : null,
            word: v.verb || '',
            pronunciation: v.pronunciation || '',
            spanish: v.translation || '',
            partOfSpeech: 'Verbo',
            position: 'En cualquier posición',
            uses: v.usage || '',
            difference: v.notes || '',
            examples: v.example_base ? [{ id: `example-verb-${v.id}-0`, en: v.example_base || '', es: '' }] : [],
            context: [v.category || '', v.type || ''].filter(Boolean).join(' · ')
        }
        // Lápiz igual que en Adjetivos: abre el modal compartido. Se detiene la
        // propagación para que el toque no llegue al reordenador ni dispare audio.
        const verbIdJs = JSON.stringify(String(v.id)).replace(/"/g, '&quot;')
        const pencil = `<button type="button" class="icon-button word-edit-button" onclick="event.stopPropagation(); window.editVerbCell(this.closest('td'), 'verb', ${verbIdJs})" ondblclick="event.stopPropagation()" title="Editar verbo" aria-label="Editar ${escaped}">✏️</button>`
        return `<td class="editable-cell border-b px-4 py-3 hover:bg-gray-50 cursor-pointer text-sm" data-verb-id="${v.id}" data-field="${f.key}" data-audio-text="${escaped}" ondblclick="window.editVerbCell(this, '${f.key}', ${v.id})"><div class="verb-cell-content">${renderGroupWordButton(v.verb || '', payload, '', null, pencil)}</div></td>`
    }

    return `<td
        class="editable-cell border-b px-4 py-3 hover:bg-gray-50 cursor-pointer text-sm"
        data-verb-id="${v.id}"
        data-field="${f.key}"
        data-audio-text="${escaped}"
        data-audio-lang="${lang}"
        ondblclick="window.editVerbCell(this, '${f.key}', ${v.id})"
        onclick="window.playVerbAudio(this)"
    ><div class="verb-cell-content">${value || '<span class="text-gray-400">—</span>'}</div><button type="button" class="verb-cell-expand" contenteditable="false" title="Ver contenido completo" aria-label="Ver contenido completo" onclick="event.stopPropagation(); window.openVerbCellViewer(this.closest('td'))" ondblclick="event.stopPropagation()">⤢</button></td>`
}

export function decorateVerbCells(root = document) {
    root.querySelectorAll('.editable-cell').forEach(cell => {
        const content = cell.querySelector('.verb-cell-content')
        if (!content) return
        const text = content.textContent.trim()
        const clipped = content.scrollHeight > content.clientHeight + 2
            || text.length > 110
        cell.classList.toggle('is-truncated', clipped)
    })
}

/* Ventana flotante con el contenido completo de una celda larga. */
function openVerbCellViewer(cell) {
    if (!cell) return
    const field = cell.getAttribute('data-field') || ''
    const label = VERB_FIELDS.find(item => item.key === field)?.label || 'Contenido'
    const text = cell.getAttribute('data-audio-text') || cell.textContent.trim()
    const lang = cell.getAttribute('data-audio-lang') || 'en-US'

    document.getElementById('verb-cell-viewer')?.remove()

    const dialog = document.createElement('dialog')
    dialog.id = 'verb-cell-viewer'
    dialog.className = 'verb-cell-viewer'

    const closeDialog = () => {
        dialog.close()
        dialog.remove()
    }

    const head = document.createElement('header')
    head.className = 'verb-cell-viewer-head'
    const titles = document.createElement('div')
    titles.className = 'verb-cell-viewer-titles'
    const eyebrow = document.createElement('p')
    eyebrow.className = 'verb-cell-viewer-eyebrow'
    eyebrow.textContent = 'Contenido completo'
    const title = document.createElement('h3')
    title.textContent = label
    titles.append(eyebrow, title)
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'verb-cell-viewer-close'
    close.textContent = '×'
    close.title = 'Cerrar'
    close.setAttribute('aria-label', 'Cerrar')
    close.addEventListener('click', closeDialog)
    head.append(titles, close)

    const body = document.createElement('div')
    body.className = 'verb-cell-viewer-body'
    const quote = document.createElement('p')
    quote.textContent = text || '—'
    body.append(quote)

    const actions = document.createElement('footer')
    actions.className = 'verb-cell-viewer-actions'
    const listen = document.createElement('button')
    listen.type = 'button'
    listen.className = 'verb-cell-viewer-audio'
    listen.textContent = '▶ Escuchar'
    listen.addEventListener('click', () => {
        window.playAudioFromGlobal?.(text, lang.startsWith('es') ? 'es' : 'en')
    })
    const edit = document.createElement('button')
    edit.type = 'button'
    edit.className = 'verb-cell-viewer-edit'
    edit.textContent = '✏️ Editar'
    edit.addEventListener('click', () => {
        closeDialog()
        window.editVerbCell?.(cell, field, cell.getAttribute('data-verb-id'))
    })
    const done = document.createElement('button')
    done.type = 'button'
    done.className = 'verb-cell-viewer-done'
    done.textContent = 'Cerrar'
    done.addEventListener('click', closeDialog)
    actions.append(listen, edit, done)

    dialog.append(head, body, actions)
    dialog.addEventListener('click', event => {
        if (event.target === dialog) closeDialog()
    })
    dialog.addEventListener('cancel', event => {
        event.preventDefault()
        closeDialog()
    })
    document.body.appendChild(dialog)
    dialog.showModal()
}

window.openVerbCellViewer = openVerbCellViewer

function buildVerbRow(v, includeCategory = true) {
    const fields = VERB_FIELDS.filter(f => includeCategory || !f.isCategory)

    const cells = fields.map(f => {
        const value = v[f.key] || ''

        if (f.isCategory) {
            return `<td class="border-b px-4 py-3 text-sm font-medium text-gray-700">${value || 'Sin Categoría'}</td>`
        }

        return buildVerbCell(v, f)
    }).join('')

    const deleteCell = store.currentUser
        ? `<td class="border-b px-3 py-2 text-center"><button type="button" class="px-2 py-1 text-red-700 hover:bg-red-50 rounded" title="Eliminar este verbo" aria-label="Eliminar ${String(v.verb).replace(/"/g, '&quot;')}" onclick="event.stopPropagation(); window.deleteVerbRow(${JSON.stringify(String(v.id)).replace(/"/g, '&quot;')})">🗑️</button></td>`
        : '<td class="border-b px-3 py-2"></td>'
    return `<tr class="hover:bg-gray-50 transition-colors" data-verb-id="${v.id}"><td class="border-b px-3 py-2 text-center">${favoriteButton(v)}</td>${cells}${deleteCell}</tr>`
}

export function renderVerbTable(verbs, includeCategory = true) {
    const tbody = document.getElementById('verbs-table-body')
    if (!tbody) return

    // Primero se aplica el filtro de favoritos y después el orden elegido:
    // así «★ Solo importantes» ordena únicamente lo que queda visible.
    verbs = filterFavoriteVerbs(verbs)
    const choice = getVerbSortChoice('table')
    syncVerbSortState(choice)
    verbs = applyVerbSort(verbs, choice)
    const total = verbs?.length || 0
    const totalPages = Math.ceil(total / verbPaginationState.itemsPerPage) || 1
    const currentPage = Math.min(verbPaginationState.currentPage, totalPages)

    setPaginationState({
        currentData: verbs || [],
        totalItems: total,
        totalPages,
        currentPage
    })

    const table = tbody.closest('table')
    if (table) {
        const thead = table.querySelector('thead')
        if (thead) thead.innerHTML = buildThead(includeCategory)
    }

    const start = (currentPage - 1) * verbPaginationState.itemsPerPage
    const pageData = (verbs || []).slice(start, start + verbPaginationState.itemsPerPage)

    if (!pageData.length) {
        const visibleFieldCount = VERB_FIELDS.filter(field => includeCategory || !field.isCategory).length
        tbody.innerHTML = `<tr><td colspan="${visibleFieldCount + 2}" class="text-center py-8 text-gray-500">No hay verbos en esta categoría</td></tr>`
        renderVerbPagination()
        return
    }

    tbody.innerHTML = pageData.map(v => buildVerbRow(v, includeCategory)).join('')
    decorateVerbCells(tbody)
    renderVerbPagination()
}

export function renderVerbCategories() {
    const grid = document.getElementById('verbs-category-grid')
    if (!grid) return

    const resultsContainer = document.getElementById('verbs-search-results')
    if (resultsContainer && !resultsContainer.classList.contains('hidden')) {
        grid.classList.add('hidden')
        return
    }

    grid.classList.remove('hidden')
    grid.innerHTML = ''

    const sortRow = document.getElementById('verbs-category-sort-row')
    if (sortRow) sortRow.classList.remove('hidden')

    if (verbCategories.length === 0) {
        grid.innerHTML = '<div class="col-span-full text-center py-12 text-gray-500">No hay categorías disponibles</div>'
        return
    }

    const rows = verbCategories.map(category => {
        const visible = filterFavoriteVerbs(verbsData.filter(v => v.category === category))
        const favorites = visible.filter(v => store.favoriteSet.has(getFavoriteKey('verb', v.id))).length
        const latestCreated = visible.reduce((latest, verb) => {
            const time = new Date(verb.created_at || 0).getTime()
            return Number.isFinite(time) && time > latest ? time : latest
        }, 0)
        return { category, count: visible.length, favorites, latestCreated }
    })

    const sortedRows = applyVerbCategorySort(rows, getVerbSortChoice('category-grid'))

    sortedRows.forEach(({ category: cat, count }) => {
        const card = document.createElement('div')
        card.className = 'category-card bg-white border border-gray-200 rounded-2xl p-5 cursor-pointer text-center hover:border-gray-300'
        card.innerHTML = `
            <div class="text-4xl mb-2">📂</div>
            <h3 class="font-serif-oxford font-bold text-gray-900">${cat}</h3>
            <div class="mt-3 inline-block px-3 py-1 bg-gray-100 rounded-full text-xs text-gray-600">
                ${count} verbos
            </div>
        `
        card.onclick = () => openVerbCategory(cat)
        grid.appendChild(card)
    })
}

export function openVerbCategory(category) {
    setCurrentVerbCategory(category)
    const filtered = verbsData.filter(v => v.category === category)
    setCurrentViewVerbs(filtered)

    const grid = document.getElementById('verbs-category-grid')
    const view = document.getElementById('verbs-table-view')
    if (grid) grid.classList.add('hidden')
    if (view) view.classList.remove('hidden')

    const sortRow = document.getElementById('verbs-category-sort-row')
    if (sortRow) sortRow.classList.add('hidden')

    const title = document.getElementById('verbs-category-title')
    if (title) title.textContent = `📂 Categoría: ${category} (${filterFavoriteVerbs(filtered).length} verbos)`

    renderVerbTable(filtered)
}

window.backToVerbCategories = function () {
    const grid = document.getElementById('verbs-category-grid')
    const view = document.getElementById('verbs-table-view')
    if (grid) grid.classList.remove('hidden')
    if (view) view.classList.add('hidden')

    setCurrentVerbCategory(null)
    setCurrentViewVerbs([])

    const resultsContainer = document.getElementById('verbs-search-results')
    if (resultsContainer) resultsContainer.classList.add('hidden')

    const searchInput = document.getElementById('verbs-search-input')
    if (searchInput) searchInput.value = ''

    const previewCard = document.getElementById('verbs-ai-preview-card')
    if (previewCard) previewCard.remove()

    renderVerbCategories()
}

window.showAllVerbs = function () {
    const grid = document.getElementById('verbs-category-grid')
    const resultsContainer = document.getElementById('verbs-search-results')
    const view = document.getElementById('verbs-table-view')
    if (grid) grid.classList.add('hidden')
    if (resultsContainer) resultsContainer.classList.add('hidden')
    if (view) view.classList.remove('hidden')

    const sortRow = document.getElementById('verbs-category-sort-row')
    if (sortRow) sortRow.classList.add('hidden')

    const title = document.getElementById('verbs-category-title')
    if (title) title.textContent = `📚 Todos los verbos (${filterFavoriteVerbs(verbsData).length} total)`

    const searchInput = document.getElementById('verbs-search-input')
    if (searchInput) searchInput.value = ''

    const previewCard = document.getElementById('verbs-ai-preview-card')
    if (previewCard) previewCard.remove()

    setCurrentVerbCategory(null)
    setCurrentViewVerbs([...verbsData])

    renderVerbTable(currentViewVerbs)
}

export function showVerbAIPreview(data, query) {
    const resultsContainer = document.getElementById('verbs-search-results')
    const resultsTbody = document.getElementById('verbs-search-tbody')
    const resultsCount = document.getElementById('verbs-search-count')
    if (!resultsContainer || !resultsTbody) return

    resultsContainer.classList.remove('hidden')
    if (resultsCount) resultsCount.textContent = `✨ Verbo generado por IA para "${query}"`

    resultsTbody.innerHTML = `
        <tr>
            <td colspan="${VERB_FIELDS.length + 2}" class="text-center py-6 text-gray-400 text-sm">
                Revisa el verbo generado abajo 👇
            </td>
        </tr>
    `

    const providerLabel = data.provider === 'groq' ? '⚡ Groq (Ultra rápido)' : '🤖 Gemini'
    const safeData = JSON.stringify(data).replace(/"/g, '&quot;').replace(/'/g, '&#39;')

    let previewCard = document.getElementById('verbs-ai-preview-card')
    if (!previewCard) {
        previewCard = document.createElement('div')
        previewCard.id = 'verbs-ai-preview-card'
        const aiContainer = document.getElementById('verbs-ai-suggestion-container')
        if (aiContainer && aiContainer.parentNode) {
            aiContainer.parentNode.insertBefore(previewCard, aiContainer)
        }

    }

    previewCard.innerHTML = `
        <div class="bg-gradient-to-r from-blue-50 to-purple-50 border-2 border-blue-200 rounded-xl p-4 mb-4">
            <div class="flex items-center justify-between mb-3 flex-wrap gap-2">
                <h4 class="font-bold text-blue-900 flex items-center gap-2">
                    ✨ Verbo generado con ${providerLabel}
                    <span class="text-xs text-gray-500 font-normal">(Modelo: ${data.modelUsed || 'N/A'})</span>
                </h4>
                <button onclick="window.saveGeneratedVerb(${safeData})"
                        class="px-4 py-2 bg-green-500 text-white rounded-lg hover:bg-green-600 text-sm font-medium transition-all">
                    💾 Guardar verbo
                </button>
            </div>
            <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 text-sm bg-white p-3 rounded-lg border border-blue-100">
                <div><span class="text-gray-500">Verbo:</span> <strong>${data.verb || ''}</strong></div>
                <div><span class="text-gray-500">Pronunciación:</span> ${data.pronunciation || '—'}</div>
                <div><span class="text-gray-500">Traducción:</span> ${data.translation || '—'}</div>
                <div><span class="text-gray-500">Categoría:</span> ${data.category || '—'}</div>
                <div><span class="text-gray-500">Tipo:</span> ${data.type || '—'}</div>
                <div><span class="text-gray-500">Past Simple:</span> ${data.past_simple || '—'}</div>
                <div><span class="text-gray-500">Past Participle:</span> ${data.past_participle || '—'}</div>
                <div><span class="text-gray-500">Adjetivo:</span> ${data.adjective || '—'}</div>
                <div class="col-span-2"><span class="text-gray-500">Ejemplo:</span> ${data.example_base || '—'}</div>
            </div>
            <div class="mt-3 text-xs text-gray-400 flex gap-4 flex-wrap">
                <span>🔊 Click en cualquier palabra para escuchar</span>
                <span>✏️ Se guardará como un nuevo verbo en la base de datos</span>
            </div>
        </div>
    `
}

export function setVerbFavoriteFilter(value) {
    showOnlyFavoriteVerbs = value === 'favorites'
    const search = document.getElementById('verbs-search-results')
    if (search && !search.classList.contains('hidden')) {
        window.searchVerbs?.()
    } else if (document.getElementById('verbs-table-view')?.classList.contains('hidden')) {
        renderVerbCategories()
    } else {
        renderVerbTable(currentViewVerbs)
    }
}

function refreshVerbFavoriteView() {
    const search = document.getElementById('verbs-search-results')
    if (search && !search.classList.contains('hidden')) {
        window.searchVerbs?.()
    } else if (!document.getElementById('verbs-table-view')?.classList.contains('hidden')) {
        renderVerbTable(currentViewVerbs)
    } else {
        renderVerbCategories()
    }
}

window.setVerbFavoriteFilter = setVerbFavoriteFilter
window.addEventListener('vocabulary-favorites-changed', refreshVerbFavoriteView)