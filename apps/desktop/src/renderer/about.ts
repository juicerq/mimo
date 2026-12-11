import * as Bot from "@mimo/contracts/bot";
import * as Model from "@mimo/contracts/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Popover } from "effect/ui/kit/Popover";
import { Slider } from "effect/ui/kit/Slider";
import { Advanced } from "./advanced.ts";
import * as Api from "./api.ts";
import { Mark } from "./marks.ts";
import { Memories } from "./memories.ts";
import { Preview } from "./preview.ts";
import { Button, cx, Field, Icon } from "./ui.ts";

const EFFORT_NAMES: Record<Model.Effort, string> = {
	none: "Nenhum",
	minimal: "Mínimo",
	low: "Baixo",
	medium: "Médio",
	high: "Alto",
	xhigh: "Muito alto",
	max: "Máximo",
};

const THUMB = 21;

const STARS = [
	{ x: 0.3, y: 0.62, size: 1, delay: 0.9 },
	{ x: 0.38, y: 0.24, size: 1.5, delay: 0 },
	{ x: 0.45, y: 0.78, size: 1, delay: 1.7 },
	{ x: 0.52, y: 0.32, size: 2, delay: 0.4 },
	{ x: 0.57, y: 0.7, size: 1, delay: 2.1 },
	{ x: 0.63, y: 0.18, size: 1.5, delay: 1.2 },
	{ x: 0.68, y: 0.55, size: 1, delay: 0.2 },
	{ x: 0.72, y: 0.82, size: 2, delay: 1.5 },
	{ x: 0.77, y: 0.28, size: 1, delay: 0.7 },
	{ x: 0.81, y: 0.66, size: 1.5, delay: 2.3 },
	{ x: 0.85, y: 0.2, size: 1, delay: 0.5 },
	{ x: 0.89, y: 0.75, size: 2, delay: 1.9 },
	{ x: 0.93, y: 0.42, size: 1, delay: 1.1 },
	{ x: 0.97, y: 0.6, size: 1.5, delay: 0.3 },
];

const PICKER = "relative flex h-86 w-90 max-w-(--available-width) flex-row overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95";
const RAIL = "flex w-11 shrink-0 flex-col gap-1 overflow-y-auto bg-muted/30 p-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
const BADGE = "absolute z-10 grid h-[11px] min-w-[11px] place-items-center rounded-full bg-muted px-[3px] text-[7px] leading-none font-semibold tracking-tight text-foreground/70 ring-1 ring-popover";
const RAIL_BADGE = "right-0 bottom-0";
const ROW_BADGE = "-right-[11px] -bottom-[5px]";
const RAIL_BUTTON = "relative isolate flex aspect-square w-full cursor-pointer items-center justify-center rounded-md outline-none transition-colors hover:bg-foreground/10 focus-visible:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:bg-background";
const PANE = "flex min-h-0 min-w-0 flex-1 flex-col border-l border-border/70 bg-muted/40";
const SEARCH = "m-1.5 mb-0 flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-input/30 bg-input/30 px-2 text-muted-foreground transition-colors focus-within:border-ring/60";
const SEARCH_INPUT = "h-8 w-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground";
const LIST = "min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain p-1.5";
const ROW = "group/row flex items-center rounded-md hover:bg-accent has-[:focus-visible]:bg-accent";
const ROW_PICK = "flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-1.5 pr-1 pl-2 text-left text-sm outline-none";
const STAR = "mr-1 grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50";
const HEADING = "truncate px-2 pt-1 pb-1.5 text-xs font-medium text-muted-foreground";
const EMPTY = "px-2 py-6 text-center text-sm text-muted-foreground";
const SEARCH_ID = "model-search";

const TEXTAREA = "flex field-sizing-content max-h-64 min-h-24 w-full rounded-lg bg-muted px-3 py-2.5 text-sm transition-shadow outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-2 aria-invalid:ring-destructive/40";

const keyOf = (model: Pick<Model.Selection, "account" | "id">): string => `${model.account}|${model.id}`;

const optionsOf = <E>(catalog: AsyncResult.AsyncResult<Model.Catalog, E>): readonly Model.Option[] =>
	Option.match(AsyncResult.value(catalog), { onNone: () => [], onSome: (value) => value.models });

