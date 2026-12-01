import { store } from './config.js'
import { makeClickableText } from './audio.js'
import { renderGroupWordButton } from './word-groups/modal.js'
import { renderCategories } from './data.js'
import { editCell, getStatusBadge } from './editing.js'
import { getFavoriteKey } from './favorites.js'
import { matchesSearchTerms, renderExampleLines, splitCatalogExamples } from './search-utils.js'
import { isSignedIn } from './auth-required.js'
import { deriveAdjectiveDerivedFields, derivedDisplayCell } from './adjective-derived.js'
import { bindSortSelect, favoriteFirst, readSortChoice, sortByChoice, textAsc, textDesc, dateDesc, combineComparators } from './sorting.js'

const PAGE_SIZE_OPTIONS = [10, 15, 25, 50, 100]
const DEFAULT_PAGE_SIZE = 15

export let searchMode = 'partial'

function performSearch(query) {
    store.lastSearchQuery = query
    if (!query?.trim()) {
        if (store.adjectiveFavoritesOnly) showFavoriteAdjectives()
        else renderCategories(store.categoriesData)
        return
    }

    query = query.trim()
    const results = []

    const matchesSearch = (text) => matchesSearchTerms(text, query, searchMode)
    const searchFields = (values) => values
        .filter(value => value !== null && value !== undefined && String(value).trim())
        .map(String)

    // Las tarjetas personales ya se agregan por separado más abajo; evitar
    // mostrar la misma copia una vez como «DB» y otra como «Personalizadas».
    const isCustomItemId = value => String(value ?? '').startsWith('custom_')

    ;(store.categoriesData || []).forEach(cat => {
        ;(cat.subcategories || []).forEach(sub => {
            ;(sub.items || []).forEach(item => {
                if (isCustomItemId(item[5])) return
                // Solo se busca por el adjetivo en inglés o su palabra en
                // español. Los ejemplos, pronunciación y categorías quedan
                // fuera para que "at" no coincida con "Weather".
                const fields = searchFields([item[0], item[2]])

                if (fields.some(matchesSearch)) {
                    results.push({
                        category: cat.title,
                        categoryId: cat.id,
                        subcategory: sub.title,
                        subcategoryId: sub.id,
                        word: item[0],
                        pronunciation: item[1],
                        spanish: item[2],
                        example_en: item[3],
                        example_es: item[4] || '',
                        id: item[5],
                        isCustom: false,
                        itemIndex: sub.items.indexOf(item)
                    })
                }
            })
        })
    })

    if (store.currentUser && store.userCustomItems?.length > 0) {
        store.userCustomItems.forEach(customItem => {
            const fields = searchFields([customItem.word, customItem.spanish])

            if (fields.some(matchesSearch)) {
                results.push({
                    category: customItem.category || '📝 Mis Expresiones',
                    categoryId: null,
                    subcategory: customItem.subcategory || 'Personalizadas',
                    subcategoryId: null,
                    word: customItem.word,
                    pronunciation: customItem.pronunciation || '',
                    spanish: customItem.spanish,
                    example_en: customItem.example_en || '',
                    example_es: customItem.example_es || '',
                    id: `custom_${customItem.id}`,
                    isCustom: true,
                    customData: customItem,
                    created_at: customItem.created_at || '',
                    itemIndex: 0
                })
            }
        })
    }

    store.currentSearchResults = store.adjectiveFavoritesOnly
        ? results.filter(item => store.favoriteSet.has(getFavoriteKey('adjective', item.id)))
        : results
    store.searchPaginationState.currentPage = 1
    store.searchPaginationState.pageSize = store.searchPaginationState.pageSize || DEFAULT_PAGE_SIZE
    store.searchPaginationState.totalPages = Math.ceil(store.currentSearchResults.length / store.searchPaginationState.pageSize)
    renderSearchResults()
}

/* Muestra todos los adjetivos marcados como favoritos, con o sin búsqueda
 * activa, igual que hace el filtro de la pestaña de verbos. */
