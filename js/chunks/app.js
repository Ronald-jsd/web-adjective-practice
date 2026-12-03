import { playAudioEnhanced } from "../audio.js"
import {
    listChunks, addChunk, updateChunk, deleteChunk, gradeChunk,
    getHideMode, setHideMode, getSortChoice, setSortChoice,
    sortChunks, filterChunks, renderChunkCard
} from "./store.js"

const byId = id => document.getElementById(id)
let initialized = false

function resetChunkForm() {
    const form = byId("chunk-form")
    if (!form) return
    form.reset()
    form.elements.id.value = ""
    form.querySelector('[type="submit"]').textContent = "Guardar chunk"
    byId("cancel-chunk-edit")?.classList.add("hidden")
    const status = byId("chunk-ai-status")
    if (status) status.textContent = "La IA puede rellenar traducción y ejemplo si no los escribes."
    const details = byId("chunk-form-details")
    if (details) details.open = false
}

function beginChunkEdit(row) {
    const form = byId("chunk-form")
    if (!form) return
    form.elements.id.value = row.id
    form.elements.chunk.value = row.chunk || ""
    form.elements.spanish.value = row.spanish || ""
    form.elements.exampleEn.value = row.exampleEn || ""
    form.elements.exampleEs.value = row.exampleEs || ""
    form.elements.notes.value = row.notes || ""
    form.elements.source.value = row.source || ""
    form.querySelector('[type="submit"]').textContent = "Guardar cambios"
    byId("cancel-chunk-edit")?.classList.remove("hidden")
    const details = byId("chunk-form-details")
    if (details) details.open = true
    form.elements.chunk.focus()
}

function renderChunks() {
    const host = byId("chunks-list")
    if (!host) return
    const hideMode = getHideMode()
    const query = byId("chunks-search-input")?.value || ""
    const sort = byId("chunks-sort")?.value || getSortChoice()
    const rows = sortChunks(filterChunks(listChunks(), query), sort)
    const count = byId("chunks-count")
    if (count) count.textContent = `${rows.length} ${rows.length === 1 ? "chunk" : "chunks"}`
    host.innerHTML = rows.length
        ? rows.map(row => renderChunkCard(row, hideMode)).join("")
        : `<div class="chunk-empty"><p>No hay chunks todavía.</p></div>`
}

function speak(text, lang) {
    if (!text || text === "▰▰▰▰▰▰") return
    playAudioEnhanced(text, lang === "es" ? "es" : "en")
}