const failureOf = <E extends { readonly message: string }>(result: AsyncResult.AsyncResult<unknown, E>): string | null =>
	Option.match(AsyncResult.error(result), { onNone: () => null, onSome: (error) => error.message });

const effortsOf = (options: readonly Model.Option[], selection: Model.Selection): readonly Model.Effort[] =>
	options.find((option) => keyOf(option) === keyOf(selection))?.efforts ?? [selection.effort];

const sparkOf = (count: number, shown: number): number => {
	if (count < 2) {
		return 0;
	}
	const steps = count - 1;
	const half = Math.ceil(steps / 2);
	return Math.max(shown - half + 1, 0) / (steps - half + 1);
};

const tick = (step: number, steps: number): string => {
	const ratio = step / steps;
	return `calc(${ratio * 100}% + ${THUMB / 2 - ratio * THUMB}px)`;
};

const created = (iso: string): string => {
	const parsed = DateTime.make(iso);
	if (Option.isNone(parsed)) {
		return iso;
	}
	return DateTime.formatLocal(parsed.value, { locale: "pt-BR", day: "2-digit", month: "long", year: "numeric" });
};

const stepOf = (value: number | readonly number[]): number | undefined => {
	if (typeof value === "number") {
		return value;
	}
	return undefined;
};

const FAVORITES = "favorites";

class RefreshModels extends Command.Service<RefreshModels>()("mimo/RefreshModels", { invalidates: () => [Api.Models, Api.Accounts] }) {
	static readonly layer = this.toLayer(() => Effect.void);
}

const PurposeMessage = UiSchema.TaggedEnum({
	UpdatedPurpose: { text: Schema.String },
	BlurredPurpose: {},
	SucceededSetPurpose: {},
	FailedSetPurpose: { reason: Schema.String },
});

const Purpose = Html.component({
	name: "Purpose",
	props: Schema.Struct({ botId: Bot.Id }),
	model: Schema.Struct({ draft: Schema.NullOr(Schema.String), error: Schema.NullOr(Schema.String) }),
	message: PurposeMessage,
	queries: { bot: { query: Api.ReadBot, args: ({ props }) => ({ botId: props.botId }) } },
}).make({
	init: () => ({ draft: null, error: null }),
	update: {
		UpdatedPurpose: ($, { text }) => $.evolve({ draft: text }),
		BlurredPurpose: ($) => {
			const draft = $.model.draft;
			if (draft === null) {
				return $.model;
			}
			const purpose = Option.match(AsyncResult.value($.queries.bot), { onNone: () => "", onSome: (bot) => bot.purpose ?? "" });
			const next = draft.trim();
			if (next === purpose) {
				return $.evolve({ draft: null });
			}
			return $.run(
				Api.SetPurpose.make({ botId: $.props.botId, purpose: next }).pipe(
					Command.match({
						onSuccess: () => PurposeMessage.SucceededSetPurpose(),
						onFailure: (error) => PurposeMessage.FailedSetPurpose({ reason: error.message }),
					}),
				),
			);
		},
		SucceededSetPurpose: ($) => $.evolve({ draft: null, error: null }),
		FailedSetPurpose: ($, { reason }) => $.evolve({ error: reason }),
	},
	view: (h, model) => {
		const purpose = Option.match(AsyncResult.value(h.queries.bot), { onNone: () => "", onSome: (bot) => bot.purpose ?? "" });
		return Field(h, "Propósito").children(
			h.textarea
				.attr("aria-label", "Propósito")
				.attr("maxlength", "4000")
				.attr("spellcheck", "false")
				.attr("placeholder", "Para que ele serve. Ele escreve e ajusta com o uso.")
				.class(TEXTAREA)
				.value(model.draft ?? purpose)
				.on("input", ({ value }) => PurposeMessage.UpdatedPurpose({ text: value }))
				.on("blur", PurposeMessage.BlurredPurpose()),
			model.error !== null && h.p.class("mt-1.5 text-xs text-destructive wrap-anywhere").children(model.error),
		);
	},
});

const AdvancedFooter = (h: Html.H<AboutMessage>) =>
	h.button
		.attr("type", "button")
		.class("group/entry flex w-full shrink-0 cursor-pointer items-center gap-2 border-t bg-sidebar px-5 py-3 text-left text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:bg-muted/50 focus-visible:text-foreground")
		.on("click", AboutMessage.ClickedAdvanced())
		.children(
			Icon(h, "adjust", "size-4 shrink-0"),
			h.span.class("min-w-0 flex-1 truncate").children("Configurações avançadas"),
			Icon(h, "chevron-right", "size-4 shrink-0 transition-transform group-hover/entry:translate-x-0.5 motion-reduce:transition-none"),
		);

