import * as Bot from "@mimo/contracts/bot";
import * as Search from "@mimo/contracts/search";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlSubscription from "effect/ui/html/HtmlSubscription";
import { Dialog } from "effect/ui/kit/Dialog";
import * as Api from "./api.ts";
import { Avatar } from "./avatar.ts";
import { cx, Icon } from "./ui.ts";

const Filter = Schema.Literals(["all", "bots", "messages"]);
type Filter = typeof Filter.Type;

const FILTERS: readonly { readonly id: Filter; readonly name: string }[] = [
	{ id: "all", name: "Tudo" },
	{ id: "bots", name: "Bots" },
	{ id: "messages", name: "Mensagens" },
];

const SearchMessage = UiSchema.TaggedEnum({
	RequestedOpenSearch: {},
	RequestedCloseSearch: {},
	UpdatedQuery: { query: Schema.String },
	ChangedFilter: { filter: Filter },
	MovedSelection: { step: Schema.Int },
	SubmittedSearch: {},
	ClickedHit: { index: Schema.Int },
});

const SearchEvents = UiSchema.TaggedEnum({
	PickedBot: { botId: Bot.Id },
	PickedMessage: { botId: Bot.Id, seq: Schema.Number },
});

const RECENT = 6;
const MINUTE = 60_000;

const TRIGGER =
	"no-drag flex cursor-pointer items-center rounded-lg border border-input/30 bg-input/30 text-sm text-muted-foreground transition-colors outline-none hover:bg-input/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const TRIGGER_WIDE = `${TRIGGER} h-8 min-w-0 flex-1 gap-2 px-2.5`;
const TRIGGER_COMPACT = `${TRIGGER} size-8 shrink-0 justify-center`;
const BACKDROP = "fixed inset-0 isolate z-50 no-drag dialog-backdrop";
const POPUP =
	"fixed top-[12vh] left-1/2 z-50 flex max-h-[min(36rem,76vh)] w-[min(42rem,calc(100vw-2rem))] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border bg-popover text-sm text-popover-foreground shadow-2xl/40 transition duration-150 ease-out outline-none data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0";
const KBD = "rounded-md border bg-muted px-1.5 py-px text-[0.6875rem] leading-4 font-medium text-muted-foreground";
const ROW = "flex w-full cursor-pointer items-start gap-3 rounded-xl px-2.5 py-2 text-left outline-none hover:bg-accent aria-selected:bg-accent";
const BADGE = "shrink-0 rounded-md border bg-muted px-1.5 text-[0.6875rem] leading-4 text-muted-foreground";
const GROUP = "flex items-baseline justify-between px-2.5 pt-3 pb-1 text-xs font-medium text-muted-foreground";
const SPEAKERS: Readonly<Record<Search.Speaker, string>> = { you: "Você", bot: "Bot", other: "Externo" };

type Item =
	| { readonly kind: "bot"; readonly botId: Bot.Id; readonly name: readonly Search.Part[]; readonly detail: readonly Search.Part[] | null; readonly label: string }
	| { readonly kind: "message"; readonly hit: Search.MessageHit };

const plain = (text: string): readonly Search.Part[] => [{ text, hit: false }];

const activity = (bot: Bot.Listed): number => bot.last?.at ?? Option.match(DateTime.make(bot.createdAt), { onNone: () => 0, onSome: DateTime.toEpochMillis });

const recent = (bots: readonly Bot.Listed[]): readonly Item[] =>
	bots
		.toSorted((left, right) => activity(right) - activity(left))
		.slice(0, RECENT)
		.map((bot): Item => ({ kind: "bot", botId: bot.id, name: plain(bot.name), detail: null, label: bot.name }));

const botItem = (hit: Search.BotHit): Item => ({
	kind: "bot",
	botId: hit.botId,
	name: hit.name,
	detail: hit.purpose,
	label: hit.name.map((part) => part.text).join(""),
});

