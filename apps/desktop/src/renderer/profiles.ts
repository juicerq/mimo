import * as Bot from "@mimo/contracts/bot";
import * as Browser from "@mimo/contracts/browser";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Input } from "effect/ui/kit/Input";
import { Menu } from "effect/ui/kit/Menu";
import * as Api from "./api.ts";
import { Sites } from "./sites.ts";
import * as Browsing from "./browsing.ts";
import { Button, cx, FIELD, FocusInput, Icon, MENU_ITEM, MENU_POPUP, MENU_POSITIONER } from "./ui.ts";

const ignore = (): undefined => {};

const NOTES = {
	clear: "Remove os sites, as senhas salvas e os dados de navegação deste perfil para todos os bots. Você precisará entrar de novo.",
	remove: "Apaga o perfil e os logins dele para todos os bots. Isso não volta.",
} as const;

const ROW = "flex min-h-14 items-center gap-3 px-3 py-2";

const initialsOf = (name: string): string =>
	name.split(/\s+/u).filter((word) => word !== "").slice(0, 2).map((word) => Array.from(word)[0]?.toUpperCase() ?? "").join("");

const Monogram = <M>(h: Html.H<M>, name: string) =>
	h.span.class("grid size-7 shrink-0 place-items-center rounded-full bg-foreground/7 text-[0.7rem] font-medium").attr("aria-hidden", "true").children(initialsOf(name));

const Status = <M>(h: Html.H<M>, using: boolean) =>
	using
		? h.span.class("flex items-center gap-1.5 text-xs text-success").children(h.span.class("size-1.5 rounded-full bg-success").attr("aria-hidden", "true"), "Em uso")
		: h.span.class("text-xs text-muted-foreground").children("Parado");

const NameForm = <M>(h: Html.H<M>, options: {
	readonly label: string;
	readonly submit: string;
	readonly draft: string;
	readonly busy: boolean;
	readonly onInput: (text: string) => M;
	readonly onSubmit: M;
	readonly onCancel: M;
}) =>
	h.form.class("flex items-center gap-1.5").on("submit", options.onSubmit).children(
		Input(h, { props: { value: options.draft }, onUpdate: ({ value }) => options.onInput(value) })
			.class(cx(FIELD, "h-8 flex-1"))
			.attrs({ type: "text", "aria-label": options.label, placeholder: "Nome do perfil", maxlength: "40", spellcheck: "false" })
			.onMount(FocusInput())
			.on("keydown", ({ key }) => key === "Escape" ? options.onCancel : ignore(), { preventDefault: true }),
		Button(h, { size: "icon-sm" }).attr("type", "submit").attr("aria-label", options.submit).attr("title", options.submit).disabled(options.busy || options.draft.trim() === "").children(Icon(h, "check")),
		Button(h, { size: "icon-sm", variant: "ghost" }).attr("aria-label", "Cancelar").attr("title", "Cancelar").on("click", options.onCancel).children(Icon(h, "close")),
	);

const Mode = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("idle") }),
	Schema.Struct({ kind: Schema.Literal("renaming") }),
	Schema.Struct({ kind: Schema.Literal("confirming"), action: Schema.Literals(["clear", "remove"]) }),
]);
type Mode = typeof Mode.Type;

const IDLE: Mode = { kind: "idle" };

const RowMessage = UiSchema.TaggedEnum({
	ToggledAccess: {},
	ChangedAccess: { botId: Bot.Id, allow: Schema.Boolean },
	ChangedDefault: {},
	UpdatedNameInput: { text: Schema.String },
	SubmittedNameForm: {},
	PressedEscapeInName: {},
	RequestedOpenMenu: {},
	RequestedCloseMenu: {},
	PickedMenuItem: { value: Schema.String },
	ClickedKeepButton: {},
	ClickedConfirmButton: {},
	Succeeded: {},
	Failed: { reason: Schema.String },
});

const settled = Command.match({
	onSuccess: () => RowMessage.Succeeded(),
	onFailure: (error: { readonly message: string }) => RowMessage.Failed({ reason: error.message }),
});

