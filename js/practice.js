import { playAudioEnhanced, getBestVoice } from "./audio.js";
import { createPracticeProgressSync } from "./practice-progress.js";
import { showToast } from "./cache.js";
import {
    filterAudioPracticeItems,
    getPracticeFillHint,
    normalizeWrittenAnswer,
    rankPracticeReviews,
    selectPracticeDistractors
} from "./practice-utils.js";
import { createPracticeAudioPlayer } from "./practice-audio.js";
import { updateMediaSession } from "./media-session.js";
import { store } from "./config.js";
import {
    createAIPracticeCategory,
    createAIExamplePrompt,
    createVerbPracticeCategory,
    createFavoritesPracticeCategory,
    AI_PRACTICE_CATEGORY_ID,
    VERB_PRACTICE_CATEGORY_ID,
    FAVORITE_ADJECTIVES_PRACTICE_CATEGORY_ID,
    FAVORITE_VERBS_PRACTICE_CATEGORY_ID,
    FAVORITES_PRACTICE_CATEGORY_ID,
    createPersonalVocabularyPracticeCategory
} from "./ai-practice.js";
import { getSelectedNotionPageIds, loadNotionPracticeCategories } from "./notion.js";
import { parsePracticeTable } from "./practice-import.js";
import { showLoading, hideLoading } from "./ui-status.js";
import { cacheRowsPreservingPending, readCachedRows, TABLES } from "./offline/cache.js";
import { isCatalogFresh, markCatalogFresh } from "./catalog-freshness.js";
import { createQuestionPracticeCategory, QUESTION_PRACTICE_CATEGORY_ID } from "./questions/model.js";
import { CUSTOM_ITEM_COLUMNS, PRACTICE_VERB_COLUMNS } from "./supabase-columns.js";
import { isOnline } from "./offline/sync.js";
import { readSortChoice, bindSortSelect, sortByChoice, textAsc, textDesc, dateDesc, numberAsc, numberDesc, combineComparators } from "./sorting.js";
import { createChunksPracticeCategory } from "./chunks/store.js";

const PROGRESS_STORAGE_KEY = "vocabulary_practice_progress_v1";
const CATEGORY_SELECTION_STORAGE_KEY = "practice_selected_categories_v1";
const AUDIO_FILTER_STORAGE_KEY = "practice_audio_course_filter_v1";
const EXERCISE_STATS_STORAGE_KEY = "vocabulary_practice_exercise_stats_v1";
const DAY_IN_MS = 24 * 60 * 60 * 1000;

let practiceItems = [];
let selectedCategories = new Set();
let currentItem = null;
let questionHistory = [];
let questionHistoryIndex = -1;
let importedPracticeItems = [];
let practiceSourceCategories = [];
let practiceSourceOptions = {};
let selectedExerciseType = "mixed";
let currentExerciseType = "listening";
let correctAnswers = 0;
let answeredQuestions = 0;
let isAnswered = false;
let initialized = false;
let categoriesInitialized = false;
let previousAvailableCategoryIds = new Set();
let forgottenQueue = [];
let questionsSinceForgotten = 0;
let progressByItem = loadProgress();
let progressSync = null;
let progressWriteQueue = Promise.resolve();
let audioCourse = null;
let audioCourseFilter = "all";
let exerciseStats = loadExerciseStats();
let buildState = { available: [], chosen: [] };
let practiceVerbsCache = null;
let practiceVerbsUserId = null;
let practiceVerbCategoryCache = null;
let practiceAIQueriesCache = null;
let practiceAIQueriesUserId = null;
let practiceSentencesCache = null;
let practiceSentencesUserId = null;
let practiceVocabularyCache = null;
let practiceVocabularyUserId = null;
let practiceNotionCache = null;
let practiceNotionUserId = null;
let lastRenderedPracticeCategories = [];
let practiceCategorySortBound = false;

function getAudioSessionScope() {
    return `${audioCourseFilter}:${[...selectedCategories].sort().join(",")}`;
}

function getAudioCourseItems() {
    return filterAudioPracticeItems(getSelectedItems(), audioCourseFilter, getItemProgress);
}

function saveCategorySelection() {
    try {
        localStorage.setItem(CATEGORY_SELECTION_STORAGE_KEY, JSON.stringify([...selectedCategories]));
    } catch (error) {
        console.warn("No se pudo guardar la selección de categorías:", error);
    }
}

function renderAudioCourseState(state) {
    const status = document.getElementById("practice-audio-course-status");
    const current = document.getElementById("practice-audio-course-current");
    const start = document.getElementById("practice-audio-course-start");
    const pause = document.getElementById("practice-audio-course-pause");
    const skip = document.getElementById("practice-audio-course-skip");
    const stop = document.getElementById("practice-audio-course-stop");
    if (!status || !start || !pause || !skip || !stop) return;

    const active = state.status === "playing" || state.status === "paused";
    const audioItems = getAudioCourseItems();
    const selectedItemCount = audioItems.length;
    const canResume = audioCourse?.canResume(audioItems, getAudioSessionScope()) || false;
    const rateSelect = document.getElementById("practice-audio-course-rate");
    if (rateSelect && state.rate) rateSelect.value = String(state.rate);
    start.disabled = state.status === "playing" || selectedItemCount === 0 || !window.speechSynthesis;
    if (state.status === "paused" || canResume) start.textContent = "▶ Reanudar";
    else if (state.status === "complete") start.textContent = "↻ Repetir";
    else start.textContent = "▶ Empezar";
    pause.disabled = state.status !== "playing";
    pause.textContent = state.status === "paused" ? "⏸ Pausado" : "⏸ Pausar";
    skip.disabled = !active;
    stop.disabled = !active;

    if (state.status === "playing" && state.item) {
        status.textContent = `Elemento ${state.itemIndex + 1} de ${state.total} · ${state.segmentLabel || "Reproduciendo"} · ${Math.round(state.rate * 100)}%`;
        current.textContent = [
            `${state.item.word} — ${state.item.spanish}`,
            state.item.example,
            state.item.exampleSpanish
        ].filter(Boolean).join("\n");
        current.classList.remove("hidden");
    } else if (state.status === "paused") {
        status.textContent = `Pausado · elemento ${state.itemIndex + 1} de ${state.total}`;
    } else if (state.status === "complete") {
        status.textContent = `Terminaste los ${state.total} elementos seleccionados.`;
        current.classList.add("hidden");
    } else if (state.status === "error") {
        status.textContent = `No se pudo reproducir el audio: ${state.error}`;
    } else if (state.status === "idle") {
        status.textContent = selectedItemCount
            ? `${selectedItemCount} elementos en esta selección · ${canResume ? "puedes reanudar donde lo dejaste." : "se reproducen en orden aleatorio."}`
            : "No hay elementos para este filtro en las categorías elegidas.";
        current.classList.add("hidden");
    }

    if (state.status === "playing" || state.status === "paused") {
        updateMediaSession({
            title: state.item ? `${state.item.word} — ${state.item.spanish}` : "Escucha continua",
            artist: state.segmentLabel || "Práctica de escucha",
            album: "PowerLearn",
            state: state.status,
            onPlay: () => audioCourse?.start(getAudioCourseItems(), getAudioSessionScope()),
            onPause: () => audioCourse?.pause(),
            onNext: () => audioCourse?.skip(),
            onStop: () => stopAudioCourse()
        });
    }
}

