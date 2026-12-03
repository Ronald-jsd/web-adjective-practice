/* Chunks personales: local-first, sin tocar frases/vocabulario existentes. */
import { scheduleReview, isDue, reviewStateLabel } from "../sentences/scheduler.js"
import { generateUuid } from "../offline/ids.js"

const STORAGE_KEY = "pl-chunks"
const SORT_KEY = "pl-sort:chunks"
const HIDE_KEY = "pl-chunks:hide-mode"

function safeRead(key, fallback) {
    try {
        const raw = localStorage.getItem(key)
        return raw ? JSON.parse(raw) : fallback
    } catch {
        return fallback
    }
}

function safeWrite(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value))
    } catch {
        // Modo privado sin localStorage: no se pierde el objeto en memoria.
    }
}

function nowIso() {
    return new Date().toISOString()
}

function esc(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
}

function normalizeChunk(row) {
    return {
        id: row.id || generateUuid(),
        chunk: String(row.chunk || "").trim(),
        spanish: String(row.spanish || "").trim(),
        exampleEn: String(row.exampleEn || row.example_en || "").trim(),
        exampleEs: String(row.exampleEs || row.example_es || "").trim(),
        notes: String(row.notes || "").trim(),
        source: String(row.source || "").trim(),
        tags: Array.isArray(row.tags) ? row.tags : [],
        memoryState: row.memoryState || row.memory_state || "new",
        intervalDays: Number(row.intervalDays ?? row.interval_days ?? 0),
        easeFactor: Number(row.easeFactor ?? row.ease_factor ?? 2.5),
        repetitions: Number(row.repetitions ?? 0),
        lapses: Number(row.lapses ?? 0),
        learningStep: Number(row.learningStep ?? row.learning_step ?? 0),
        lastGrade: row.lastGrade || row.last_grade || null,
        nextReviewAt: row.nextReviewAt || row.next_review_at || nowIso(),
        totalAttempts: Number(row.totalAttempts ?? row.total_attempts ?? 0),
        totalFailures: Number(row.totalFailures ?? row.total_failures ?? 0),
        consecutiveSuccesses: Number(row.consecutiveSuccesses ?? row.consecutive_successes ?? 0),
        lastReviewedAt: row.lastReviewedAt || row.last_reviewed_at || null,
        createdAt: row.createdAt || row.created_at || nowIso(),
        updatedAt: row.updatedAt || row.updated_at || nowIso()
    }
}

function emitChanged() {
    try {
        window.dispatchEvent(new CustomEvent("chunks-changed"))
    } catch {
        // Nodo sin window.
    }
}

export function listChunks() {
    const rows = safeRead(STORAGE_KEY, [])
    return Array.isArray(rows) ? rows.map(normalizeChunk).filter(row => row.chunk && row.spanish) : []
}

function persistChunks(rows) {
    const clean = rows.map(normalizeChunk)
    safeWrite(STORAGE_KEY, clean)
    emitChanged()
    return clean
}

export function addChunk(fields) {
    const timestamp = nowIso()
    const row = normalizeChunk({
        ...fields,
        id: generateUuid(),
        memoryState: "new",
        intervalDays: 0,
        nextReviewAt: timestamp,
        totalAttempts: 0,
        totalFailures: 0,
        repetitions: 0,
        lapses: 0,
        learningStep: 0,
        consecutiveSuccesses: 0,
        createdAt: timestamp,
        updatedAt: timestamp
    })
    persistChunks([...listChunks(), row])
    return row
}

export function updateChunk(id, fields) {
    const rows = listChunks()
    const index = rows.findIndex(row => String(row.id) === String(id))
    if (index === -1) return null
    rows[index] = normalizeChunk({ ...rows[index], ...fields, id, updatedAt: nowIso() })
    persistChunks(rows)
    return rows[index]
}

export function deleteChunk(id) {
    persistChunks(listChunks().filter(row => String(row.id) !== String(id)))
}

export function gradeChunk(id, grade) {
    const rows = listChunks()
    const index = rows.findIndex(row => String(row.id) === String(id))
    if (index === -1) return null
    const current = rows[index]
    const scheduled = scheduleReview(current, grade, new Date(), {})
    rows[index] = normalizeChunk({
        ...current,
        ...scheduled,
        id,
        updatedAt: nowIso(),
        totalFailures: grade === "again" || grade === "forgotten"
            ? Number(current.totalFailures || 0) + 1
            : Number(current.totalFailures || 0),
        consecutiveSuccesses: scheduled.consecutiveSuccesses ?? scheduled.repetitions ?? 0,
        memoryState: scheduled.memoryState,
        intervalDays: scheduled.intervalDays,
        easeFactor: scheduled.easeFactor,
        repetitions: scheduled.repetitions,
        lapses: scheduled.lapses,
        learningStep: scheduled.learningStep,
        lastGrade: scheduled.lastGrade,
        nextReviewAt: scheduled.nextReviewAt,
        totalAttempts: scheduled.totalAttempts,
        lastReviewedAt: scheduled.lastReviewedAt
    })
    persistChunks(rows)
    return rows[index]
}

