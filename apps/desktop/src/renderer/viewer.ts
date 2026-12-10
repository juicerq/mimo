import * as Bot from "@mimo/contracts/bot";
import { X } from "lucide";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import * as Browsing from "./browsing.ts";
import { WindowControls } from "./head.ts";
import { Button, Icon, IconButton } from "./ui.ts";

const ViewerMessage = UiSchema.TaggedEnum({
	ClickedClose: { botId: Bot.Id },
	ClickedAnswer: { botId: Bot.Id, helped: Schema.Boolean },
	Ignored: {},
});
type ViewerMessage = typeof ViewerMessage.Type;

const ignored = Command.match({
	onSuccess: () => ViewerMessage.Ignored(),
	onFailure: () => ViewerMessage.Ignored(),
});

const Header = (h: Html.H<ViewerMessage>, show: Browsing.Showing, name: string) =>
	h.header.class("drag fixed inset-x-0 top-0 z-40 flex h-bar items-center gap-2.5 border-b bg-background pr-3 pl-3").children(
		IconButton(h, { label: "Fechar o navegador" })
			.on("click", ViewerMessage.ClickedClose({ botId: show.botId }))
			.children(Icon(h, X)),
		h.span.class("shrink-0 text-sm font-semibold").children(name),
		h.span.class("min-w-0 flex-1 truncate text-xs text-muted-foreground").children(show.browsing.url),
		WindowControls(h, { props: {} }),
	);

const Asking = (h: Html.H<ViewerMessage>, botId: Bot.Id, reason: string, busy: boolean) =>
	h.div.class("fixed inset-x-0 bottom-0 z-40 flex h-13 items-center gap-3 border-t bg-background pr-3 pl-5").children(
		h.span.class("min-w-0 flex-1 truncate text-xs").children(reason),
		Button(h, { variant: "ghost", size: "sm" })
			.disabled(busy)
			.on("click", ViewerMessage.ClickedAnswer({ botId, helped: false }))
			.children("Cancelar"),
		Button(h, { size: "sm" })
			.disabled(busy)
			.on("click", ViewerMessage.ClickedAnswer({ botId, helped: true }))
			.children("Terminei"),
	);

export const Viewer = Html.component({
	name: "Viewer",
	model: Schema.Struct({}),
	message: ViewerMessage,
	queries: {
		pages: { query: Browsing.Watch, args: () => ({}) },
		bots: { query: Api.Bots, args: () => ({}) },
	},
}).make({
	init: () => ({}),
	update: {
		ClickedClose: ($, { botId }) => $.run(Api.Present.make({ botId, open: false }).pipe(ignored)),
		ClickedAnswer: ($, { botId, helped }) => $.run(Api.AnswerBrowser.make({ botId, helped }).pipe(ignored)),
		Ignored: ($) => $.model,
	},
	view: (h) => {
		const open = Browsing.showing(h.queries.pages);
		if (Option.isNone(open)) {
			return h.div.class("contents");
		}
		const show = open.value;
		const bots = AsyncResult.getOrElse(h.queries.bots, () => []);
		const name = bots.find((bot) => bot.id === show.botId)?.name ?? "";
		return h.div.class("contents").children(
			Header(h, show, name),
			show.browsing.asking !== null && Asking(h, show.botId, show.browsing.asking, h.isRunning(Api.AnswerBrowser)),
		);
	},
}).pipe(Component.provide(Browsing.Watch.layer));