function stopAudioCourse(preserveProgress = false) {
    audioCourse?.stop(preserveProgress);
}

function loadExerciseStats() {
    try {
        const saved = JSON.parse(localStorage.getItem(EXERCISE_STATS_STORAGE_KEY) || "{}");
        return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch {
        return {};
    }
}

function saveExerciseStats() {
    try {
        localStorage.setItem(EXERCISE_STATS_STORAGE_KEY, JSON.stringify(exerciseStats));
    } catch (error) {
        console.warn("No se pudieron guardar las estadísticas de ejercicios:", error);
    }
}

function recordExerciseOutcome(type, isCorrect) {
    const current = exerciseStats[type] || { attempts: 0, correct: 0 };
    current.attempts += 1;
    if (isCorrect) current.correct += 1;
    exerciseStats[type] = current;
    saveExerciseStats();
}

function exerciseTypeAccuracy(type) {
    const stats = exerciseStats[type];
    return stats?.attempts ? stats.correct / stats.attempts : null;
}

function loadProgress() {
    try {
        const savedProgress = JSON.parse(localStorage.getItem(PROGRESS_STORAGE_KEY) || "{}");
        return savedProgress && typeof savedProgress === "object" && !Array.isArray(savedProgress)
            ? savedProgress
            : {};
    } catch {
        return {};
    }
}

function saveProgress() {
    try {
        localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(progressByItem));
    } catch (error) {
        console.warn("No se pudo guardar el progreso de práctica:", error);
    }
}

function getItemProgress(item) {
    return progressByItem[item.id] || {
        attempts: 0,
        correct: 0,
        repetitions: 0,
        intervalDays: 0,
        ease: 2.5,
        dueAt: 0,
        lapses: 0
    };
}

function getPracticeItems(categories) {
    return categories.flatMap(category =>
        (category.subcategories || []).flatMap(subcategory =>
            (subcategory.items || [])
                .filter(item => item[0] && item[2])
                .map((item, index) => ({
                    word: String(item[0]).trim(),
                    spanish: String(item[2]).trim(),
                    example: String(item[3] || "").trim(),
                    exampleSpanish: String(item[4] || "").trim(),
                    categoryId: String(category.id),
                    categoryTitle: category.title || "Sin categoría",
                    categoryIcon: category.icon || "📚",
                    id: `${category.id}:${subcategory.id}:${item[5] || `${item[0]}-${index}`}`
                }))
        )
    );
}

function updateScore() {
    const score = document.getElementById("practice-score");
    if (score) score.textContent = `${correctAnswers} correctas · ${answeredQuestions} respondidas`;
    updateReviewSummary();
}

function updateReviewSummary() {
    const summary = document.getElementById("practice-review-summary");
    if (!summary) return;

    let newCount = 0;
    let dueCount = 0;
    let inProgressCount = 0;
    let solidCount = 0;
    const now = Date.now();

    getSelectedItems().forEach(item => {
        const progress = getItemProgress(item);
        if (progress.attempts === 0) newCount += 1;
        else if (progress.dueAt <= now) dueCount += 1;
        else if (progress.intervalDays >= 6) solidCount += 1;
        else inProgressCount += 1;
    });

    summary.textContent = `${newCount} nuevas · ${dueCount} para repasar · ${inProgressCount} en curso · ${solidCount} firmes`;
}

function getSelectedItems() {
    return practiceItems.filter(item => selectedCategories.has(item.categoryId));
}

function isTemporaryNotionItem(itemId) {
    return itemId.startsWith("notion-page-");
}

function normalizeAnswer(value) {
    return normalizeWrittenAnswer(value);
}

function phraseTokens(value) {
    return normalizeAnswer(value)
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .split(" ")
        .filter(Boolean);
}

function isCorrectAnswer(value) {
    if (currentExerciseType === "build") {
        return phraseTokens(value).join(" ") === phraseTokens(currentItem.example || "").join(" ");
    }
    return normalizeAnswer(value) === normalizeAnswer(currentItem.word);
}

function canMultipleChoice() {
    const words = new Set(getSelectedItems().map(item => normalizeAnswer(item.word)));
    return words.size >= 4;
}

function practiceTypeWeight(type) {
    const accuracy = exerciseTypeAccuracy(type);
    return accuracy === null ? 1 : 1 + Math.max(0, (1 - accuracy) * 2);
}

function weightedExerciseChoice(types) {
    const weights = types.map(practiceTypeWeight);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    let target = Math.random() * total;
    for (let index = 0; index < types.length; index += 1) {
        target -= weights[index];
        if (target <= 0) return types[index];
    }
    return types.at(-1);
}

function chooseExerciseType() {
    const mcOption = canMultipleChoice() ? ["choice"] : [];
    if (selectedExerciseType === "build" || selectedExerciseType === "dictation-choice" || selectedExerciseType === "choice") {
        if (selectedExerciseType === "build" && !currentItem?.example) return "fill";
        if (!mcOption.length && selectedExerciseType !== "build") return "listening";
        return selectedExerciseType;
    }
    if (selectedExerciseType !== "mixed") return selectedExerciseType;

    const exerciseTypes = ["listening", "translation", "fill", ...mcOption, "dictation-choice"];
    if (currentItem?.example) exerciseTypes.push("build");
    return weightedExerciseChoice(exerciseTypes);
}

function getPromptText() {
    if (currentExerciseType === "listening") return "Escucha y escribe la palabra en inglés";
    if (currentExerciseType === "dictation-choice") return "Escucha la palabra y elige la correcta";
    if (currentExerciseType === "translation") return `Traduce: ${currentItem.spanish}`;
    if (currentExerciseType === "choice") return `¿Qué palabra corresponde a “${currentItem.spanish}”?`;
    if (currentExerciseType === "build") return "Ordena las palabras para formar la frase";

    if (currentItem.categoryId === AI_PRACTICE_CATEGORY_ID) {
        return createAIExamplePrompt(currentItem.word, currentItem.example, currentItem.exampleSpanish);
    }

    if (currentItem.example) {
        const escapedWord = currentItem.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const wordPattern = new RegExp(`\\b${escapedWord}\\b`, "i");
        if (wordPattern.test(currentItem.example)) {
            return currentItem.example.replace(wordPattern, "_____").replace(/\s+([.,!?;:])/g, "$1");
        }
    }
    return `Completa con la palabra en inglés: ${currentItem.spanish}`;
}

function createBuildTokens(example) {
    const tokens = phraseTokens(example).map((text, index) => ({ text, id: `${index}-${Math.random().toString(36).slice(2, 10)}` }));
    const original = tokens.map(token => token.text).join(" ");
    for (let attempt = 0; attempt < 12 && tokens.length > 5; attempt += 1) {
        for (let index = tokens.length - 1; index > 0; index -= 1) {
            const target = Math.floor(Math.random() * (index + 1));
            [tokens[index], tokens[target]] = [tokens[target], tokens[index]];
        }
        if (tokens.map(token => token.text).join(" ") !== original) break;
    }
    return tokens;
}

