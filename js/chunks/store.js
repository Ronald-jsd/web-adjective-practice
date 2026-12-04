/* Chunks personales: local-first, sin tocar frases/vocabulario existentes. */
import { scheduleReview, isDue, reviewStateLabel } from "../sentences/scheduler.js"
import { generateUuid } from "../offline/ids.js"
import { store } from "../config.js"
import { supabase } from "../app.js"
import { queueChange } from "../offline/sync.js"
import {
    cacheRow,
    cacheRowsPreservingPending,
    readCachedRows,
    removeCachedRow,
    TABLES
} from "../offline/cache.js"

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

/* `user_chunks` en Supabase + espejo local. Sin conexión se sigue guardando
   local-first y `queueChange` sincroniza al volver. No borra nada salvo borrado explícito. */
function chunkToDb(row) {
    const clean = normalizeChunk(row)
    return {
        id: clean.id,
        user_id: store.currentUser?.id || row.user_id || null,
        chunk: clean.chunk,
        spanish: clean.spanish,
        example_en: clean.exampleEn,
        example_es: clean.exampleEs,
        notes: clean.notes,
        source: clean.source,
        tags: clean.tags,
        memory_state: clean.memoryState,
        interval_days: clean.intervalDays,
        ease_factor: clean.easeFactor,
        repetitions: clean.repetitions,
        lapses: clean.lapses,
        learning_step: clean.learningStep,
        last_grade: clean.lastGrade,
        next_review_at: clean.nextReviewAt,
        total_attempts: clean.totalAttempts,
        total_failures: clean.totalFailures,
        consecutive_successes: clean.consecutiveSuccesses,
        last_reviewed_at: clean.lastReviewedAt,
        created_at: clean.createdAt,
        updated_at: clean.updatedAt
    }
}

async function syncChunk(row) {
    const userId = store.currentUser?.id
    if (!userId || !row) return
    const payload = chunkToDb({ ...row, user_id: userId })
    try {
        await cacheRow(TABLES.chunks, row.id, payload)
        await queueChange({
            table: TABLES.chunks,
            action: "upsert",
            payload,
            conflict: "id",
            localId: row.id,
            description: "Guardar chunk"
        })
    } catch (error) {
        console.warn("Chunk guardado local; no se pudo sincronizar todavía:", error)
    }
}

export async function loadChunksFromRemote() {
    const userId = store.currentUser?.id
    if (!supabase || !userId) return listChunks()

    try {
        const { data, error } = await supabase
            .from(TABLES.chunks)
            .select("id,user_id,chunk,spanish,example_en,example_es,notes,source,tags,memory_state,interval_days,ease_factor,repetitions,lapses,learning_step,last_grade,next_review_at,total_attempts,total_failures,consecutive_successes,last_reviewed_at,created_at,updated_at")
            .eq("user_id", userId)
            .order("created_at", { ascending: false })

        if (error) throw error

        const remote = (data || []).map(normalizeChunk)
        const merged = await cacheRowsPreservingPending(TABLES.chunks, data || [], "id")
        const finalRows = (merged.length ? merged : remote).map(normalizeChunk).filter(row => row.chunk && row.spanish)
        safeWrite(STORAGE_KEY, finalRows)
        emitChanged()
        return finalRows
    } catch (error) {
        console.warn("Usando chunks locales; no se pudo leer user_chunks:", error)
        try {
            const cached = await readCachedRows(TABLES.chunks, row => row.user_id === userId)
            if (cached.length) return cached.map(normalizeChunk).filter(row => row.chunk && row.spanish)
        } catch {
            // Sin IndexedDB queda localStorage.
        }
        return listChunks()
    }
}

export async function addChunk(fields) {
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
    await syncChunk(row)
    return row
}

export async function updateChunk(id, fields) {
    const rows = listChunks()
    const index = rows.findIndex(row => String(row.id) === String(id))
    if (index === -1) return null
    rows[index] = normalizeChunk({ ...rows[index], ...fields, id, updatedAt: nowIso() })
    persistChunks(rows)
    await syncChunk(rows[index])
    return rows[index]
}

