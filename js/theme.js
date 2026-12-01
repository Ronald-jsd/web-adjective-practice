/* Modo claro/oscuro con preferencia recordada; no toca datos de la app. */
const STORAGE_KEY = "pl-theme";
const root = document.documentElement;

function systemTheme() {
    try {
        return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    } catch {
        return "light";
    }
}

function readTheme() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved === "dark" || saved === "light") return saved;
    } catch {
        // localStorage puede estar bloqueado.
    }
    return systemTheme();
}

function applyTheme(theme) {
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
        "content",
        theme === "dark" ? "#0f172a" : "#0f766e"
    );

    const button = document.getElementById("theme-toggle");
    if (button) {
        const dark = theme === "dark";
        button.setAttribute("aria-pressed", dark ? "true" : "false");
        button.setAttribute("aria-label", dark ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
        button.setAttribute("title", dark ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
        const icon = button.querySelector(".theme-toggle-icon");
        const label = button.querySelector(".theme-toggle-label");
        if (icon) icon.textContent = dark ? "☀️" : "🌙";
        if (label) label.textContent = dark ? "Claro" : "Oscuro";
    }
}

export function setTheme(theme) {
    const next = theme === "dark" ? "dark" : "light";
    try {
        localStorage.setItem(STORAGE_KEY, next);
    } catch {
        // Si no se puede guardar, funciona solo en memoria.
    }
    applyTheme(next);
}

function toggleTheme() {
    setTheme(root.dataset.theme === "dark" ? "light" : "dark");
}

// Aplica antes de renderizar contenido propio del módulo.
applyTheme(readTheme());

document.getElementById("theme-toggle")?.addEventListener("click", toggleTheme);

// Si no hay preferencia guardada, sigue el sistema sin pisar la elección del usuario.
try {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
        let saved = null;
        try { saved = localStorage.getItem(STORAGE_KEY); } catch {}
        if (saved !== "dark" && saved !== "light") applyTheme(systemTheme());
    });
} catch {
    // Navegadores antiguos siguen funcionando.
}