function renderBuildBoard() {
    const host = document.getElementById("practice-choice-options");
    if (!host || !currentItem) return;
    host.replaceChildren();
    host.classList.remove("hidden");
    if (!buildState.available.length && !buildState.chosen.length) {
        const available = createBuildTokens(currentItem.example || currentItem.word);
        buildState = { available, chosen: [] };
    }

    const board = document.createElement("div");
    board.className = `practice-build-board${isAnswered ? " answered" : ""} ${isAnswered && isCorrectAnswer(buildState.chosen.map(token => token.text).join(" ")) ? "is-correct" : isAnswered ? "is-incorrect" : ""}`;

    const selected = document.createElement("div");
    selected.className = "practice-build-zone practice-build-zone--selected";
    selected.setAttribute("aria-label", "Frase construida");
    buildState.chosen.forEach(token => selected.append(createBuildTokenButton(token, true)));
    if (!buildState.chosen.length) {
        const placeholder = document.createElement("span");
        placeholder.className = "practice-build-zone--placeholder";
        placeholder.textContent = "Toca las palabras en orden…";
        selected.append(placeholder);
    }

    const available = document.createElement("div");
    available.className = "practice-build-zone";
    available.setAttribute("aria-label", "Palabras disponibles");
    buildState.available.forEach(token => available.append(createBuildTokenButton(token, false)));

    const footer = document.createElement("div");
    footer.className = "practice-build-footer";
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "practice-build-clear";
    clear.textContent = "Limpiar";
    clear.disabled = isAnswered;
    clear.addEventListener("click", () => {
        buildState = { available: [...buildState.available, ...buildState.chosen], chosen: [] };
        renderBuildBoard();
    });
    const verify = document.createElement("button");
    verify.type = "button";
    verify.textContent = "Comprobar";
    verify.disabled = isAnswered || buildState.chosen.length === 0;
    verify.addEventListener("click", () => recordAnswer(buildState.chosen.map(token => token.text).join(" "), null));
    footer.append(clear, verify);
    board.append(selected, available, footer);
    host.append(board);
}

function createBuildTokenButton(token, selected) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "practice-build-token";
    button.textContent = token.text;
    button.disabled = isAnswered;
    button.dataset.tokenId = token.id;
    button.setAttribute("aria-label", selected ? `Quitar ${token.text}` : `Elegir ${token.text}`);
    button.addEventListener("click", () => {
        if (isAnswered) return;
        const offset = selected ? buildState.chosen.findIndex(item => item.id === token.id) : buildState.available.findIndex(item => item.id === token.id);
        if (offset < 0) return;
        if (selected) {
            const [moved] = buildState.chosen.splice(offset, 1);
            buildState.available.push(moved);
        } else {
            const [moved] = buildState.available.splice(offset, 1);
            buildState.chosen.push(moved);
        }
        renderBuildBoard();
    });
    return button;
}

function renderChoiceOptions() {
    const optionsContainer = document.getElementById("practice-choice-options");
    if (!optionsContainer || !currentItem) return;

    const distractors = selectPracticeDistractors(getSelectedItems(), currentItem.word);

    const options = [currentItem, ...distractors.slice(0, 3)];
    for (let index = options.length - 1; index > 0; index -= 1) {
        const randomIndex = Math.floor(Math.random() * (index + 1));
        [options[index], options[randomIndex]] = [options[randomIndex], options[index]];
    }

    optionsContainer.replaceChildren();
    options.forEach(option => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "practice-choice-button";
        button.dataset.answer = option.word;
        button.textContent = option.word;
        button.disabled = isAnswered;
        button.addEventListener("click", () => recordAnswer(option.word, button));
        optionsContainer.appendChild(button);
    });
}

function renderQuestion() {
    const prompt = document.getElementById("practice-prompt");
    const categoryLabel = document.getElementById("practice-category-label");
    const listenButton = document.getElementById("practice-listen");
    const answer = document.getElementById("practice-answer");
    const submit = document.getElementById("practice-submit");
    const answerForm = document.getElementById("practice-answer-form");
    const choices = document.getElementById("practice-choice-options");
    const hint = document.getElementById("practice-hint");
    const meaning = document.getElementById("practice-meaning");
    if (!prompt) return;

    if (!currentItem) {
        prompt.textContent = getSelectedItems().length
            ? "Pulsa comenzar para iniciar el repaso inteligente."
            : "Selecciona al menos una categoría con vocabulario.";
        if (categoryLabel) categoryLabel.textContent = "LISTA PARA PRACTICAR";
        if (listenButton) listenButton.disabled = true;
        if (answer) answer.disabled = true;
        if (submit) submit.disabled = true;
        if (choices) choices.classList.add("hidden");
        if (meaning) {
            meaning.textContent = "";
            meaning.classList.add("hidden");
        }
        return;
    }

    const exerciseLabels = {
        listening: "Listening",
        translation: "Traducción",
        choice: "Opción múltiple",
        fill: "Completar frase",
        build: "Construir frase",
        "dictation-choice": "Escuchar y elegir"
    };
    prompt.textContent = getPromptText();
    if (meaning) {
        const showHint = currentExerciseType === "fill" || currentExerciseType === "build";
        meaning.textContent = showHint
            ? getPracticeFillHint(currentItem.spanish, currentItem.exampleSpanish)
            : "";
        meaning.classList.toggle("hidden", !showHint);
    }
    if (categoryLabel) categoryLabel.textContent = `${currentItem.categoryIcon} ${currentItem.categoryTitle} · ${exerciseLabels[currentExerciseType]}`;
    if (hint) {
        hint.textContent = currentExerciseType === "listening"
            ? "Escucha la palabra en inglés y escríbela. Puedes reproducirla otra vez."
            : currentExerciseType === "dictation-choice"
                ? "Reproduce el audio y elige la palabra que escuchas."
                : currentExerciseType === "fill"
                    ? "Completa el espacio con la palabra que falta."
                    : currentExerciseType === "build"
                        ? "Toca las palabras en el orden correcto."
                        : currentExerciseType === "choice"
                            ? "Elige la palabra correcta."
                            : "Lee la traducción y escribe la palabra en inglés.";
    }
    const showAudio = currentExerciseType === "listening" || currentExerciseType === "dictation-choice";
    if (listenButton) {
        listenButton.classList.toggle("hidden", !showAudio);
        listenButton.disabled = isAnswered || !window.speechSynthesis;
    }
    if (answerForm) answerForm.classList.toggle("hidden", currentExerciseType === "choice" || currentExerciseType === "dictation-choice" || currentExerciseType === "build");
    if (choices) {
        choices.classList.toggle("hidden", currentExerciseType !== "choice" && currentExerciseType !== "dictation-choice" && currentExerciseType !== "build");
    }
    if (answer) {
        answer.disabled = isAnswered;
        answer.placeholder = currentExerciseType === "listening"
            ? "Escribe lo que escuchas..."
            : currentExerciseType === "fill"
                ? "Completa la frase..."
                : "Escribe la traducción...";
    }
    if (submit) submit.disabled = isAnswered;
    if (currentExerciseType === "build") renderBuildBoard();
    else if (currentExerciseType !== "choice" && currentExerciseType !== "dictation-choice") {
        buildState = { available: [], chosen: [] };
        if (choices) choices.replaceChildren();
    }
    else {
        buildState = { available: [], chosen: [] };
    }
}