export function showFavoriteAdjectives() {
    const results = []

    ;(store.categoriesData || []).forEach(cat => {
        ;(cat.subcategories || []).forEach(sub => {
            ;(sub.items || []).forEach(item => {
                if (!store.favoriteSet.has(getFavoriteKey('adjective', item[5]))) return
                results.push({
                    category: cat.title,
                    categoryId: cat.id,
                    subcategory: sub.title,
                    subcategoryId: sub.id,
                    word: item[0],
                    pronunciation: item[1],
                    spanish: item[2],
                    example_en: item[3],
                    example_es: item[4] || '',
                    id: item[5],
                    isCustom: false,
                    itemIndex: sub.items.indexOf(item)
                })
            })
        })
    })

    ;(store.userCustomItems || []).forEach(customItem => {
        if (!store.favoriteSet.has(getFavoriteKey('adjective', customItem.id))) return
        results.push({
            category: customItem.category || '📝 Mis Expresiones',
            categoryId: null,
            subcategory: customItem.subcategory || 'Personalizadas',
            subcategoryId: null,
            word: customItem.word,
            pronunciation: customItem.pronunciation || '',
            spanish: customItem.spanish,
            example_en: customItem.example_en || '',
            example_es: customItem.example_es || '',
            id: `custom_${customItem.id}`,
            isCustom: true,
            customData: customItem,
            created_at: customItem.created_at || '',
            itemIndex: 0
        })
    })

    store.lastSearchQuery = results.length ? '' : '★ favoritos'
    store.currentSearchResults = results
    store.searchPaginationState.currentPage = 1
    store.searchPaginationState.pageSize = store.searchPaginationState.pageSize || DEFAULT_PAGE_SIZE
    store.searchPaginationState.totalPages = Math.ceil(results.length / store.searchPaginationState.pageSize)
    renderSearchResults()
}

export function setSearchMode(mode) {
    searchMode = mode
    const partialBtn = document.getElementById('search-mode-partial')
    const exactBtn = document.getElementById('search-mode-exact')
    const hint = document.getElementById('search-mode-hint')

    console.log('Cambiando modo a:', mode)

    if (mode === 'partial') {
        if (partialBtn) {
            partialBtn.className = 'px-4 py-1.5 rounded-md text-sm font-medium transition-all bg-amber-500 text-white'
        }
        if (exactBtn) {
            exactBtn.className = 'px-4 py-1.5 rounded-md text-sm font-medium transition-all text-gray-600 hover:bg-gray-200'
        }
        if (hint) hint.textContent = '(Empieza por: "go" encuentra "go out" y "gone")'
    } else {
        if (partialBtn) {
            partialBtn.className = 'px-4 py-1.5 rounded-md text-sm font-medium transition-all text-gray-600 hover:bg-gray-200'
        }
        if (exactBtn) {
            exactBtn.className = 'px-4 py-1.5 rounded-md text-sm font-medium transition-all bg-amber-500 text-white'
        }
        if (hint) hint.textContent = '(Palabra exacta: "go out" solo encuentra "go out")'
    }

    if (store.lastSearchQuery?.trim()) {
        performSearch(store.lastSearchQuery)
    }
}

function searchStatusPriority(item) {
    const status = store.wordStatusMap.get(String(item?.id ?? '')) || 0
    if (status === 2) return 0
    if (status === 1) return 1
    if (status === 3) return 2
    return 3
}

/* Los resultados ya vienen filtrados por «★ Solo importantes» cuando ese
 * filtro está activo; este orden se aplica sobre lo que queda visible. */
function sortedSearchResults() {
    const choice = readSortChoice('search-results', 'relevance')
    const isFavorite = item => store.favoriteSet.has(getFavoriteKey('adjective', item.id))
    return sortByChoice(store.currentSearchResults, choice, {
        'recent': dateDesc(item => item.created_at || item.customData?.created_at),
        'word-asc': textAsc(item => item.word),
        'word-desc': textDesc(item => item.word),
        'spanish-asc': combineComparators(textAsc(item => item.spanish), textAsc(item => item.word)),
        'category-asc': combineComparators(
            textAsc(item => item.category),
            textAsc(item => item.subcategory),
            textAsc(item => item.word)
        ),
        'status': combineComparators(
            (left, right) => searchStatusPriority(left) - searchStatusPriority(right),
            textAsc(item => item.word)
        ),
        'favorites-first': favoriteFirst(isFavorite, textAsc(item => item.word)),
        // «Relevancia» mantiene el orden natural de la búsqueda.
        'relevance': null
    })
}

