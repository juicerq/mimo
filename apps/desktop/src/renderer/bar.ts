import * as Bot from "@mimo/contracts/bot";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Divider } from "./divider.ts";
import { ContextMenu } from "effect/ui/kit/ContextMenu";
import { Dialog } from "effect/ui/kit/Dialog";
import * as Api from "./api.ts";
import { Avatar, STATE_LABELS } from "./avatar.ts";
import { Detail, Theme, Width } from "@mimo/contracts/preferences";
import { FocusComposer } from "./composer.ts";
import { SearchDialog } from "./search.ts";
import { Settings } from "./settings.ts";
import { UpdateButton } from "./update.ts";
import { UsageDialog } from "./usage.ts";
import { Button, buttonClass, IconButton, Icon } from "./ui.ts";

const AVATAR = 48;

const ITEM_BASE =
	"group/item flex w-full items-center rounded-lg border border-transparent text-sm transition-colors duration-100 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";
const ITEM = `${ITEM_BASE} flex-wrap gap-3 p-2`;
const ITEM_RAIL = `${ITEM_BASE} justify-center p-1`;
const CONTENT = "flex min-w-0 flex-1 flex-col gap-0";
const PIN_LIMIT_PER_ROW = 2;
const MENU_ROW =
	"relative flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-accent data-highlighted:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";
const MENU_ROW_DESTRUCTIVE =
	"relative flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm text-destructive outline-hidden select-none focus:bg-destructive/10 focus:text-destructive data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-destructive/10 data-highlighted:text-destructive dark:focus:bg-destructive/20 dark:data-highlighted:bg-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[svg]:text-destructive";
const MENU_POPUP =
	"z-50 max-h-(--available-height) min-w-36 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 transition duration-100 outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0";
const MENU_VALUES = Schema.Literals(["pin", "unpin", "remove"]);
const decodeMenuValue = Schema.decodeUnknownOption(MENU_VALUES);

const BarEvents = UiSchema.TaggedEnum({
	Selected: { botId: Bot.Id },
	Created: { botId: Bot.Id },
	Found: { botId: Bot.Id, seq: Schema.Number },
	ChangedTheme: { theme: Theme },
	ChangedLevel: { level: Detail },
	ChangedWidth: { width: Width },
	ChangedPinned: { pinned: Schema.Array(Schema.String) },
});

const BarMessage = UiSchema.TaggedEnum({
	ChangedTheme: { theme: Theme },
	ChangedLevel: { level: Detail },
	ChangedWidth: { width: Width },
	PickedMessage: { botId: Bot.Id, seq: Schema.Number },
	PickedPinBot: { botId: Bot.Id },
	PickedUnpinBot: { botId: Bot.Id },
	ClickedNewBot: {},
	UpdatedName: { name: Schema.String },
	SubmittedName: {},
	PressedEscapeInName: {},
	BlurredName: {},
	SucceededCreateBot: { botId: Bot.Id },
	FailedCreateBot: { reason: Schema.String },
	ClickedBot: { botId: Bot.Id },
	RequestedOpenMenu: { botId: Bot.Id },
	RequestedCloseMenu: { botId: Bot.Id },
	PickedRemoveBot: { botId: Bot.Id, name: Schema.String },
	ClickedCancelRemove: {},
	ClickedConfirmRemove: {},
	SucceededDeleteBot: {},
	FailedDeleteBot: { reason: Schema.String },
});

type Message = typeof BarMessage.Type;
type View = Html.H<Message>;

const Removal = Schema.Struct({ id: Bot.Id, name: Schema.String });

const FocusDraft = Mount.make("FocusDraft", {}, (input: HTMLInputElement) =>
	Effect.sync(() => input.focus()).pipe(Effect.as(Component.noop)),
);

const ignore = (): undefined => {};

