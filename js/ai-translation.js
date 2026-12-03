import {
    AI_PROVIDER_STORAGE,
    GEMINI_KEY_STORAGE,
    GROQ_KEY_STORAGE
} from "./config.js"
import {
    AI_MODEL_TIMEOUT_MS,
    AI_TOTAL_BUDGET_MS,
    GEMINI_TEXT_MODELS,
    GROQ_TEXT_MODELS,
    createAIRequestTimeout,
    parseAIJson
} from "./ai-models.js"
import { beginAIRequest } from "./ui-status.js"

function readAIKeys() {
    return {
        groq: localStorage.getItem(GROQ_KEY_STORAGE) || "",
        gemini: localStorage.getItem(GEMINI_KEY_STORAGE) || ""
    }
}

function providerOrder() {
    const preferred = localStorage.getItem(AI_PROVIDER_STORAGE) || "auto"
    return preferred === "groq"
        ? ["groq", "gemini"]
        : preferred === "gemini"
            ? ["gemini", "groq"]
            : ["groq", "gemini"]
}

function missingKeyError() {
    return new Error("No hay una API key de IA configurada. Pulsa «🤖 Configurar IA» y pega tu key gratuita de Groq o Gemini.")
}

function invalidKeyError() {
    const error = new Error("API key inválida.")
    error.invalidKey = true
    return error
}

/* Ejecuta la petición con el proveedor preferido y, si falla, con el otro.
 * Cada proveedor recibe las mismas instrucciones y el mismo parser JSON. */
async function runAIRequest({ input, instructions, parse, maxTokens, statusMessage, failureLabel }) {
    const keys = readAIKeys()
    if (!keys.groq && !keys.gemini) throw missingKeyError()

    const failures = []
    const deadline = Date.now() + AI_TOTAL_BUDGET_MS
    const aiStatus = beginAIRequest(statusMessage)

    try {
        for (const provider of providerOrder()) {
            if (Date.now() >= deadline) {
                failures.push("tiempo de espera agotado")
                break
            }
            const apiKey = keys[provider]
            if (!apiKey) continue

            aiStatus.update(`Solicitando a la IA… consultando ${provider === "groq" ? "Groq" : "Gemini"}.`)
            try {
                return provider === "groq"
                    ? await requestGroq({ input, apiKey, deadline, instructions, parse, maxTokens })
                    : await requestGemini({ input, apiKey, deadline, instructions, parse, maxTokens })
            } catch (error) {
                if (error.invalidKey) {
                    const keyName = provider === "groq" ? GROQ_KEY_STORAGE : GEMINI_KEY_STORAGE
                    localStorage.removeItem(keyName)
                    failures.push(`${provider}: API key inválida; se eliminó del almacenamiento`)
                } else {
                    failures.push(`${provider}: ${error.message}`)
                }
            }
        }
    } finally {
        aiStatus.end()
    }

    throw new Error(`${failureLabel} ${failures.join(". ")}`)
}

