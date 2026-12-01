import { store } from './config.js'
import { showToast } from './cache.js'
import { loadUserCustomItems } from './auth.js'
import { loadCategoriesFromSupabase, updateCachedCategories } from './data.js'
import { cacheRow, removeCachedRow, readCachedRow, TABLES } from './offline/cache.js'
import { queueChange, isOnline } from './offline/sync.js'
import { requireSession } from './auth-required.js'

const ITEM_FIELD_INDEX = {
    word: 0,
    pronunciation: 1,
    spanish: 2,
    example_en: 3,
    example_es: 4
}

function updateItemInSnapshot(snapshot, idKey, field, value) {
    const index = ITEM_FIELD_INDEX[field]
    if (index === undefined) return

    for (const category of snapshot) {
        for (const subcategory of category.subcategories || []) {
            for (const row of subcategory.items || []) {
                if (String(row[5]) === String(idKey)) {
                    row[index] = value
                }
            }
        }
    }
}

function removeItemFromSnapshot(snapshot, idKey) {
    for (const category of snapshot) {
        for (const subcategory of category.subcategories || []) {
            subcategory.items = (subcategory.items || []).filter(row => String(row[5]) !== String(idKey))
        }
    }
}

async function refreshCategoryViewFromLocalCopy() {
    const newData = await loadCategoriesFromSupabase(true, { preferSnapshot: true })
    store.categoriesData = newData

    // Si el usuario está viendo los resultados de una búsqueda, se refrescan
    // con los datos locales recién actualizados (sin cambiar de vista).
    const searchDiv = document.getElementById('search-results')
    if (searchDiv && !searchDiv.classList.contains('hidden')) {
        window.refreshSearchResults?.()
        return newData
    }

    const categoryView = document.getElementById('category-view')
    const categoryViewVisible = categoryView && !categoryView.classList.contains('hidden')
    if (!store.currentCategoryData || !categoryViewVisible) return newData

    const updatedCategory = newData.find(category => String(category.id) === String(store.currentCategoryData.id))
    if (updatedCategory) {
        store.currentCategoryData = updatedCategory
        const { openCategoryView } = await import('./category-view.js')
        openCategoryView(updatedCategory)
    }
    return newData
}

/* Modal de edición compartido (Adjetivos y Verbos). Nunca muta la celda: solo
 * devuelve el nuevo valor o null al cancelar/escape, así no quedan selecciones
 * ni rectángulos marcados en la tabla. */
function openInlineEditor(fieldName, currentValue, field, options = {}) {
    return new Promise((resolve, reject) => {
        const multiline = options.multiline ?? (
            field === 'example_en' || field === 'example_es' || field === 'spanish'
        )
        const dialog = document.createElement('dialog')
        dialog.className = 'inline-edit-dialog'

        const shell = document.createElement('form')
        shell.method = 'dialog'
        shell.className = 'inline-edit-shell'

        const header = document.createElement('header')
        header.className = 'inline-edit-header'
        const title = document.createElement('h3')
        title.className = 'inline-edit-title'
        title.textContent = `Editar ${fieldName}`
        header.append(title)

        const body = document.createElement('div')
        body.className = 'inline-edit-body'
        const label = document.createElement('label')
        label.className = 'inline-edit-label'
        label.textContent = fieldName
        const input = document.createElement(multiline ? 'textarea' : 'input')
        input.className = 'inline-edit-input'
        input.value = String(currentValue ?? '')
        input.maxLength = 2000
        if (multiline) {
            input.rows = 4
            input.wrap = 'soft'
        }
        input.setAttribute('aria-label', `Editar ${fieldName}`)
        label.append(input)
        body.append(label)

        const footer = document.createElement('footer')
        footer.className = 'inline-edit-footer'
        const cancel = document.createElement('button')
        cancel.type = 'button'
        cancel.className = 'button secondary'
        cancel.textContent = 'Cancelar'
        const save = document.createElement('button')
        save.type = 'submit'
        save.className = 'button primary'
        save.textContent = 'Guardar'
        footer.append(cancel, save)

        const cleanup = result => {
            dialog.removeEventListener('cancel', onCancel)
            dialog.remove()
            resolve(result)
        }
        const onCancel = event => {
            event.preventDefault()
            cleanup(null)
        }
        cancel.addEventListener('click', () => cleanup(null))
        dialog.addEventListener('cancel', onCancel)
        shell.addEventListener('submit', event => {
            event.preventDefault()
            cleanup(input.value)
        })

        shell.append(header, body, footer)
        dialog.append(shell)
        document.body.append(dialog)
        try {
            dialog.showModal()
            input.focus()
            input.select()
        } catch (error) {
            dialog.remove()
            reject(error)
        }
    })
}

