import * as Bot from "@mimo/contracts/bot";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Profiles } from "./profiles.ts";
import { Button, Icon } from "./ui.ts";

const AdvancedEvents = UiSchema.TaggedEnum({ Closed: {}, RequestedMemory: {} });

const AdvancedMessage = UiSchema.TaggedEnum({ ClickedBackButton: {}, ClickedMemory: {} });

export const Advanced = Html.component({
	name: "Advanced",
	props: Schema.Struct({ botId: Bot.Id }),
	model: Schema.Struct({}),
	message: AdvancedMessage,
	events: AdvancedEvents,
}).make({
	init: () => ({}),
	update: {
		ClickedMemory: ($) => $.emit(AdvancedEvents.RequestedMemory()),
		ClickedBackButton: ($) => $.emit(AdvancedEvents.Closed()),
	},
	view: (h) =>
		h.div.class("flex min-h-0 flex-1 flex-col animate-in fade-in-0 slide-in-from-right-2 duration-200 motion-reduce:animate-none").children(
			h.div.class("flex shrink-0 items-center gap-1.5 border-b bg-sidebar py-2.5 pr-5 pl-3.5").children(
				Button(h, { variant: "ghost", size: "icon-xs", class: "text-muted-foreground" })
					.attr("aria-label", "Voltar para Sobre o bot")
					.attr("title", "Voltar")
					.on("click", AdvancedMessage.ClickedBackButton())
					.children(Icon(h, "chevron-left")),
				h.h2.class("min-w-0 truncate text-[0.8125rem] font-medium").children("Configurações avançadas"),
			),
			h.div.class("min-h-0 flex-1 overflow-y-auto p-5").children(
				Button(h, { variant: "outline", class: "mb-5 w-full justify-between" })
					.on("click", AdvancedMessage.ClickedMemory())
					.children("Memória", Icon(h, "chevron-right", "size-4 text-muted-foreground")),
				Profiles(h, { props: { botId: h.props.botId } }),
			),
		),
});