function renderSearchResults() {
    const grid = document.getElementById('categories-grid')
    const searchDiv = document.getElementById('search-results')
    const categoryView = document.getElementById('category-view')
    const tbody = document.getElementById('search-results-tbody')
    const loading = document.getElementById('loading-indicator')

    if (!grid || !searchDiv) return

    grid.classList.add('hidden')
    if (loading) loading.classList.add('hidden')
    if (categoryView) categoryView.classList.add('hidden')
    searchDiv.classList.remove('hidden')

    const pageSize = store.searchPaginationState.pageSize || DEFAULT_PAGE_SIZE
    const orderedResults = sortedSearchResults()
    const totalResults = orderedResults.length
    const totalPages = Math.ceil(totalResults / pageSize) || 1

    if (store.searchPaginationState.currentPage > totalPages) {
        store.searchPaginationState.currentPage = totalPages
    }

    const start = (store.searchPaginationState.currentPage - 1) * pageSize
    const pageResults = orderedResults.slice(start, start + pageSize)

    const countEl = document.getElementById('search-results-count')
    const favoriteValue = store.adjectiveFavoritesOnly ? 'favorites' : 'all'
    ;['adjective-search-favorite-filter', 'adjective-global-favorite-filter', 'adjective-favorite-filter'].forEach(id => {
        const favoriteFilter = document.getElementById(id)
        if (favoriteFilter) favoriteFilter.value = favoriteValue
    })
    if (countEl) {
        const end = Math.min(start + pageSize, totalResults)
        countEl.textContent = `Mostrando ${totalResults > 0 ? start + 1 : 0}-${end} de ${totalResults} resultados`
    }

    if (tbody) {
        if (pageResults.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="12" class="py-8 text-center text-gray-500">
                        No se encontraron resultados para "<strong>${store.lastSearchQuery}</strong>"
                        <br>
                        <span class="text-xs text-gray-400">Modo: ${searchMode === 'exact' ? 'Palabra exacta' : 'Empieza por'}</span>
                    </td>
                </tr>
            `
        } else {
            tbody.innerHTML = pageResults.map(r => {
                const groupSource = r.isCustom ? "custom" : "catalog"
                const groupItemId = r.isCustom ? (String(r.id).includes("custom_") ? String(r.id).slice("custom_".length) : r.id) : String(r.id).startsWith("temp_") ? null : r.id
                const groupPayload = {
                    source: String(r.id).startsWith("temp_") ? "inline" : groupSource,
                    itemId: String(r.id).startsWith("temp_") ? null : groupItemId,
                    word: r.word || "",
                    pronunciation: r.pronunciation || "",
                    spanish: r.spanish || "",
                    partOfSpeech: "Otro",
                    position: "En cualquier posición",
                    uses: "",
                    difference: "",
                    examples: splitCatalogExamples(r.example_en, r.example_es).map((example, index) => ({
                        id: `example-${r.id}-${index}`,
                        ...example
                    })).filter(example => example.en || example.es),
                    context: [r.category || "", r.subcategory || ""].filter(Boolean).join(" · ")
                }
                const itemObj = {
                    id: r.isCustom ? r.customData?.id : r.id,
                    word: r.word,
                    pronunciation: r.pronunciation,
                    spanish: r.spanish,
                    example_en: r.example_en,
                    example_es: r.example_es,
                    isCustom: r.isCustom,
                    subcategoryId: r.subcategoryId,
                    categoryId: r.categoryId
                }
                const derived = deriveAdjectiveDerivedFields(r.word, r.pronunciation, r.spanish)
                const wordWithAudio = renderGroupWordButton(r.word || "", groupPayload, "", String(r.id).startsWith('temp_') ? null : itemObj)
                const spanishWithAudio = makeClickableText(r.spanish, 'es')
                const exampleWithAudio = renderExampleLines(r.example_en, r.example_es, 'en', makeClickableText)
                const exampleEsWithAudio = renderExampleLines(r.example_en, r.example_es, 'es', makeClickableText)

                const status = store.wordStatusMap.get(r.id.toString()) || 0
                const statusBadge = getStatusBadge(status)
                const favorite = store.favoriteSet.has(getFavoriteKey('adjective', r.id))

                const itemObjStr = JSON.stringify(itemObj).replace(/"/g, '&quot;')
                const escapedWord = r.word.replace(/'/g, "\\'")
                const escapedSpanish = r.spanish.replace(/'/g, "\\'")
                const escapedPronunciation = (r.pronunciation || '').replace(/'/g, "\\'")
                const escapedExampleEn = (r.example_en || '').replace(/'/g, "\\'")
                const escapedExampleEs = (r.example_es || '').replace(/'/g, "\\'")
                const favoriteId = JSON.stringify(String(r.id)).replace(/"/g, '&quot;')

                const deleteCell = isSignedIn()
                    ? `<td class="py-2.5 px-3 text-center">
                        <button type="button" class="px-2 py-1 text-red-700 hover:bg-red-50 rounded" title="Eliminar este término" aria-label="Eliminar ${escapedWord}" onclick="event.stopPropagation(); window.deleteAdjectiveRow(${itemObjStr})">🗑️</button>
                    </td>`
                    : `<td class="py-2.5 px-3"></td>`

                return `
                    <tr class="hover:bg-gray-50 ${r.isCustom ? 'bg-purple-50/50' : ''}">
                        <td class="py-2 px-3 text-center">
                            <button type="button" class="favorite-toggle ${favorite ? 'is-favorite' : ''}" aria-pressed="${favorite}" title="${favorite ? 'Quitar de Favoritos' : 'Marcar como importante'}" aria-label="${favorite ? 'Quitar de Favoritos' : 'Marcar como importante'}" onclick="event.stopPropagation(); window.toggleVocabularyFavorite('adjective', ${favoriteId})">${favorite ? '★' : '☆'}</button>
                        </td>
                        <td class="py-2.5 px-3 text-sm">${r.category || ''}</td>
                        <td class="py-2.5 px-3 text-sm">${r.subcategory || ''}</td>
                        <td class="py-2.5 px-3 font-bold adjective-word-col" ondblclick="window.editCell('word', '${escapedWord}', ${itemObjStr})">
                            <div class="flex items-center gap-2 flex-wrap">
                                ${wordWithAudio} ${statusBadge}
                                ${!r.isCustom ? '<span class="text-xs px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded whitespace-nowrap">📚 DB</span>' : '<span class="text-xs px-1.5 py-0.5 bg-purple-100 text-purple-700 rounded whitespace-nowrap">✏️</span>'}
                            </div>
                        </td>
                        <td class="py-2.5 px-3 text-xs font-mono text-gray-500" ondblclick="window.editCell('pronunciation', '${escapedPronunciation}', ${itemObjStr})">
                            [${r.pronunciation || ''}]
                        </td>
                        <td class="py-2.5 px-3" ondblclick="window.editCell('spanish', '${escapedSpanish}', ${itemObjStr})">
                            ${spanishWithAudio}
                        </td>
                        <td class="py-2.5 px-3 text-sm text-gray-600" ondblclick="window.editCell('example_en', '${escapedExampleEn}', ${itemObjStr})">
                            ${exampleWithAudio}
                        </td>
                        <td class="py-2.5 px-3 text-sm text-gray-600" ondblclick="window.editCell('example_es', '${escapedExampleEs}', ${itemObjStr})">
                            ${exampleEsWithAudio}
                        </td>
                        <td class="py-2.5 px-2 text-sm">${derivedDisplayCell(derived, "adverb")}</td>
                        <td class="py-2.5 px-2 text-sm">${derivedDisplayCell(derived, "comparative")}</td>
                        <td class="py-2.5 px-2 text-sm">${derivedDisplayCell(derived, "superlative")}</td>
                        ${deleteCell}
                    </tr>
                `
            }).join('')
        }
    }

    renderPaginationControls(totalPages, totalResults, pageSize)
    showAISuggestion()
}

function renderPaginationControls(totalPages, totalResults, pageSize) {
    const pagDiv = document.getElementById('search-pagination')
    if (!pagDiv) return

    const currentPage = store.searchPaginationState.currentPage

    if (totalPages <= 1 && totalResults <= pageSize) {
        pagDiv.innerHTML = `
            <div class="flex items-center justify-between w-full">
                <div class="flex items-center gap-2">
                    <span class="text-sm text-gray-600">Mostrar:</span>
                    <select id="page-size-select" class="border rounded-md px-2 py-1 text-sm bg-white">
                        ${PAGE_SIZE_OPTIONS.map(size =>
            `<option value="${size}" ${size === pageSize ? 'selected' : ''}>${size}</option>`
        ).join('')}
                    </select>
                </div>
                <span class="text-sm text-gray-500">${totalResults} resultados</span>
            </div>
        `
    } else {
        const start = (currentPage - 1) * pageSize + 1
        const end = Math.min(currentPage * pageSize, totalResults)

        let paginationHTML = `
            <div class="flex flex-col sm:flex-row items-center justify-between w-full gap-3">
                <div class="flex items-center gap-2">
                    <span class="text-sm text-gray-600">Mostrar:</span>
                    <select id="page-size-select" class="border rounded-md px-2 py-1 text-sm bg-white">
                        ${PAGE_SIZE_OPTIONS.map(size =>
            `<option value="${size}" ${size === pageSize ? 'selected' : ''}>${size}</option>`
        ).join('')}
                    </select>
                </div>
                
                <div class="flex items-center gap-2">
                    <span class="text-sm text-gray-500 mr-2">
                        ${start}-${end} de ${totalResults}
                    </span>
                    
                    <button id="first-page" ${currentPage === 1 ? 'disabled' : ''} 
                        class="px-2.5 py-1.5 border rounded-md disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50">
                        ««
                    </button>
                    <button id="prev-page" ${currentPage === 1 ? 'disabled' : ''} 
                        class="px-3 py-1.5 border rounded-md disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50">
                        ← Anterior
                    </button>
                    
                    <select id="page-select" class="border rounded-md px-2 py-1 text-sm bg-white min-w-[60px]">
                        ${Array.from({ length: totalPages }, (_, i) =>
            `<option value="${i + 1}" ${i + 1 === currentPage ? 'selected' : ''}>
                                ${i + 1}/${totalPages}
                            </option>`
        ).join('')}
                    </select>
                    
                    <button id="next-page" ${currentPage === totalPages ? 'disabled' : ''} 
                        class="px-3 py-1.5 border rounded-md disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50">
                        Siguiente →
                    </button>
                    <button id="last-page" ${currentPage === totalPages ? 'disabled' : ''} 
                        class="px-2.5 py-1.5 border rounded-md disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50">
                        »»
                    </button>
                </div>
            </div>
        `

        pagDiv.innerHTML = paginationHTML

        const addListener = (id, callback) => {
            const el = document.getElementById(id)
            if (el) el.addEventListener('click', callback)
        }

        addListener('first-page', () => {
            if (currentPage > 1) {
                store.searchPaginationState.currentPage = 1
                renderSearchResults()
            }
        })

        addListener('prev-page', () => {
            if (currentPage > 1) {
                store.searchPaginationState.currentPage--
                renderSearchResults()
            }
        })

        addListener('next-page', () => {
            if (currentPage < totalPages) {
                store.searchPaginationState.currentPage++
                renderSearchResults()
            }
        })

        addListener('last-page', () => {
            if (currentPage < totalPages) {
                store.searchPaginationState.currentPage = totalPages
                renderSearchResults()
            }
        })

        const pageSelect = document.getElementById('page-select')
        if (pageSelect) {
            pageSelect.addEventListener('change', (e) => {
                store.searchPaginationState.currentPage = parseInt(e.target.value)
                renderSearchResults()
            })
        }
    }

    const sizeSelect = document.getElementById('page-size-select')
    if (sizeSelect) {
        sizeSelect.addEventListener('change', (e) => {
            const newSize = parseInt(e.target.value)
            store.searchPaginationState.pageSize = newSize
            store.searchPaginationState.currentPage = 1
            store.searchPaginationState.totalPages = Math.ceil(store.currentSearchResults.length / newSize)
            renderSearchResults()
        })
    }
}

function showAISuggestion() {
    const aiSuggestionDiv = document.getElementById('ai-suggestion-container')
    if (!aiSuggestionDiv) return

    const totalResults = store.currentSearchResults.length
    const query = store.lastSearchQuery?.trim()

    if (totalResults === 0 && query) {
        const existingPreview = document.getElementById('ai-preview')
        if (existingPreview) existingPreview.remove()

        const aiBtn = document.getElementById('ai-generate-btn')
        if (aiBtn) {
            aiBtn.disabled = false
            aiBtn.innerHTML = `
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"></path>
                </svg>
                ✨ Generar con IA`
        }

        aiSuggestionDiv.classList.remove('hidden')
        document.getElementById('ai-search-word').textContent = query

        const noKeyWarning = document.getElementById('ai-no-key-warning')
        if (noKeyWarning) {
            import('./ai.js').then(module => {
                if (!module.hasApiKey('groq') && !module.hasApiKey('gemini')) {
                    noKeyWarning.classList.remove('hidden')
                } else {
                    noKeyWarning.classList.add('hidden')
                }
            })
        }
    } else {
        aiSuggestionDiv.classList.add('hidden')
        const existingPreview = document.getElementById('ai-preview')
        if (existingPreview) existingPreview.remove()
    }
}

// Permite que otras secciones (por ejemplo, al eliminar un término)
// vuelvan a ejecutar la búsqueda actual sin recargar la página.
window.refreshSearchResults = function () {
    const searchDiv = document.getElementById('search-results')
    if (store.lastSearchQuery?.trim() && searchDiv && !searchDiv.classList.contains('hidden')) {
        performSearch(store.lastSearchQuery)
    }
}

function initSearchPaginationState() {
    if (!store.searchPaginationState) {
        store.searchPaginationState = {
            currentPage: 1,
            pageSize: DEFAULT_PAGE_SIZE,
            totalPages: 1
        }
    }
}

export function initSearchModeListeners() {
    const partialBtn = document.getElementById('search-mode-partial')
    const exactBtn = document.getElementById('search-mode-exact')

    bindSortSelect(
        document.getElementById('search-results-sort'),
        'search-results',
        'relevance',
        () => {
            store.searchPaginationState.currentPage = 1
            const searchDiv = document.getElementById('search-results')
            if (searchDiv && !searchDiv.classList.contains('hidden')) renderSearchResults()
        }
    )

    console.log('Inicializando listeners de búsqueda...')
    console.log('partialBtn:', partialBtn)
    console.log('exactBtn:', exactBtn)

    if (partialBtn) {
        const newPartialBtn = partialBtn.cloneNode(true)
        partialBtn.parentNode.replaceChild(newPartialBtn, partialBtn)
        newPartialBtn.addEventListener('click', () => {
            setSearchMode('partial')
        })
    } else {
        console.warn('⚠️ No se encontró el botón "search-mode-partial"')
    }

    window.addEventListener('vocabulary-favorites-changed', () => {
        const searchDiv = document.getElementById('search-results')
        if (store.lastSearchQuery?.trim() && searchDiv && !searchDiv.classList.contains('hidden')) {
            performSearch(store.lastSearchQuery)
        }
    })

    if (exactBtn) {
        const newExactBtn = exactBtn.cloneNode(true)
        exactBtn.parentNode.replaceChild(newExactBtn, exactBtn)
        newExactBtn.addEventListener('click', () => {
            setSearchMode('exact')
        })
    } else {
        console.warn('⚠️ No se encontró el botón "search-mode-exact"')
    }
}

export {
    performSearch,
    renderSearchResults,
    initSearchPaginationState,
    PAGE_SIZE_OPTIONS,
    DEFAULT_PAGE_SIZE
}