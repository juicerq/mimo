import * as Bot from "@mimo/contracts/bot";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Divider } from "./divider.ts";
import { About } from "./about.ts";

const InfoEvents = UiSchema.TaggedEnum({ Closed: {}, ChangedFavorites: { favorites: Schema.Array(Schema.String) } });

const InfoMessage = UiSchema.TaggedEnum({ ClickedScrim: {}, ChangedFavorites: { favorites: Schema.Array(Schema.String) } });

export const Info = Html.component({
	name: "Info",
	props: Schema.Struct({ botId: Bot.Id, name: Schema.String, open: Schema.Boolean, overlay: Schema.Boolean, favorites: Schema.Array(Schema.String) }),
	model: Schema.Struct({}),
	message: InfoMessage,
	events: InfoEvents,
}).make({
	init: () => ({}),
	update: {
		ClickedScrim: ($) => $.emit(InfoEvents.Closed()),
		ChangedFavorites: ($, { favorites }) => $.emit(InfoEvents.ChangedFavorites({ favorites })),
	},
	view: (h) => {
		const { botId, name, open, overlay, favorites } = h.props;
		if (!open && !overlay) {
			return h.div.class("contents");
		}
		return h.div.class("contents").children(
			overlay && open && h.div.class("fixed inset-x-0 top-bar bottom-0 z-10 bg-scrim").on("click", InfoMessage.ClickedScrim()),
			h.aside
				.attr("aria-label", `Sobre ${name}`)
				.class(
					"flex info-width shrink-0 flex-col border-l bg-background",
					!overlay && "relative",
					overlay && "fixed top-bar right-0 bottom-0 z-20 shadow-lg transition-[translate,visibility] duration-200 ease-out",
					overlay && !open && "invisible translate-x-full",
				)
				.children(Divider(h, "info"), About(h, {
					key: botId,
					props: { botId, favorites },
					onEmit: { ChangedFavorites: ({ favorites: next }) => InfoMessage.ChangedFavorites({ favorites: next }) },
				})),
		);
	},
});
