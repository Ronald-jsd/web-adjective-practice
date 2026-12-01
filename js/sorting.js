/* Utilidades compartidas para ordenar los listados de la app.
 *
 * Cada listado guarda su elección en localStorage con una clave propia, de
 * modo que el orden elegido se conserva al recargar. Los comparadores usan
 * Intl.Collator en español: ignoran mayúsculas y acentos, y ordenan números
 * de forma natural ("Unidad 2" antes que "Unidad 10"). */

const STORAGE_PREFIX = "pl-sort:"
const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" })

export function compareText(a, b) {
    return collator.compare(String(a ?? ""), String(b ?? ""))
}

export function compareNumber(a, b) {
    const left = Number(a)
    const right = Number(b)
    const safeLeft = Number.isFinite(left) ? left : 0
    const safeRight = Number.isFinite(right) ? right : 0
    return safeLeft === safeRight ? 0 : safeLeft - safeRight
}

export function compareDate(a, b) {
    const left = new Date(a || 0).getTime()
    const right = new Date(b || 0).getTime()
    const safeLeft = Number.isFinite(left) ? left : 0
    const safeRight = Number.isFinite(right) ? right : 0
    return safeLeft === safeRight ? 0 : safeLeft - safeRight
}

/* Ejecuta varios comparadores en orden hasta que uno decida. */
export function combineComparators(...comparators) {
    return (left, right) => {
        for (const compare of comparators) {
            if (typeof compare !== "function") continue
            const result = compare(left, right)
            if (result) return result
        }
        return 0
    }
}

export const textAsc = getValue => (left, right) =>
    compareText(getValue(left), getValue(right))

export const textDesc = getValue => (left, right) =>
    compareText(getValue(right), getValue(left))

export const numberAsc = getValue => (left, right) =>
    compareNumber(getValue(left), getValue(right))

export const numberDesc = getValue => (left, right) =>
    compareNumber(getValue(right), getValue(left))

export const dateAsc = getValue => (left, right) =>
    compareDate(getValue(left), getValue(right))

export const dateDesc = getValue => (left, right) =>
    compareDate(getValue(right), getValue(left))

/* Coloca primero los elementos favoritos y usa un segundo criterio para
 * desempatar. Es la base del orden «★ Importantes primero». */
export function favoriteFirst(isFavorite, secondary = textAsc(item => item?.word || "")) {
    return (left, right) => {
        const leftFavorite = isFavorite(left) ? 0 : 1
        const rightFavorite = isFavorite(right) ? 0 : 1
        if (leftFavorite !== rightFavorite) return leftFavorite - rightFavorite
        return secondary(left, right)
    }
}

export function readSortChoice(key, fallback, allowedChoices = []) {
    try {
        const stored = localStorage.getItem(STORAGE_PREFIX + key)
        if (!stored) return fallback
        if (allowedChoices.length && !allowedChoices.includes(stored)) return fallback
        return stored
    } catch (error) {
        return fallback
    }
}

export function writeSortChoice(key, value) {
    try {
        localStorage.setItem(STORAGE_PREFIX + key, value)
    } catch (error) {
        // localStorage puede estar bloqueado (modo privado); el orden sigue
        // funcionando en memoria durante la sesión.
    }
}

/* Devuelve una copia ordenada. Si la opción no existe, conserva el orden
 * original y nunca muta el arreglo recibido. */
export function sortByChoice(items, choice, choices) {
    const list = Array.isArray(items) ? [...items] : []
    const compare = choices?.[choice] || choices?.default
    if (typeof compare !== "function") return list
    return list.sort(compare)
}

/* Sincroniza un <select> con la preferencia guardada y avisa del cambio. */
export function bindSortSelect(select, key, fallback, onChange) {
    if (!select) return () => {}
    const value = readSortChoice(key, fallback)
    select.value = value
    const listener = () => {
        writeSortChoice(key, select.value)
        if (typeof onChange === "function") onChange(select.value)
    }
    select.addEventListener("change", listener)
    return () => select.removeEventListener("change", listener)
}
