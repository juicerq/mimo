import * as Bot from "@mimo/contracts/bot";
import * as Conversation from "@mimo/contracts/conversation";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import type * as View from "effect/ui/View";
import * as Html from "effect/ui/html/Html";
import type { IconNode } from "lucide";
import { ChevronRight, CircleX, Clock, LoaderCircle, MessageSquare, RotateCcw, Send, Square, TriangleAlert, Wrench } from "lucide";
import * as Api from "./api.ts";
import { Avatar } from "./avatar.ts";
import { Approval, Bubble, Connect, Fields, Handoff, Inquiry } from "./cards.ts";
import * as Feed from "./feed.ts";
import { Detail } from "@mimo/contracts/preferences";
import { Media } from "./media.ts";
import { Painted } from "./paint.ts";
import { Prose } from "./prose.ts";
import { turnLabel, Working } from "./status.ts";
import * as Tools from "./tools.ts";
import { cx, Icon } from "./ui.ts";
import { chatOf, Watch } from "./watch.ts";

const CONNECT_GMAIL = "connect_gmail";
const ASK_USER = "ask_user";
const BROWSE = "browse";
const EARLIER_MARGIN = "1200px 0px 0px";
const SCROLL = "flex min-h-0 flex-1 flex-col-reverse overflow-y-auto scrollbar-gutter-both";
const DOCK =
	"sticky bottom-0 order-first shrink-0 bg-background before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-10 before:bg-linear-to-t before:from-background";
const LABEL = "shrink-0";
const GIST = "truncate before:mr-1.5 before:content-['·']";
const TOOL_KEYS = "grid-cols-[8rem_minmax(0,1fr)]";
const FACE = 28;
const LANE = "pl-9";
const TONES = {
	warn: { line: null, icon: "text-warning" },
	err: { line: "text-destructive", icon: null },
};

const TranscriptMessage = UiSchema.TaggedEnum({
	ReachedEarlier: {},
	SoughtFound: {},
	LoadedEarlier: { page: Conversation.Page },
	FailedEarlier: {},
	RetriedEarlier: {},
	ClickedPeer: { peer: Schema.String },
	Painted: {},
});
const TranscriptEvents = UiSchema.TaggedEnum({ OpenedPeer: { peer: Schema.String }, Painted: {} });

type Message = typeof TranscriptMessage.Type;
type Tags = Html.H<Message>;
type Tone = keyof typeof TONES;
type Kind<K extends Feed.Row["kind"]> = Extract<Feed.Row, { readonly kind: K }>;

const WatchEarlier = Mount.makeStream("WatchEarlier", {}, (node: HTMLElement) =>
	Stream.callback<boolean>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const observer = new IntersectionObserver(
					([entry]) => {
						if (entry?.isIntersecting) {
							Queue.offerUnsafe(queue, true);
						}
					},
					{ root: node.closest("[data-scroller]"), rootMargin: EARLIER_MARGIN },
				);
				observer.observe(node);
				return observer;
			}),
			(observer) => Effect.sync(() => observer.disconnect()),
		),
	),
);

const Seek = Mount.make("Seek", {}, () => Effect.void);

export const Found = Schema.Struct({ seq: Schema.Number, nonce: Schema.Number });
export type Found = typeof Found.Type;

const REVEAL_MS = 2400;
const SURROUND_ROWS = 4;

const Reveal = Mount.make("Reveal", {}, (node: HTMLElement) =>
	Effect.sync(() => {
		node.scrollIntoView({ block: "center" });
		node.animate(
			[
				{ backgroundColor: "color-mix(in oklab, var(--warning) 30%, transparent)", borderRadius: "0.75rem" },
				{ backgroundColor: "transparent", borderRadius: "0.75rem" },
			],
			{ duration: REVEAL_MS, easing: "ease-out" },
		);
	}).pipe(Effect.as(Component.noop)),
);

const decodeForm = Schema.decodeUnknownOption(Conversation.Form);

