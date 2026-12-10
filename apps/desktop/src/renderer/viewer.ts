import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";

export const Viewer = Html.component({
	name: "Viewer",
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({ Ignored: {} }),
}).make({
	init: () => ({}),
	update: { Ignored: ($) => $.model },
	view: (h) => h.div.class("contents"),
});
