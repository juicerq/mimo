import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Detail, Theme } from "./preferences.ts";

export const SettingsEvents = UiSchema.TaggedEnum({ ChangedTheme: { theme: Theme }, ChangedLevel: { level: Detail } });

export const Settings = Html.component({
	name: "Settings",
	props: Schema.Struct({ theme: Theme, level: Detail }),
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({ Ignored: {} }),
	events: SettingsEvents,
}).make({
	init: () => ({}),
	update: { Ignored: ($) => $.model },
	view: (h) => h.div,
});