const decodeHandoff = Schema.decodeUnknownOption(Schema.Struct({ action: Schema.Literal("handoff"), reason: Schema.NonEmptyString }));

const handoffReason = (row: Feed.Row): string | null => {
	if (row.kind !== "tool" || row.name !== BROWSE) {
		return null;
	}
	return Option.match(decodeHandoff(row.input), { onNone: () => null, onSome: ({ reason }) => reason });
};

const verbose = (row: Feed.Row): boolean => row.kind === "tool" && row.name !== CONNECT_GMAIL && handoffReason(row) === null;

interface LineOptions<R> {
	readonly tone: Tone | null;
	readonly icon: IconNode;
	readonly head: readonly View.Input<Message, R>[];
	readonly peer: string | null;
	readonly body: View.Input<Message, R>;
}

const eventLine = <R>(h: Tags, options: LineOptions<R>) => {
	const colors = options.tone === null ? null : TONES[options.tone];
	const inside = h.div.class("inline-flex max-w-full items-start gap-1.5 *:min-w-0").children(Icon(h, options.icon, cx("h-lh w-3.5 shrink-0", colors?.icon)), ...options.head);
	return h.div
		.attr("data-event", "")
		.class(
			"mx-auto mt-4 max-w-4/5 text-center text-xs text-muted-foreground [[data-event]+&]:mt-1 [&_code]:text-foreground [&_strong]:font-medium [&_strong]:text-foreground",
			colors?.line,
		)
		.children(
			options.peer === null
				? inside
				: h.button
					.attr("type", "button")
					.class("max-w-full cursor-pointer rounded hover:text-foreground focus-visible:outline-2")
					.on("click", TranscriptMessage.ClickedPeer({ peer: options.peer }))
					.children(inside),
			options.body,
		);
};

const eventBody = <R>(h: Tags, ...children: readonly View.Input<Message, R>[]) => h.div.class("mx-auto mt-2 max-w-xl text-left wrap-anywhere").children(...children);

const toolIcon = (row: Kind<"tool">, busy: boolean): IconNode => {
	if (row.result?.failed === true) {
		return CircleX;
	}
	if (row.result === null && busy) {
		return LoaderCircle;
	}
	return Wrench;
};

const toolOutput = (h: Tags, text: string, failed: boolean) => {
	if (text.trim() === "") {
		return null;
	}
	const parsed = Tools.outputFields(text);
	if (parsed !== null) {
		return Fields(h, parsed, { keys: TOOL_KEYS });
	}
	return h.pre
		.class(
			"max-h-60 overflow-auto rounded-lg bg-muted/50 px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap",
			failed ? "text-destructive" : "text-foreground",
		)
		.children(Tools.truncate(text));
};

const toolView = (h: Tags, row: Kind<"tool">, busy: boolean) => {
	const label = Tools.label(row.name);
	const failed = row.result?.failed === true;
	const running = row.result === null && busy;
	return h.details
		.attr("data-event", "")
		.class("group/tool mt-3 text-xs text-muted-foreground [[data-event]+&]:mt-1", LANE)
		.children(
			h.summary
				.class(
					cx(
						"flex w-fit max-w-full cursor-pointer list-none items-center gap-1.5 rounded-md py-0.5 select-none hover:text-foreground focus-visible:outline-2 [&::-webkit-details-marker]:hidden",
						failed && "text-destructive hover:text-destructive",
					),
				)
				.children(
					Icon(h, toolIcon(row, busy), cx("h-lh w-3.5 shrink-0", running && "animate-spin")),
					label === null ? h.code.class(LABEL).children(row.name) : h.span.class(LABEL).children(label),
					h.span.class(GIST).children(failed ? "não deu certo" : Tools.gist(row.name, row.input)),
					Icon(h, ChevronRight, "size-3.5 shrink-0 opacity-50 transition-transform group-open/tool:rotate-90"),
				),
			h.div.class("mt-1.5 ml-5 flex max-w-xl flex-col gap-2 wrap-anywhere").children(
				Fields(h, Tools.fields(row.input), { keys: TOOL_KEYS }),
				toolOutput(h, row.result?.text ?? "", failed),
			),
		);
};

