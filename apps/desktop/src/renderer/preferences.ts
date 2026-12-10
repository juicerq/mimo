import * as Schema from "effect/Schema";

export const Theme = Schema.Literals(["light", "dark"]);
export type Theme = typeof Theme.Type;
export const THEMES: readonly Theme[] = ["light", "dark"];
export const THEME_NAMES: Record<Theme, string> = { light: "Claro", dark: "Escuro" };

export const Detail = Schema.Literals(["brief", "full"]);
export type Detail = typeof Detail.Type;
export const DETAILS: readonly Detail[] = ["brief", "full"];
export const DETAIL_NAMES: Record<Detail, string> = { brief: "Breve", full: "Completo" };
