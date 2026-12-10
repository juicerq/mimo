import * as Bot from "@mimo/contracts/bot";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";

export const InfoEvents = UiSchema.TaggedEnum({ Closed: {} });

export const Info = Html.component({
	name: "Info",
	props: Schema.Struct({ botId: Bot.Id, name: Schema.String, open: Schema.Boolean, overlay: Schema.Boolean }),
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({ Ignored: {} }),
	events: InfoEvents,
}).make({
	init: () => ({}),
	update: { Ignored: ($) => $.model },
	view: (h) => h.aside.attr("aria-label", `Sobre ${h.props.name}`).class("flex w-74 shrink-0 flex-col border-l bg-background"),
});