const spacing = (joined: boolean): string => (joined ? "mt-1.5" : "mt-5");

const youView = (h: Tags, row: Kind<"you">, botId: Bot.Id, joined: boolean) => {
	if (row.images.length === 0 && row.from === null) {
		return Bubble(h, "you", { joined }).children(row.text);
	}
	return h.div.class("flex flex-col items-end gap-1.5", spacing(joined)).children(
		row.from !== null && h.span.class("text-xs text-muted-foreground").children("Agente externo: ", h.strong.class("font-medium text-foreground").children(row.from)),
		Media(h, botId, row.images, "you"),
		row.text !== "" && Bubble(h, "you", { flush: true }).children(row.text),
	);
};

const lane = <R>(h: Tags, options: { readonly name: string; readonly face: boolean }, content: View.Input<Message, R>) =>
	h.div.class("flex items-end gap-2").children(
		options.face ? Avatar(h, { name: options.name, state: "idle", size: FACE }) : h.span.class("w-7 shrink-0"),
		h.div.class("min-w-0 flex-1").children(content),
	);

const replyView = (h: Tags, row: Kind<"reply">, botId: Bot.Id, place: Place, name: string) => {
	const bubble = row.text !== "" && Bubble(h, "bot", { flush: row.media.length > 0, joined: place.joined }).class("markdown").children(Prose(h, row.text));
	if (row.media.length === 0) {
		return lane(h, { name, face: place.face }, bubble);
	}
	return lane(
		h,
		{ name, face: place.face },
		h.div.class("flex flex-col items-start gap-1.5", spacing(place.joined)).children(bubble, Media(h, botId, row.media, "bot")),
	);
};

const summaryView = (h: Tags, row: Kind<"summary">) =>
	h.details.class("mt-2 text-xs").children(
		h.summary
			.class(
				"flex cursor-pointer list-none items-center gap-3 text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border hover:text-foreground",
			)
			.children("Resumo do que veio antes"),
		h.p.class("mt-2 whitespace-pre-wrap text-muted-foreground").children(row.text),
	);

const routineView = (h: Tags, row: Kind<"routine">, level: Detail) =>
	eventLine(h, {
		tone: null,
		icon: Clock,
		head: [h.span.children("Rotina ", h.strong.children(row.name))],
		peer: null,
		body: level === "full" && eventBody(h, h.p.class("whitespace-pre-wrap text-foreground").children(Tools.truncate(row.prompt))),
	});

const askedView = (h: Tags, row: Kind<"asked">) =>
	eventLine(h, {
		tone: null,
		icon: Send,
		head: [h.span.class(LABEL).children("Perguntou para ", h.strong.children(row.peer)), h.span.class(GIST).children(Tools.oneLine(row.prompt))],
		peer: row.peer,
		body: null,
	});

const answeredView = (h: Tags, row: Kind<"answered">) =>
	eventLine(h, {
		tone: row.failed ? "err" : null,
		icon: row.failed ? CircleX : MessageSquare,
		head: [
			h.span.class(LABEL).children(h.strong.children(row.peer), row.failed ? " não conseguiu" : " respondeu"),
			h.span.class(GIST).children(Tools.oneLine(row.text)),
		],
		peer: row.peer,
		body: null,
	});

