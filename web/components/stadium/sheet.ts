import localFont from "next/font/local";

/** Archivo, one file for all weights. It is served from here, so no visitor asks a font service. */
const archivo = localFont({ src: "../../app/playlist/fonts/archivo.woff2", variable: "--font-archivo", weight: "100 900", display: "swap" });

/** The page itself. */
export const PAGE = `stadium ${archivo.variable}`;
/** What opens over the page. It is drawn outside of it, so it has to name the look again. */
export const SHEET = `stadium-sheet ${archivo.variable}`;