function clearFeedback() {
    const feedback = document.getElementById("practice-feedback");
    if (feedback) {
        feedback.textContent = "";
        feedback.className = "practice-feedback";
    }
}

/* Fecha más reciente de una categoría: la de la propia categoría o la del
 * elemento personal más nuevo que contiene. Las categorías de la guía no
 * tienen fecha y quedan después, conservando su orden. */
function categoryLatestDate(category) {
    let latest = new Date(category.createdAt || category.created_at || 0).getTime() || 0;
    for (const subcategory of category.subcategories || []) {
        for (const item of subcategory.items || []) {
            const value = Array.isArray(item) ? item[8] : item?.created_at;
            if (!value) continue;
            const time = new Date(value).getTime();
            if (Number.isFinite(time) && time > latest) latest = time;
        }
    }
    return latest;
}

function sortPracticeCategories(categories) {
    const isSelected = category => selectedCategories.has(String(category.id));
    return sortByChoice(categories, readSortChoice("practice-categories", "guide"), {
        "guide": null,
        "recent": dateDesc(categoryLatestDate),
        "name-asc": textAsc(category => category.title),
        "name-desc": textDesc(category => category.title),
        "count-desc": combineComparators(numberDesc(category => category.itemCount), textAsc(category => category.title)),
        "count-asc": combineComparators(numberAsc(category => category.itemCount), textAsc(category => category.title)),
        "selected-first": combineComparators(
            (left, right) => (isSelected(left) ? 0 : 1) - (isSelected(right) ? 0 : 1),
            textAsc(category => category.title)
        )
    });
}

function updateCategoryChoices(categories) {
    const list = document.getElementById("practice-category-list");
    const count = document.getElementById("practice-category-count");
    if (!list) return;

    lastRenderedPracticeCategories = categories;

    const available = categories.map(category => ({
        ...category,
        itemCount: (category.subcategories || []).reduce((total, subcategory) =>
            total + (subcategory.items || []).filter(item => item[0] && item[2]).length, 0),
    })).filter(category => category.itemCount > 0
        || [
            FAVORITES_PRACTICE_CATEGORY_ID,
            FAVORITE_ADJECTIVES_PRACTICE_CATEGORY_ID,
            FAVORITE_VERBS_PRACTICE_CATEGORY_ID
        ].includes(String(category.id)));

    const orderedCategories = sortPracticeCategories(available);

    const availableIds = new Set(available.map(category => String(category.id)));
    let savedCategoryIds = null;
    if (!categoriesInitialized) {
        try {
            const storedIds = JSON.parse(localStorage.getItem(CATEGORY_SELECTION_STORAGE_KEY) || "null");
            if (Array.isArray(storedIds) && storedIds.every(id => typeof id === "string")) {
                savedCategoryIds = storedIds
                    .flatMap(id => id === FAVORITES_PRACTICE_CATEGORY_ID
                        ? [FAVORITE_ADJECTIVES_PRACTICE_CATEGORY_ID, FAVORITE_VERBS_PRACTICE_CATEGORY_ID]
                        : [id])
                    .filter(id => availableIds.has(id));
            }
        } catch (error) {
            console.warn("No se pudo leer la selección de categorías guardada:", error);
        }
    }
    const wereAllPreviouslySelected = categoriesInitialized
        && previousAvailableCategoryIds.size > 0
        && previousAvailableCategoryIds.size === selectedCategories.size
        && [...previousAvailableCategoryIds].every(id => selectedCategories.has(id));
    selectedCategories = new Set([...selectedCategories].filter(id => availableIds.has(id)));
    if (!categoriesInitialized) {
        selectedCategories = new Set(savedCategoryIds ?? availableIds);
        categoriesInitialized = true;
    } else if (wereAllPreviouslySelected) {
        selectedCategories = new Set(availableIds);
    }
    previousAvailableCategoryIds = availableIds;
    list.replaceChildren();

    const masterLabel = document.createElement("label");
    masterLabel.className = "practice-category-option practice-category-all";
    const master = document.createElement("input");
    master.type = "checkbox";
    master.checked = selectedCategories.size === availableIds.size && availableIds.size > 0;
    master.indeterminate = selectedCategories.size > 0 && selectedCategories.size < availableIds.size;
    master.addEventListener("change", () => {
        selectedCategories = master.checked ? new Set(availableIds) : new Set();
        saveCategorySelection();
        updateCategoryChoices(categories);
        onSelectionChanged();
    });
    const masterName = document.createElement("span");
    masterName.textContent = "Todas las categorías";
    masterLabel.append(master, masterName);
    list.appendChild(masterLabel);

    orderedCategories.forEach(category => {
        const label = document.createElement("label");
        label.className = "practice-category-option";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.value = String(category.id);
        checkbox.checked = selectedCategories.has(checkbox.value);
        checkbox.addEventListener("change", () => {
            if (checkbox.checked) selectedCategories.add(checkbox.value);
            else selectedCategories.delete(checkbox.value);
            saveCategorySelection();
            updateCategoryChoices(categories);
            onSelectionChanged();
        });
        const name = document.createElement("span");
        name.textContent = `${category.icon || "📚"} ${category.title || "Sin categoría"}`;
        const itemCount = document.createElement("small");
        itemCount.textContent = category.itemCount;
        label.append(checkbox, name, itemCount);
        list.appendChild(label);
    });

    const selectedCount = practiceItems.filter(item => selectedCategories.has(item.categoryId)).length;
    if (count) count.textContent = `${selectedCount} elementos`;
    const startButton = document.getElementById("practice-start");
    if (startButton) startButton.disabled = selectedCount === 0;
    updateReviewSummary();
}

function onSelectionChanged() {
    stopAudioCourse(true);
    currentItem = null;
    isAnswered = false;
    buildState = { available: [], chosen: [] };
    questionHistory = [];
    questionHistoryIndex = -1;
    forgottenQueue = forgottenQueue.filter(id => getSelectedItems().some(item => item.id === id));
    clearFeedback();
    document.getElementById("practice-start")?.classList.remove("hidden");
    document.getElementById("practice-next")?.classList.add("hidden");
    updatePreviousButton();
    renderQuestion();
}