const AboutEvents = UiSchema.TaggedEnum({ ChangedFavorites: { favorites: Schema.Array(Schema.String) } });

const AboutModel = Schema.Struct({
	page: Schema.Literals(["main", "advanced", "memory"]),
	open: Schema.Boolean,
	text: Schema.String,
	rail: Schema.NullOr(Schema.String),
	held: Schema.NullOr(Schema.Number),
	failure: Schema.NullOr(Schema.String),
});
type AboutModel = typeof AboutModel.Type;

const AboutMessage = UiSchema.TaggedEnum({
	ClickedAdvanced: {},
	ClickedMemory: {},
	BackToAbout: {},
	RequestedOpenModels: {},
	RequestedCloseModels: {},
	UpdatedModelSearch: { text: Schema.String },
	ClickedRail: { rail: Schema.String },
	PickedModel: { key: Schema.String },
	ToggledFavorite: { key: Schema.String },
	MovedEffort: { step: Schema.Number },
	CommittedEffort: { step: Schema.Number },
	SucceededSelectModel: {},
	FailedSelectModel: { reason: Schema.String },
});
type AboutMessage = typeof AboutMessage.Type;

const select = (botId: Bot.Id, model: Model.Selection) =>
	Api.SelectModel.make({ botId, model }).pipe(
		Command.match({
			onSuccess: () => AboutMessage.SucceededSelectModel(),
			onFailure: (error) => AboutMessage.FailedSelectModel({ reason: error.message }),
		}),
	);

const moved = (value: number | readonly number[]): AboutMessage | undefined => {
	const step = stepOf(value);
	if (step === undefined) {
		return undefined;
	}
	return AboutMessage.MovedEffort({ step });
};

const committed = (value: number | readonly number[]): AboutMessage | undefined => {
	const step = stepOf(value);
	if (step === undefined) {
		return undefined;
	}
	return AboutMessage.CommittedEffort({ step });
};

const connectedOf = (accounts: readonly Model.Account[]): readonly Model.Account[] =>
	accounts.filter((account) => account.status === "connected");

const accountName = (account: Pick<Model.Account, "provider" | "email" | "label">): string => {
	const name = Model.nameOf(account);
	if (name === null) {
		return Model.PROVIDER_NAMES[account.provider];
	}
	return `${Model.PROVIDER_NAMES[account.provider]} · ${name}`;
};

const matches = (option: Model.Option, text: string): boolean => option.name.toLowerCase().includes(text.trim().toLowerCase());

const emptyText = (state: { readonly loading: boolean; readonly searching: boolean; readonly favorites: boolean; readonly hasFavorites: boolean }): string => {
	if (state.loading) {
		return "Carregando modelos…";
	}
	if (state.searching) {
		return "Nenhum modelo com esse nome.";
	}
	if (state.favorites && !state.hasFavorites) {
		return "Toque na estrela de um modelo para fixá-lo aqui.";
	}
	return "Nenhum modelo nesta conta.";
};

const railButton = (h: Html.H<AboutMessage>, options: {
	readonly rail: string;
	readonly label: string;
	readonly pressed: boolean;
	readonly provider?: Model.Provider | undefined;
	readonly badge?: string | undefined;
}) =>
	h.button
		.key(options.rail)
		.attrs({ type: "button", "aria-label": options.label, title: options.label, "aria-pressed": options.pressed ? "true" : "false" })
		.class(RAIL_BUTTON)
		.on("click", AboutMessage.ClickedRail({ rail: options.rail }))
		.children(
			options.provider === undefined ? Icon(h, "star", "size-5") : Mark(h, options.provider, "size-4"),
			options.badge !== undefined && h.span.class(cx(BADGE, RAIL_BADGE)).children(options.badge),
			options.pressed && h.span.class("pointer-events-none absolute top-1/2 -right-1 h-5 w-0.75 -translate-y-1/2 rounded-full bg-primary").attr("aria-hidden", "true"),
		);

