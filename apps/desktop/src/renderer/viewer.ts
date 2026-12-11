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
import { LoginForm } from "./sites.ts";
import { WindowControls } from "./head.ts";
import { Button, FIELD, FocusInput, Icon, IconButton, cx } from "./ui.ts";

const ViewerMessage = UiSchema.TaggedEnum({
	ClosedForm: { botId: Bot.Id },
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
	Fill: { automatic: Schema.Boolean },
	Edit: {},
	Toggle: {},
	Reset: {},
	Failed: { reason: Schema.String },
});

const Fill = Html.component({
	name: "FillLogin",
	props: Schema.Struct({ botId: Bot.Id, id: Browser.ProfileId, origin: Schema.String }),
	model: Schema.Struct({ open: Schema.Boolean, authorize: Schema.Boolean, value: Schema.String, error: Schema.NullOr(Schema.String) }),
	message: FillMessage,
	queries: { sites: { query: Api.ListSites, args: ({ props }) => ({ botId: props.botId, id: props.id }) } },
}).make({
	init: () => ({ open: false, authorize: false, value: "", error: null }),
	update: {
		Open: ($) => $.evolve({ open: true }),
		Toggle: ($) => $.evolve({ authorize: !$.model.authorize }),
		Edit: ($) => $.run(Api.Present.make({ botId: $.props.botId, open: true, editing: true }).pipe(Command.match({
			onSuccess: () => FillMessage.Reset(),
			onFailure: (error) => FillMessage.Failed({ reason: error.message }),
		}))),
		Typed: ($, { value }) => $.evolve({ value, error: null }),
		Fill: ($, { automatic }) => $.evolve({ value: "", error: null }).run(Api.FillSite.make({ ...$.props, key: automatic ? null : $.model.value, authorize: $.model.authorize }).pipe(Command.match({
			onSuccess: () => FillMessage.Reset(),
			onFailure: (error) => FillMessage.Failed({ reason: error.message }),
		}))),
		Reset: ($) => $.evolve({ open: false, authorize: false, value: "", error: null }),
		Failed: ($, { reason }) => $.evolve({ error: reason }),
	},
	view: (h, model) => {
		const saved = AsyncResult.getOrElse(h.queries.sites, () => []).find((site) => site.saved && site.origin === h.props.origin);
		const busy = h.isRunning(Api.FillSite);
		if (!saved) {
			return Button(h, { size: "sm", variant: "outline", class: "no-drag" })
				.disabled(!AsyncResult.isSuccess(h.queries.sites)).on("click", FillMessage.Edit()).children(Icon(h, "lock-closed"), "Salvar login");
		}
		if (!model.open || saved.automatic) {
			return h.div.class("no-drag flex flex-col items-end").children(
				Button(h, { size: "sm", variant: "outline" }).disabled(busy)
					.on("click", saved.automatic ? FillMessage.Fill({ automatic: true }) : FillMessage.Open()).children(Icon(h, "lock-closed"), "Preencher login"),
				model.error && h.span.attr("role", "alert").attr("title", model.error).class("text-xs text-destructive").children("Confira o formulário ou entre manualmente."),
			);
		}
		return h.form.class("no-drag flex shrink-0 flex-col gap-0.5").on("submit", FillMessage.Fill({ automatic: false })).children(
			h.div.class("flex items-center gap-1").children(
				h.input.class(cx(FIELD, "w-32")).attrs({ "aria-label": "Chave pessoal", type: "password", autocomplete: "off", placeholder: "Chave pessoal" })
					.onMount(FocusInput()).value(model.value).disabled(busy).on("input", ({ value }) => FillMessage.Typed({ value })),
				Button(h, { size: "sm" }).attr("type", "submit").disabled(!model.value || busy).children("Preencher"),
				IconButton(h, { label: "Cancelar preenchimento" }).disabled(busy).on("click", FillMessage.Reset()).children(Icon(h, "close")),
			),
			!model.error && h.button.attrs({ type: "button", role: "checkbox", "aria-checked": model.authorize ? "true" : "false" })
				.class("text-left text-xs").disabled(busy).on("click", FillMessage.Toggle()).children(model.authorize ? "☑ Permitir login automático" : "☐ Permitir login automático"),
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
		show.browsing.id !== null && !show.browsing.editing && show.browsing.origin.startsWith("https://") && (show.browsing.personal || show.browsing.asking !== null) && Fill(h, {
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
		ClosedForm: ($, { botId }) => $.run(Api.Present.make({ botId, open: true }).pipe(ignored)),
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
			show.browsing.editing && show.browsing.id !== null && h.div.class("fixed inset-0 z-30 overflow-auto bg-background px-5 pt-20 pb-6").children(
				h.div.class("mx-auto max-w-sm space-y-3").children(
					h.h2.class("text-lg font-semibold").children(show.browsing.registration ? `Criar conta com ${name}` : `Login de ${name}`),
					LoginForm(h, {
						key: `${show.browsing.id}:${show.browsing.origin}`,
						props: { botId: show.botId, id: show.browsing.id, origin: show.browsing.origin, saved: false, entering: true, registration: show.browsing.registration?.origin === show.browsing.origin ? show.browsing.registration : null },
						onEmit: { Closed: () => ViewerMessage.ClosedForm({ botId: show.botId }) },
					}),
				),
			),
			!show.browsing.editing && show.browsing.asking !== null && Asking(h, show.botId, show.browsing.asking, h.isRunning(Api.AnswerBrowser)),
		);
	},
}).pipe(Component.provide(Browsing.Watch.layer));