const happeningView = (h: Tags, row: Kind<"routine" | "resumed" | "asked" | "answered" | "warning" | "error" | "stopped">, level: Detail) => {
	switch (row.kind) {
		case "routine":
			return routineView(h, row, level);
		case "resumed":
			return eventLine(h, { tone: null, icon: RotateCcw, head: [h.span.children("Retomou o trabalho depois que o mimo abriu de novo")], peer: null, body: null });
		case "asked":
			return askedView(h, row);
		case "answered":
			return answeredView(h, row);
		case "warning":
			return eventLine(h, { tone: "warn", icon: TriangleAlert, head: [h.span.children(row.text)], peer: null, body: null });
		case "error":
			return eventLine(h, { tone: "err", icon: CircleX, head: [h.span.children(row.text)], peer: null, body: null });
		case "stopped":
			return eventLine(h, { tone: null, icon: Square, head: [h.span.children("Você parou")], peer: null, body: null });
	}
};

const plainRow = (h: Tags, row: Feed.Row, index: number, level: Detail, botId: Bot.Id, joined: boolean, face: boolean, name: string, busy: boolean, found: number | null) => {
	switch (row.kind) {
		case "you":
			if (found !== null) {
				return youView(h, row, botId, joined).key(`${index}:found:${found}`).onMount(Reveal());
			}
			return youView(h, row, botId, joined).key(String(index));
		case "reply":
			if (found !== null) {
				return replyView(h, row, botId, { joined, face }, name).key(`${index}:found:${found}`).onMount(Reveal());
			}
			return replyView(h, row, botId, { joined, face }, name).key(String(index));
		case "summary":
			return summaryView(h, row).key(String(index));
		case "tool":
			return toolView(h, row, busy).key(String(index));
		case "approval":
			return h.div.key(String(index));
		case "routine":
		case "resumed":
		case "asked":
		case "answered":
		case "warning":
		case "error":
		case "stopped":
			return happeningView(h, row, level).key(String(index));
	}
};

interface Scope {
	readonly level: Detail;
	readonly name: string;
	readonly botId: Bot.Id;
	readonly busy: boolean;
	readonly found: Found | null;
}

interface Place {
	readonly joined: boolean;
	readonly face: boolean;
}

const isFound = (row: Feed.Row, found: Found | null): boolean => found !== null && (row.kind === "you" || row.kind === "reply") && row.seq === found.seq;

const botBubble = (row: Feed.Row): boolean => row.kind === "reply" || row.kind === "approval" || (row.kind === "tool" && (row.name === CONNECT_GMAIL || handoffReason(row) !== null));

const placeOf = (row: Feed.Row, before: Feed.Row | undefined): Place => {
	if (before === undefined) {
		return { joined: false, face: botBubble(row) };
	}
	if (botBubble(row)) {
		return { joined: botBubble(before), face: !botBubble(before) };
	}
	return { joined: before.kind === row.kind, face: false };
};

const rowView = (h: Tags, row: Feed.Row, index: number, scope: Scope, place: Place) => {
	const key = String(index);
	const bubble = { name: scope.name, face: place.face };
	if (row.kind === "approval") {
		const form = Option.filter(decodeForm(row.approval.input), () => row.approval.toolName === ASK_USER);
		if (Option.isSome(form)) {
			return lane(h, bubble, Inquiry(h, { props: { botId: scope.botId, name: scope.name, approval: row.approval, form: form.value, outcome: row.outcome } })).key(key);
		}
		return lane(h, bubble, Approval(h, { props: { botId: scope.botId, name: scope.name, approval: row.approval, outcome: row.outcome } })).key(key);
	}
	if (row.kind === "tool" && row.name === CONNECT_GMAIL) {
		return lane(h, bubble, Connect(h, { props: { result: row.result } })).key(key);
	}
	const reason = handoffReason(row);
	if (reason !== null && row.kind === "tool") {
		return lane(h, bubble, Handoff(h, { props: { botId: scope.botId, reason, result: row.result } })).key(key);
	}
	return h.lazy(plainRow, row, index, scope.level, scope.botId, place.joined, place.face, scope.name, scope.busy, isFound(row, scope.found) ? (scope.found?.nonce ?? null) : null);
};