const headingOf = (searching: boolean, rail: string, accounts: readonly Model.Account[]): string | null => {
	if (searching) {
		return null;
	}
	if (rail === FAVORITES) {
		return "Favoritos";
	}
	const account = accounts.find((entry) => entry.id === rail);
	if (account === undefined) {
		return null;
	}
	return accountName(account);
};

const modelRow = (h: Html.H<AboutMessage>, option: Model.Option, selected: boolean, favorite: boolean, owner: Model.Account | null) => {
	const provider = Model.PROVIDER_NAMES[option.provider];
	const name = owner === null ? null : Model.nameOf(owner);
	return h.div.key(keyOf(option)).class(ROW).children(
		h.button
			.attrs({ type: "button", "aria-label": name === null ? `${option.name}, ${provider}` : `${option.name}, ${provider}, ${name}` })
			.attr("title", name ?? "")
			.class(ROW_PICK)
			.on("click", AboutMessage.PickedModel({ key: keyOf(option) }))
			.children(
				h.span.class("relative isolate mr-[12px] size-4 shrink-0").children(
					Mark(h, option.provider, "size-4"),
					owner !== null && h.span.class(cx(BADGE, ROW_BADGE)).children(Model.badgeOf(owner)),
				),
				h.span.class("min-w-0 flex-1 truncate leading-snug").children(option.name),
				selected && Icon(h, "check", "size-4 shrink-0"),
			),
		h.button
			.attrs({ type: "button", "aria-label": favorite ? `Tirar ${option.name} dos favoritos` : `Favoritar ${option.name}`, "aria-pressed": favorite ? "true" : "false" })
			.class(STAR)
			.on("click", AboutMessage.ToggledFavorite({ key: keyOf(option) }))
			.children(Icon(h, "star", cx("size-4", favorite ? "text-warning" : "opacity-0 group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100"))),
	);
};

const ModelPicker = (
	h: Html.H<AboutMessage>,
	model: AboutModel,
	selection: Model.Selection,
	options: readonly Model.Option[],
	accounts: readonly Model.Account[],
	favorites: readonly string[],
	loading: boolean,
) => {
	const chosen = options.find((option) => keyOf(option) === keyOf(selection));
	const owner = accounts.find((account) => account.id === selection.account);
	const rails = connectedOf(accounts);
	const hasFavorites = options.some((option) => favorites.includes(keyOf(option)));
	const rail = model.rail ?? (rails.some((account) => account.id === selection.account) ? selection.account : rails[0]?.id ?? FAVORITES);
	const searching = model.text.trim() !== "";
	const mixed = searching || rail === FAVORITES;
	const heading = headingOf(searching, rail, accounts);
	const shown = options.filter((option) => {
		if (searching) {
			return matches(option, model.text);
		}
		if (rail === FAVORITES) {
			return favorites.includes(keyOf(option));
		}
		return option.account === rail;
	});
	return Popover(h, {
		props: { open: model.open, side: "bottom", align: "end", sideOffset: 6 },
		onEmit: {
			RequestedOpen: () => AboutMessage.RequestedOpenModels(),
			RequestedClose: () => AboutMessage.RequestedCloseModels(),
			Settled: () => {},
		},
		view: (popover) =>
			h.div.class("contents").children(
				popover.trigger({
					element: Button(h, { variant: "secondary", class: "h-auto! w-full justify-between! px-3! py-2 font-normal! [&_svg:not([class*='size-'])]:size-5" }).attr("aria-label", "Modelo"),
				}).children(
					h.span.class("flex min-w-0 items-center gap-2").children(
						Mark(h, selection.provider, "size-4 shrink-0"),
						h.span.class("flex min-w-0 flex-col items-start").children(
							h.span.class("max-w-full truncate").children(chosen?.name ?? selection.id),
							h.span.class("max-w-full truncate text-xs text-muted-foreground").children(owner === undefined ? Model.PROVIDER_NAMES[selection.provider] : accountName(owner)),
						),
					),
					Icon(h, "chevron-down", "pointer-events-none size-5 text-muted-foreground"),
				),
				popover.portal(h.div)?.children(
					popover.positioner(h.div.class("isolate z-50 m-0 overflow-visible border-0 bg-transparent p-0")).children(
						popover.popup(h.div.attr("aria-label", "Modelos").class(PICKER)).children(
							h.div.attr("role", "toolbar").attr("aria-orientation", "vertical").attr("aria-label", "Contas").class(RAIL).children(
								railButton(h, {
									rail: FAVORITES,
									label: "Favoritos",
									pressed: !searching && rail === FAVORITES,
								}),
								h.div.class("my-0.5 border-b border-border/70").attr("aria-hidden", "true"),
								rails.map((account) => {
									const same = rails.filter((entry) => entry.provider === account.provider);
									return railButton(h, {
										rail: account.id,
										label: accountName(account),
										pressed: !searching && rail === account.id,
										provider: account.provider,
										badge: same.length > 1 ? Model.badgeOf(account) : undefined,
									});
								}),
							),
							h.div.class(PANE).children(
								h.label.class(SEARCH).children(
									Icon(h, "search", "size-4 shrink-0"),
									popover.initialFocus(h.input)
										.attrs({ id: SEARCH_ID, type: "search", placeholder: "Procurar modelo", "aria-label": "Procurar modelo", autocomplete: "off", spellcheck: "false" })
										.class(SEARCH_INPUT)
										.value(model.text)
										.on("input", ({ value }) => AboutMessage.UpdatedModelSearch({ text: value })),
								),
								h.div.attr("role", "list").class(LIST).children(
									heading !== null && h.p.key("heading").attr("title", heading).class(HEADING).children(heading),
									shown.map((option) =>
											modelRow(
												h,
												option,
												keyOf(option) === keyOf(selection),
												favorites.includes(keyOf(option)),
												mixed ? accounts.find((account) => account.id === option.account) ?? null : null,
											)
										),
									shown.length === 0 && h.p.class(EMPTY).children(emptyText({ loading, searching, favorites: rail === FAVORITES, hasFavorites })),
								),
							),
						),
					),
				),
			),
	});
};