const plain = (text: string): string =>
	text
		.replaceAll(/^\s*\|.*\|\s*$/gmu, "")
		.replaceAll(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gmu, "")
		.replaceAll(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
		.replaceAll(/\*\*|__|~~|`/gu, "");

const preview = (bot: Bot.Listed): string => {
	if (bot.state.kind === "waiting") {
		if (bot.state.tool === "browse") {
			return "Esperando você no navegador";
		}
		return "Esperando você";
	}
	if (!bot.last) {
		return "Sem mensagens ainda";
	}
	if (bot.last.from === "you") {
		return `Você: ${bot.last.text}`;
	}
	return plain(bot.last.text);
};

const stamp = (bot: Bot.Listed): number => {
	if (bot.last) {
		return bot.last.at;
	}
	return Option.match(DateTime.make(bot.createdAt), { onNone: () => 0, onSome: DateTime.toEpochMillis });
};

const newestFirst = (bots: readonly Bot.Listed[]): readonly Bot.Listed[] => bots.toSorted((left, right) => stamp(right) - stamp(left));

const draftRow = (h: View, draft: string, name: string, error: string | null, creating: boolean) =>
	h.form
		.class(ITEM, "surface-sidebar-active")
		.on("submit", BarMessage.SubmittedName())
		.children(
			draft === ""
				? h.span.class("size-12 shrink-0 rounded-full border-2 border-dashed border-muted-foreground/50").attr("aria-hidden", "true")
				: Avatar(h, { name: draft, state: creating ? "working" : "idle", size: AVATAR, look: "sidebar" }),
			h.div.class(CONTENT).children(
				h.input
					.class("w-full font-medium outline-hidden placeholder:font-normal placeholder:text-muted-foreground")
					.attrs({
						maxlength: "80",
						placeholder: "Nome do bot",
						"aria-label": "Nome do novo bot",
						autocomplete: "off",
						spellcheck: "false",
					})
					.value(name)
					.disabled(creating)
					.onMount(FocusDraft())
					.on("input", ({ value }) => BarMessage.UpdatedName({ name: value }))
					.on("keydown", ({ key }) => {
						if (key === "Escape") {
							return BarMessage.PressedEscapeInName();
						}
						return ignore();
					})
					.on("blur", () => {
						if (draft === "") {
							return BarMessage.BlurredName();
						}
						return ignore();
					}),
				creating && h.span.attr("role", "status").class("text-xs text-muted-foreground").children("Preparando…"),
				error !== null && h.span.class("text-xs text-destructive wrap-anywhere").children(error),
			),
		);

const botButton = (h: View, bot: Bot.Listed, selected: boolean, rail: boolean) =>
	h.button
		.attr("type", "button")
		.attr("aria-current", selected ? "true" : "false")
		.attrs(rail ? { title: bot.state.kind === "waiting" ? `${bot.name} · ${preview(bot)}` : bot.name } : {})
		.class(rail ? ITEM_RAIL : ITEM, "text-left hover:surface-sidebar-hover aria-[current=true]:surface-sidebar-active")
		.on("mousedown", ignore, { preventDefault: "always" })
		.on("click", BarMessage.ClickedBot({ botId: bot.id }))
		.children(
			Avatar(h, { name: bot.name, state: bot.state.kind, size: AVATAR, look: "sidebar" }),
			h.div.class(rail ? "sr-only" : CONTENT).children(
				h.div
					.class("line-clamp-1 block w-full items-center gap-2 truncate text-sm leading-snug font-medium underline-offset-4")
					.children(bot.name),
				h.p
					.class("line-clamp-2 block truncate text-left text-xs leading-normal font-normal text-muted-foreground")
					.children(preview(bot)),
			),
			h.span.class("sr-only").children(STATE_LABELS[bot.state.kind]),
		);

const pinnedTile = (h: View, bot: Bot.Listed, selected: boolean, rail: boolean) =>
	h.button
		.attr("type", "button")
		.attr("aria-current", selected ? "true" : "false")
		.attr("title", bot.state.kind === "waiting" ? `${bot.name} · ${preview(bot)}` : bot.name)
		.class(
			"group/tile flex w-full min-w-0 items-center rounded-lg border border-transparent text-sm transition-colors duration-100 outline-none hover:surface-sidebar-hover focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-[current=true]:surface-sidebar-active",
			rail ? "justify-center p-1" : "flex-col gap-2 px-3 pt-4 pb-3",
		)
		.on("mousedown", ignore, { preventDefault: "always" })
		.on("click", BarMessage.ClickedBot({ botId: bot.id }))
		.children(
			Avatar(h, { name: bot.name, state: bot.state.kind, size: AVATAR, look: "sidebar" }),
			h.span.class(rail ? "sr-only" : "w-full truncate text-center leading-snug font-medium").children(bot.name),
			!rail && bot.state.kind === "waiting" && h.span.class("text-xs").children("Esperando você"),
			h.span.class("sr-only").children(STATE_LABELS[bot.state.kind]),
		);

const botMenu = (h: View, bot: Bot.Listed, menu: Bot.Id | null, pinned: boolean, trigger: ReturnType<typeof botButton>) =>
	ContextMenu(h, {
		key: bot.id,
		props: {
			open: menu === bot.id,
			items: [{ value: pinned ? "unpin" : "pin", label: pinned ? "Desafixar" : "Fixar" }, { value: "remove", label: "Apagar bot" }],
		},
		onEmit: {
			RequestedOpen: () => BarMessage.RequestedOpenMenu({ botId: bot.id }),
			RequestedClose: () => BarMessage.RequestedCloseMenu({ botId: bot.id }),
			Picked: ({ value }) => {
				const picked = decodeMenuValue(value);
				if (Option.isNone(picked)) {
					return ignore();
				}
				switch (picked.value) {
					case "pin":
						return BarMessage.PickedPinBot({ botId: bot.id });
					case "unpin":
						return BarMessage.PickedUnpinBot({ botId: bot.id });
					case "remove":
						return BarMessage.PickedRemoveBot({ botId: bot.id, name: bot.name });
				}
			},
			Highlighted: ignore,
			Settled: ignore,
		},
		view: (context) =>
			h.div.children(
				context.trigger(h.div.class("select-none").attr("tabindex", "-1")).children(trigger),
				context.positioner(h.div.class("isolate z-50 outline-none")).children(
					context.popup(h.div.class(MENU_POPUP)).children(
						context
							.item({ element: h.div.key("pin").class(MENU_ROW), value: pinned ? "unpin" : "pin" })
							.children(Icon(h, "pin"), pinned ? "Desafixar" : "Fixar"),
						context
							.item({ element: h.div.key("remove").class(MENU_ROW_DESTRUCTIVE), value: "remove" })
							.children(Icon(h, "trash"), "Apagar bot"),
					),
				),
			),
	});

const botRow = (h: View, bot: Bot.Listed, selected: boolean, menu: Bot.Id | null, rail: boolean) =>
	botMenu(h, bot, menu, false, botButton(h, bot, selected, rail));

const pinnedGrid = (h: View, bots: readonly Bot.Listed[], selected: Bot.Id | null, menu: Bot.Id | null, rail: boolean) =>
	h.ul
		.attr("aria-label", "Bots fixados")
		.class("grid gap-2")
		.style({ gridTemplateColumns: `repeat(${rail ? 1 : PIN_LIMIT_PER_ROW}, minmax(0, 1fr))` })
		.children(bots.map((bot) => h.li.key(bot.id).class(bots.length === 1 && !rail ? "col-span-2 w-[calc(50%-0.25rem)] min-w-0 justify-self-center" : "min-w-0").children(botMenu(h, bot, menu, true, pinnedTile(h, bot, bot.id === selected, rail)))));

const removeDialog = (h: View, removal: typeof Removal.Type, deleting: boolean, failure: string | null) =>
	Dialog(h, {
		props: { open: true },
		onEmit: {
			RequestedOpen: ignore,
			RequestedClose: () => BarMessage.ClickedCancelRemove(),
			Settled: ignore,
		},
		view: (dialog) =>
			h.div.class("contents").children(
				dialog.portal(h.div)?.children(
					dialog.backdrop(
						h.div.class(
							"fixed inset-0 isolate z-50 dialog-backdrop",
						),
					),
					dialog
						.popup(
							h.div.class(
								"fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 transition duration-150 ease-out outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 sm:max-w-100",
							),
						)
						.children(
							h.div.class("flex flex-col gap-2").children(
								dialog.title(h.h2.class("text-base leading-none font-medium")).children(`Apagar ${removal.name}?`),
								dialog
									.description(h.p.class("text-sm text-muted-foreground"))
									.children("A conversa, a memória e as rotinas dele vão junto. Isso não volta."),
							),
							failure !== null && h.p.class("text-xs text-destructive wrap-anywhere").children(failure),
							h.div
								.class("-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end")
								.children(
									Button(h, { variant: "ghost" }).on("click", BarMessage.ClickedCancelRemove()).children("Deixa pra lá"),
									Button(h, { variant: "destructive" })
										.disabled(deleting)
										.on("click", BarMessage.ClickedConfirmRemove())
										.children("Apagar"),
								),
							dialog
								.close(h.button.class(buttonClass("ghost", "icon-sm", "absolute top-2 right-2")))
								.children(Icon(h, "close"), h.span.class("sr-only").children("Fechar")),
						),
				),
			),
	});

const barDivider = (h: View, empty: boolean, rail: boolean) => !empty && !rail && Divider(h, "bots");

export const Bar = Html
	.component({
		name: "Bar",
		props: Schema.Struct({ selected: Schema.NullOr(Bot.Id), theme: Theme, level: Detail, width: Width, pinned: Schema.Array(Schema.String), rail: Schema.Boolean }),
		model: Schema.Struct({
			adding: Schema.Boolean,
			name: Schema.String,
			creating: Schema.Boolean,
			failure: Schema.NullOr(Schema.String),
			menu: Schema.NullOr(Bot.Id),
			removal: Schema.NullOr(Removal),
			deleting: Schema.Boolean,
			removalFailure: Schema.NullOr(Schema.String),
		}),
		message: BarMessage,
		events: BarEvents,
		queries: { bots: { query: Api.Bots, args: () => ({}) } },
	})
	.make({
		init: () => ({
			adding: false,
			name: "",
			creating: false,
			failure: null,
			menu: null,
			removal: null,
			deleting: false,
			removalFailure: null,
		}),
		update: {
			ChangedTheme: ($, { theme }) => $.emit(BarEvents.ChangedTheme({ theme })),
			ChangedLevel: ($, { level }) => $.emit(BarEvents.ChangedLevel({ level })),
			ChangedWidth: ($, { width }) => $.emit(BarEvents.ChangedWidth({ width })),
			PickedPinBot: ($, { botId }) => {
				const pinned = $.props.pinned.includes(botId) ? $.props.pinned : [...$.props.pinned, botId];
				return $.evolve({ menu: null }).emit(BarEvents.ChangedPinned({ pinned }));
			},
			PickedUnpinBot: ($, { botId }) =>
				$.evolve({ menu: null }).emit(BarEvents.ChangedPinned({ pinned: $.props.pinned.filter((id) => id !== botId) })),
			ClickedNewBot: ($) => $.evolve({ adding: true }),
			UpdatedName: ($, { name }) => $.evolve({ name, failure: null }),
			SubmittedName: ($) => {
				const draft = $.model.name.trim();
				if (draft === "" || $.model.creating) {
					return $.model;
				}
				return $.evolve({ creating: true, failure: null }).run(
					Api.CreateBot.make({ name: draft }).pipe(
						Command.match({
							onSuccess: (bot) => BarMessage.SucceededCreateBot({ botId: bot.id }),
							onFailure: (error) => BarMessage.FailedCreateBot({ reason: error.message }),
						}),
					),
				);
			},
			PressedEscapeInName: ($) => $.evolve({ adding: false, name: "", failure: null }).run(FocusComposer.make({})),
			BlurredName: ($) => $.evolve({ adding: false, name: "", failure: null }),
			SucceededCreateBot: ($, { botId }) =>
				$.evolve({ adding: false, name: "", creating: false, failure: null }).emit(BarEvents.Created({ botId })),
			FailedCreateBot: ($, { reason }) => $.evolve({ creating: false, failure: reason }),
			ClickedBot: ($, { botId }) => $.emit(BarEvents.Selected({ botId })),
			PickedMessage: ($, { botId, seq }) => $.emit(BarEvents.Found({ botId, seq })),
			RequestedOpenMenu: ($, { botId }) => $.evolve({ menu: botId }),
			RequestedCloseMenu: ($, { botId }) => {
				if ($.model.menu !== botId) {
					return $.model;
				}
				return $.evolve({ menu: null });
			},
			PickedRemoveBot: ($, { botId, name }) =>
				$.evolve({ menu: null, removal: { id: botId, name }, deleting: false, removalFailure: null }),
			ClickedCancelRemove: ($) => $.evolve({ removal: null, deleting: false, removalFailure: null }),
			ClickedConfirmRemove: ($) => {
				if ($.model.removal === null || $.model.deleting) {
					return $.model;
				}
				return $.evolve({ deleting: true, removalFailure: null }).run(
					Api.DeleteBot.make({ botId: $.model.removal.id }).pipe(
						Command.match({
							onSuccess: () => BarMessage.SucceededDeleteBot(),
							onFailure: (error) => BarMessage.FailedDeleteBot({ reason: error.message }),
						}),
					),
				);
			},
			SucceededDeleteBot: ($) => $.evolve({ removal: null, deleting: false, removalFailure: null }),
			FailedDeleteBot: ($, { reason }) => $.evolve({ deleting: false, removalFailure: reason }),
		},
		view: (h, model) => {
			const loaded = AsyncResult.value(h.queries.bots);
			const everyone = newestFirst(Option.getOrElse(loaded, () => []));
			const pinnedBots = h.props.pinned.flatMap((id) => everyone.filter((bot) => bot.id === id));
			const bots = everyone.filter((bot) => !h.props.pinned.includes(bot.id));
			const empty = h.props.selected === null && !AsyncResult.isFailure(h.queries.bots);
			const rail = h.props.rail && !model.adding;
			const selected = h.props.selected;
			const loadFailure = Option.map(AsyncResult.error(h.queries.bots), (error) => error.message);
			const draft = model.name.trim();
			const width = rail ? "w-18" : "relative bots-width";

			return h.aside
				.attr("aria-label", "Bots")
				.class(empty ? "absolute bottom-0 left-0 z-10" : `flex shrink-0 flex-col border-r surface-sidebar ${width}`)
				.children(
					barDivider(h, empty, rail),
					!empty && h.header
						.class("drag flex shrink-0 items-center gap-1", rail ? "flex-col pt-3 pb-1" : "h-bar justify-end px-3")
						.children(
							SearchDialog(h, {
								props: { compact: rail },
								onEmit: {
									PickedBot: ({ botId }) => BarMessage.ClickedBot({ botId }),
									PickedMessage: ({ botId, seq }) => BarMessage.PickedMessage({ botId, seq }),
								},
							}),
							IconButton(h, { label: "Novo bot" }).on("click", BarMessage.ClickedNewBot()).children(Icon(h, "plus")),
						),
					!empty && h.div
						.class("min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-3")
						.children(
							pinnedBots.length > 0 && pinnedGrid(h, pinnedBots, selected, model.menu, rail),
							pinnedBots.length > 0 && bots.length > 0 && h.div.class("mx-1 border-t").attr("aria-hidden", "true"),
							model.adding && draftRow(h, draft, model.name, model.failure, model.creating),
							bots.map((bot) => botRow(h, bot, bot.id === selected, model.menu, rail)),
							Option.match(loadFailure, {
								onNone: () => null,
								onSome: (message) => h.p.class("p-2 text-xs text-destructive wrap-anywhere").children(message),
							}),
						),
					h.footer
						.class("flex shrink-0 gap-1 pt-2 pb-3", rail ? "flex-col items-center" : "px-3")
						.children(
							Settings(h, {
								props: { theme: h.props.theme, level: h.props.level, width: h.props.width },
								onEmit: {
									ChangedTheme: ({ theme }) => BarMessage.ChangedTheme({ theme }),
									ChangedLevel: ({ level }) => BarMessage.ChangedLevel({ level }),
									ChangedWidth: ({ width }) => BarMessage.ChangedWidth({ width }),
								},
							}),
							!empty && UsageDialog(h, { props: {} }),
							UpdateButton(h, { props: { compact: rail } }),
						),
					model.removal !== null && removeDialog(h, model.removal, model.deleting, model.removalFailure),
				);
		},
	});