async function editCell(field, currentValue, item) {
    if (store.isEditing) return
    if (!requireSession('editar este término')) return
    store.isEditing = true

    const fieldNames = {
        word: 'palabra', pronunciation: 'pronunciación', spanish: 'traducción',
        example_en: 'ejemplo en inglés', example_es: 'ejemplo en español'
    }
    const fieldName = fieldNames[field] || field
    let newValue
    try {
        newValue = await openInlineEditor(fieldName, currentValue, field)
    } catch (error) {
        console.error('No se pudo abrir el editor:', error)
        store.isEditing = false
        showToast(`No se pudo abrir el editor: ${error.message}`, 'error')
        return
    }

    if (newValue === null || newValue === currentValue) {
        store.isEditing = false
        return
    }
    try {
        const updateData = {}
        updateData[field] = newValue

        if (item && item.isCustom) {
            const userId = store.currentUser.id
            const cached = await readCachedRow(TABLES.customItems, item.id)
            await cacheRow(TABLES.customItems, item.id, {
                ...(cached || {}),
                ...updateData,
                id: item.id,
                user_id: userId
            })
            await queueChange({
                table: TABLES.customItems,
                action: 'update',
                payload: updateData,
                match: { id: item.id, user_id: userId },
                description: 'Editar vocabulario'
            })
        } else {
            await queueChange({
                table: 'items',
                action: 'update',
                payload: updateData,
                match: { id: item.id },
                description: 'Editar palabra'
            })
        }

        await updateCachedCategories(snapshot =>
            updateItemInSnapshot(snapshot, item.isCustom ? `custom_${item.id}` : item.id, field, newValue)
        )

        showToast(
            isOnline()
                ? (item.isCustom ? 'Editado correctamente' : 'Palabra editada correctamente')
                : 'Guardado en el dispositivo; se sincronizará al volver la conexión.',
            'success'
        )

        if (item.isCustom) {
            await loadUserCustomItems({ preferCache: true })
        }
        await refreshCategoryViewFromLocalCopy()
        window.dispatchEvent(new CustomEvent('word-catalog-changed'))
    } catch (error) {
        console.error('No se pudo editar el término:', error)
        showToast(`No se pudo editar: ${error.message}`, 'error')
    } finally {
        store.isEditing = false
    }
}

async function deleteAdjectiveRow(item) {
    if (store.isEditing) return
    if (!requireSession('eliminar este término')) return
    if (!item || item.id === null || item.id === undefined || item.id === '') {
        showToast('Este término no tiene un ID válido para eliminar.', 'error')
        return
    }

    const word = String(item.word || '').trim() || 'este término'
    const isCustom = !!item.isCustom
    const message = isCustom
        ? `¿Eliminar "${word}" de tu vocabulario personal? Esta acción no se puede deshacer.`
        : `¿Eliminar "${word}" de la guía compartida? Se quitará para todos los usuarios y no se puede deshacer.`
    if (!window.confirm(message)) return

    try {
        const table = isCustom ? TABLES.customItems : 'items'
        const match = isCustom
            ? { id: item.id, user_id: store.currentUser.id }
            : { id: item.id }

        await queueChange({
            table,
            action: 'delete',
            match,
            description: isCustom ? 'Eliminar vocabulario' : 'Eliminar palabra'
        })

        if (isCustom) {
            await removeCachedRow(TABLES.customItems, item.id)
        }

        const idKey = isCustom ? `custom_${item.id}` : String(item.id)
        await updateCachedCategories(snapshot => removeItemFromSnapshot(snapshot, idKey))

        showToast(`Se eliminó "${word}".`, 'success')

        if (isCustom) {
            await loadUserCustomItems({ preferCache: true })
        }
        await refreshCategoryViewFromLocalCopy()
        window.refreshSearchResults?.()
        window.dispatchEvent(new CustomEvent("word-catalog-changed"))

        try {
            await window.refreshPracticeCategories?.()
        } catch (refreshError) {
            console.warn('El término se eliminó, pero no se pudo refrescar la práctica:', refreshError)
        }
    } catch (error) {
        console.error('No se pudo eliminar el término:', error)
        showToast(`No se pudo eliminar: ${error.message}`, 'error')
    }
}

export { editCell, deleteAdjectiveRow, openInlineEditor, refreshCategoryViewFromLocalCopy }

window.editCell = editCell
window.deleteAdjectiveRow = deleteAdjectiveRow
window.refreshCategoryViewFromLocalCopy = refreshCategoryViewFromLocalCopy
window.editWordInline = function (encoded) {
    try {
        const data = JSON.parse(decodeURIComponent(encoded || ''))
        if (!data || !data.field) return Promise.resolve(false)
        return editCell(data.field, data.current, data.item)
    } catch (error) {
        console.error('No se pudo preparar la edición:', error)
        showToast('No se pudo preparar la edición.', 'error')
        return Promise.resolve(false)
    }
}
