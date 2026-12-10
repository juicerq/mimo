import * as Bot from "@mimo/contracts/bot";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { About } from "./about.ts";

const InfoEvents = UiSchema.TaggedEnum({ Closed: {} });

const InfoMessage = UiSchema.TaggedEnum({ ClickedScrim: {} });

export const Info = Html.component({
	name: "Info",
	props: Schema.Struct({ botId: Bot.Id, name: Schema.String, open: Schema.Boolean, overlay: Schema.Boolean }),
	model: Schema.Struct({}),
	message: InfoMessage,
	events: InfoEvents,
}).make({
	init: () => ({}),
	update: { ClickedScrim: ($) => $.emit(InfoEvents.Closed()) },
	view: (h) => {
		const { botId, name, open, overlay } = h.props;
		if (!open && !overlay) {
			return h.div.class("contents");
		}
		return h.div.class("contents").children(
			overlay && open && h.div.class("fixed inset-x-0 top-bar bottom-0 z-10 bg-scrim").on("click", InfoMessage.ClickedScrim()),
			h.aside
				.attr("aria-label", `Sobre ${name}`)
				.class(
					"flex w-74 shrink-0 flex-col border-l bg-background",
					overlay && "fixed top-bar right-0 bottom-0 z-20 shadow-lg transition-[translate,visibility] duration-200 ease-out",
					overlay && !open && "invisible translate-x-full",
				)
				.children(h.div.class("min-h-0 flex-1 overflow-y-auto p-5").children(About(h, { key: botId, props: { botId } }))),
		);
	},
});