const itemsOf = (options: {
	readonly query: string;
	readonly filter: Filter;
	readonly found: Search.Found | null;
	readonly bots: readonly Bot.Listed[];
}): readonly Item[] => {
	if (options.query.trim() === "") {
		return recent(options.bots);
	}
	if (options.found === null) {
		return [];
	}
	return [
		...(options.filter === "messages" ? [] : options.found.bots.map(botItem)),
		...(options.filter === "bots" ? [] : options.found.messages.map((hit): Item => ({ kind: "message", hit }))),
	];
};

const itemAt = (
	model: { readonly query: string; readonly filter: Filter },
	found: Search.Found | null,
	bots: readonly Bot.Listed[],
	index: number,
): Item | undefined => {
	const items = itemsOf({ query: model.query, filter: model.filter, found, bots });
	return items[Math.min(index, items.length - 1)];
};

const picked = (item: Item) => {
	if (item.kind === "bot") {
		return SearchEvents.PickedBot({ botId: item.botId });
	}
	return SearchEvents.PickedMessage({ botId: item.hit.botId, seq: item.hit.seq });
};

const ScrollIntoList = Mount.make("ScrollIntoList", { args: { active: Schema.Boolean } }, (node: HTMLElement, _args, changes) =>
	Stream.runForEach(changes, ({ active }) =>
		Effect.sync(() => {
			if (active) {
				node.scrollIntoView({ block: "nearest" });
			}
		}),
	).pipe(Effect.as(Component.noop)),
);

const DAY = 24 * 60 * MINUTE;

const clock = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short" });
const dayYear = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", year: "numeric" });

const when = (at: number, now: number): string => {
	const date = new Date(at);
	const today = new Date(now).setHours(0, 0, 0, 0);
	if (at >= today) {
		return `hoje, ${clock.format(date)}`;
	}
	if (at >= today - DAY) {
		return `ontem, ${clock.format(date)}`;
	}
	if (date.getFullYear() === new Date(now).getFullYear()) {
		return day.format(date).replace(".", "");
	}
	return dayYear.format(date).replace(".", "");
};

const marked = <M>(h: Html.H<M>, parts: readonly Search.Part[]) =>
	parts.map((part, index) => (part.hit ? h.mark.key(String(index)).class("rounded-[3px] bg-warning/30 px-px text-inherit").children(part.text) : part.text));

const botRow = <M>(h: Html.H<M>, item: Extract<Item, { kind: "bot" }>) =>
	h.div.class("flex min-w-0 flex-1 flex-col").children(
		h.span.class("truncate font-medium").children(marked(h, item.name)),
		item.detail !== null && h.span.class("line-clamp-1 text-xs text-muted-foreground").children(marked(h, item.detail)),
	);

const messageRow = <M>(h: Html.H<M>, hit: Search.MessageHit, now: number) =>
	h.div.class("flex min-w-0 flex-1 flex-col gap-0.5").children(
		h.div.class("flex items-baseline gap-2").children(
			h.span.class("truncate font-medium").children(hit.name),
			h.span.class(BADGE).children(SPEAKERS[hit.speaker]),
			hit.count > 1 && h.span.class(BADGE).children(`${hit.count} mensagens iguais`),
			h.span.class("ml-auto shrink-0 text-xs text-muted-foreground").children(when(hit.at, now)),
		),
		h.span.class("line-clamp-2 text-[0.8125rem] leading-snug text-foreground/80 wrap-anywhere").children(marked(h, hit.parts)),
	);

const skeleton = <M>(h: Html.H<M>) =>
	h.div.attrs({ role: "status", "aria-label": "Buscando" }).class("flex flex-col gap-1 p-1.5").children(
		[0, 1, 2].map((index) =>
			h.div.key(String(index)).class("flex items-start gap-3 px-2.5 py-2").children(
				h.div.class("size-7 shrink-0 animate-pulse rounded-full bg-muted"),
				h.div.class("flex flex-1 flex-col gap-1.5").children(
					h.div.class("h-3.5 w-1/3 animate-pulse rounded-md bg-muted"),
					h.div.class("h-3 w-5/6 animate-pulse rounded-md bg-muted"),
				),
			)),
	);