const Stars = <M>(h: Html.H<M>, spark: number) =>
	h.span.class("pointer-events-none absolute inset-0 overflow-hidden rounded-full transition-opacity duration-500").style({ opacity: String(spark) }).children(
		STARS.map((star) =>
			h.span.key(String(star.x)).class("absolute animate-twinkle rounded-full bg-foreground").style({
				left: `${star.x * 100}%`,
				top: `${star.y * 100}%`,
				width: `${star.size}px`,
				height: `${star.size}px`,
				animationDelay: `${star.delay}s`,
			})
		),
	);

const EffortSlider = (h: Html.H<AboutMessage>, model: AboutModel, selection: Model.Selection, efforts: readonly Model.Effort[]) => {
	const index = Math.max(efforts.indexOf(selection.effort), 0);
	const shown = model.held ?? index;
	const name = EFFORT_NAMES[efforts.at(shown) ?? selection.effort];
	const steps = Math.max(efforts.length - 1, 1);
	const size = `${THUMB}px`;
	return Slider(h, {
		props: { value: shown, min: 0, max: steps, step: 1, largeStep: 1, disabled: efforts.length < 2 },
		onEmit: { Moved: ({ value }) => moved(value), Committed: ({ value }) => committed(value) },
		view: (slider) =>
			slider.root(h.div.class("mt-5")).children(
				h.div.class("flex items-baseline justify-between").children(
					h.span.class("text-xs font-medium text-muted-foreground").children("Esforço"),
					h.span.class("text-xs font-medium").children(name),
				),
				slider.control(h.div.class("mt-2 flex w-full touch-none items-center select-none data-disabled:opacity-50").style({ height: size })).children(
					slider.track(h.div.class("relative w-full rounded-full bg-muted").style({ height: size })).children(
						slider.indicator(h.div.class("absolute inset-y-0 left-0 rounded-full bg-muted-foreground/30").style({ width: tick(shown, steps) })),
						efforts.map((effort, step) =>
							h.span.key(effort).class("absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/30").style({ left: tick(step, steps) })
						),
						Stars(h, sparkOf(efforts.length, shown)),
						slider.thumb({
							element: h.div
								.class("absolute top-0 -translate-x-1/2 rounded-full bg-foreground shadow-sm outline-offset-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring")
								.style({ left: tick(shown, steps), width: size, height: size }),
							input: h.input.attr("aria-label", "Esforço").attr("aria-valuetext", name),
						}),
					),
				),
			),
	});
};

