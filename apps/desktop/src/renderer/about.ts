import * as Bot from "@mimo/contracts/bot";
import * as Model from "@mimo/contracts/model";
import { Check, ChevronDown } from "lucide";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Combobox, type ComboboxEvents } from "effect/ui/kit/Combobox";
import { Slider } from "effect/ui/kit/Slider";
import * as Api from "./api.ts";
import { Preview } from "./preview.ts";
import { Button, Field, Icon } from "./ui.ts";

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

const POPUP = "group/combobox-content relative max-h-(--available-height) w-72 max-w-(--available-width) min-w-[calc(var(--anchor-width)+--spacing(7))] origin-(--transform-origin) overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95";

const SEARCH = "m-1 mb-0 flex h-8 w-auto min-w-0 items-center rounded-lg border border-input/30 bg-input/30 transition-colors outline-none";

const SEARCH_INPUT = "h-8 w-full min-w-0 flex-1 rounded-none border-0 bg-transparent py-1 pr-3.5 pl-2.5 text-base outline-none placeholder:text-muted-foreground md:text-sm dark:bg-transparent";

const LIST = "no-scrollbar max-h-[min(calc(--spacing(72)---spacing(9)),calc(var(--available-height)---spacing(9)))] scroll-py-1 overflow-y-auto overscroll-contain p-1 data-empty:p-0";

const EMPTY = "hidden w-full justify-center py-2 text-center text-sm text-muted-foreground group-data-empty/combobox-content:flex";

const ITEM = "relative flex w-full cursor-default items-center gap-2 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground not-data-[variant=destructive]:data-highlighted:**:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

const TEXTAREA = "flex field-sizing-content max-h-64 min-h-24 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40";

const keyOf = (model: Pick<Model.Selection, "provider" | "id">): string => `${model.provider}|${model.id}`;

const optionsOf = <E>(catalog: AsyncResult.AsyncResult<Model.Catalog, E>): readonly Model.Option[] =>
	Option.match(AsyncResult.value(catalog), { onNone: () => [], onSome: (value) => value.models });

const failureOf = <E extends { readonly message: string }>(result: AsyncResult.AsyncResult<unknown, E>): string | null =>
	Option.match(AsyncResult.error(result), { onNone: () => null, onSome: (error) => error.message });

const effortsOf = (options: readonly Model.Option[], selection: Model.Selection): readonly Model.Effort[] =>
	options.find((option) => keyOf(option) === keyOf(selection))?.efforts ?? [selection.effort];

const currentKey = (options: readonly Model.Option[], selection: Model.Selection): string | null => {
	if (options.some((option) => keyOf(option) === keyOf(selection))) {
		return keyOf(selection);
	}
	return null;
};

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

