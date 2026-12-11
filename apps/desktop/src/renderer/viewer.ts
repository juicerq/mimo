import * as Bot from "@mimo/contracts/bot";
import * as Browser from "@mimo/contracts/browser";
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
import { Button, FIELD, FocusInput, Icon, IconButton, cx } from "./ui.ts";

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

const FillMessage = UiSchema.TaggedEnum({
	Open: {},
	Typed: { value: Schema.String },
	Fill: {},
	Reset: {},
	Failed: { reason: Schema.String },
});

const Fill = Html.component({
	name: "FillLogin",
	props: Schema.Struct({ botId: Bot.Id, id: Browser.ProfileId, origin: Schema.String }),
	model: Schema.Struct({ open: Schema.Boolean, value: Schema.String, error: Schema.NullOr(Schema.String) }),
	message: FillMessage,
	queries: { sites: { query: Api.ListSites, args: ({ props }) => ({ botId: props.botId, id: props.id }) } },
}).make({
	init: () => ({ open: false, value: "", error: null }),
	update: {
		Open: ($) => $.evolve({ open: true }),
		Typed: ($, { value }) => $.evolve({ value, error: null }),
		Fill: ($) => $.evolve({ value: "", error: null }).run(Api.FillSite.make({ ...$.props, key: $.model.value }).pipe(Command.match({
			onSuccess: () => FillMessage.Reset(),
			onFailure: (error) => FillMessage.Failed({ reason: error.message }),
		}))),
		Reset: ($) => $.evolve({ open: false, value: "", error: null }),
		Failed: ($, { reason }) => $.evolve({ error: reason }),
	},
	view: (h, model) => {
		if (!AsyncResult.getOrElse(h.queries.sites, () => []).some((site) => site.saved && site.origin === h.props.origin)) {
			return h.div.class("contents");
		}
		if (!model.open) {
			return Button(h, { size: "sm", variant: "outline", class: "no-drag" }).on("click", FillMessage.Open()).children(Icon(h, "lock-closed"), "Preencher login");
		}
		const busy = h.isRunning(Api.FillSite);
		return h.form.class("no-drag flex shrink-0 flex-col gap-0.5").on("submit", FillMessage.Fill()).children(
			h.div.class("flex items-center gap-1").children(
				h.input.class(cx(FIELD, "w-32")).attrs({ "aria-label": "Chave pessoal", type: "password", autocomplete: "off", placeholder: "Chave pessoal" })
					.onMount(FocusInput()).value(model.value).disabled(busy).on("input", ({ value }) => FillMessage.Typed({ value })),
				Button(h, { size: "sm" }).attr("type", "submit").disabled(!model.value || busy).children("Preencher"),
				IconButton(h, { label: "Cancelar preenchimento" }).disabled(busy).on("click", FillMessage.Reset()).children(Icon(h, "close")),
			),
			model.error && h.span.attr("role", "alert").attr("title", model.error).class("max-w-72 truncate text-xs text-destructive").children(model.error),
		);
	},
});

const Header = (h: Html.H<ViewerMessage>, show: Browsing.Showing, name: string) =>
	h.header.class("drag fixed inset-x-0 top-0 z-40 flex h-bar items-center gap-2.5 border-b bg-background pr-3 pl-3").children(
		IconButton(h, { label: "Fechar o navegador" })
			.on("click", ViewerMessage.ClickedClose({ botId: show.botId }))
			.children(Icon(h, "close")),
		h.span.class("max-w-32 truncate text-sm font-semibold").children(name),
		h.div.class("min-w-0 flex-1 text-xs").children(
			h.p.attr("title", show.browsing.origin).class("truncate font-medium").children(show.browsing.origin || "Abrindo…"),
			show.browsing.profile !== null && h.p.class("truncate text-muted-foreground").children(show.browsing.profile),
		),
		show.browsing.id !== null && (show.browsing.personal || show.browsing.asking !== null) && Fill(h, {
			key: `${show.browsing.id}:${show.browsing.origin}`,
			props: { botId: show.botId, id: show.browsing.id, origin: show.browsing.origin },
		}),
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
