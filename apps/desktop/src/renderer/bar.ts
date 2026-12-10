import * as Bot from "@mimo/contracts/bot";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Detail, Theme } from "./preferences.ts";
import { Settings } from "./settings.ts";

export const BarEvents = UiSchema.TaggedEnum({
	Selected: { botId: Bot.Id },
	Created: { botId: Bot.Id },
	ChangedTheme: { theme: Theme },
	ChangedLevel: { level: Detail },
});

const BarMessage = UiSchema.TaggedEnum({ ChangedTheme: { theme: Theme }, ChangedLevel: { level: Detail } });

export const Bar = Html.component({
	name: "Bar",
	props: Schema.Struct({ selected: Schema.NullOr(Bot.Id), theme: Theme, level: Detail }),
	model: Schema.Struct({}),
	message: BarMessage,
	events: BarEvents,
}).make({
	init: () => ({}),
	update: {
		ChangedTheme: ($, { theme }) => $.emit(BarEvents.ChangedTheme({ theme })),
		ChangedLevel: ($, { level }) => $.emit(BarEvents.ChangedLevel({ level })),
	},
	view: (h) =>
		h.aside.attr("aria-label", "Bots").class("flex w-64 shrink-0 flex-col border-r surface-sidebar").children(
			Settings(h, {
				props: { theme: h.props.theme, level: h.props.level },
				onEmit: {
					ChangedTheme: ({ theme }) => BarMessage.ChangedTheme({ theme }),
					ChangedLevel: ({ level }) => BarMessage.ChangedLevel({ level }),
				},
			}),
		),
});