export async function deleteChunk(id) {
    const rows = listChunks()
    const removed = rows.find(row => String(row.id) === String(id))
    persistChunks(rows.filter(row => String(row.id) !== String(id)))
    const userId = store.currentUser?.id
    if (!userId) return
    try {
        await removeCachedRow(TABLES.chunks, id)
        await queueChange({
            table: TABLES.chunks,
            action: "delete",
            match: { id, user_id: userId },
            localId: id,
            description: removed?.chunk ? `Borrar chunk ${removed.chunk}` : "Borrar chunk"
        })
    } catch (error) {
        console.warn("Chunk borrado local; no se pudo sincronizar todavía:", error)
    }
}

export async function gradeChunk(id, grade) {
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
    await syncChunk(rows[index])
    return rows[index]
}

export function getHideMode() {
    try {
        const value = localStorage.getItem(HIDE_KEY)
        return value === "english" || value === "spanish" ? value : "all"
    } catch {
        return "all"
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
    const englishCovered = hideMode === "english" ? "is-covered" : ""
    const spanishCovered = hideMode === "spanish" ? "is-covered" : ""
    const exampleEnCovered = hideMode === "english" ? "is-covered" : ""
    const exampleEsCovered = hideMode === "spanish" ? "is-covered" : ""
    const englishText = hideMode === "english" ? "▰▰▰▰▰▰" : chunk
    const spanishText = hideMode === "spanish" ? "▰▰▰▰▰▰" : spanish
    const exampleEnText = hideMode === "english" ? "▰▰▰▰▰▰" : exampleEn
    const exampleEsText = hideMode === "spanish" ? "▰▰▰▰▰▰" : exampleEs

    return `
        <article class="chunk-card" data-chunk-id="${id}">
            <div class="chunk-elements">
                <div class="chunk-element chunk-side chunk-hideable ${englishCovered}" data-field="english">
                    <span class="chunk-label">Inglés</span>
                    <strong class="chunk-value">${englishText}</strong>
                    <button type="button" class="chunk-icon-button" data-play="${chunk}" data-lang="en" title="Reproducir inglés" aria-label="Reproducir inglés">🔊</button>
                </div>
                <div class="chunk-element chunk-side chunk-hideable ${spanishCovered}" data-field="spanish">
                    <span class="chunk-label">Español</span>
                    <strong class="chunk-value">${spanishText}</strong>
                    <button type="button" class="chunk-icon-button" data-play="${spanish}" data-lang="es" title="Reproducir español" aria-label="Reproducir español">🔊</button>
                </div>
                ${exampleEn ? `
                    <div class="chunk-element chunk-example-row chunk-hideable ${exampleEnCovered}" data-field="example-en">
                        <span class="chunk-label">Ejemplo EN</span>
                        <span class="chunk-example-value">${exampleEnText}</span>
                        <button type="button" class="chunk-icon-button" data-play="${exampleEn}" data-lang="en" title="Reproducir ejemplo inglés" aria-label="Reproducir ejemplo inglés">🔊</button>
                    </div>
                ` : ""}
                ${exampleEs ? `
                    <div class="chunk-element chunk-example-row chunk-hideable ${exampleEsCovered}" data-field="example-es">
                        <span class="chunk-label">Ejemplo ES</span>
                        <span class="chunk-example-value">${exampleEsText}</span>
                        <button type="button" class="chunk-icon-button" data-play="${exampleEs}" data-lang="es" title="Reproducir ejemplo español" aria-label="Reproducir ejemplo español">🔊</button>
                    </div>
                ` : ""}
            </div>
            <div class="chunk-card-actions">
                <button type="button" class="chunk-icon-button" data-action="edit" title="Editar" aria-label="Editar">✏️</button>
                <button type="button" class="chunk-icon-button chunk-danger" data-action="delete" title="Borrar" aria-label="Borrar">🗑</button>
            </div>
        </article>
    `
}

