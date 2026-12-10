import * as Bot from "@mimo/contracts/bot";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";

export const Thread = Schema.Struct({ botId: Bot.Id, askedBy: Bot.Id, peer: Schema.String, asker: Schema.String });
export type Thread = typeof Thread.Type;

export const WindowControls = Html.component({
	name: "WindowControls",
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({ Ignored: {} }),
}).make({
	init: () => ({}),
	update: { Ignored: ($) => $.model },
	view: (h) => h.div.class("no-drag flex items-center"),
});

export const HeadEvents = UiSchema.TaggedEnum({ ClickedBack: {}, ToggledInfo: {} });

export const Head = Html.component({
	name: "Head",
	props: Schema.Struct({ bot: Schema.NullOr(Bot.Listed), thread: Schema.NullOr(Thread), info: Schema.Boolean }),
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({ Ignored: {} }),
	events: HeadEvents,
}).make({
	init: () => ({}),
	update: { Ignored: ($) => $.model },
	view: (h) => h.header.class("drag flex h-bar shrink-0 items-center").children(h.props.bot?.name ?? "", WindowControls(h, { props: {} })),
});
