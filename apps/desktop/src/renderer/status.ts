import * as Clock from "effect/Clock";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Icon } from "./ui.ts";

const MINUTE = 60;

const clock = (seconds: number): string => `${Math.floor(seconds / MINUTE)}:${String(seconds % MINUTE).padStart(2, "0")}`;

export const lasted = (milliseconds: number): string => {
	const seconds = Math.max(1, Math.round(milliseconds / 1000));
	if (seconds < MINUTE) {
		return `${seconds} s`;
	}
	return `${Math.round(seconds / MINUTE)} min`;
};

const Ticks = Mount.makeStream("Ticks", {}, (_node: HTMLElement) =>
	Stream.concat(Stream.fromEffect(Clock.currentTimeMillis), Stream.tick("1 second").pipe(Stream.mapEffect(() => Clock.currentTimeMillis))),
);

const ProgressMessage = UiSchema.TaggedEnum({ Ticked: { now: Schema.Number } });

export const Progress = Html.component({
	name: "Progress",
	props: Schema.Struct({ text: Schema.String, since: Schema.Number }),
	model: Schema.Struct({ now: Schema.NullOr(Schema.Number) }),
	message: ProgressMessage,
}).make({
	init: () => ({ now: null }),
	update: { Ticked: ($, { now }) => $.evolve({ now }) },
	view: (h, model) => {
		const seconds = model.now === null ? 0 : Math.max(0, Math.floor((model.now - h.props.since) / 1000));
		return h.div
			.attr("role", "status")
			.class("mt-3 flex w-fit max-w-full items-center gap-1.5 pl-9 text-xs text-muted-foreground")
			.onMount(Ticks().pipe(Mount.map((now) => ProgressMessage.Ticked({ now }))))
			.children(
				Icon(h, "loader", "size-3.5 shrink-0 animate-spin"),
				h.span.class("min-w-0 truncate").children(h.props.text),
				h.span.class("shrink-0 tabular-nums before:mr-1.5 before:content-['·']").children(clock(seconds)),
			);
	},
});
