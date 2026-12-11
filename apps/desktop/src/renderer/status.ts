import * as Clock from "effect/Clock";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Avatar } from "./avatar.ts";
import type * as Feed from "./feed.ts";

const TURN_LABELS: Record<Feed.Turn, string | null> = { idle: null, thinking: "Pensando", working: "Trabalhando", waiting: null };
const FACE = 28;
const REVEAL =
	"pointer-events-none absolute top-1/2 left-full flex -translate-y-1/2 items-center gap-2.5 pl-2.5 whitespace-nowrap opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100";

export const turnLabel = (turn: Feed.Turn): string | null => TURN_LABELS[turn];

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

const CountSeconds = Mount.makeStream("CountSeconds", {}, (_node: HTMLElement) =>
	Stream.tick("1 second").pipe(
		Stream.mapEffect(() => Clock.currentTimeMillis),
		Stream.mapAccum(
			(): number | null => null,
			(startedAt, now) => {
				const from = startedAt ?? now;
				return [from, [Math.floor((now - from) / 1000)]] as const;
			},
		),
	),
);

const WorkingMessage = UiSchema.TaggedEnum({ Counted: { seconds: Schema.Int } });

export const Working = Html.component({
	name: "Working",
	props: Schema.Struct({ name: Schema.String, label: Schema.String }),
	model: Schema.Struct({ seconds: Schema.Int }),
	message: WorkingMessage,
}).make({
	init: () => ({ seconds: 0 }),
	update: { Counted: ($, { seconds }) => $.evolve({ seconds }) },
	view: (h, model) =>
		h.div
			.class("group relative mt-5 flex w-fit items-center")
			.onMount(CountSeconds().pipe(Mount.map((seconds) => WorkingMessage.Counted({ seconds }))))
			.children(
				Avatar(h, { name: h.props.name, state: "working", size: FACE }),
				h.span.class("sr-only").children(`${h.props.name} ${h.props.label}`),
				h.div.class(REVEAL).children(
					h.span.class("text-xs text-foreground").children(h.props.label),
					h.span.class("text-xs text-muted-foreground tabular-nums").children(clock(model.seconds)),
				),
			),
});
