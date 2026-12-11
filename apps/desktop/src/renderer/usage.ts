import * as Usage from "@mimo/contracts/usage";
import { PROVIDER_NAMES } from "@mimo/contracts/model";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Bot, ChartNoAxesColumn, Gauge, LoaderCircle } from "lucide";
import * as Api from "./api.ts";
import { Avatar } from "./avatar.ts";
import { Mark } from "./marks.ts";
import { type Pane as PaneEntry, Panel } from "./panel.ts";
import { cx, Icon } from "./ui.ts";

const Pane = Schema.Literals(["limits", "bots"]);
type Pane = typeof Pane.Type;

const PANES: readonly PaneEntry<Pane>[] = [
	{ id: "limits", name: "Limites", icon: Gauge },
	{ id: "bots", name: "Bots", icon: Bot },
];

const TITLES: Readonly<Record<Pane, string>> = { limits: "Limites dos planos", bots: "Gasto dos bots" };

const UsageMessage = UiSchema.TaggedEnum({
	RequestedOpenUsageDialog: {},
	RequestedCloseUsageDialog: {},
	RequestedOpenUsageTip: {},
	RequestedCloseUsageTip: {},
	ClickedPaneButton: { pane: Pane },
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WARNING_AT = 80;
const CRITICAL_AT = 95;

const COUNT = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

const until = (iso: string | null, now: number): string | null => {
	if (iso === null) {
		return null;
	}
	const left = Date.parse(iso) - now;
	if (Number.isNaN(left)) {
		return null;
	}
	if (left <= 0) {
		return "Renova agora";
	}
	if (left < HOUR) {
		return `Renova em ${Math.ceil(left / MINUTE)} min`;
	}
	if (left < DAY) {
		return `Renova em ${Math.floor(left / HOUR)} h ${Math.floor((left % HOUR) / MINUTE)} min`;
	}
	return `Renova em ${Math.floor(left / DAY)} d ${Math.floor((left % DAY) / HOUR)} h`;
};

const ago = (at: number | null, now: number): string => {
	if (at === null) {
		return "sem uso";
	}
	const passed = now - at;
	if (passed < MINUTE) {
		return "agora há pouco";
	}
	if (passed < HOUR) {
		return `há ${Math.floor(passed / MINUTE)} min`;
	}
	if (passed < DAY) {
		return `há ${Math.floor(passed / HOUR)} h`;
	}
	return `há ${Math.floor(passed / DAY)} d`;
};

const tone = (percent: number): string => {
	if (percent >= CRITICAL_AT) {
		return "bg-destructive";
	}
	if (percent >= WARNING_AT) {
		return "bg-warning";
	}
	return "bg-primary";
};

const Meter = <M>(h: Html.H<M>, percent: number, color: string) =>
	h.div.attrs({ role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(percent)) }).class("h-1.5 w-full overflow-hidden rounded-full bg-muted").children(
		h.div.class(cx("h-full rounded-full transition-[width]", color)).attr("style", `width: ${Math.min(100, Math.max(0, percent))}%`),
	);

const Loading = <M>(h: Html.H<M>, text: string) =>
	h.p.attrs({ role: "status" }).class("flex items-center gap-2 py-6 text-sm text-muted-foreground").children(Icon(h, LoaderCircle, "size-4"), text);

const Bone = <M>(h: Html.H<M>, size: string, round = "rounded-md") => h.div.class(cx("animate-pulse bg-muted", round, size));

const skeletonCard = <M>(h: Html.H<M>, key: string, windows: number) =>
	h.div.key(key).class("flex flex-col gap-4 rounded-xl border p-4").children(
		h.div.class("flex items-center gap-2.5").children(
			Bone(h, "size-5 shrink-0", "rounded-full"),
			h.div.class("flex flex-1 flex-col gap-1.5").children(Bone(h, "h-3.5 w-16"), Bone(h, "h-3 w-40")),
			Bone(h, "h-5 w-10"),
		),
		Array.from({ length: windows }, (_, index) =>
			h.div.key(`${key}-${index}`).class("flex flex-col gap-1.5").children(
				h.div.class("flex items-center justify-between gap-3").children(Bone(h, "h-3.5 w-24"), Bone(h, "h-3.5 w-8")),
				Bone(h, "h-1.5 w-full", "rounded-full"),
				Bone(h, "h-3 w-28"),
			)),
	);

const LimitsSkeleton = <M>(h: Html.H<M>) =>
	h.div.attrs({ role: "status", "aria-label": "Consultando os planos" }).class("flex flex-col gap-3").children(
		h.p.class("text-sm text-muted-foreground").children("O quanto de cada plano já foi usado, direto do provedor. Os bots gastam do mesmo plano que você."),
		skeletonCard(h, "first", 1),
		skeletonCard(h, "second", 2),
	);

const windowRow = <M>(h: Html.H<M>, window: Usage.Window, now: number) => {
	const reset = until(window.resetsAt, now);
	return h.div.key(window.label).class("flex flex-col gap-1.5").children(
		h.div.class("flex items-baseline justify-between gap-3").children(
			h.span.class("text-sm").children(window.label),
			h.span.class("shrink-0 text-sm font-medium tabular-nums").children(`${Math.round(window.percent)}%`),
		),
		Meter(h, window.percent, tone(window.percent)),
		reset !== null && h.span.class("text-xs text-muted-foreground").children(reset),
	);
};

const limitsCard = <M>(h: Html.H<M>, entry: Usage.Limits, now: number) =>
	h.section.key(entry.account).class("flex flex-col gap-4").children(
		h.header.class("flex items-center gap-3").children(
			h.div.class("grid size-8 shrink-0 place-items-center").children(Mark(h, entry.provider, "size-5")),
			h.div.class("min-w-0 flex-1").children(
				h.p.class("text-sm font-medium").children(PROVIDER_NAMES[entry.provider]),
				h.p.class("truncate text-xs text-muted-foreground").children([entry.label, entry.email].filter((part) => part !== null).join(" · ") || entry.account),
			),
			entry.plan !== null && h.span.class("rounded-full bg-foreground/7 px-2.5 py-0.5 text-xs text-muted-foreground capitalize").children(entry.plan),
		),
		h.div.class("flex flex-col gap-4 pl-11").children(
			entry.windows.map((window) => windowRow(h, window, now)),
			entry.windows.length === 0 &&
				h.p.class("text-xs text-muted-foreground").children(entry.problem ?? "Este plano não informa limites."),
		),
	);

const limitsPane = <M>(h: Html.H<M>, result: AsyncResult.AsyncResult<readonly Usage.Limits[], unknown>, now: number) => {
	const entries = AsyncResult.getOrElse(result, (): readonly Usage.Limits[] => []);
	if (entries.length === 0 && !AsyncResult.isFailure(result)) {
		return LimitsSkeleton(h);
	}
	if (entries.length === 0) {
		return h.p.class("py-6 text-sm text-muted-foreground").children("Nenhuma conta conectada. Conecte uma em Configurações, Contas.");
	}
	return h.div.class("flex flex-col gap-8").children(
		h.p.class("text-sm text-muted-foreground").children("O quanto de cada plano já foi usado, direto do provedor. Os bots gastam do mesmo plano que você."),
		entries.map((entry) => limitsCard(h, entry, now)),
	);
};

const total = (spent: Usage.Spent): number => spent.input + spent.output;

const botRow = <M>(h: Html.H<M>, spent: Usage.Spent, biggest: number, now: number) =>
	h.li.key(spent.botId).class("flex items-center gap-3 py-2.5").children(
		Avatar(h, { name: spent.name, state: "idle", size: 32, look: "sidebar" }),
		h.div.class("min-w-0 flex-1").children(
			h.div.class("flex items-baseline justify-between gap-3").children(
				h.span.class("truncate text-sm font-medium").children(spent.name),
				h.span.attr("title", `Entrada ${COUNT.format(spent.input)}, saída ${COUNT.format(spent.output)}, cache ${COUNT.format(spent.cached)}`).class("shrink-0 text-sm tabular-nums").children(`${COUNT.format(total(spent))} tokens`),
			),
			h.div.class("mt-1.5").children(Meter(h, biggest === 0 ? 0 : (total(spent) / biggest) * 100, "bg-primary")),
			h.p.class("mt-1 text-xs text-muted-foreground").children(`${spent.turns} ${spent.turns === 1 ? "turno" : "turnos"}, ${ago(spent.last, now)}`),
		),
	);

const botsPane = <M>(h: Html.H<M>, result: AsyncResult.AsyncResult<readonly Usage.Spent[], unknown>, now: number) => {
	if (AsyncResult.isInitial(result)) {
		return Loading(h, "Somando o gasto…");
	}
	const rows = AsyncResult.getOrElse(result, (): readonly Usage.Spent[] => []);
	if (rows.length === 0) {
		return h.p.class("py-6 text-sm text-muted-foreground").children("Ainda sem gasto registrado. A contagem começa a partir do próximo turno de cada bot.");
	}
	const biggest = Math.max(...rows.map(total));
	const turns = rows.reduce((sum, row) => sum + row.turns, 0);
	const tokens = rows.reduce((sum, row) => sum + total(row), 0);
	return h.div.children(
		h.p.class("text-sm text-muted-foreground").children(`Últimos ${Usage.DAYS} dias: ${COUNT.format(tokens)} tokens em ${turns} ${turns === 1 ? "turno" : "turnos"}. O cache de contexto não entra na conta.`),
		h.ul.class("mt-2").children(rows.map((row) => botRow(h, row, biggest, now))),
	);
};

const Body = Html.component({
	name: "UsageBody",
	props: Schema.Struct({ pane: Pane }),
	model: Schema.Struct({}),
	message: UiSchema.TaggedEnum({}),
	queries: {
		limits: { query: Api.Limits, args: () => ({}) },
		spent: { query: Api.Spent, args: () => ({}) },
	},
}).make({
	init: () => ({}),
	update: {},
	view: (h) => {
		const now = Date.now();
		if (h.props.pane === "limits") {
			return limitsPane(h, h.queries.limits, now);
		}
		return botsPane(h, h.queries.spent, now);
	},
});

export const UsageDialog = Html.component({
	name: "Usage",
	props: Schema.Struct({}),
	model: Schema.Struct({ open: Schema.Boolean, tip: Schema.Boolean, pane: Pane }),
	message: UsageMessage,
}).make({
	init: () => ({ open: false, tip: false, pane: "limits" }),
	update: {
		RequestedOpenUsageDialog: ($) => $.evolve({ open: true, tip: false }),
		RequestedCloseUsageDialog: ($) => $.evolve({ open: false }),
		RequestedOpenUsageTip: ($) => $.evolve({ tip: true }),
		RequestedCloseUsageTip: ($) => $.evolve({ tip: false }),
		ClickedPaneButton: ($, { pane }) => $.evolve({ pane }),
	},
	view: (h, model) =>
		Panel(h, {
			open: model.open,
			tip: model.tip,
			label: "Uso",
			icon: ChartNoAxesColumn,
			panes: PANES,
			pane: model.pane,
			title: TITLES[model.pane],
			body: Body(h, { props: { pane: model.pane } }),
			on: {
				open: UsageMessage.RequestedOpenUsageDialog(),
				close: UsageMessage.RequestedCloseUsageDialog(),
				openTip: UsageMessage.RequestedOpenUsageTip(),
				closeTip: UsageMessage.RequestedCloseUsageTip(),
				select: (id) => UsageMessage.ClickedPaneButton({ pane: id }),
			},
		}),
});
