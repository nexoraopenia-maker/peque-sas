// Tema claro/oscuro. Claro por defecto; la elección se guarda en localStorage ("pq_theme": "dark" | "light").
export const THEME_KEY = "pq_theme";
export type Theme = "light" | "dark";

/** Se ejecuta en <head> antes de pintar: solo añade la clase si la persona eligió oscuro. Tolera localStorage bloqueado. */
export const THEME_INIT_SCRIPT = `try{if(localStorage.getItem(${JSON.stringify(THEME_KEY)})==="dark")document.documentElement.classList.add("dark")}catch(e){}`;

export const isTheme = (v: unknown): v is Theme => v === "light" || v === "dark";
