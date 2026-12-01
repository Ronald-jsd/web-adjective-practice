import { store } from "./config.js";
import { showToast } from "./cache.js";
import { editCell, getStatusBadge } from "./editing.js";
import { loadUserCustomItems } from "./auth.js";
import { initDragAndDrop } from "./drag-drop.js";
import { makeClickableText } from "./audio.js";
import { renderGroupWordButton } from "./word-groups/modal.js";
import { getFavoriteKey } from "./favorites.js";
import { renderExampleLines, splitCatalogExamples } from "./search-utils.js";
import { deriveAdjectiveDerivedFields, derivedDisplayCell } from "./adjective-derived.js";
import { bindSortSelect, favoriteFirst, readSortChoice, sortByChoice, textAsc, textDesc, dateDesc, combineComparators } from "./sorting.js";

const SUBCAT_PAGE_SIZE_OPTIONS = [10, 15, 25, 50, 100];
const SUBCAT_DEFAULT_PAGE_SIZE = 15;

function statusPriority(item) {
    const itemId = item?.[5] || item?.[6];
    if (!itemId) return 3;
    const status = store.wordStatusMap.get(itemId.toString()) || 0;
    if (status === 2) return 0;
    if (status === 1) return 1;
    if (status === 3) return 2;
    return 3;
}

/* Orden de aprendizaje: primero lo que hay que reforzar. El segundo criterio
 * conserva el orden manual (sort_order) dentro de cada estado. */
function compareItemsByLearning(a, b) {
    const priorityA = statusPriority(a);
    const priorityB = statusPriority(b);
    if (priorityA !== priorityB) return priorityA - priorityB;
    const orderA = a[7] || 0;
    const orderB = b[7] || 0;
    return orderA === orderB ? 0 : orderA - orderB;
}

function sortItemsByStatus(items) {
    return [...items].sort(compareItemsByLearning);
}

const isFavoriteItem = item => store.favoriteSet.has(getFavoriteKey("adjective", item[5] || item[6]));
const isCustomItem = item => String(item?.[5] ?? "").startsWith("custom_");

/* Ordena después de aplicar el filtro de favoritos, así que cuando el usuario
 * elige «★ Solo importantes» el orden se calcula únicamente con esos términos. */
function sortCategoryItems(items) {
    const choice = readSortChoice("category-items", "learning");
    return sortByChoice(items, choice, {
        "learning": compareItemsByLearning,
        "word-asc": textAsc(item => item[0]),
        "word-desc": textDesc(item => item[0]),
        "spanish-asc": textAsc(item => item[2]),
        "favorites-first": favoriteFirst(isFavoriteItem, compareItemsByLearning),
        "personal-first": combineComparators(
            (left, right) => (isCustomItem(left) ? 0 : 1) - (isCustomItem(right) ? 0 : 1),
            compareItemsByLearning
        ),
        // Los personales usan su created_at; los de la guía no tienen fecha y
        // conservan el orden recibido.
        "recent": dateDesc(item => item[8]),
        // «Orden de la guía» conserva la secuencia en la que llegaron los datos.
        "guide": null
    });
}

