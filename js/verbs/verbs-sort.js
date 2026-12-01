import { store } from '../config.js'
import { getFavoriteKey } from '../favorites.js'
import {
    verbSortState, setSortState,
    verbPaginationState, setPaginationState,
    currentViewVerbs,
    verbCategories, verbsData
} from './verbs-state.js'
import {
    readSortChoice, writeSortChoice, sortByChoice,
    textAsc, textDesc, dateDesc, numberAsc, numberDesc, combineComparators, favoriteFirst
} from '../sorting.js'

const isVerbFavorite = verb => store.favoriteSet.has(getFavoriteKey('verb', verb.id))

/* Comparadores de la lista de verbos. «guide» y «relevance» conservan el
 * orden en el que llegaron los datos (guía y coincidencias de búsqueda). */
const VERB_COMPARATORS = {
    'guide': null,
    'relevance': null,
    // Los verbos generados guardan created_at; los de la guía quedan después.
    'recent': dateDesc(verb => verb.created_at),
    'favorites-first': favoriteFirst(isVerbFavorite, textAsc(verb => verb.verb)),
    'verb-asc': combineComparators(textAsc(verb => verb.verb), textAsc(verb => verb.translation)),
    'verb-desc': combineComparators(textDesc(verb => verb.verb), textAsc(verb => verb.translation)),
    'translation-asc': combineComparators(textAsc(verb => verb.translation), textAsc(verb => verb.verb)),
    'translation-desc': combineComparators(textDesc(verb => verb.translation), textAsc(verb => verb.verb)),
    'category-asc': combineComparators(textAsc(verb => verb.category), textAsc(verb => verb.verb)),
    'category-desc': combineComparators(textDesc(verb => verb.category), textAsc(verb => verb.verb))
}

/* Comparadores de las tarjetas de categoría. */
const VERB_CATEGORY_COMPARATORS = {
    'guide': null,
    'name-asc': textAsc(row => row.category),
    'name-desc': textDesc(row => row.category),
    'count-desc': combineComparators(numberDesc(row => row.count), textAsc(row => row.category)),
    'count-asc': combineComparators(numberAsc(row => row.count), textAsc(row => row.category)),
    'favorites-first': combineComparators(numberDesc(row => row.favorites), textAsc(row => row.category)),
    'recent': dateDesc(row => row.latestCreated)
}

export const VERB_SORT_SCOPES = {
    'category-grid': { key: 'verbs-category-grid', selectId: 'verbs-category-sort', fallback: 'guide' },
    'table': { key: 'verbs-table', selectId: 'verbs-table-sort', fallback: 'guide' },
    'search': { key: 'verbs-search', selectId: 'verbs-search-sort', fallback: 'relevance' }
}

export function getVerbSortChoice(scope) {
    const config = VERB_SORT_SCOPES[scope] || VERB_SORT_SCOPES.table
    return readSortChoice(config.key, config.fallback)
}

export function applyVerbSort(items, choice) {
    return sortByChoice(items, choice, VERB_COMPARATORS)
}

export function applyVerbCategorySort(rows, choice) {
    return sortByChoice(rows, choice, VERB_CATEGORY_COMPARATORS)
}

/* Mantiene las flechas de la cabecera en sintonía con el <select>. */
export function syncVerbSortState(choice) {
    if (choice === 'favorites-first') {
        setSortState({ mode: 'favorites', column: null, direction: 'asc' })
        return
    }
    if (!choice || choice === 'guide' || choice === 'relevance' || choice === 'recent') {
        setSortState({ mode: 'guide', column: null, direction: 'asc' })
        return
    }
    const match = String(choice).match(/^(verb|translation|category)-(asc|desc)$/)
    if (!match) {
        setSortState({ mode: 'column', column: 'verb', direction: 'asc' })
        return
    }
    setSortState({ mode: 'column', column: match[1], direction: match[2] })
}

export function syncVerbSortSelects() {
    Object.values(VERB_SORT_SCOPES).forEach(({ key, selectId, fallback }) => {
        const select = document.getElementById(selectId)
        if (select) select.value = readSortChoice(key, fallback)
    })
}

/* Compatibilidad con el resto de módulos: ordena por columna y dirección. */
export function sortVerbs(data, column, direction) {
    if (!data || data.length === 0) return data || []

    const getValue = {
        verb: verb => verb.verb,
        translation: verb => verb.translation,
        category: verb => verb.category
    }[column] || (verb => verb.verb)

    const compare = direction === 'desc'
        ? combineComparators(textDesc(getValue), textAsc(verb => verb.verb))
        : combineComparators(textAsc(getValue), textAsc(verb => verb.verb))

    return [...data].sort(compare)
}

export async function refreshVisibleVerbs() {
    const { renderVerbTable, renderVerbCategories } = await import('./verbs-render.js')

    const search = document.getElementById('verbs-search-results')
    const table = document.getElementById('verbs-table-view')

    if (search && !search.classList.contains('hidden')) {
        window.searchVerbs?.()
        return
    }

    if (table && !table.classList.contains('hidden')) {
        renderVerbTable(currentViewVerbs)
        return
    }

    renderVerbCategories()
}

export function initVerbSortControls() {
    Object.values(VERB_SORT_SCOPES).forEach(({ key, selectId, fallback }) => {
        const select = document.getElementById(selectId)
        if (!select || select.dataset.sortBound === '1') return

        select.dataset.sortBound = '1'
        select.value = readSortChoice(key, fallback)
        select.addEventListener('change', () => {
            writeSortChoice(key, select.value)
            syncVerbSortState(select.value)
            refreshVisibleVerbs().catch(error => {
                console.warn('No se pudo reordenar la lista de verbos:', error)
            })
        })
    })
}

/* Cabeceras clicables de la tabla de categoría y de resultados. */
window.sortVerbsBy = async function (column) {
    const search = document.getElementById('verbs-search-results')
    const isSearch = search && !search.classList.contains('hidden')
    const scope = isSearch ? 'search' : 'table'
    const { key, fallback } = VERB_SORT_SCOPES[scope]

    const current = readSortChoice(key, fallback)
    const direction = current === `${column}-asc` ? 'desc' : 'asc'
    const choice = `${column}-${direction}`

    writeSortChoice(key, choice)
    syncVerbSortState(choice)
    syncVerbSortSelects()
    await refreshVisibleVerbs()
}

export { verbCategories, verbsData, verbPaginationState, setPaginationState }
