import type { Detail, Theme, Width } from "@mimo/contracts/preferences";

export const THEME_NAMES: Record<Theme, string> = { light: "Claro", dark: "Escuro" };
export const DETAIL_NAMES: Record<Detail, string> = { brief: "Breve", full: "Completo" };
export const WIDTH_NAMES: Record<Width, string> = { comfortable: "Confortável", wide: "Largo", full: "Total" };