const emptyView = (h: Tags, name: string) =>
	h.div.class("flex w-full min-w-0 flex-1 grow flex-col items-center justify-center gap-4 rounded-xl border-dashed p-6 text-center text-balance").children(
		h.div.class("flex max-w-sm flex-col items-center gap-2").children(
			h.div.class("mb-2 flex shrink-0 items-center justify-center bg-transparent [&_svg]:pointer-events-none [&_svg]:shrink-0").children(
				Avatar(h, { name, state: "idle", size: 80, look: "pointer" }),
			),
			h.div.attrs({ role: "heading", "aria-level": "3" }).class("text-lg font-semibold tracking-tight").children(`Comece a conversa com ${name}`),
			h.div.class("text-sm/relaxed text-muted-foreground").children(`Diga o que você precisa. ${name} aprende com o uso e guarda na Memória o que importa.`),
		),
	);

const earlierFailed = (h: Tags, loading: boolean) =>
	h.div.key("earlier:failed").class("column flex items-center justify-center gap-2 pt-2 pb-3 text-xs text-muted-foreground").children(
		h.span.children("Não deu para carregar as mensagens anteriores."),
		h.button
			.attr("type", "button")
			.disabled(loading)
			.class("cursor-pointer rounded font-medium text-foreground hover:underline focus-visible:outline-2 disabled:cursor-default disabled:text-muted-foreground disabled:no-underline")
			.on("click", TranscriptMessage.RetriedEarlier())
			.children(loading ? "Carregando…" : "Tentar de novo"),
	);

const markers = (h: Tags, options: { readonly start: number; readonly shift: number; readonly more: boolean; readonly loading: boolean; readonly failed: boolean; readonly found: Found | null }) => [
	options.start === 0 && options.more && options.failed && earlierFailed(h, options.loading),
	(options.start > 0 || (options.more && !options.failed)) &&
		h.div.key(`earlier:${options.start}:${options.shift}`).onMount(WatchEarlier().pipe(Mount.map(() => TranscriptMessage.ReachedEarlier()))),
	options.found !== null &&
		options.more &&
		!options.loading &&
		!options.failed &&
		h.div.key(`seek:${options.found.nonce}`).onMount(Seek().pipe(Mount.map(() => TranscriptMessage.SoughtFound()))),
];

const laidOut = (feed: Feed.Feed, older: Feed.Earlier | null, failures: readonly Feed.Failure[]) => {
	const { feed: merged, shift } = Feed.joined(feed, older);
	const rows = Feed.withFailures(merged.rows, failures.map((failure) => ({ ...failure, at: failure.at + shift })));
	return { merged, rows, shift };
};

const loadEarlier = (props: { readonly botId: Bot.Id; readonly askedBy: Bot.Id | null }, before: number, until?: number) =>
	Api.Earlier.make({ chat: chatOf(props), before, ...(until === undefined ? {} : { until }) }).pipe(
		Command.match({
			onSuccess: (page) => TranscriptMessage.LoadedEarlier({ page }),
			onFailure: () => TranscriptMessage.FailedEarlier(),
		}),
	);

const painted = Painted().pipe(Mount.map(() => TranscriptMessage.Painted()));