const accessList = (h: Html.H<typeof RowMessage.Type>, profile: Browser.ManagedProfile, bots: readonly Bot.Listed[], busy: boolean) =>
	h.div.class("space-y-2 px-3 pb-3").children(
		h.div.class("flex flex-wrap gap-2").children(bots.map((bot) => {
			const allowed = profile.bots.includes(bot.id);
			return Button(h, { size: "sm", variant: allowed ? "default" : "outline" })
				.key(bot.id)
				.attr("aria-pressed", allowed ? "true" : "false")
				.disabled(busy)
				.on("click", RowMessage.ChangedAccess({ botId: bot.id, allow: !allowed }))
				.children(allowed && Icon(h, "check"), bot.name);
		})),
		Button(h, { size: "sm", variant: "ghost" })
			.attr("aria-pressed", profile.forNewBots ? "true" : "false")
			.disabled(busy)
			.on("click", RowMessage.ChangedDefault())
			.children(profile.forNewBots ? "Parar de dar acesso a novos bots" : "Dar acesso também aos novos bots"),
	);

const description = (profile: Browser.ManagedProfile, bots: readonly Bot.Listed[]) => {
	const names = bots.filter((bot) => profile.bots.includes(bot.id)).map((bot) => bot.name);
	return [profile.source && `Origem: ${profile.source}`, names.join(", ") || "Sem acesso concedido", profile.forNewBots && "Padrão para novos bots"].filter(Boolean).join(" · ");
};

