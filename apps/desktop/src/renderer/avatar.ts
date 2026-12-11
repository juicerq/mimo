import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import type * as Html from "effect/ui/html/Html";
import { type Live, live } from "miautar/live";
import { cx } from "./ui.ts";
import type { Look, State } from "./face.ts";

export type { Look };

const PRESENCE: Record<State, string | null> = { failed: "bg-destructive", waiting: "bg-warning", working: "bg-info", idle: null };

export const STATE_LABELS: Record<State, string> = { failed: "falhou", waiting: "esperando você", working: "trabalhando", idle: "parado" };

const Mood = Schema.Literals(["idle", "thinking", "listening", "sad"]);

const MOODS: Record<State, typeof Mood.Type> = { idle: "idle", working: "thinking", waiting: "listening", failed: "sad" };

const hex = (channel: number): string => channel.toString(16).padStart(2, "0");

const surfaceOf = (node: HTMLElement): string | undefined => {
	const value = getComputedStyle(node).getPropertyValue("--surface").trim();
	const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
	if (value === "" || context === null) {
		return undefined;
	}
	context.fillStyle = value;
	context.fillRect(0, 0, 1, 1);
	return `#${Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3), hex).join("")}`;
};

const AttachCat = Mount.make(
	"AttachCat",
	{ args: { name: Schema.String, mood: Mood, follow: Schema.Boolean, boop: Schema.Boolean, size: Schema.Number } },
	(target: HTMLElement, args, changes) =>
		Effect.gen(function* () {
			let latest = args;
			let current: { readonly identity: string; readonly cat: Live } | null = null;

			const apply = () => {
				const backgroundColor = surfaceOf(target);
				const identity = `${latest.name}|${latest.follow}|${latest.boop}|${latest.size}|${backgroundColor}`;
				if (current?.identity === identity) {
					current.cat.set(latest.mood);
					return;
				}
				current?.cat.destroy();
				current = {
					identity,
					cat: live(target, latest.name, {
						background: "none",
						...(backgroundColor === undefined ? {} : { backgroundColor }),
						size: latest.size,
						mood: latest.mood,
						follow: latest.follow,
						boop: latest.boop,
					}),
				};
			};

			const theme = new MutationObserver(apply);
			theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					theme.disconnect();
					current?.cat.destroy();
				}),
			);
			apply();
			yield* Stream.runForEach(changes, (next) =>
				Effect.sync(() => {
					latest = next;
					apply();
				}),
			);
			return Component.noop;
		}).pipe(Effect.scoped),
);

export const Avatar = <M>(h: Html.H<M>, options: { readonly name: string; readonly state: State; readonly size: number; readonly look?: Look }) => {
	const presence = PRESENCE[options.state];
	const look = options.look ?? "still";

	return h.span.class("relative shrink-0").attr("aria-hidden", "true").children(
		h.span
			.class("block")
			.attr("style", `width:${options.size}px;height:${options.size}px`)
			.attr("data-state", options.state)
			.onMount(AttachCat({ name: options.name, mood: MOODS[options.state], follow: look === "pointer", boop: look === "pointer", size: options.size })),
		presence && h.span.class(cx("absolute right-[12%] bottom-[12%] size-1/5 rounded-full ring-2 ring-(--surface)", presence)),
	);
};