export const Transcript = Html.component({
	name: "Transcript",
	props: Schema.Struct({
		botId: Bot.Id,
		askedBy: Schema.NullOr(Bot.Id),
		name: Schema.String,
		level: Detail,
		failures: Schema.Array(Feed.Failure),
		found: Schema.NullOr(Found),
	}),
	model: Schema.Struct({ from: Schema.NullOr(Schema.Int), older: Schema.NullOr(Feed.Earlier), loading: Schema.Boolean, failed: Schema.Boolean }),
	message: TranscriptMessage,
	events: TranscriptEvents,
	slots: ["dock"],
	queries: { feed: { query: Watch, args: ({ props }) => ({ botId: props.botId, askedBy: props.askedBy }) } },
}).make({
	init: () => ({ from: null, older: null, loading: false, failed: false }),
	update: {
		ReachedEarlier: ($) => {
			const feed = AsyncResult.getOrElse($.queries.feed, () => Feed.empty);
			const { rows, merged } = laidOut(feed, $.model.older, $.props.failures);
			const start = $.model.from ?? Feed.pageStart(rows, rows.length);
			if (start > 0) {
				return $.evolve({ from: Feed.pageStart(rows, start) });
			}
			if ($.model.loading || $.model.failed || !merged.earlier) {
				return $.model;
			}
			return $.evolve({ loading: true }).run(loadEarlier($.props, merged.oldest));
		},
		RetriedEarlier: ($) => {
			const feed = AsyncResult.getOrElse($.queries.feed, () => Feed.empty);
			const { merged, rows } = laidOut(feed, $.model.older, $.props.failures);
			if ($.model.loading || !merged.earlier) {
				return $.model;
			}
			const { found } = $.props;
			const until = found === null || rows.some((row) => isFound(row, found)) ? undefined : found.seq;
			return $.evolve({ loading: true }).run(loadEarlier($.props, merged.oldest, until));
		},
		SoughtFound: ($) => {
			const feed = AsyncResult.getOrElse($.queries.feed, () => Feed.empty);
			const { merged } = laidOut(feed, $.model.older, $.props.failures);
			if ($.model.loading || $.model.failed || !merged.earlier || $.props.found === null) {
				return $.model;
			}
			return $.evolve({ loading: true }).run(loadEarlier($.props, merged.oldest, $.props.found.seq));
		},
		LoadedEarlier: ($, { page }) => {
			const feed = AsyncResult.getOrElse($.queries.feed, () => Feed.empty);
			const before = laidOut(feed, $.model.older, $.props.failures).rows;
			const older = Feed.extend(feed, $.model.older, page);
			const after = laidOut(feed, older, $.props.failures).rows;
			const base = $.model.from ?? Feed.pageStart(before, before.length);
			return $.set({ from: Feed.pageStart(after, base + after.length - before.length), older, loading: false, failed: false });
		},
		FailedEarlier: ($) => $.evolve({ loading: false, failed: true }),
		ClickedPeer: ($, { peer }) => $.emit(TranscriptEvents.OpenedPeer({ peer })),
		Painted: ($) => $.emit(TranscriptEvents.Painted()),
	},
	view: (h, model) => {
		const { name, level, botId } = h.props;
		const feed = AsyncResult.getOrElse(h.queries.feed, () => Feed.empty);
		const { rows, merged, shift } = laidOut(feed, model.older, h.props.failures);
		const empty = rows.length === 0 && feed.turn === "idle";
		const target = rows.findIndex((row) => isFound(row, h.props.found));
		const paged = model.from ?? Feed.pageStart(rows, rows.length);
		const start = target === -1 ? paged : Math.max(0, Math.min(paged, target - SURROUND_ROWS));
		const label = turnLabel(feed.turn);
		const scope: Scope = { level, name, botId, busy: feed.turn !== "idle", found: h.props.found };
		const visible = rows
			.slice(start)
			.map((row, offset) => ({ row, index: start + offset }))
			.filter(({ row }) => level === "full" || !verbose(row));
		return h.div.class(SCROLL).attr("data-scroller", "").children(
			feed.ready && empty && emptyView(h, name).onMount(painted),
			feed.ready &&
				!empty &&
				h.div.class("column shrink-0 grow pt-2 pb-11").onMount(painted).children(
					markers(h, { start, shift, more: merged.earlier, loading: model.loading, failed: model.failed, found: target === -1 ? h.props.found : null }),
					visible.map(({ row, index }, position) => rowView(h, row, index - shift, scope, placeOf(row, visible[position - 1]?.row))),
					label !== null && Working(h, { props: { name, label } }),
				),
			h.div.class(DOCK).children(h.slots.dock),
		);
	},
}).pipe(Component.provide(Watch.layer));