const Row = Html.component({
	name: "ProfileRow",
	props: Schema.Struct({ profile: Browser.ManagedProfile }),
	queries: { bots: { query: Api.Bots, args: () => ({}) } },
	model: Schema.Struct({ expanded: Schema.Boolean, mode: Mode, draft: Schema.String, menu: Schema.Boolean, error: Schema.NullOr(Schema.String) }),
	message: RowMessage,
}).make({
	init: () => ({ expanded: false, mode: IDLE, draft: "", menu: false, error: null }),
	update: {
		ChangedAccess: ($, { botId, allow }) => $.evolve({ error: null }).run(Api.ProfileAccess.make({ botId, id: $.props.profile.id, allow }).pipe(settled)),
		ChangedDefault: ($) => $.evolve({ error: null }).run(Api.DefaultProfile.make({ id: $.props.profile.forNewBots ? null : $.props.profile.id }).pipe(settled)),
		ToggledAccess: ($) => $.evolve({ expanded: !$.model.expanded }),
		UpdatedNameInput: ($, { text }) => $.evolve({ draft: text }),
		SubmittedNameForm: ($) => {
			if ($.model.mode.kind !== "renaming") {
				return $.model;
			}
			return $.evolve({ error: null }).run(Api.RenameProfile.make({ id: $.props.profile.id, name: $.model.draft }).pipe(settled));
		},
		PressedEscapeInName: ($) => $.evolve({ mode: IDLE, draft: "", error: null }),
		RequestedOpenMenu: ($) => $.evolve({ menu: true }),
		RequestedCloseMenu: ($) => $.evolve({ menu: false }),
		PickedMenuItem: ($, { value }) => {
			if (value === "rename") {
				return $.evolve({ menu: false, mode: { kind: "renaming" }, draft: $.props.profile.name, error: null });
			}
			if (value === "clear" || value === "remove") {
				return $.evolve({ menu: false, mode: { kind: "confirming", action: value }, error: null });
			}
			return $.evolve({ menu: false });
		},
		ClickedKeepButton: ($) => $.evolve({ mode: IDLE }),
		ClickedConfirmButton: ($) => {
			const { mode } = $.model;
			if (mode.kind !== "confirming") {
				return $.model;
			}
			const target = { id: $.props.profile.id };
			if (mode.action === "clear") {
				return $.evolve({ error: null }).run(Api.ClearProfile.make(target).pipe(settled));
			}
			return $.evolve({ error: null }).run(Api.RemoveProfile.make(target).pipe(settled));
		},
		Succeeded: ($) => $.evolve({ mode: IDLE, draft: "", error: null }),
		Failed: ($, { reason }) => $.evolve({ error: reason }),
	},
	view: (h, model) => {
		const { profile } = h.props;
		const bots = AsyncResult.getOrElse(h.queries.bots, () => []);
		const busy = h.isRunning(Api.RenameProfile) || h.isRunning(Api.ClearProfile) || h.isRunning(Api.RemoveProfile);
		const items = [
			{ value: "rename", label: "Renomear" },
			{ value: "clear", label: "Limpar logins" },
			{ value: "remove", label: "Apagar" },
		];
		const { mode } = model;
		const failure = model.error === null ? null : h.p.class("text-xs text-destructive wrap-anywhere").children(model.error);
		if (mode.kind === "renaming") {
			return h.div.class("space-y-1.5 px-3 py-2").children(
				NameForm(h, {
					label: `Novo nome de ${profile.name}`,
					submit: "Salvar",
					draft: model.draft,
					busy,
					onInput: (text) => RowMessage.UpdatedNameInput({ text }),
					onSubmit: RowMessage.SubmittedNameForm(),
					onCancel: RowMessage.PressedEscapeInName(),
				}),
				failure,
			);
		}
		if (mode.kind === "confirming") {
			return h.div.class("space-y-2.5 bg-destructive/5 px-3 py-3").attrs({ role: "group", "aria-label": `${mode.action === "clear" ? "Limpar" : "Apagar"} ${profile.name}` }).children(
				h.div.class("flex items-center gap-2.5").children(
					Monogram(h, profile.name),
					h.span.class("min-w-0 flex-1 truncate text-sm font-medium").children(profile.name),
				),
				h.p.class("text-xs leading-relaxed text-muted-foreground").children(NOTES[mode.action]),
				failure,
				h.div.class("flex justify-end gap-1.5").children(
					Button(h, { size: "sm", variant: "ghost" }).on("click", RowMessage.ClickedKeepButton()).children("Manter"),
					Button(h, { size: "sm", variant: "destructive" })
						.disabled(busy)
						.on("click", RowMessage.ClickedConfirmButton())
						.children(mode.action === "clear" ? "Limpar logins" : "Apagar perfil"),
				),
			);
		}
		return h.div.children(
			h.div.class(ROW).children(
				Monogram(h, profile.name),
				h.span.class("flex min-w-0 flex-1 flex-col").children(
					h.span.class("truncate text-sm").children(profile.name),
					h.span.class("text-xs text-muted-foreground wrap-anywhere").children(description(profile, bots)),
				),
				Button(h, { size: "xs", variant: "ghost" })
					.attrs({ "aria-label": `Acesso a ${profile.name}`, "aria-expanded": model.expanded ? "true" : "false" })
					.on("click", RowMessage.ToggledAccess())
					.children("Acesso", Icon(h, model.expanded ? "chevron-up" : "chevron-down")),
				Menu(h, {
					props: { open: model.menu, items, modal: false, side: "bottom", align: "end", sideOffset: 4 },
					onEmit: {
						RequestedOpen: () => RowMessage.RequestedOpenMenu(),
						RequestedClose: () => RowMessage.RequestedCloseMenu(),
						Picked: ({ value }) => RowMessage.PickedMenuItem({ value }),
						Highlighted: ignore,
						RequestedQuery: ignore,
						Settled: ignore,
					},
					view: (menu) =>
						h.div.class("contents").children(
							menu.trigger({ element: Button(h, { size: "icon-sm", variant: "ghost", class: "-mr-1 text-muted-foreground" }).attr("aria-label", `Opções de ${profile.name}`) })
								.children(Icon(h, "more")),
							menu.positioner(h.div.class(MENU_POSITIONER)).children(
								menu.popup(h.div.class(MENU_POPUP)).children(
									items.map((entry) =>
										menu.item({ element: h.div.class(entry.value === "remove" ? `${MENU_ITEM} text-destructive` : MENU_ITEM), value: entry.value }).children(entry.label),
									),
								),
							),
						),
				}),
			),
			model.expanded && accessList(h, profile, bots, h.isRunning(Api.ProfileAccess) || h.isRunning(Api.DefaultProfile)),
			failure !== null && h.div.class("px-3 pb-2").children(failure),
		);
	},
});

const Message = UiSchema.TaggedEnum({
	ClickedAddButton: {},
	UpdatedNameInput: { text: Schema.String },
	SubmittedNameForm: {},
	PressedEscapeInName: {},
	Succeeded: {},
	Failed: { reason: Schema.String },
});