export function initializeChunksApp() {
    if (initialized) {
        renderChunks()
        return
    }
    initialized = true

    const hideToggle = byId("chunk-hide-toggle")
    const syncHideToggle = () => {
        if (!hideToggle) return
        const mode = getHideMode()
        const title = mode === "english" ? "Esconder español" : mode === "spanish" ? "Mostrar todo" : "Esconder inglés"
        hideToggle.dataset.mode = mode
        hideToggle.setAttribute("aria-pressed", mode === "all" ? "false" : "true")
        hideToggle.setAttribute("title", title)
        hideToggle.setAttribute("aria-label", title)
        hideToggle.textContent = mode === "all" ? "🙈" : "🙉"
    }
    syncHideToggle()
    hideToggle?.addEventListener("click", () => {
        const mode = getHideMode()
        setHideMode(mode === "all" ? "english" : mode === "english" ? "spanish" : "all")
        syncHideToggle()
        renderChunks()
    })
    const sortSelect = byId("chunks-sort")
    if (sortSelect) sortSelect.value = getSortChoice()
    byId("chunks-sort")?.addEventListener("change", event => {
        setSortChoice(event.target.value)
        renderChunks()
    })
    byId("chunks-search-input")?.addEventListener("input", renderChunks)
    byId("cancel-chunk-edit")?.addEventListener("click", resetChunkForm)
    // Abrimos el formulario sin perder estado.
    window.openChunkForm = () => {
        const details = byId("chunk-form-details")
        if (details) details.open = true
        byId("chunk-form")?.elements?.chunk?.focus?.()
    }

    byId("chunk-form")?.addEventListener("submit", async event => {
        event.preventDefault()
        const form = event.currentTarget
        const payload = {
            chunk: form.elements.chunk.value.trim(),
            spanish: form.elements.spanish.value.trim(),
            exampleEn: form.elements.exampleEn.value.trim(),
            exampleEs: form.elements.exampleEs.value.trim(),
            notes: form.elements.notes.value.trim(),
            source: form.elements.source.value.trim()
        }
        if (!payload.chunk || !payload.spanish) return

        // AI solo rellena vacíos si el usuario pulsa el botón; no inventa datos guardados silenciosamente.
        const id = form.elements.id.value
        if (id) updateChunk(id, payload)
        else addChunk(payload)
        resetChunkForm()
        renderChunks()
    })

    byId("chunk-ai-button")?.addEventListener("click", async event => {
        event.preventDefault()
        const form = byId("chunk-form")
        const status = byId("chunk-ai-status")
        const button = event.currentTarget
        const input = form?.elements?.chunk?.value.trim()
        if (!form || !input) {
            if (status) status.textContent = "Escribe el chunk o una idea en español/inglés primero."
            return
        }
        button.disabled = true
        button.textContent = "Completando…"
        if (status) status.textContent = "Pidiendo a la IA traducción y ejemplo…"
        try {
            const { completeChunkEntry } = await import("../ai-translation.js")
            const entry = await completeChunkEntry(input, {
                spanish: form.elements.spanish.value.trim(),
                exampleEn: form.elements.exampleEn.value.trim(),
                exampleEs: form.elements.exampleEs.value.trim()
            })
            if (entry.chunk) form.elements.chunk.value = entry.chunk
            if (entry.spanish && !form.elements.spanish.value.trim()) form.elements.spanish.value = entry.spanish
            if (entry.exampleEn && !form.elements.exampleEn.value.trim()) form.elements.exampleEn.value = entry.exampleEn
            if (entry.exampleEs && !form.elements.exampleEs.value.trim()) form.elements.exampleEs.value = entry.exampleEs
            if (status) status.textContent = "Revisa la traducción y el ejemplo antes de guardar."
        } catch (error) {
            console.error("Unable to complete chunk with AI", error)
            if (status) status.textContent = error.message || "No se pudo completar el chunk."
        } finally {
            button.disabled = false
            button.textContent = "✨ Completar con IA"
        }
    })

    byId("chunks-list")?.addEventListener("click", event => {
        const target = event.target.closest("button")
        if (!target) return
        const card = target.closest(".chunk-card")
        const id = card?.dataset?.chunkId
        const play = target.dataset.play

        if (target.dataset.action === "open-form") {
            const details = byId("chunk-form-details")
            if (details) details.open = true
            return
        }
        if (play) {
            event.stopPropagation()
            speak(play, target.dataset.lang)
            return
        }
        if (target.dataset.action === "play-chunk" || target.dataset.action === "play-example") return
        if (target.dataset.action === "reveal") {
            event.preventDefault()
            event.stopPropagation()
            target.closest(".chunk-card")?.querySelectorAll(".chunk-hideable").forEach(el => el.classList.remove("is-covered"))
            return
        }
        if (target.dataset.grade && id) {
            gradeChunk(id, target.dataset.grade)
            renderChunks()
            return
        }
        if (target.dataset.action === "edit" && id) {
            const row = listChunks().find(item => String(item.id) === String(id))
            if (row) beginChunkEdit(row)
            return
        }
        if (target.dataset.action === "delete" && id) {
            const row = listChunks().find(item => String(item.id) === String(id))
            if (window.confirm(`¿Borrar el chunk "${row?.chunk || ""}"? Esta acción no se puede deshacer.`)) {
                deleteChunk(id)
                renderChunks()
            }
        }
    })

    // Tocar una tarjeta tapada la revela; tocar 🔊 no revela sin querer.
    byId("chunks-list")?.addEventListener("click", event => {
        const hideable = event.target.closest(".chunk-hideable")
        if (!hideable) return
        if (event.target.closest("[data-play]")) return
        hideable.classList.toggle("is-covered")
    }, true)

    renderChunks()
    window.addEventListener("chunks-changed", renderChunks)
}

export { renderChunks }