function openCategoryView(data) {
    if (!data) return;
    store.currentCategoryData = data;

    if (!store.subcategoryPaginationState) {
        store.subcategoryPaginationState = {
            currentPage: 1,
            pageSize: SUBCAT_DEFAULT_PAGE_SIZE,
            totalPages: 1,
        };
    }

    const grid = document.getElementById("categories-grid");
    const searchDiv = document.getElementById("search-results");
    const categoryView = document.getElementById("category-view");

    if (grid) grid.classList.add("hidden");
    if (searchDiv) searchDiv.classList.add("hidden");
    if (categoryView) categoryView.classList.remove("hidden");

    window.scrollTo({ top: 0, behavior: "smooth" });

    if (store.currentSubcategoryId === null) {
        store.activeSubcatIndex = 0;
    } else {
        const foundIndex = data.subcategories.findIndex(
            (sub) => sub.id === store.currentSubcategoryId,
        );
        store.activeSubcatIndex = foundIndex !== -1 ? foundIndex : 0;
    }

    store.subcategoryPaginationState.currentPage = 1;

    const titleEl = document.getElementById("category-view-title");
    const subtitleEl = document.getElementById("category-view-subtitle");
    const iconDiv = document.getElementById("category-view-icon");
    const subcatCountSpan = document.getElementById("subcat-count-view");

    if (titleEl) titleEl.textContent = data.title || "";
    if (subtitleEl) subtitleEl.textContent = data.subtitle || "";
    if (iconDiv) {
        iconDiv.textContent = data.icon || "📚";
        iconDiv.className = `p-2 rounded-xl text-2xl shadow-sm ${data.color || "bg-gray-100"}`;
    }
    if (subcatCountSpan)
        subcatCountSpan.textContent = `${data.subcategories.length} subcategorías`;

    const tabsContainer = document.getElementById("subcategories-tabs");
    if (tabsContainer) {
        tabsContainer.innerHTML = "";
        data.subcategories.forEach((sub, idx) => {
            const btn = document.createElement("button");
            const isActive = idx === store.activeSubcatIndex;
            btn.className = `px-4 py-2 rounded-lg text-sm font-medium transition-all whitespace-nowrap flex items-center gap-2 ${isActive
                ? "bg-amber-500 text-white shadow-md"
                : "bg-white text-gray-700 border border-gray-200 hover:bg-gray-50"
                }`;
            btn.innerHTML = `
                <span class="text-xs ${isActive ? "text-amber-100" : "text-gray-400"} font-bold">${idx + 1}</span>
                <span>${sub.title || "Sin título"}</span>
                <span class="text-xs ${isActive ? "text-amber-100" : "text-gray-400"}">(${sub.items.length})</span>
            `;
            btn.onclick = () => {
                store.currentSubcategoryId = sub.id;
                store.subcategoryPaginationState.currentPage = 1;
                selectSubcategory(idx);
            };
            tabsContainer.appendChild(btn);
        });
    }

    function selectSubcategory(index) {
        store.activeSubcatIndex = index;
        store.currentSubcategoryId = data.subcategories[index].id;

        const tabs = tabsContainer.querySelectorAll("button");
        tabs.forEach((btn, i) => {
            const sub = data.subcategories[i];
            const isActive = i === index;
            btn.className = `px-4 py-2 rounded-lg text-sm font-medium transition-all whitespace-nowrap flex items-center gap-2 ${isActive
                ? "bg-amber-500 text-white shadow-md"
                : "bg-white text-gray-700 border border-gray-200 hover:bg-gray-50"
                }`;
            btn.innerHTML = `
                <span class="text-xs ${isActive ? "text-amber-100" : "text-gray-400"} font-bold">${i + 1}</span>
                <span>${sub.title || "Sin título"}</span>
                <span class="text-xs ${isActive ? "text-amber-100" : "text-gray-400"}">(${sub.items.length})</span>
            `;
        });

        store.subcategoryPaginationState.currentPage = 1;
        renderActiveContent();
    }

    function renderActiveContent(itemsOverride) {
        const sub = data.subcategories[store.activeSubcatIndex];
        if (!sub) return;

        let allItems = itemsOverride ? [...itemsOverride] : [...sub.items];

        if (
            !itemsOverride &&
            store.currentUser &&
            store.userCustomItems.length > 0
        ) {
            const currentSubcatTitle = sub.title.toLowerCase().trim();
            const currentCatTitle = data.title.toLowerCase().trim();
            const isFirstSubcat = store.activeSubcatIndex === 0;

            const customItemsToAdd = [];
            store.userCustomItems.forEach((customItem) => {
                const itemSubcat = (customItem.subcategory || "").toLowerCase().trim();
                const itemCat = (customItem.category || "").toLowerCase().trim();

                let shouldAdd = false;
                if (itemSubcat && itemSubcat === currentSubcatTitle) {
                    shouldAdd = true;
                } else if (itemSubcat && currentSubcatTitle.includes(itemSubcat)) {
                    shouldAdd = true;
                } else if (!itemSubcat && itemCat === currentCatTitle && isFirstSubcat) {
                    shouldAdd = true;
                } else if (itemSubcat && itemCat === currentCatTitle && isFirstSubcat) {
                    const subcatExists = data.subcategories.some(
                        (s) =>
                            s.title.toLowerCase().trim() === itemSubcat ||
                            s.title.toLowerCase().trim().includes(itemSubcat),
                    );
                    if (!subcatExists) {
                        shouldAdd = true;
                    }
                }

                if (shouldAdd) {
                    customItemsToAdd.push([
                        customItem.word,
                        customItem.pronunciation || "",
                        customItem.spanish,
                        customItem.example_en || "",
                        customItem.example_es || "",
                        `custom_${customItem.id}`,
                        customItem.id,
                        customItem.sort_order || 0,
                        customItem.created_at || "",
                    ]);
                }
            });

            if (customItemsToAdd.length > 0) {
                allItems = [...allItems, ...customItemsToAdd];
            }
        }

        if (store.adjectiveFavoritesOnly) {
            allItems = allItems.filter(item =>
                store.favoriteSet.has(getFavoriteKey("adjective", item[5]))
            );
        }

        allItems = sortCategoryItems(allItems);

        const pageSize =
            store.subcategoryPaginationState.pageSize || SUBCAT_DEFAULT_PAGE_SIZE;
        const totalItems = allItems.length;
        const totalPages = Math.ceil(totalItems / pageSize) || 1;

        if (store.subcategoryPaginationState.currentPage > totalPages) {
            store.subcategoryPaginationState.currentPage = totalPages;
        }

        const start = (store.subcategoryPaginationState.currentPage - 1) * pageSize;
        const pageItems = allItems.slice(start, start + pageSize);

        function buildRows(items) {
            return items.map((item, idx) => {
                let itemId = item[5]; 
                const isCustom = itemId && itemId.toString().startsWith('custom_');
                
                let isTemporalId = false;
                if (!itemId || itemId === null || itemId === undefined || itemId === '') {
                    itemId = `temp_${Date.now()}_${idx}_${Math.random().toString(36).substr(2, 5)}`;
                    isTemporalId = true;
                    console.warn(`⚠️ Item sin ID en posición ${idx}, se generó ID temporal: ${itemId}`, item);
                }
                
                if (itemId.toString().startsWith('temp_')) {
                    isTemporalId = true;
                }
                
                const customId = isCustom ? item[6] : null;
                const status = store.wordStatusMap.get(itemId.toString()) || 0;
                const statusBadge = getStatusBadge(status);
                const favorite = store.favoriteSet.has(getFavoriteKey("adjective", itemId));

                const itemObj = {
                    id: isCustom ? customId : itemId,
                    word: item[0] || '',
                    pronunciation: item[1] || '',
                    spanish: item[2] || '',
                    example_en: item[3] || '',
                    example_es: item[4] || '',
                    isCustom: !!isCustom,
                    subcategoryId: sub.id,
                    categoryId: data.id
                };
                const derived = deriveAdjectiveDerivedFields(item[0], item[1], item[2]);

                const groupSource = isCustom ? "custom" : (itemId && String(itemId).startsWith("temp_") ? "inline" : "catalog")
                const groupItemId = groupSource === "inline" ? null : (groupSource === "custom" ? customId : itemId)
                const groupPayload = {
                    source: groupSource,
                    itemId: groupItemId,
                    word: item[0] || "",
                    pronunciation: item[1] || "",
                    spanish: item[2] || "",
                    partOfSpeech: "Otro",
                    position: "En cualquier posición",
                    uses: "",
                    difference: "",
                    examples: splitCatalogExamples(item[3], item[4]).map((example, index) => ({
                        id: `example-${groupSource}-${groupItemId || item[0]}-${index}`,
                        ...example
                    })).filter(example => example.en || example.es),
                    context: `${data.title || ""}${sub.title ? ` · ${sub.title}` : ""}`
                }

                const wordEn = renderGroupWordButton(item[0] || "", groupPayload, "", isTemporalId ? null : itemObj)
                const wordEs = makeClickableText(item[2], 'es');
                const exampleEn = renderExampleLines(item[3], item[4], 'en', makeClickableText);
                const exampleEs = renderExampleLines(item[3], item[4], 'es', makeClickableText);

                const itemObjStr = JSON.stringify(itemObj).replace(/"/g, '&quot;');
                const escapedWord = (item[0] || '').replace(/'/g, "\\'");
                const escapedSpanish = (item[2] || '').replace(/'/g, "\\'");
                const escapedPronunciation = (item[1] || '').replace(/'/g, "\\'");
                const escapedExampleEn = (item[3] || '').replace(/'/g, "\\'");
                const escapedExampleEs = (item[4] || '').replace(/'/g, "\\'");
                const favoriteId = JSON.stringify(String(itemId)).replace(/"/g, '&quot;');
                const favoriteButton = isTemporalId
                    ? `<button type="button" class="favorite-toggle" disabled title="Este término no tiene un ID estable" aria-label="Favorito no disponible">☆</button>`
                    : `<button type="button" class="favorite-toggle ${favorite ? 'is-favorite' : ''}" aria-pressed="${favorite}" title="${favorite ? 'Quitar de Favoritos' : 'Marcar como importante'}" aria-label="${favorite ? 'Quitar de Favoritos' : 'Marcar como importante'}" onclick="event.stopPropagation(); window.toggleVocabularyFavorite('adjective', ${favoriteId})">${favorite ? '★' : '☆'}</button>`;

                const deleteCell = store.currentUser
                    ? (isTemporalId
                        ? `<td class="py-2 px-2 border-b text-center text-gray-300">—</td>`
                        : `<td class="py-2 px-2 border-b text-center"><button type="button" class="px-2 py-1 text-red-700 hover:bg-red-50 rounded" title="Eliminar este término" aria-label="Eliminar ${escapedWord}" onclick="event.stopPropagation(); window.deleteAdjectiveRow(${itemObjStr})">🗑️</button></td>`)
                    : '';

                const dragHandleHtml = store.currentUser
                    ? `<td class="py-3 px-2 border-b w-12 text-center">
                            <span class="drag-handle inline-flex items-center justify-center cursor-grab active:cursor-grabbing text-gray-400 hover:text-amber-500 transition-all p-1 rounded hover:bg-gray-100">
                                <svg width="14" height="20" viewBox="0 0 10 18" fill="currentColor"><circle cx="2.5" cy="3" r="1.5"/><circle cx="7.5" cy="3" r="1.5"/><circle cx="2.5" cy="9" r="1.5"/><circle cx="7.5" cy="9" r="1.5"/><circle cx="2.5" cy="15" r="1.5"/><circle cx="7.5" cy="15" r="1.5"/></svg>
                            </span>
                       </td>`
                    : '';

                return `
                    <tr data-item-id="${itemId}" class="${idx % 2 === 0 ? 'bg-white' : 'bg-gray-50'} hover:bg-gray-100 transition-colors ${isCustom ? 'custom-row' : ''}">
                        <td class="py-2 px-3 border-b text-center">${favoriteButton}</td>
                        ${dragHandleHtml}
                        <td class="py-3 px-4 border-b adjective-word-col" ondblclick="window.editCell('word', '${escapedWord}', ${itemObjStr})">
                            <div class="flex items-center gap-2 flex-wrap">
                                ${wordEn} ${statusBadge}
                                ${!isCustom ? '<span class="text-xs px-1.5 py-0.5 bg-blue-100 text-blue-700 rounded whitespace-nowrap">📚 DB</span>' : '<span class="text-xs px-1.5 py-0.5 bg-purple-100 text-purple-700 rounded whitespace-nowrap">✏️</span>'}
                                ${isTemporalId ? '<span class="text-xs px-1.5 py-0.5 bg-red-100 text-red-700 rounded whitespace-nowrap">⚠️ Sin ID</span>' : ''}
                            </div>
                        </td>
                        <td class="py-3 px-4 border-b" ondblclick="window.editCell('pronunciation', '${escapedPronunciation}', ${itemObjStr})">
                            <span class="text-sm text-gray-500 font-mono break-all">[${item[1] || ''}]</span>
                        </td>
                        <td class="py-3 px-4 border-b" ondblclick="window.editCell('spanish', '${escapedSpanish}', ${itemObjStr})">${wordEs}                        </td>
                        <td class="py-3 px-4 border-b" ondblclick="window.editCell('example_en', '${escapedExampleEn}', ${itemObjStr})">${exampleEn}</td>
                        <td class="py-3 px-4 border-b" ondblclick="window.editCell('example_es', '${escapedExampleEs}', ${itemObjStr})">${exampleEs}</td>
                        <td class="py-3 px-2 border-b">${derivedDisplayCell(derived, "adverb")}</td>
                        <td class="py-3 px-2 border-b">${derivedDisplayCell(derived, "comparative")}</td>
                        <td class="py-3 px-2 border-b">${derivedDisplayCell(derived, "superlative")}</td>
                        ${deleteCell}
                    </tr>
                `;
            }).join('');
        }

        const dragHandleHeader = store.currentUser
            ? '<th class="py-3 px-2 text-xs font-bold w-12"></th>'
            : "";
        const deleteHeader = store.currentUser
            ? '<th class="py-3 px-2 text-xs font-bold text-gray-600 uppercase tracking-wider text-center">Eliminar</th>'
            : "";
        const contentEl = document.getElementById("category-view-content");
        const subcatHeaderEl = document.getElementById("subcategory-header");

        if (subcatHeaderEl) {
            const startDisplay = totalItems > 0 ? start + 1 : 0;
            const endDisplay = Math.min(start + pageSize, totalItems);

            subcatHeaderEl.innerHTML = `
                <div class="flex items-center justify-between flex-wrap gap-2">
                    <div>
                        <h3 class="font-serif-oxford font-bold text-xl text-gray-900">${sub.title || "Sin título"}</h3>
                        <p class="text-sm text-gray-500 mt-1">
                            ${totalItems} ${totalItems === 1 ? "término" : "términos"} 
                            ${totalItems > pageSize ? `• Mostrando ${startDisplay}-${endDisplay}` : ""}
                        </p>
                    </div>
                    <div class="flex items-center gap-2 flex-wrap">
                        <label class="text-xs text-gray-600 flex items-center gap-2">
                            <span>Ordenar</span>
                            <select id="category-items-sort" class="border rounded-md px-2 py-1.5 bg-white text-sm">
                                <option value="learning">Prioridad de aprendizaje</option>
                                <option value="recent">Más recientes</option>
                                <option value="guide">Orden de la guía</option>
                                <option value="word-asc">Inglés A–Z</option>
                                <option value="word-desc">Inglés Z–A</option>
                                <option value="spanish-asc">Español A–Z</option>
                                <option value="favorites-first">★ Importantes primero</option>
                                <option value="personal-first">✏️ Personales primero</option>
                            </select>
                        </label>
                        <label class="text-xs text-gray-600 flex items-center gap-2">
                            <span>Mostrar</span>
                            <select id="adjective-favorite-filter" class="border rounded-md px-2 py-1.5 bg-white text-sm">
                                <option value="all" ${store.adjectiveFavoritesOnly ? "" : "selected"}>Todos</option>
                                <option value="favorites" ${store.adjectiveFavoritesOnly ? "selected" : ""}>★ Solo importantes</option>
                            </select>
                        </label>
                        <div class="text-xs text-gray-400 bg-gray-100 px-3 py-1.5 rounded-full">
                            ${data.title} → ${sub.title}
                        </div>
                    </div>
                </div>
            `;
        }

        if (contentEl) {
            contentEl.innerHTML = `
                <div class="bg-white rounded-xl border border-gray-200 overflow-hidden shadow-sm">
                    <div class="overflow-x-auto">
                        <table class="w-full text-left">
                            <thead class="bg-gray-50 border-b-2 border-gray-200">
                                <tr>
                                    <th class="py-3 px-3 text-xs font-bold text-gray-600 uppercase tracking-wider text-center">Importante</th>
                                    ${dragHandleHeader}
                                    <th class="py-3 px-4 text-xs font-bold text-gray-600 uppercase tracking-wider adjective-word-col">Adjective 🔊</th>
                                    <th class="py-3 px-4 text-xs font-bold text-gray-600 uppercase tracking-wider">Pronun.</th>
                                    <th class="py-3 px-4 text-xs font-bold text-gray-600 uppercase tracking-wider">Español 🔊</th>
                                    <th class="py-3 px-4 text-xs font-bold text-gray-600 uppercase tracking-wider">Example EN 🔊</th>
                                    <th class="py-3 px-4 text-xs font-bold text-gray-600 uppercase tracking-wider">Example ES 🔊</th>
                                    <th class="py-3 px-2 text-xs font-bold text-gray-600 uppercase">Adverbio (ES)</th>
                                    <th class="py-3 px-2 text-xs font-bold text-gray-600 uppercase">Comparativo (ES)</th>
                                    <th class="py-3 px-2 text-xs font-bold text-gray-600 uppercase">Superlativo (ES)</th>
                                    ${deleteHeader}
                                </tr>
                            </thead>
                            <tbody id="sortable-tbody">${buildRows(pageItems)}</tbody>
                        </table>
                    </div>
                    ${pageItems.length === 0
                    ? `
                        <div class="py-12 text-center text-gray-400">
                            <div class="text-4xl mb-2">📭</div>
                            <p>No hay términos en esta subcategoría todavía</p>
                        </div>
                    `
                    : ""
                }
                    <!-- Controles de paginación -->
                    <div id="subcategory-pagination" class="px-6 py-4 bg-gray-50 border-t border-gray-200"></div>
                </div>
            `;

            renderSubcategoryPagination(totalItems, pageSize, totalPages);
            document.getElementById("adjective-favorite-filter")?.addEventListener("change", event => {
                store.adjectiveFavoritesOnly = event.target.value === "favorites";
                const synchronizedFilters = [
                    document.getElementById("adjective-global-favorite-filter"),
                    document.getElementById("adjective-search-favorite-filter")
                ];
                synchronizedFilters.forEach(select => {
                    if (select) select.value = event.target.value;
                });
                store.subcategoryPaginationState.currentPage = 1;
                renderActiveContent();
            });

            bindSortSelect(
                document.getElementById("category-items-sort"),
                "category-items",
                "learning",
                () => {
                    store.subcategoryPaginationState.currentPage = 1;
                    renderActiveContent();
                }
            );

            if (store.dragCleanup) {
                store.dragCleanup();
                store.dragCleanup = null;
            }
            if (store.currentUser && allItems.length > 0 && !store.adjectiveFavoritesOnly) {
                const tbodyEl = contentEl.querySelector("#sortable-tbody");
                if (tbodyEl) {
                    store.dragCleanup = initDragAndDrop(
                        tbodyEl,
                        allItems,
                        sub.id,
                        (newItems) => {
                            renderActiveContent(newItems);
                        },
                    );
                }
            }
        }
    }

    function renderSubcategoryPagination(totalItems, pageSize, totalPages) {
        const pagDiv = document.getElementById("subcategory-pagination");
        if (!pagDiv) return;

        const currentPage = store.subcategoryPaginationState.currentPage;

        if (totalPages <= 1) {
            if (totalItems > SUBCAT_PAGE_SIZE_OPTIONS[0]) {
                pagDiv.innerHTML = `
                    <div class="flex items-center justify-between w-full">
                        <div class="flex items-center gap-2">
                            <span class="text-sm text-gray-600">Mostrar:</span>
                            <select id="subcat-page-size-select" class="border rounded-md px-2 py-1 text-sm bg-white">
                                ${SUBCAT_PAGE_SIZE_OPTIONS.map(
                    (size) =>
                        `<option value="${size}" ${size === pageSize ? "selected" : ""}>${size}</option>`,
                ).join("")}
                            </select>
                        </div>
                        <span class="text-sm text-gray-500">${totalItems} resultados</span>
                    </div>
                `;
            } else {
                pagDiv.innerHTML = "";
                return;
            }
        } else {
            const start = (currentPage - 1) * pageSize + 1;
            const end = Math.min(currentPage * pageSize, totalItems);

            pagDiv.innerHTML = `
                <div class="flex flex-col sm:flex-row items-center justify-between w-full gap-3">
                    <div class="flex items-center gap-2">
                        <span class="text-sm text-gray-600">Mostrar:</span>
                        <select id="subcat-page-size-select" class="border rounded-md px-2 py-1 text-sm bg-white">
                            ${SUBCAT_PAGE_SIZE_OPTIONS.map(
                (size) =>
                    `<option value="${size}" ${size === pageSize ? "selected" : ""}>${size}</option>`,
            ).join("")}
                        </select>
                    </div>
                    
                    <div class="flex items-center gap-2">
                        <span class="text-sm text-gray-500 mr-2">
                            ${start}-${end} de ${totalItems}
                        </span>
                        
                        <button id="subcat-first-page" ${currentPage === 1 ? "disabled" : ""} 
                            class="px-2.5 py-1.5 border rounded-md disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50">
                            ««
                        </button>
                        <button id="subcat-prev-page" ${currentPage === 1 ? "disabled" : ""} 
                            class="px-3 py-1.5 border rounded-md disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50">
                            ← Anterior
                        </button>
                        
                        <select id="subcat-page-select" class="border rounded-md px-2 py-1 text-sm bg-white min-w-[60px]">
                            ${Array.from(
                { length: totalPages },
                (_, i) =>
                    `<option value="${i + 1}" ${i + 1 === currentPage ? "selected" : ""}>
                                    ${i + 1}/${totalPages}
                                </option>`,
            ).join("")}
                        </select>
                        
                        <button id="subcat-next-page" ${currentPage === totalPages ? "disabled" : ""} 
                            class="px-3 py-1.5 border rounded-md disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50">
                            Siguiente →
                        </button>
                        <button id="subcat-last-page" ${currentPage === totalPages ? "disabled" : ""} 
                            class="px-2.5 py-1.5 border rounded-md disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50">
                            »»
                        </button>
                    </div>
                </div>
            `;

            const addListener = (id, callback) => {
                const el = document.getElementById(id);
                if (el) el.addEventListener("click", callback);
            };

            addListener("subcat-first-page", () => {
                if (currentPage > 1) {
                    store.subcategoryPaginationState.currentPage = 1;
                    renderActiveContent();
                }
            });

            addListener("subcat-prev-page", () => {
                if (currentPage > 1) {
                    store.subcategoryPaginationState.currentPage--;
                    renderActiveContent();
                }
            });

            addListener("subcat-next-page", () => {
                if (currentPage < totalPages) {
                    store.subcategoryPaginationState.currentPage++;
                    renderActiveContent();
                }
            });

            addListener("subcat-last-page", () => {
                if (currentPage < totalPages) {
                    store.subcategoryPaginationState.currentPage = totalPages;
                    renderActiveContent();
                }
            });

            const pageSelect = document.getElementById("subcat-page-select");
            if (pageSelect) {
                pageSelect.addEventListener("change", (e) => {
                    store.subcategoryPaginationState.currentPage = parseInt(
                        e.target.value,
                    );
                    renderActiveContent();
                });
            }
        }

        const sizeSelect = document.getElementById("subcat-page-size-select");
        if (sizeSelect) {
            sizeSelect.addEventListener("change", (e) => {
                const newSize = parseInt(e.target.value);
                store.subcategoryPaginationState.pageSize = newSize;
                store.subcategoryPaginationState.currentPage = 1;
                renderActiveContent();
            });
        }
    }

    store.refreshCategoryView = () => renderActiveContent();
    selectSubcategory(store.activeSubcatIndex);
}

function closeCategoryView() {
    const categoryView = document.getElementById("category-view");
    const grid = document.getElementById("categories-grid");

    if (categoryView) categoryView.classList.add("hidden");
    if (grid) grid.classList.remove("hidden");

    if (store.dragCleanup) {
        store.dragCleanup();
        store.dragCleanup = null;
    }

    store.currentCategoryData = null;
    store.currentSubcategoryId = null;
    store.refreshCategoryView = null;

    window.scrollTo({ top: 0, behavior: "smooth" });
}

function initSubcategoryPaginationState() {
    if (!store.subcategoryPaginationState) {
        store.subcategoryPaginationState = {
            currentPage: 1,
            pageSize: SUBCAT_DEFAULT_PAGE_SIZE,
            totalPages: 1,
        };
    }
}

export {
    openCategoryView,
    closeCategoryView,
    initSubcategoryPaginationState,
    SUBCAT_PAGE_SIZE_OPTIONS,
    SUBCAT_DEFAULT_PAGE_SIZE,
};

window.closeCategoryView = closeCategoryView;

window.addEventListener("vocabulary-favorites-changed", () => {
    store.refreshCategoryView?.();
});