export function getHideMode() {
    try {
        const value = localStorage.getItem(HIDE_KEY)
        return value === "english" || value === "spanish" ? value : "english"
    } catch {
        return "english"
    }
}

export function setHideMode(value) {
    try {
        localStorage.setItem(HIDE_KEY, value)
    } catch {
        // Sin persistencia sigue funcionando en la sesión.
    }
}

export function getSortChoice() {
    try {
        return localStorage.getItem(SORT_KEY) || "newest"
    } catch {
        return "newest"
    }
}

export function setSortChoice(value) {
    try {
        localStorage.setItem(SORT_KEY, value)
    } catch {
        // Sin persistencia sigue funcionando en la sesión.
    }
}

export function sortChunks(rows, choice = getSortChoice()) {
    const list = [...rows]
    const text = (value) => String(value || "")
    const created = (row) => new Date(row.createdAt || 0).getTime() || 0
    const updated = (row) => new Date(row.updatedAt || row.createdAt || 0).getTime() || 0
    const review = (row) => new Date(row.nextReviewAt || 0).getTime() || 0

    switch (choice) {
        case "oldest":
            return list.sort((a, b) => created(a) - created(b))
        case "updated":
            return list.sort((a, b) => updated(b) - updated(a))
        case "word-asc":
            return list.sort((a, b) => text(a.chunk).localeCompare(text(b.chunk), "es", { sensitivity: "base" }))
        case "word-desc":
            return list.sort((a, b) => text(b.chunk).localeCompare(text(a.chunk), "es", { sensitivity: "base" }))
        case "spanish-asc":
            return list.sort((a, b) => text(a.spanish).localeCompare(text(b.spanish), "es", { sensitivity: "base" }))
        case "spanish-desc":
            return list.sort((a, b) => text(b.spanish).localeCompare(text(a.spanish), "es", { sensitivity: "base" }))
        case "next-review":
            return list.sort((a, b) => review(a) - review(b))
        case "due":
            return list.filter(isDue).sort((a, b) => review(a) - review(b))
        case "memory":
            return list.sort((a, b) => reviewStateLabel(a).localeCompare(reviewStateLabel(b), "es") || review(a) - review(b))
        case "newest":
        case "recent":
        default:
            return list.sort((a, b) => created(b) - created(a))
    }
}

export function filterChunks(rows, query = "") {
    const needle = String(query || "").trim().toLowerCase()
    if (!needle) return rows
    return rows.filter(row =>
        `${row.chunk} ${row.spanish} ${row.exampleEn} ${row.exampleEs} ${row.notes} ${row.source}`.toLowerCase().includes(needle)
    )
}

/* Tarjeta compatible con `getPracticeItems`. */
export function chunkToPracticeItem(row, index = 0) {
    return [
        row.chunk,
        "",
        row.spanish,
        row.exampleEn || "",
        row.exampleEs || "",
        `chunk-${row.id}`,
        index,
        "",
        row.createdAt || ""
    ]
}

export function createChunksPracticeCategory(rows = listChunks()) {
    const items = rows
        .filter(row => row.chunk && row.spanish)
        .map((row, index) => chunkToPracticeItem(row, index))
    if (!items.length) return null

    const latestCreated = rows.reduce((latest, row) => {
        const time = new Date(row.createdAt || 0).getTime()
        return Number.isFinite(time) && time > latest ? time : latest
    }, 0)

    return {
        id: "chunks",
        title: "Chunks",
        subtitle: "Expresiones completas con traducción y ejemplo",
        icon: "🧩",
        color: "bg-teal-100",
        createdAt: latestCreated || null,
        subcategories: [{
            id: "chunks",
            title: "Chunks",
            color: "bg-teal-100",
            items
        }]
    }
}