async function requestGroq({ input, apiKey, deadline, instructions, parse, maxTokens }) {
    for (const model of GROQ_TEXT_MODELS) {
        const remaining = deadline - Date.now()
        if (remaining <= 0) break
        const request = createAIRequestTimeout(Math.min(AI_MODEL_TIMEOUT_MS, remaining))
        try {
            const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
                method: "POST",
                signal: request.signal,
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${apiKey}`
                },
                body: JSON.stringify({
                    model,
                    messages: [
                        { role: "system", content: instructions },
                        { role: "user", content: input }
                    ],
                    temperature: 0.2,
                    max_tokens: maxTokens,
                    response_format: { type: "json_object" }
                })
            })
            if (response.status === 401) throw invalidKeyError()
            if (!response.ok) continue
            const data = await response.json()
            const result = parse(data.choices?.[0]?.message?.content)
            if (result) return result
        } catch (error) {
            if (!request.timedOut) throw error
        } finally {
            request.clear()
        }
    }
    throw new Error("Groq no respondió a tiempo o no devolvió una respuesta válida.")
}

async function requestGemini({ input, apiKey, deadline, instructions, parse, maxTokens }) {
    for (const model of GEMINI_TEXT_MODELS) {
        const remaining = deadline - Date.now()
        if (remaining <= 0) break
        const request = createAIRequestTimeout(Math.min(AI_MODEL_TIMEOUT_MS, remaining))
        try {
            const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
                method: "POST",
                signal: request.signal,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    contents: [{
                        parts: [{
                            text: `${instructions}\n\nEntrada del usuario:\n${input}`
                        }]
                    }],
                    generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens, responseMimeType: "application/json" }
                })
            })
            if (response.status === 400 || response.status === 403) {
                const details = await response.json().catch(() => ({}))
                if (/api key|invalid|unauthorized/i.test(details.error?.message || "")) throw invalidKeyError()
            }
            if (!response.ok) continue
            const data = await response.json()
            const result = parse(data.candidates?.[0]?.content?.parts?.map(part => part.text || "").join(""))
            if (result) return result
        } catch (error) {
            if (!request.timedOut) throw error
        } finally {
            request.clear()
        }
    }
    throw new Error("Gemini no respondió a tiempo o no devolvió una respuesta válida.")
}

const RECOMMENDATION_INSTRUCTIONS = `El usuario puede escribir una idea o frase tentativa en español o inglés, incluso con errores gramaticales o de escritura. Interpreta la intención y devuelve una frase en inglés natural, correcta y cotidiana (nivel A2-B1), conservando lo que quiso decir. Después traduce TU frase inglesa recomendada a un español natural. No añadas detalles que el usuario no haya indicado. Devuelve únicamente un objeto JSON con estas dos propiedades de texto:
{"english":"frase recomendada en inglés","spanish":"traducción natural al español"}`

export async function recommendEnglishSentence(input) {
    const text = String(input || "").trim()
    if (!text) throw new Error("Escribe la idea o frase que quieres mejorar.")

    return runAIRequest({
        input: text,
        instructions: RECOMMENDATION_INSTRUCTIONS,
        parse: parseRecommendation,
        maxTokens: 400,
        statusMessage: "Solicitando a la IA… corrigiendo la frase y preparando la traducción.",
        failureLabel: "No se pudo generar la recomendación."
    })
}

const SENTENCE_COMPLETION_INSTRUCTIONS = `Eres un profesor bilingüe de inglés y español. El usuario escribe una frase o un patrón gramatical, en inglés o en español, posiblemente con errores. Debes completar una ficha de aprendizaje y devolver SOLO un objeto JSON válido, sin markdown, con esta forma exacta:
{"english":"...","spanish":"...","pattern":"...","patternSpanish":"...","notes":"..."}

Reglas:
- "english": la frase final en inglés, natural, correcta y cotidiana (nivel A2-B1). Si la entrada ya es una frase en inglés, corrígela sin cambiar su intención. Si está en español, tradúcela al inglés. Si la entrada es un patrón, escribe una frase de ejemplo natural en inglés que lo use.
- "spanish": traducción natural al español de "english".
- "pattern": el patrón gramatical en inglés que se practica, con marcadores claros (por ejemplo "I'd like + noun, please" o "used to + verb"). Si el usuario ya dio un patrón, consérvalo y complétalo si hace falta.
- "patternSpanish": traducción o explicación breve del patrón en español (por ejemplo "Quisiera + sustantivo, por favor").
- "notes": notas útiles en español, máximo 600 caracteres, con este formato exacto sin markdown:
Usos:
- ...
Cuándo usarla:
- ...
Errores comunes:
- ...
- No añadas detalles que el usuario no haya indicado. No dejes ningún campo vacío.
- Si la entrada es una palabra suelta o un patrón sin contexto, crea un ejemplo sencillo y claro.`

/* Completa la ficha de una frase o de un patrón. Acepta entrada en inglés o
 * español y devuelve siempre la frase en inglés, su traducción, el patrón en
 * inglés, su traducción y notas de uso. */
export async function completeSentenceEntry(input, { pattern = "" } = {}) {
    const text = String(input || "").trim()
    const patternText = String(pattern || "").trim()
    if (!text && !patternText) {
        throw new Error("Escribe primero una frase o un patrón en inglés o español.")
    }

    const userContent = [
        text ? `Frase o idea del usuario: ${text}` : "",
        patternText ? `Patrón indicado por el usuario: ${patternText}` : ""
    ].filter(Boolean).join("\n")

    return runAIRequest({
        input: userContent,
        instructions: SENTENCE_COMPLETION_INSTRUCTIONS,
        parse: parseSentenceCompletion,
        maxTokens: 900,
        statusMessage: "Solicitando a la IA… completando la frase, el patrón y las notas.",
        failureLabel: "No se pudo completar la ficha."
    })
}

const CHUNK_COMPLETION_INSTRUCTIONS = `Eres un profesor bilingüe de inglés y español. El usuario quiere aprender un "chunk" (expresión fija, frase hecha, colocación o bloque de vocabulario). La entrada puede estar en inglés o español, tener errores o estar incompleta. Devuelve SOLO un objeto JSON válido, sin markdown, con esta forma exacta:
{"chunk":"expresión final en inglés","spanish":"traducción natural al español","example_en":"ejemplo natural en inglés que use el chunk","example_es":"traducción al español del ejemplo"}
Reglas:
- "chunk": el chunk en inglés, natural y correcto. Si el usuario lo dio en español, tradúcelo a inglés. Si lo dio en inglés, corrígelo sin cambiar la intención. Si es una idea, conviértela en un chunk reutilizable.
- "spanish": traducción natural al español del chunk, no explicación larga.
- "example_en": una frase corta en inglés que use el chunk, no vacía.
- "example_es": traducción al español de "example_en", no vacía.
- No añadas información que el usuario no haya indicado ni dejes campos vacíos.
- Conserva lo que el usuario ya haya escrito si es correcto; solo completa lo que falta.`

/* Completa una ficha de chunk: expresión + traducción + ejemplo + traducción. */
export async function completeChunkEntry(input, { spanish = "", exampleEn = "", exampleEs = "" } = {}) {
    const text = String(input || "").trim()
    if (!text) throw new Error("Escribe el chunk o una idea en español o inglés.")

    const userContent = [
        `Chunk o idea del usuario: ${text}`,
        spanish ? `Traducción ya escrita: ${spanish}` : "",
        exampleEn ? `Ejemplo en inglés ya escrito: ${exampleEn}` : "",
        exampleEs ? `Traducción del ejemplo ya escrita: ${exampleEs}` : ""
    ].filter(Boolean).join("\n")

    return runAIRequest({
        input: userContent,
        instructions: CHUNK_COMPLETION_INSTRUCTIONS,
        parse: parseChunkCompletion,
        maxTokens: 600,
        statusMessage: "Solicitando a la IA… completando el chunk, la traducción y el ejemplo.",
        failureLabel: "No se pudo completar el chunk."
    })
}

function parseChunkCompletion(content) {
    const result = parseAIJson(content)
    if (!result || typeof result !== "object" || Array.isArray(result)) return null
    const text = value => typeof value === "string" ? value.trim() : ""
    const chunk = text(result.chunk ?? result.english ?? result.phrase)
    const spanish = text(result.spanish ?? result.translation ?? result.spanish_translation)
    const exampleEn = text(result.example_en ?? result.exampleEn ?? result.example_english)
    const exampleEs = text(result.example_es ?? result.exampleEs ?? result.example_spanish)
    if (!chunk || !spanish || !exampleEn || !exampleEs) return null
    return { chunk, spanish, exampleEn, exampleEs }
}

function parseRecommendation(content) {
    const result = parseAIJson(content)
    if (!result || typeof result !== "object" || Array.isArray(result)) return null
    const english = typeof result.english === "string" ? result.english.trim() : ""
    const spanish = typeof result.spanish === "string" ? result.spanish.trim() : ""
    return english && spanish ? { english, spanish } : null
}

function parseSentenceCompletion(content) {
    const result = parseAIJson(content)
    if (!result || typeof result !== "object" || Array.isArray(result)) return null

    const text = value => typeof value === "string" ? value.trim() : ""
    const english = text(result.english)
    const spanish = text(result.spanish)
    const pattern = text(result.pattern)
    const patternSpanish = text(
        result.patternSpanish ??
        result.pattern_spanish ??
        result.patternTranslation ??
        result.pattern_translation
    )

    if (!english || !spanish || !pattern || !patternSpanish) return null
    return {
        english,
        spanish,
        pattern,
        patternSpanish,
        notes: text(result.notes)
    }
}

const SENTENCE_TRANSLATION_INSTRUCTIONS = `Traduce del inglés al español de forma natural, respetando el contexto y el nivel A2-B1. Devuelve únicamente un objeto JSON con una propiedad:
{"spanish":"traducción de la frase"}`

export async function translateEnglishSentence(sentence) {
    const text = String(sentence || "").trim()
    if (!text) throw new Error("Elige una frase para traducir.")

    return runAIRequest({
        input: text,
        instructions: SENTENCE_TRANSLATION_INSTRUCTIONS,
        parse: parseSentenceTranslation,
        maxTokens: 500,
        statusMessage: "Solicitando a la IA… traduciendo la frase.",
        failureLabel: "No se pudo traducir la frase."
    })
}

const WORD_LOOKUP_INSTRUCTIONS = `Eres un diccionario bilingüe inglés-español. Define la palabra o expresión en inglés solicitada, con explicaciones sencillas. Devuelve únicamente un objeto JSON con esta forma exacta:
{"phonetic":"pronunciación IPA o vacía","translation":"traducción al español","definitions":[{"partOfSpeech":"sustantivo|verbo|adjetivo|adverbio|preposición|frase","definition":"significado en español"}],"synonyms":["sinónimo en inglés","sinónimo en inglés"]}
Máximo 3 acepciones. No devuelvas markdown.`

export async function lookupEnglishWord(word, context = "") {
    const term = String(word || "").trim()
    if (!term) throw new Error("Selecciona una palabra.")
    const contextText = String(context || "").trim()

    return runAIRequest({
        input: [
            `Palabra o expresión: ${term}`,
            contextText ? `Frase donde aparece: ${contextText}` : ""
        ].filter(Boolean).join("\n"),
        instructions: WORD_LOOKUP_INSTRUCTIONS,
        parse: parseWordLookup,
        maxTokens: 650,
        statusMessage: "Solicitando a la IA… buscando la palabra.",
        failureLabel: "No se pudo buscar la palabra."
    })
}

function parseSentenceTranslation(content) {
    const result = parseAIJson(content)
    if (!result || typeof result !== "object" || Array.isArray(result)) return null
    const spanish = typeof result.spanish === "string" ? result.spanish.trim() : ""
    return spanish ? { spanish } : null
}

function parseWordLookup(content) {
    const result = parseAIJson(content)
    if (!result || typeof result !== "object" || Array.isArray(result)) return null
    const text = value => typeof value === "string" ? value.trim() : ""
    const definitions = Array.isArray(result.definitions)
        ? result.definitions.map(definition => ({
            partOfSpeech: text(definition?.partOfSpeech || definition?.part_of_speech) || "palabra",
            definition: text(definition?.definition)
        })).filter(definition => definition.definition).slice(0, 3)
        : []
    const translation = text(result.translation || result.spanish || result.meaning)
    if (!translation && !definitions.length) return null
    return {
        phonetic: text(result.phonetic || result.pronunciation),
        translation: translation || definitions[0]?.definition || "",
        definitions: definitions.length ? definitions : [{ partOfSpeech: "palabra", definition: translation }],
        synonyms: Array.isArray(result.synonyms) ? result.synonyms.map(text).filter(Boolean).slice(0, 4) : []
    }
}