class RefreshModels extends Command.Service<RefreshModels>()("mimo/RefreshModels", { invalidates: () => [Api.Models] }) {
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

const AboutModel = Schema.Struct({
	open: Schema.Boolean,
	text: Schema.String,
	held: Schema.NullOr(Schema.Number),
	failure: Schema.NullOr(Schema.String),
});
type AboutModel = typeof AboutModel.Type;

const AboutMessage = UiSchema.TaggedEnum({
	RequestedOpenModels: {},
	RequestedCloseModels: {},
	UpdatedModelSearch: { text: Schema.String },
	PickedModel: { key: Schema.String },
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

const picked = (value: string | readonly string[] | null): AboutMessage | undefined => {
	if (typeof value !== "string") {
		return undefined;
	}
	return AboutMessage.PickedModel({ key: value });
};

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

const emitted = (event: ComboboxEvents): AboutMessage | undefined => {
	switch (event._tag) {
		case "RequestedOpen":
			return AboutMessage.RequestedOpenModels();
		case "RequestedClose":
			return AboutMessage.RequestedCloseModels();
		case "Picked":
			return picked(event.value);
		case "RequestedInputValue":
			return AboutMessage.UpdatedModelSearch({ text: event.inputValue });
		case "Highlighted":
		case "Settled":
			return undefined;
	}
};

const ModelPicker = (h: Html.H<AboutMessage>, model: AboutModel, selection: Model.Selection, options: readonly Model.Option[], loading: boolean) => {
	const chosen = options.find((option) => keyOf(option) === keyOf(selection));
	return Combobox(h, {
		props: {
			open: model.open,
			inputValue: model.text,
			items: options.map((option) => ({ value: keyOf(option), label: option.name, group: Model.PROVIDER_NAMES[option.provider] })),
			value: currentKey(options, selection),
			inputInPopup: true,
			align: "end",
			sideOffset: 6,
		},
		onEmit: emitted,
		view: (combobox) =>
			h.div.class("contents").children(
				combobox.trigger(
					Button(h, { variant: "outline", class: "h-auto! w-full justify-between! py-1.5 font-normal! [&_svg:not([class*='size-'])]:size-4" }).attr("aria-label", "Modelo"),
				).children(
					h.span.class("flex min-w-0 flex-col items-start").children(
						h.span.class("max-w-full truncate").children(chosen?.name ?? selection.id),
						h.span.class("max-w-full truncate text-xs text-muted-foreground").children(Model.PROVIDER_NAMES[selection.provider]),
					),
					Icon(h, ChevronDown, "pointer-events-none size-4 text-muted-foreground"),
				),
				combobox.positioner(h.div.class("isolate z-50 m-0 overflow-visible border-0 bg-transparent p-0")).children(
					combobox.popup(h.div.attr("aria-label", "Modelos").class(POPUP)).children(
						h.div.class(SEARCH).children(
							combobox.input(h.input.attr("placeholder", "Procurar modelo").class(SEARCH_INPUT)),
						),
						combobox.empty(h.div.class(EMPTY)).children(loading ? "Carregando modelos…" : "Nenhum modelo com esse nome."),
						combobox.list(h.div.class(LIST)).children(
							combobox.groups.map((group) => {
								const name = group.key ?? "";
								return combobox.group({ element: h.div.key(name), group: name }).children(
									combobox.groupLabel({ element: h.div.class("px-2 py-1.5 text-xs text-muted-foreground"), group: name }).children(name),
									group.items.map((item) =>
										combobox.item({ element: h.div.class(ITEM), value: item.value }).children(
											item.label,
											combobox.itemIndicator({ element: h.span.class("pointer-events-none absolute right-2 flex size-4 items-center justify-center"), value: item.value })
												?.children(Icon(h, Check, "pointer-events-none")),
										)
									),
								);
							}),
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
	props: Schema.Struct({ botId: Bot.Id }),
	model: AboutModel,
	message: AboutMessage,
	queries: {
		bot: { query: Api.ReadBot, args: ({ props }) => ({ botId: props.botId }) },
		catalog: { query: Api.Models, args: () => ({}) },
	},
}).make({
	init: () => ({ open: false, text: "", held: null, failure: null }),
	update: {
		RequestedOpenModels: ($) => $.evolve({ open: true }).run(RefreshModels.make()),
		RequestedCloseModels: ($) => $.evolve({ open: false }),
		UpdatedModelSearch: ($, { text }) => $.evolve({ text }),
		PickedModel: ($, { key }) => {
			const closed = $.evolve({ open: false, text: "" });
			const option = optionsOf($.queries.catalog).find((candidate) => keyOf(candidate) === key);
			const current = AsyncResult.value($.queries.bot);
			if (option === undefined || Option.isNone(current) || keyOf(current.value.model) === key) {
				return closed;
			}
			return closed
				.evolve({ held: null, failure: null })
				.run(select($.props.botId, { provider: option.provider, id: option.id, effort: option.defaultEffort }));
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
		const selection = bot.value.model;
		const options = optionsOf(h.queries.catalog);
		const failure = model.failure ?? failureOf(h.queries.catalog);
		return h.div.class("contents").children(
			Preview(h, { props: { botId: h.props.botId } }),
			Purpose(h, { props: { botId: h.props.botId } }),
			Field(h, "Modelo").children(ModelPicker(h, model, selection, options, AsyncResult.isInitial(h.queries.catalog))),
			EffortSlider(h, model, selection, effortsOf(options, selection)),
			Field(h, "Criado").children(h.p.class("text-sm").children(created(bot.value.createdAt))),
			failure !== null && h.p.class("mt-5 text-xs text-destructive wrap-anywhere").children(failure),
		);
	},
}).pipe(Component.provide(RefreshModels.layer));
