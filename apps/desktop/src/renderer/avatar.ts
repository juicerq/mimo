import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import type * as Html from "effect/ui/html/Html";
import { cx } from "./ui.ts";
import { type Look, mountFace, type State } from "./face.ts";

export type { Look };

const PRESENCE: Record<State, string | null> = { failed: "bg-destructive", waiting: "bg-warning", working: "bg-info", idle: null };

export const STATE_LABELS: Record<State, string> = { failed: "falhou", waiting: "esperando aprovação", working: "trabalhando", idle: "parado" };

const showFace = (svg: SVGSVGElement, name: string) =>
	Effect.acquireRelease(
		Effect.sync(() => mountFace(svg, name)),
		(unmount) => Effect.sync(unmount),
	);

const AttachFace = Mount.make("AttachFace", { args: { name: Schema.String } }, (svg: SVGSVGElement, args, changes) =>
	Stream.concat(Stream.make(args), changes).pipe(
		Stream.map(({ name }) => name),
		Stream.changes,
		Stream.switchMap((name) => Stream.fromEffect(Effect.scoped(showFace(svg, name).pipe(Effect.andThen(Effect.never))))),
		Stream.runDrain,
		Effect.as(Component.noop),
	),
);

export const Avatar = <M>(h: Html.H<M>, options: { readonly name: string; readonly state: State; readonly size: number; readonly look?: Look }) => {
	const presence = PRESENCE[options.state];

	return h.span.class("relative shrink-0").attr("aria-hidden", "true").children(
		h.svg
			.class("block")
			.attrs({
				"data-state": options.state,
				"data-look": options.look ?? "still",
				width: String(options.size),
				height: String(options.size),
			})
			.onMount(AttachFace({ name: options.name })),
		presence && h.span.class(cx("absolute right-[12%] bottom-[12%] size-1/5 rounded-full ring-2 ring-(--surface)", presence)),
	);
};