function nextQuestion() {
    const eligibleItems = getSelectedItems();
    if (eligibleItems.length === 0) return;

    forgottenQueue = forgottenQueue.filter(id => eligibleItems.some(item => item.id === id));
    let nextItem = null;

    if (forgottenQueue.length > 0 && questionsSinceForgotten >= 2) {
        const forgottenId = forgottenQueue.shift();
        nextItem = eligibleItems.find(item => item.id === forgottenId) || null;
        questionsSinceForgotten = 0;
    }

    if (!nextItem) {
        let candidates = eligibleItems.filter(item => item.id !== currentItem?.id && !forgottenQueue.includes(item.id));
        if (candidates.length === 0) candidates = eligibleItems.filter(item => item.id !== currentItem?.id);

        const now = Date.now();
        const reviewedDue = rankPracticeReviews(
            candidates.filter(item => getItemProgress(item).attempts > 0 && getItemProgress(item).dueAt <= now),
            getItemProgress
        );
        const newItems = candidates.filter(item => getItemProgress(item).attempts === 0);
        const futureReviews = candidates
            .filter(item => getItemProgress(item).dueAt > now)
            .sort((first, second) => getItemProgress(first).dueAt - getItemProgress(second).dueAt);

        if (reviewedDue.length > 0) nextItem = reviewedDue[0];
        else if (newItems.length > 0) nextItem = newItems[Math.floor(Math.random() * newItems.length)];
        else if (futureReviews.length > 0) nextItem = futureReviews[0];
        else nextItem = eligibleItems.find(item => item.id !== currentItem?.id) || eligibleItems[0];

        if (forgottenQueue.length > 0) questionsSinceForgotten += 1;
    }

    currentItem = nextItem;
    currentExerciseType = chooseExerciseType();
    isAnswered = false;
    buildState = { available: [], chosen: [] };
    questionHistory = questionHistory.slice(0, questionHistoryIndex + 1);
    questionHistory.push({ item: currentItem, exerciseType: currentExerciseType, answered: false });
    questionHistoryIndex = questionHistory.length - 1;
    clearFeedback();
    const answer = document.getElementById("practice-answer");
    if (answer) answer.value = "";
    document.getElementById("practice-start")?.classList.add("hidden");
    document.getElementById("practice-next")?.classList.remove("hidden");
    if (currentExerciseType === "choice" || currentExerciseType === "dictation-choice") renderChoiceOptions();
    else document.getElementById("practice-choice-options")?.replaceChildren();
    renderQuestion();
    if (currentExerciseType !== "choice" && currentExerciseType !== "dictation-choice") answer?.focus();
    if ((currentExerciseType === "listening" || currentExerciseType === "dictation-choice") && currentItem) playAudioEnhanced(currentItem.word, "en");
    updatePreviousButton();
}

function updatePreviousButton() {
    const button = document.getElementById("practice-prev");
    if (button) button.classList.toggle("hidden", questionHistoryIndex <= 0);
}

function previousQuestion() {
    if (questionHistoryIndex <= 0) return;
    questionHistoryIndex -= 1;
    const previous = questionHistory[questionHistoryIndex];
    currentItem = previous.item;
    currentExerciseType = previous.exerciseType;
    isAnswered = previous.answered;
    buildState = { available: [], chosen: [] };
    clearFeedback();
    const answer = document.getElementById("practice-answer");
    if (answer) answer.value = "";
    document.getElementById("practice-next")?.classList.remove("hidden");
    document.getElementById("practice-start")?.classList.add("hidden");
    if (currentExerciseType === "choice" || currentExerciseType === "dictation-choice") renderChoiceOptions();
    else document.getElementById("practice-choice-options")?.replaceChildren();
    renderQuestion();
    updatePreviousButton();
}

function recordAnswer(submittedAnswer, selectedButton = null) {
    if (!currentItem || isAnswered) return;

    const isCorrect = isCorrectAnswer(submittedAnswer);
    isAnswered = true;
    if (questionHistory[questionHistoryIndex]) {
        questionHistory[questionHistoryIndex].answered = true;
    }
    answeredQuestions += 1;
    if (isCorrect) correctAnswers += 1;

    const progress = { ...getItemProgress(currentItem) };
    const now = Date.now();
    progress.attempts += 1;
    progress.lastReviewedAt = now;
    if (isCorrect) {
        progress.correct += 1;
        progress.repetitions += 1;
        progress.intervalDays = progress.repetitions === 1
            ? 1
            : progress.repetitions === 2
                ? 6
                : Math.max(1, progress.intervalDays * progress.ease);
        progress.ease = Math.min(2.8, progress.ease + 0.05);
        progress.dueAt = now + progress.intervalDays * DAY_IN_MS;
    } else {
        progress.lapses += 1;
        progress.repetitions = 0;
        progress.intervalDays = 0;
        progress.ease = Math.max(1.3, progress.ease - 0.2);
        progress.dueAt = now;
        if (!forgottenQueue.includes(currentItem.id)) forgottenQueue.push(currentItem.id);
        questionsSinceForgotten = 0;
    }
    progressByItem[currentItem.id] = progress;
    saveProgress();
    recordExerciseOutcome(currentExerciseType, isCorrect);
    if (progressSync && !isTemporaryNotionItem(currentItem.id)) {
        const itemId = currentItem.id;
        const savedProgress = { ...progress };
        progressWriteQueue = progressWriteQueue
            .catch(() => {})
            .then(() => progressSync.save(itemId, savedProgress))
            .catch(error => {
                console.error("No se pudo sincronizar el intento de práctica:", error);
                showToast(`La respuesta se guardó en este dispositivo, pero no se sincronizó con tu cuenta. ${error.message || ""}`, "error");
            });
    }

    if (selectedButton) {
        document.querySelectorAll(".practice-choice-button").forEach(button => {
            button.disabled = true;
            if (normalizeAnswer(button.dataset.answer) === normalizeAnswer(currentItem.word)) {
                button.classList.add("is-correct");
            }
            if (button === selectedButton && !isCorrect) button.classList.add("is-incorrect");
        });
    }

    updateScore();
    showFeedback(isCorrect, progress);
    renderQuestion();
    if (selectedButton) selectedButton.focus();
    else document.getElementById("practice-next")?.focus();
}

function showFeedback(isCorrect, progress) {
    const feedback = document.getElementById("practice-feedback");
    if (!feedback || !currentItem) return;
    feedback.className = `practice-feedback ${isCorrect ? "is-correct" : "is-incorrect"}`;

    const result = document.createElement("strong");
    result.textContent = isCorrect ? "¡Correcto!" : `La respuesta es: ${currentItem.word}`;
    const meaning = document.createElement("span");
    meaning.textContent = `${currentItem.spanish} · ${currentItem.categoryTitle}`;
    const schedule = document.createElement("span");
    schedule.className = "practice-schedule-note";
    schedule.textContent = isCorrect
        ? `Próximo repaso: en ${progress.intervalDays === 1 ? "1 día" : `${Math.round(progress.intervalDays)} días`}.`
        : "La volverás a ver durante esta práctica y quedó pendiente para repaso.";
    feedback.append(result, meaning, schedule);
    if (currentItem.example) {
        const example = document.createElement("span");
        example.className = "practice-example";
        example.textContent = currentItem.example;
        feedback.appendChild(example);
        if (window.speechSynthesis) {
            const speakExample = document.createElement("button");
            speakExample.type = "button";
            speakExample.className = "practice-audio-answer";
            speakExample.textContent = "🔊 Escuchar oración";
            speakExample.addEventListener("click", () => playAudioEnhanced(currentItem.example, "en"));
            feedback.appendChild(speakExample);
        }
        if (currentItem.exampleSpanish) {
            const translation = document.createElement("span");
            translation.className = "practice-example-translation";
            translation.textContent = currentItem.exampleSpanish;
            feedback.appendChild(translation);
        }
    }
}

function submitAnswer(event) {
    event.preventDefault();
    const answer = document.getElementById("practice-answer");
    if (!answer?.value.trim()) {
        answer?.focus();
        return;
    }
    recordAnswer(answer.value);
}