export function renderChunkCard(row, hideMode = getHideMode()) {
    const id = esc(row.id)
    const chunk = esc(row.chunk)
    const spanish = esc(row.spanish)
    const exampleEn = esc(row.exampleEn)
    const exampleEs = esc(row.exampleEs)
    const notes = esc(row.notes)
    const source = esc(row.source)
    const state = esc(reviewStateLabel(row))
    const due = isDue(row) ? "Repaso disponible" : "Programado"
    const nextReview = row.nextReviewAt ? new Date(row.nextReviewAt).toLocaleDateString("es-ES") : "—"
    const created = row.createdAt ? new Date(row.createdAt).toLocaleDateString("es-ES") : "—"
    const englishCovered = hideMode === "english" ? "is-covered" : ""
    const spanishCovered = hideMode === "spanish" ? "is-covered" : ""
    const englishText = hideMode === "english" ? "▰▰▰▰▰▰" : chunk
    const spanishText = hideMode === "spanish" ? "▰▰▰▰▰▰" : spanish

    return `
        <article class="chunk-card" data-chunk-id="${id}">
            <div class="chunk-card-main">
                <div class="chunk-pair">
                    <button type="button" class="chunk-side chunk-hideable ${englishCovered}" data-field="english" data-play="${chunk}" data-lang="en" aria-label="Inglés; reproducir y revelar">
                        <span class="chunk-label">Inglés</span>
                        <strong class="chunk-value">${englishText}</strong>
                        <span class="chunk-audio" aria-hidden="true">🔊</span>
                    </button>
                    <button type="button" class="chunk-side chunk-hideable ${spanishCovered}" data-field="spanish" data-play="${spanish}" data-lang="es" aria-label="Español; reproducir y revelar">
                        <span class="chunk-label">Español</span>
                        <strong class="chunk-value">${spanishText}</strong>
                        <span class="chunk-audio" aria-hidden="true">🔊</span>
                    </button>
                </div>
                <div class="chunk-meta-row">
                    <span class="chunk-review-state">${state}</span>
                    <span class="chunk-meta-pill ${isDue(row) ? "is-due" : ""}">${due}</span>
                    <span class="chunk-meta">Repaso ${nextReview}</span>
                    <span class="chunk-meta">Creado ${created}</span>
                    ${source ? `<span class="chunk-meta">${source}</span>` : ""}
                </div>
            </div>

            <div class="chunk-toolbar" aria-label="Acciones del chunk">
                <button type="button" class="chunk-icon-button chunk-reveal-button" data-action="reveal" title="Revelar" aria-label="Revelar">👁</button>
                <button type="button" class="chunk-icon-button" data-action="play-chunk" data-play="${chunk}" data-lang="en" title="Escuchar chunk" aria-label="Escuchar chunk">🔊</button>
                ${exampleEn ? `<button type="button" class="chunk-icon-button" data-action="play-example" data-play="${exampleEn}" data-lang="en" title="Escuchar ejemplo" aria-label="Escuchar ejemplo">🎧</button>` : ""}
                <button type="button" class="chunk-icon-button" data-action="edit" title="Editar" aria-label="Editar">✏️</button>
                <button type="button" class="chunk-icon-button chunk-danger" data-action="delete" title="Borrar" aria-label="Borrar">🗑</button>
            </div>

            <details class="chunk-extra">
                <summary>Ejemplo, notas y repaso activo</summary>
                <div class="chunk-extra-body">
                    <div class="chunk-example">
                        <p class="chunk-example-row"><span class="chunk-label">Ejemplo EN</span><span>${exampleEn || "—"}</span></p>
                        <p class="chunk-example-row"><span class="chunk-label">Traducción</span><span>${exampleEs || "—"}</span></p>
                        ${exampleEn ? `<button type="button" class="chunk-audio-button" data-play="${exampleEn}" data-lang="en" aria-label="Escuchar ejemplo en inglés" title="Escuchar ejemplo">🔊</button>` : ""}
                    </div>
                    ${notes ? `<p class="chunk-notes">${notes}</p>` : ""}
                    <div class="chunk-recall">
                        <label class="chunk-recall-label">Práctica mental
                            <input type="text" class="chunk-recall-input" placeholder="Tapa un lado, escribe tu traducción y revela" autocomplete="off">
                        </label>
                    </div>
                    <div class="chunk-review-actions" aria-label="Repaso activo">
                        <button type="button" class="chunk-grade chunk-grade-again" data-grade="again" title="No me acordé" aria-label="No me acordé">✖</button>
                        <button type="button" class="chunk-grade" data-grade="hard" title="Difícil" aria-label="Difícil">➖</button>
                        <button type="button" class="chunk-grade chunk-grade-good" data-grade="good" title="Bien" aria-label="Bien">✓</button>
                        <button type="button" class="chunk-grade chunk-grade-easy" data-grade="easy" title="Fácil" aria-label="Fácil">⏫</button>
                    </div>
                </div>
            </details>
        </article>
    `
}
