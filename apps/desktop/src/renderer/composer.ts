import * as Bot from "@mimo/contracts/bot";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";

export const ComposerEvents = UiSchema.TaggedEnum({ Failed: { message: Schema.String } });

export const Composer = Html.component({
	name: "Composer",
	props: Schema.Struct({ botId: Bot.Id, name: Schema.String, working: Schema.Boolean }),
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({ Ignored: {} }),
	events: ComposerEvents,
}).make({
	init: () => ({}),
	update: { Ignored: ($) => $.model },
	view: (h) => h.form.class("column").children(h.textarea.attr("aria-label", "Mensagem")),
});