export const Profiles = Html.component({
	name: "Profiles",
	props: Schema.Struct({}),
	model: Schema.Struct({ adding: Schema.Boolean, draft: Schema.String, error: Schema.NullOr(Schema.String) }),
	message: Message,
	queries: {
		profiles: { query: Api.ListProfiles, args: () => ({}) },
	},
}).make({
	init: () => ({ adding: false, draft: "", error: null }),
	update: {
		ClickedAddButton: ($) => $.evolve({ adding: true, draft: "", error: null }),
		UpdatedNameInput: ($, { text }) => $.evolve({ draft: text }),
		SubmittedNameForm: ($) =>
			$.evolve({ error: null }).run(
				Api.CreateProfile.make({ name: $.model.draft }).pipe(
					Command.match({
						onSuccess: () => Message.Succeeded(),
						onFailure: (error) => Message.Failed({ reason: error.message }),
					}),
				),
			),
		PressedEscapeInName: ($) => $.evolve({ adding: false, draft: "", error: null }),
		Succeeded: ($) => $.evolve({ adding: false, draft: "", error: null }),
		Failed: ($, { reason }) => $.evolve({ error: reason }),
	},
	view: (h, model) => {
		const profiles = AsyncResult.getOrElse(h.queries.profiles, () => []);
		return h.section.attr("aria-label", "Perfis do navegador").children(
			h.p.class("mb-4 text-sm text-muted-foreground").children("Escolha quem pode usar os sites e logins de cada perfil. Dar acesso a outro Principal substitui o anterior para aquele bot, sem apagar os dados."),
			h.div.class("mt-2.5 divide-y overflow-hidden rounded-xl border bg-subtle").children(
				profiles.map((profile) => Row(h, { key: profile.id, props: { profile } })),
				model.adding
					? h.div.class("space-y-1.5 px-3 py-2").children(NameForm(h, {
						label: "Nome do novo perfil",
						submit: "Criar perfil",
						draft: model.draft,
						busy: h.isRunning(Api.CreateProfile),
						onInput: (text) => Message.UpdatedNameInput({ text }),
						onSubmit: Message.SubmittedNameForm(),
						onCancel: Message.PressedEscapeInName(),
					}))
					: h.button
						.attr("type", "button")
						.class("flex min-h-11 w-full cursor-pointer items-center gap-2 bg-foreground/3 px-3 py-2.5 text-left text-sm text-muted-foreground outline-none transition-colors hover:bg-foreground/6 hover:text-foreground focus-visible:bg-foreground/6 focus-visible:text-foreground disabled:cursor-not-allowed disabled:opacity-50")
						.on("click", Message.ClickedAddButton())
						.children(
							Icon(h, "plus", "size-4 shrink-0"),
							"Novo perfil",
						),
			),
			model.error !== null && h.p.class("mt-2 text-xs text-destructive wrap-anywhere").children(model.error),
		);
	},
});

const SitesMessage = UiSchema.TaggedEnum({ Toggled: { id: Browser.ProfileId } });

export const BotSites = Html.component({
	name: "BotSites",
	props: Schema.Struct({ botId: Bot.Id }),
	model: Schema.Struct({ open: Schema.NullOr(Browser.ProfileId) }),
	message: SitesMessage,
	queries: {
		profiles: { query: Api.ListProfiles, args: () => ({}) },
		browsing: { query: Browsing.Watch, args: () => ({}) },
	},
}).make({
	init: () => ({ open: null }),
	update: { Toggled: ($, { id }) => $.evolve({ open: $.model.open === id ? null : id }) },
	view: (h, model) => {
		const { botId } = h.props;
		const using = Browsing.find(h.queries.browsing, botId);
		const profiles = AsyncResult.getOrElse(h.queries.profiles, () => []).filter((profile) => profile.bots.includes(botId));
		return h.section.class("space-y-2").children(
			h.h3.class("text-sm font-medium").children("Perfis do navegador"),
			h.p.class("text-xs text-muted-foreground").children("Gerencie os acessos em Configurações → Navegador."),
			profiles.map((profile) => h.div.key(profile.id).class("rounded-xl border bg-subtle").children(
				h.div.class(ROW).children(
					h.span.class("min-w-0 flex-1").children(
						h.span.class("block truncate text-sm").children(profile.name),
						Status(h, Option.exists(using, (page) => page.id === profile.id)),
					),
					Button(h, { size: "xs", variant: "ghost" }).on("click", SitesMessage.Toggled({ id: profile.id })).children("Sites", Icon(h, model.open === profile.id ? "chevron-up" : "chevron-down")),
				),
				model.open === profile.id && Sites(h, { props: { botId, id: profile.id } }),
			)),
		);
	},
}).pipe(Component.provide(Browsing.Watch.layer));
