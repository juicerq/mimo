import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import type * as Html from "effect/ui/html/Html";

const Panel = Schema.Literals(["bots", "info", "page"]);

const Resize = Mount.make("ResizePanel", { args: { panel: Panel } }, (handle: HTMLDivElement, { panel }) =>
	Effect.gen(function* () {
		const parent = handle.parentElement;
		if (!parent) {
			return Component.noop;
		}
		const direction = panel === "bots" ? 1 : -1;
		const property = `--${panel}-width`;
		const style = document.documentElement.style;
		const options = { signal: yield* Effect.abortSignal };
		let start = 0;
		const move = (event: PointerEvent) => {
			if (handle.hasPointerCapture(event.pointerId)) {
				style.setProperty(property, `${start + direction * event.clientX}px`);
			}
		};
		handle.addEventListener("pointerdown", (event) => {
			if (event.button !== 0 || !event.isPrimary) {
				return;
			}
			event.preventDefault();
			start = parent.offsetWidth - direction * event.clientX;
			handle.setPointerCapture(event.pointerId);
		}, options);
		handle.addEventListener("pointermove", move, options);
		handle.addEventListener("lostpointercapture", () => {
			style.setProperty(property, `${parent.offsetWidth}px`);
		}, options);
		return yield* Effect.never;
	}),
);

export const Divider = <M>(h: Html.H<M>, panel: typeof Panel.Type) =>
	h.div.class("divider no-drag", panel === "bots" ? "-right-1.5" : "-left-1.5")
		.attr("data-divider", panel)
		.onMount(Resize({ panel }));