export const About = Html.component({
	name: "About",
	props: Schema.Struct({ botId: Bot.Id, favorites: Schema.Array(Schema.String) }),
	model: AboutModel,
	message: AboutMessage,
	events: AboutEvents,
	queries: {
		bot: { query: Api.ReadBot, args: ({ props }) => ({ botId: props.botId }) },
		catalog: { query: Api.Models, args: () => ({}) },
		accounts: { query: Api.Accounts, args: () => ({}) },
	},
}).make({
	init: () => ({ page: "main", open: false, text: "", rail: null, held: null, failure: null }),
	update: {
		ClickedMemory: ($) => $.evolve({ page: "memory", open: false, text: "" }),
		ClickedAdvanced: ($) => $.evolve({ page: "advanced", open: false, text: "" }),
		BackToAbout: ($) => $.evolve({ page: "main" }),
		RequestedOpenModels: ($) => $.evolve({ open: true, rail: null, text: "" }).run(RefreshModels.make()),
		RequestedCloseModels: ($) => $.evolve({ open: false, text: "" }),
		UpdatedModelSearch: ($, { text }) => $.evolve({ text }),
		ClickedRail: ($, { rail }) => $.evolve({ rail, text: "" }),
		ToggledFavorite: ($, { key }) => {
			const favorites = $.props.favorites.includes(key) ? $.props.favorites.filter((entry) => entry !== key) : [...$.props.favorites, key];
			return $.emit(AboutEvents.ChangedFavorites({ favorites }));
		},
		PickedModel: ($, { key }) => {
			const closed = $.evolve({ open: false, text: "" });
			const option = optionsOf($.queries.catalog).find((candidate) => keyOf(candidate) === key);
			const current = AsyncResult.value($.queries.bot);
			if (option === undefined || Option.isNone(current) || keyOf(current.value.model) === key) {
				return closed;
			}
			return closed
				.evolve({ held: null, failure: null })
				.run(select($.props.botId, { provider: option.provider, account: option.account, id: option.id, effort: option.defaultEffort }));
		},
		MovedEffort: ($, { step }) => $.evolve({ held: step }),
		CommittedEffort: ($, { step }) => {
			const current = AsyncResult.value($.queries.bot);
			if (Option.isNone(current)) {
				return $.evolve({ held: null });
			}
			const selection = current.value.model;
			const effort = effortsOf(optionsOf($.queries.catalog), selection).at(step);
			if (effort === undefined || effort === selection.effort) {
				return $.evolve({ held: null });
			}
			return $.evolve({ failure: null }).run(select($.props.botId, { ...selection, effort }));
		},
		SucceededSelectModel: ($) => $.evolve({ held: null }),
		FailedSelectModel: ($, { reason }) => $.evolve({ held: null, failure: reason }),
	},
	view: (h, model) => {
		const bot = AsyncResult.value(h.queries.bot);
		if (Option.isNone(bot)) {
			return h.div.class("contents");
		}
		if (model.page === "memory") {
			return Memories(h, { props: { botId: h.props.botId, name: bot.value.name }, onEmit: { Closed: () => AboutMessage.BackToAbout() } });
		}
		if (model.page === "advanced") {
			return Advanced(h, { props: { botId: h.props.botId }, onEmit: { Closed: () => AboutMessage.BackToAbout() } });
		}
		const selection = bot.value.model;
		const options = optionsOf(h.queries.catalog);
		const failure = model.failure ?? failureOf(h.queries.catalog);
		return h.div.class("flex min-h-0 flex-1 flex-col").children(
			h.div.class("min-h-0 flex-1 overflow-y-auto p-5").children(
				Preview(h, { props: { botId: h.props.botId } }),
				Purpose(h, { props: { botId: h.props.botId } }),
				Button(h, { variant: "outline", class: "mt-3 w-full justify-between" })
					.on("click", AboutMessage.ClickedMemory())
					.children("Memória", Icon(h, "chevron-right", "size-4 text-muted-foreground")),
				Field(h, "Modelo").children(ModelPicker(h, model, selection, options, AsyncResult.getOrElse(h.queries.accounts, () => []), h.props.favorites, AsyncResult.isInitial(h.queries.catalog))),
				EffortSlider(h, model, selection, effortsOf(options, selection)),
				Field(h, "Criado").children(h.p.class("text-sm").children(created(bot.value.createdAt))),
				failure !== null && h.p.class("mt-5 text-xs text-destructive wrap-anywhere").children(failure),
			),
			AdvancedFooter(h),
		);
	},
}).pipe(Component.provide(RefreshModels.layer));
