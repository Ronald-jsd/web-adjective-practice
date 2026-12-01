import test from "node:test"
import assert from "node:assert/strict"

import { dateDesc, dateAsc, compareDate, sortByChoice, combineComparators } from "../js/sorting.js"

test("dateDesc ordena por fecha real de creación, más recientes primero", () => {
    const rows = [
        { id: "a", created_at: "2026-01-05T10:00:00Z" },
        { id: "b", created_at: "2026-11-20T08:00:00Z" },
        { id: "c", created_at: "2026-06-01T12:00:00.500Z" },
        { id: "d", created_at: "2026-11-20T09:00:00Z" }
    ]
    const ordered = [...rows].sort(dateDesc(row => row.created_at)).map(row => row.id)
    assert.deepEqual(ordered, ["d", "b", "c", "a"])
})

test("los elementos sin fecha quedan al final, conservando su orden", () => {
    const rows = [
        { id: "base1" },
        { id: "dated", created_at: "2026-05-01T00:00:00Z" },
        { id: "base2", created_at: "" },
        { id: "base3" }
    ]
    const ordered = [...rows].sort(dateDesc(row => row.created_at)).map(row => row.id)
    assert.deepEqual(ordered, ["dated", "base1", "base2", "base3"])
})

test("compareDate trata fechas inválidas o vacías como epoch 0", () => {
    assert.ok(compareDate("", "2026-01-01") < 0)
    assert.ok(compareDate("nope", "2026-01-01") < 0)
    assert.ok(compareDate("2026-01-01", "") > 0)
    assert.equal(compareDate("2026-01-01", "2026-01-01"), 0)
})

test("dateAsc es el inverso de dateDesc para elementos con fecha", () => {
    const rows = [
        { created_at: "2026-01-01T00:00:00Z" },
        { created_at: "2026-12-01T00:00:00Z" }
    ]
    assert.deepEqual([...rows].sort(dateAsc(r => r.created_at)), [...rows].sort(dateDesc(r => r.created_at)).reverse())
})

test("sortByChoice('recent') ordena copia sin mutar el arreglo original", () => {
    const rows = [
        { id: 1, created_at: "2026-01-01" },
        { id: 2, created_at: "2026-12-01" }
    ]
    const original = [...rows]
    const out = sortByChoice(rows, "recent", { recent: dateDesc(r => r.created_at) })
    assert.deepEqual(rows, original)
    assert.deepEqual(out.map(r => r.id), [2, 1])
})

test("combineComparators usa el siguiente criterio como desempate", () => {
    const rows = [
        { id: "x", date: "2026-01-01", name: "b" },
        { id: "y", date: "2026-01-01", name: "a" }
    ]
    const cmp = combineComparators(dateDesc(r => r.date), (l, r) => l.name.localeCompare(r.name))
    assert.deepEqual([...rows].sort(cmp).map(r => r.id), ["y", "x"])
})