const empty = <M>(h: Html.H<M>, query: string) =>
	h.div.class("flex flex-col items-center gap-1 px-6 py-10 text-center").children(
		h.p.class("text-sm font-medium").children(`Nada encontrado para “${query.trim()}”`),
		h.p.class("text-xs text-muted-foreground").children("Confira a grafia ou use menos palavras. A busca ignora maiúsculas e acentos."),
	);

export const SearchDialog = Html.component({
	name: "SearchDialog",
	props: Schema.Struct({ compact: Schema.Boolean }),
	model: Schema.Struct({ open: Schema.Boolean, query: Schema.String, filter: Filter, selected: Schema.Int }),
	message: SearchMessage,
	events: SearchEvents,
	queries: {
		bots: { query: Api.Bots, args: () => ({}) },
		search: {
			query: Api.Search,
			args: ({ model }) => (model.open && model.query.trim() !== "" ? { query: model.query.trim() } : undefined),
			debounce: "150 millis",
		},
	},
}).make({
	init: () => ({ open: false, query: "", filter: "all", selected: 0 }),
	update: {
		RequestedOpenSearch: ($) => $.evolve({ open: true, query: "", filter: "all", selected: 0 }),
		RequestedCloseSearch: ($) => $.evolve({ open: false }),
		UpdatedQuery: ($, { query }) => $.evolve({ query, selected: 0 }),
		ChangedFilter: ($, { filter }) => $.evolve({ filter, selected: 0 }),
		MovedSelection: ($, { step }) => {
			const items = itemsOf({
				query: $.model.query,
				filter: $.model.filter,
				found: AsyncResult.getOrElse($.queries.search, () => null),
				bots: AsyncResult.getOrElse($.queries.bots, () => []),
			});
			if (items.length === 0) {
				return $.model;
			}
			const here = Math.min($.model.selected, items.length - 1);
			return $.evolve({ selected: (here + step + items.length) % items.length });
		},
		SubmittedSearch: ($) => {
			const item = itemAt($.model, AsyncResult.getOrElse($.queries.search, () => null), AsyncResult.getOrElse($.queries.bots, () => []), $.model.selected);
			if (item === undefined) {
				return $.model;
			}
			return $.evolve({ open: false }).emit(picked(item));
		},
		ClickedHit: ($, { index }) => {
			const item = itemAt($.model, AsyncResult.getOrElse($.queries.search, () => null), AsyncResult.getOrElse($.queries.bots, () => []), index);
			if (item === undefined) {
				return $.model;
			}
			return $.evolve({ open: false }).emit(picked(item));
		},
	},
	subscriptions: () => [HtmlSubscription.shortcuts([{ key: "k", mod: true, whileTyping: true, message: SearchMessage.RequestedOpenSearch() }])],
	view: (h, model) => {
		const found = AsyncResult.getOrElse(h.queries.search, () => null);
		const bots = AsyncResult.getOrElse(h.queries.bots, () => []);
		const blank = model.query.trim() === "";
		const items = itemsOf({ query: model.query, filter: model.filter, found, bots });
		const selected = Math.min(model.selected, items.length - 1);
		const loading = !blank && found === null;
		const now = Date.now();
		const botCount = found?.bots.length ?? 0;
		const messageCount = found?.total ?? 0;
		const counts: Readonly<Record<Filter, number>> = { all: botCount + messageCount, bots: botCount, messages: messageCount };
		const firstMessage = items.findIndex((item) => item.kind === "message");

		return Dialog(h, {
			props: { open: model.open },
			onEmit: {
				RequestedOpen: () => SearchMessage.RequestedOpenSearch(),
				RequestedClose: () => SearchMessage.RequestedCloseSearch(),
				Settled: () => {},
			},
			view: (dialog) =>
				h.div.class("contents").children(
					dialog
						.trigger(
							h.button
								.attr("type", "button")
								.attr("aria-label", "Buscar")
								.attrs(h.props.compact ? { title: "Buscar" } : {})
								.class(h.props.compact ? TRIGGER_COMPACT : TRIGGER_WIDE),
						)
						.children(
							Icon(h, "search", "size-4 shrink-0"),
							!h.props.compact && h.span.class("flex-1 truncate text-left").children("Buscar"),
						),
					dialog.portal(h.div)?.children(
						dialog.backdrop(h.div.class(BACKDROP).on("click", SearchMessage.RequestedCloseSearch())),
						dialog.popup(h.div.class(POPUP)).children(
							dialog.title(h.h2.class("sr-only")).children("Buscar bots e mensagens"),
							h.form.class("flex shrink-0 items-center gap-3 border-b px-4").on("submit", SearchMessage.SubmittedSearch()).children(
								Icon(h, "search", "size-5 shrink-0 text-muted-foreground"),
								dialog
									.initialFocus(h.input)
									.class("h-13 min-w-0 flex-1 bg-transparent text-base outline-hidden placeholder:text-muted-foreground")
									.attrs({
										"aria-label": "Buscar",
										placeholder: "Buscar bots e mensagens",
										autocomplete: "off",
										spellcheck: "false",
										maxlength: String(Search.MAX_QUERY),
									})
									.value(model.query)
									.on("input", ({ value }) => SearchMessage.UpdatedQuery({ query: value }))
									.on("keydown", ({ key }) => {
										if (key === "ArrowDown") {
											return SearchMessage.MovedSelection({ step: 1 });
										}
										if (key === "ArrowUp") {
											return SearchMessage.MovedSelection({ step: -1 });
										}
										return;
									}),
								h.kbd.class(KBD).children("Esc"),
							),
							!blank &&
								h.div.attr("role", "group").attr("aria-label", "Filtrar").class("flex shrink-0 items-center gap-1.5 border-b px-4 py-2").children(
									FILTERS.map((entry) =>
										h.button.key(entry.id)
											.attr("type", "button")
											.attr("aria-pressed", entry.id === model.filter ? "true" : "false")
											.class(cx(
												"flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
												entry.id === model.filter ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent",
											))
											.on("click", SearchMessage.ChangedFilter({ filter: entry.id }))
											.children(entry.name, found !== null && h.span.class("opacity-70").children(String(counts[entry.id]))),
									),
									h.span.class("ml-auto text-xs text-muted-foreground").children(loading || AsyncResult.isWaiting(h.queries.search) ? "Buscando…" : "Mais recentes primeiro"),
								),
							h.div.attr("role", "listbox").attr("aria-label", "Resultados").class("min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5").children(
								loading && skeleton(h),
								!loading && !blank && items.length === 0 && empty(h, model.query),
								blank && items.length > 0 && h.div.class(GROUP).children("Abertos há pouco"),
								items.map((item, index) => {
									const id = item.kind === "bot" ? `bot:${item.botId}` : `message:${item.hit.seq}`;
									const active = index === selected;
									const row = h.div
										.attr("role", "option")
										.attr("aria-selected", active ? "true" : "false")
										.attr("tabindex", "-1")
										.class(ROW)
										.onMount(ScrollIntoList({ active }))
										.on("mousedown", SearchMessage.ClickedHit({ index }), { preventDefault: "always" })
										.children(
											Avatar(h, { name: item.kind === "bot" ? item.label : item.hit.name, state: "idle", size: 28 }),
											item.kind === "bot" ? botRow(h, item) : messageRow(h, item.hit, now),
											active && Icon(h, "enter", "mt-1 size-4 shrink-0 text-muted-foreground"),
										);
									return h.div.key(id).class("contents").children(
										!blank && item.kind === "bot" && index === 0 && h.div.class(GROUP).children("Bots"),
										!blank && item.kind === "message" && index === firstMessage &&
											h.div.class(GROUP).children("Mensagens", h.span.class("font-normal").children(`${messageCount} ${messageCount === 1 ? "resultado" : "resultados"}`)),
										row,
									);
								}),
							),
							h.div.class("flex shrink-0 items-center gap-4 border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground").children(
								h.span.class("flex items-center gap-1.5").children(h.kbd.class(KBD).children("↑"), h.kbd.class(KBD).children("↓"), "navegar"),
								h.span.class("flex items-center gap-1.5").children(h.kbd.class(KBD).children("↵"), "abrir e ir até a mensagem"),
							),
						),
					),
				),
		});
	},
});
