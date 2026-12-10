import type * as Html from "effect/ui/html/Html";
import type { State } from "./face.ts";

export type Look = "pointer" | "sidebar" | "still";

export const Avatar = <M>(h: Html.H<M>, options: { readonly name: string; readonly state: State; readonly size: number; readonly look?: Look }) =>
	h.span.class("relative shrink-0").attr("aria-hidden", "true").attr("data-stub", options.name).attr("data-size", String(options.size)).attr("data-state", options.state);