async function initializePractice(categories = [], options = {}) {
    showLoading("practice-loading-indicator", "Cargando categorías y progreso de práctica…");
    try {
    if (initialized) stopAudioCourse();
    practiceSourceCategories = categories;
    practiceSourceOptions = options;
    if (!practiceCategorySortBound) {
        practiceCategorySortBound = true;
        bindSortSelect(
            document.getElementById("practice-category-sort"),
            "practice-categories",
            "guide",
            () => updateCategoryChoices(lastRenderedPracticeCategories)
        );
    }
    const userId = options.userId || null;
    if (practiceSentencesUserId !== userId) {
        practiceSentencesCache = null;
        practiceSentencesUserId = userId;
    }
    if (practiceVocabularyUserId !== userId) {
        practiceVocabularyCache = null;
        practiceVocabularyUserId = userId;
    }
    if (practiceNotionUserId !== userId) {
        practiceNotionCache = null;
        practiceNotionUserId = userId;
    }
    if (!userId) practiceNotionCache = [];
    let practiceCategories = categories.filter(category =>
        ![AI_PRACTICE_CATEGORY_ID, VERB_PRACTICE_CATEGORY_ID].includes(String(category.id))
    );
    if (options.supabase && (practiceVerbsCache === null || options.refreshVerbs || practiceVerbsUserId !== userId)) {
        try {
            let finalRows = null
            // La copia completa ya bajó hace menos de 24 h: se reutiliza en
            // vez de volver a pedir la tabla al iniciar la práctica.
            const freshCache = !options.refreshVerbs && isCatalogFresh("verbs")
                ? await readCachedRows(TABLES.verbs)
                : []
            if (freshCache.length) {
                finalRows = freshCache
                practiceVerbsCache = finalRows
                practiceVerbsUserId = userId
                practiceVerbCategoryCache = createVerbPracticeCategory(finalRows)
            } else if (!isOnline()) {
                const cached = await readCachedRows(TABLES.verbs)
                if (cached.length) {
                    practiceVerbsCache = cached
                    practiceVerbsUserId = userId
                    practiceVerbCategoryCache = createVerbPracticeCategory(cached)
                    finalRows = cached
                    showToast("Mostrando los verbos guardados en el dispositivo.", "info")
                } else {
                    practiceVerbsCache = []
                    practiceVerbsUserId = userId
                    practiceVerbCategoryCache = createVerbPracticeCategory([])
                }
            } else {
                const verbs = []
                const pageSize = 1000
                for (let start = 0; ; start += pageSize) {
                    const { data, error } = await options.supabase
                        .from("verbs")
                        .select(PRACTICE_VERB_COLUMNS)
                        .order("verb")
                        .range(start, start + pageSize - 1);
                    if (error) throw error;
                    verbs.push(...(data || []));
                    if (!data || data.length < pageSize) break;
                }

                // Mezcla con la copia completa para no perder columnas que esta
                // consulta no pide (categoría, notas, etc.).
                const cachedRows = await readCachedRows(TABLES.verbs);
                const cachedById = new Map(cachedRows.map(row => [String(row.id), row]));
                const merged = verbs.map(verb => ({ ...(cachedById.get(String(verb.id)) || {}), ...verb }));
                finalRows = await cacheRowsPreservingPending(TABLES.verbs, merged);
                practiceVerbsCache = finalRows;
                practiceVerbsUserId = userId;
                practiceVerbCategoryCache = createVerbPracticeCategory(finalRows);
                // Solo se marca como fresca una copia completa. Esta consulta
                // pide menos columnas; si no había espejo previo, el cargador
                // de verbos seguirá bajando la tabla completa la primera vez.
                if (finalRows?.length && Object.prototype.hasOwnProperty.call(finalRows[0], "category")) {
                    markCatalogFresh("verbs");
                }
            }
        } catch (error) {
            console.error("No se pudieron cargar los verbos para practicar:", error);
            const cached = await readCachedRows(TABLES.verbs);
            if (cached.length) {
                practiceVerbsCache = cached;
                practiceVerbsUserId = userId;
                practiceVerbCategoryCache = createVerbPracticeCategory(cached);
                showToast("Mostrando los verbos guardados en el dispositivo.", "info");
            } else {
                showToast(`No se pudieron cargar los verbos guardados para practicar. ${error.message || ""}`, "warning");
            }
        }
    }
    if (practiceVerbsCache) {
        try {
            if (!practiceVerbCategoryCache) {
                practiceVerbCategoryCache = createVerbPracticeCategory(practiceVerbsCache);
            }
            if (practiceVerbCategoryCache) {
                practiceCategories = [...practiceCategories, practiceVerbCategoryCache];
            }
        } catch (error) {
            console.error("No se pudieron preparar las categorías de verbos para practicar:", error);
            showToast(`No se pudieron preparar los verbos para practicar. ${error.message || ""}`, "warning");
        }
    }
    if (options.supabase && options.userId && options.refreshNotion) {
        try {
            const selectedPageIds = getSelectedNotionPageIds(userId);
            practiceNotionCache = [];
            practiceNotionCache = await loadNotionPracticeCategories(options.supabase, selectedPageIds);
            practiceNotionUserId = userId;
        } catch (error) {
            console.error("No se pudo cargar el vocabulario de Notion para practicar:", error);
            showToast(`No se pudo cargar Notion para practicar. Verifica la función Edge de Notion. ${error.message || ""}`, "warning");
        }
    }
    if (practiceNotionCache) {
        const selectedPageIds = new Set(getSelectedNotionPageIds(userId));
        practiceCategories = [
            ...practiceCategories,
            ...practiceNotionCache.filter(category => selectedPageIds.has(
                String(category.id).replace(/^notion-page-/, "")
            ))
        ];
    }
    try {
        const favoritesCategories = createFavoritesPracticeCategory(
            categories,
            practiceVerbsCache || [],
            store.favoriteSet
        );
        practiceCategories = [...practiceCategories, ...favoritesCategories];
    } catch (error) {
        console.error("No se pudo preparar la categoría de Favoritos:", error);
        showToast(`No se pudo preparar la categoría de Favoritos. ${error.message || ""}`, "warning");
    }
    if (options.supabase && options.userId
        && (practiceAIQueriesCache === null || options.refreshAIQueries || practiceAIQueriesUserId !== userId)) {
        if (!isOnline()) {
            const cached = await readCachedRows(TABLES.aiQueries, row => row.user_id === userId);
            if (cached.length) {
                practiceAIQueriesCache = cached;
                practiceAIQueriesUserId = userId;
                showToast("Mostrando las tarjetas de IA guardadas en el dispositivo.", "info");
            } else {
                practiceAIQueriesCache = null;
                showToast("No hay tarjetas de IA guardadas en este dispositivo.", "info");
            }
        } else {
            try {
                const queries = [];
                const pageSize = 1000;
                for (let start = 0; ; start += pageSize) {
                    const { data, error } = await options.supabase
                        .from("user_ai_queries")
                        .select("id, cards")
                        .eq("user_id", options.userId)
                        .order("created_at", { ascending: true })
                        .range(start, start + pageSize - 1);
                    if (error) throw error;
                    queries.push(...(data || []));
                    if (!data || data.length < pageSize) break;
                }

                // La consulta de práctica solo trae id y cards: se fusiona con
                // las filas completas del espejo para no borrar question,
                // summary, image_paths, etc.
                const cached = await readCachedRows(TABLES.aiQueries, row => row.user_id === userId);
                const cachedById = new Map(cached.map(row => [String(row.id), row]));
                const withUser = queries.map(query => ({
                    ...(cachedById.get(String(query.id)) || {}),
                    ...query,
                    user_id: userId
                }));
                practiceAIQueriesCache = await cacheRowsPreservingPending(TABLES.aiQueries, withUser);
                practiceAIQueriesUserId = userId;
            } catch (error) {
                console.error("No se pudieron cargar las tarjetas de consultas IA para practicar:", error);
                const cached = await readCachedRows(TABLES.aiQueries, row => row.user_id === userId);
                if (cached.length) {
                    practiceAIQueriesCache = cached;
                    practiceAIQueriesUserId = userId;
                    showToast("Mostrando las tarjetas de IA guardadas en el dispositivo.", "info");
                } else {
                    showToast(`No se pudieron cargar las tarjetas de tus consultas IA. Verifica supabase/ai_queries.sql. ${error.message || ""}`, "warning");
                }
            }
        }
    }
    if (userId && practiceAIQueriesCache && practiceAIQueriesUserId === userId) {
        try {
            const aiCategory = createAIPracticeCategory(practiceAIQueriesCache);
            if (aiCategory) practiceCategories = [...practiceCategories, aiCategory];
        } catch (error) {
            console.error("No se pudieron preparar las tarjetas de consultas IA para practicar:", error);
            showToast(`No se pudieron preparar las tarjetas de tus consultas IA. ${error.message || ""}`, "warning");
        }
    }
    if (options.supabase && userId
        && (practiceVocabularyCache === null || options.refreshPersonalVocabulary || practiceVocabularyUserId !== userId)) {
        try {
            if (!isOnline()) {
                const cached = await readCachedRows(
                    TABLES.customItems,
                    row => row.user_id === userId && row.subcategory === "Mi vocabulario"
                )
                practiceVocabularyCache = cached
                practiceVocabularyUserId = userId
                if (cached.length) showToast("Mostrando tu vocabulario guardado en el dispositivo.", "info")
            } else {
                const { data, error } = await options.supabase
                    .from("user_custom_items")
                    .select(CUSTOM_ITEM_COLUMNS)
                    .eq("user_id", userId)
                    .eq("subcategory", "Mi vocabulario")
                    .order("created_at", { ascending: false });
                if (error) throw error;
                const withUser = (data || []).map(row => ({ ...row, user_id: userId }));
                const finalRows = await cacheRowsPreservingPending(
                    TABLES.customItems,
                    withUser,
                    "id",
                    { replace: false }
                );
                practiceVocabularyCache = finalRows.filter(
                    row => row.user_id === userId && row.subcategory === "Mi vocabulario"
                );
                practiceVocabularyUserId = userId;
            }
        } catch (error) {
            console.error("No se pudo cargar tu vocabulario personal para practicar:", error);
            const cached = await readCachedRows(
                TABLES.customItems,
                row => row.user_id === userId && row.subcategory === "Mi vocabulario"
            );
            if (cached.length) {
                practiceVocabularyCache = cached;
                practiceVocabularyUserId = userId;
                showToast("Mostrando tu vocabulario guardado en el dispositivo.", "info");
            } else {
                showToast(`No se pudo cargar tu vocabulario personal para practicar. ${error.message || ""}`, "warning");
                practiceVocabularyCache = [];
            }
        }
    }
    if (userId && practiceVocabularyCache && practiceVocabularyUserId === userId) {
        try {
            const vocabularyCategory = createPersonalVocabularyPracticeCategory(practiceVocabularyCache);
            if (vocabularyCategory) {
                const vocabularyIds = new Set(practiceVocabularyCache.map(item => String(item.id)));
                practiceCategories = practiceCategories.map(category => ({
                    ...category,
                    subcategories: (category.subcategories || []).map(subcategory => ({
                        ...subcategory,
                        items: (subcategory.items || []).filter(item =>
                            !vocabularyIds.has(String(item[6] || "").replace(/^custom_/, ""))
                        )
                    }))
                }));
                practiceCategories = [...practiceCategories, vocabularyCategory];
            }
        } catch (error) {
            console.error("No se pudo preparar tu vocabulario personal para practicar:", error);
            showToast(`No se pudo preparar tu vocabulario personal para practicar. ${error.message || ""}`, "warning");
        }
    }
    if (options.supabase && userId
        && (practiceSentencesCache === null || options.refreshSentences || practiceSentencesUserId !== userId)) {
        try {
            if (!isOnline()) {
                const cached = await readCachedRows(TABLES.sentences, row => row.user_id === userId)
                practiceSentencesCache = cached
                practiceSentencesUserId = userId
                if (cached.length) showToast("Mostrando tus frases guardadas en el dispositivo.", "info")
            } else {
                const { data, error } = await options.supabase
                    .from("my_sentences")
                    .select("id,english_text,spanish_translation,topic_tags,reason_for_saving,grammar_pattern,grammar_pattern_translation,notes,review_box,memory_state,interval_days,ease_factor,repetitions,lapses,learning_step,last_grade,next_review_at,total_attempts,total_failures,consecutive_successes,last_reviewed_at,created_at,updated_at")
                    .eq("user_id", userId)
                    .order("created_at", { ascending: false });
                if (error) throw error;
                const withUser = (data || []).map(row => ({ ...row, user_id: userId }));
                practiceSentencesCache = await cacheRowsPreservingPending(TABLES.sentences, withUser);
                practiceSentencesUserId = userId;
            }
        } catch (error) {
            console.error("No se pudieron cargar tus frases guardadas para practicar:", error);
            const cached = await readCachedRows(TABLES.sentences, row => row.user_id === userId);
            if (cached.length) {
                practiceSentencesCache = cached;
                practiceSentencesUserId = userId;
                showToast("Mostrando tus frases guardadas en el dispositivo.", "info");
            } else {
                showToast(`No se pudieron cargar tus frases de Mi aprendizaje para practicar. ${error.message || ""}`, "warning");
                practiceSentencesCache = [];
            }
        }
    }
    if (userId && practiceSentencesCache && practiceSentencesUserId === userId
        && practiceSentencesCache.length) {
        const latestSentence = practiceSentencesCache.reduce((latest, sentence) => {
            const time = new Date(sentence.created_at || 0).getTime();
            return Number.isFinite(time) && time > latest ? time : latest;
        }, 0);
        practiceCategories = [...practiceCategories, {
            id: "personal-sentences",
            title: "Mis frases",
            icon: "💬",
            createdAt: latestSentence || null,
            subcategories: [{
                id: "saved-sentences",
                title: "Frases guardadas",
                items: practiceSentencesCache.map(sentence => [
                    sentence.english_text,
                    "",
                    sentence.spanish_translation || "Recuerda la frase que guardaste.",
                    "",
                    "",
                    `sentence-${sentence.id}`
                ])
            }]
        }];
    }
    if (importedPracticeItems.length) {
        practiceCategories = [...practiceCategories, {
            id: "pasted-practice-table",
            title: "Tabla pegada",
            icon: "📋",
            subcategories: [{
                id: "pasted-table-items",
                title: "Material temporal",
                items: importedPracticeItems.map((item, index) => [
                    item.word, item.pronunciation, item.spanish, item.exampleEn, item.exampleEs,
                    `pasted-table-${index}`
                ])
            }]
        }];
    }
    practiceCategories = practiceCategories.filter(category =>
        String(category.id) !== QUESTION_PRACTICE_CATEGORY_ID
    );
    try {
        const questionsCategory = createQuestionPracticeCategory();
        if (questionsCategory) practiceCategories = [...practiceCategories, questionsCategory];
    } catch (error) {
        console.error("No se pudo preparar la categoría de preguntas para practicar:", error);
        showToast(`No se pudo preparar la categoría de preguntas. ${error.message || ""}`, "warning");
    }

    // Chunks guardados también son categoría propia en Practicar y Listening.
    practiceCategories = practiceCategories.filter(category => String(category.id) !== "chunks");
    try {
        const chunksCategory = createChunksPracticeCategory();
        if (chunksCategory) practiceCategories = [...practiceCategories, chunksCategory];
    } catch (error) {
        console.warn("No se pudo preparar la categoría de Chunks para practicar:", error);
    }

    practiceItems = getPracticeItems(practiceCategories);
    progressSync = options.supabase && options.userId
        ? createPracticeProgressSync(options.supabase, options.userId)
        : null;
    if (progressSync && !options.skipProgressSync) {
        try {
            const localNotionProgress = Object.fromEntries(
                Object.entries(progressByItem).filter(([itemId]) => isTemporaryNotionItem(itemId))
            );
            const persistentProgress = Object.fromEntries(
                Object.entries(progressByItem).filter(([itemId]) => !isTemporaryNotionItem(itemId))
            );
            progressByItem = {
                ...await progressSync.loadAndMerge(persistentProgress),
                ...localNotionProgress
            };
            saveProgress();
        } catch (error) {
            console.error("No se pudo sincronizar el progreso de práctica:", error);
            showToast(`El progreso queda guardado en este dispositivo, pero no se pudo sincronizar con la cuenta. Ejecuta supabase/practice_progress.sql y vuelve a intentarlo. ${error.message || ""}`, "warning");
        }
    }
    if (options.favoritesChanged) {
        currentItem = null;
        isAnswered = false;
        clearFeedback();
    }
    updateCategoryChoices(practiceCategories);
    if (audioCourse) renderAudioCourseState({ status: "idle", total: getSelectedItems().length });
    updateScore();

    if (!initialized) {
        if (window.speechSynthesis && typeof window.SpeechSynthesisUtterance === "function") {
            audioCourse = createPracticeAudioPlayer({
                synthesis: window.speechSynthesis,
                createUtterance: text => new SpeechSynthesisUtterance(text),
                getVoice: getBestVoice,
                storage: window.localStorage,
                storageKey: "practice_audio_course_session_v1",
                onState: renderAudioCourseState
            });
            document.getElementById("practice-audio-course-rate")?.addEventListener("change", event => {
                audioCourse.setRate(event.target.value);
            });
            document.getElementById("practice-audio-course-start")?.addEventListener("click", () => {
                audioCourse.start(getAudioCourseItems(), getAudioSessionScope());
            });
            document.getElementById("practice-audio-course-filter")?.addEventListener("change", event => {
                audioCourse.stop(true);
                audioCourseFilter = event.target.value;
                try {
                    localStorage.setItem(AUDIO_FILTER_STORAGE_KEY, audioCourseFilter);
                } catch (error) {
                    console.warn("No se pudo guardar el filtro de escucha:", error);
                }
                renderAudioCourseState({ status: "idle", total: getAudioCourseItems().length, rate: Number(document.getElementById("practice-audio-course-rate")?.value || 1) });
            });
            document.getElementById("practice-audio-course-pause")?.addEventListener("click", () => audioCourse.pause());
            document.getElementById("practice-audio-course-skip")?.addEventListener("click", () => audioCourse.skip());
            document.getElementById("practice-audio-course-stop")?.addEventListener("click", stopAudioCourse);
            const filterSelect = document.getElementById("practice-audio-course-filter");
            try {
                const savedFilter = localStorage.getItem(AUDIO_FILTER_STORAGE_KEY);
                if (["all", "new", "review"].includes(savedFilter)) {
                    audioCourseFilter = savedFilter;
                    if (filterSelect) filterSelect.value = savedFilter;
                }
            } catch (error) {
                console.warn("No se pudo restaurar el filtro de escucha:", error);
            }
            renderAudioCourseState({ status: "idle", total: getAudioCourseItems().length, rate: 1 });
        } else {
            const status = document.getElementById("practice-audio-course-status");
            const start = document.getElementById("practice-audio-course-start");
            const pause = document.getElementById("practice-audio-course-pause");
            const skip = document.getElementById("practice-audio-course-skip");
            const stop = document.getElementById("practice-audio-course-stop");
            if (status) status.textContent = "La reproducción de voz no está disponible en este navegador.";
            if (start) start.disabled = true;
            if (pause) pause.disabled = true;
            if (skip) skip.disabled = true;
            if (stop) stop.disabled = true;
        }
        document.getElementById("practice-exercise-mode")?.addEventListener("change", event => {
            selectedExerciseType = event.target.value;
        });
        document.getElementById("practice-start")?.addEventListener("click", nextQuestion);
        document.getElementById("practice-next")?.addEventListener("click", nextQuestion);
        document.getElementById("practice-prev")?.addEventListener("click", previousQuestion);
        document.getElementById("practice-table-import")?.addEventListener("click", async () => {
            const input = document.getElementById("practice-table-input");
            const status = document.getElementById("practice-table-status");
            const parsed = parsePracticeTable(input?.value || "");
            if (!parsed.length) {
                if (status) status.textContent = "No encontré filas. Revisa que la primera fila tenga encabezados como Adjetivo, Significado y Ejemplo en inglés.";
                return;
            }
            importedPracticeItems = parsed;
            selectedCategories.add("pasted-practice-table");
            questionHistory = [];
            questionHistoryIndex = -1;
            if (status) status.textContent = `${parsed.length} elementos listos en la categoría temporal “Tabla pegada”.`;
            await initializePractice(practiceSourceCategories, practiceSourceOptions);
        });
        document.getElementById("practice-listen")?.addEventListener("click", () => {
            if (currentItem) playAudioEnhanced(currentItem.word, "en");
        });
        document.getElementById("practice-answer-form")?.addEventListener("submit", submitAnswer);
        initialized = true;
    }

    renderQuestion();
    updatePreviousButton();
    } finally {
        hideLoading("practice-loading-indicator");
    }
}

export { initializePractice };

export function setNotionPracticeCategories(categories) {
    practiceNotionCache = categories;
    practiceNotionUserId = store.currentUser?.id || null;
    categories.forEach(category => selectedCategories.add(String(category.id)));
    saveCategorySelection();
}

window.addEventListener("vocabulary-favorites-changed", () => {
    window.refreshPracticeFavorites?.();
});