import * as Bot from "@mimo/contracts/bot";
import * as Conversation from "@mimo/contracts/conversation";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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
import * as Api from "./api.ts";
import { Avatar } from "./avatar.ts";
import * as Browsing from "./browsing.ts";
import { Approval, Bubble, Connect, Fields, Handoff, Inquiry } from "./cards.ts";
import * as Feed from "./feed.ts";
import { File } from "./files.ts";
import { Detail } from "@mimo/contracts/preferences";
import { Media } from "./media.ts";
import { Painted } from "./paint.ts";
import { Prose, sections } from "./prose.ts";
import { lasted, Progress } from "./status.ts";
import * as Tools from "./tools.ts";
import { Button, cx, Icon } from "./ui.ts";
import { Frame, Mode } from "./visual.ts";
import { chatOf, Preparing, Watch } from "./watch.ts";
import type { IconName } from "@wonder-design/icons";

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
const TOOL_LABELS: ReadonlyMap<string, string> = new Map([
	["command", "comando"],
	["description", "descrição"],
	["file_path", "arquivo"],
	["path", "caminho"],
	["pattern", "padrão"],
	["query", "busca"],
	["url", "endereço"],
	["content", "conteúdo"],
	["prompt", "pedido"],
	["old_string", "trecho antigo"],
	["new_string", "trecho novo"],
	["timeout", "limite"],
]);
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
	ChangedFeed: {},
	ChangedPreparing: {},
	OpenedVisual: { name: Schema.String, mode: Mode },
	ClickedRelogin: {},
});
const TranscriptEvents = UiSchema.TaggedEnum({
	Painted: {},
	OpenedPeer: { peer: Schema.String },
	OpenedVisual: { name: Schema.String, mode: Mode },
	Followed: { name: Schema.String },
	OpenedAccounts: {},
});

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

const FRESH_MS = 10_000;

const Sent = Mount.make("Sent", { args: { at: Schema.Number } }, (node: HTMLElement, { at }) =>
	Clock.currentTimeMillis.pipe(
		Effect.map((now) => {
			if (now - at < FRESH_MS) {
				node.closest("[data-scroller]")?.scrollTo({ top: 0, behavior: "smooth" });
			}
			return Component.noop;
		}),
	),
);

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

const decodeConnect = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.NonEmptyString }));
const connectMessage = (input: unknown) => Option.match(decodeConnect(input), { onNone: () => "Conexão com o Gmail", onSome: ({ message }) => message });

const decodeLogin = Schema.decodeUnknownOption(Schema.Struct({ action: Schema.Literals(["login", "signup"]), reason: Schema.optionalKey(Schema.NonEmptyString) }));
const decodeHandoff = Schema.decodeUnknownOption(Schema.Struct({ action: Schema.Literal("handoff"), reason: Schema.NonEmptyString }));

const handoffReason = (row: Feed.Row): string | null => {
	if (row.kind !== "tool" || row.name !== BROWSE) {
		return null;
	}
	const login = decodeLogin(row.input);
	if (row.result === null && Option.isSome(login)) {
		return login.value.reason ?? "Acesso ao site";
	}
	return Option.match(decodeHandoff(row.input), { onNone: () => null, onSome: ({ reason }) => reason });
};

const verbose = (row: Feed.Row): boolean => {
	switch (row.kind) {
		case "tool":
			return row.name !== CONNECT_GMAIL && handoffReason(row) === null;
		case "summary":
		case "resumed":
		case "routine":
		case "asked":
			return true;
		case "answered":
			return !row.failed;
		case "error":
			return row.detail === true;
		case "you":
		case "reply":
		case "approval":
		case "warning":
		case "stopped":
			return false;
	}
};

interface LineOptions<R> {
	readonly tone: Tone | null;
	readonly icon: IconName;
	readonly head: readonly View.Input<Message, R>[];
	readonly peer: string | null;
	readonly body: View.Input<Message, R>;
}

const eventLine = <R>(h: Tags, options: LineOptions<R>) => {
	const colors = options.tone === null ? null : TONES[options.tone];
	const inside = h.div.class("inline-flex max-w-full items-start gap-1.5 *:min-w-0").children(Icon(h, options.icon, cx("h-lh w-4 shrink-0", colors?.icon)), ...options.head);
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

const toolIcon = (row: Kind<"tool">, busy: boolean): IconName => {
	if (row.result?.failed === true) {
		return "circle-cross";
	}
	if (row.result === null && busy) {
		return "loader";
	}
	return "tools";
};

const toolOutput = (h: Tags, text: string, failed: boolean) => {
	if (text.trim() === "") {
		return null;
	}
	const parsed = Tools.outputFields(text);
	if (parsed !== null) {
		return Fields(h, parsed, { keys: TOOL_KEYS, labels: TOOL_LABELS });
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
		.class("group/tool mt-1 text-xs text-muted-foreground")
		.children(
			h.summary
				.class(
					cx(
						"flex w-fit max-w-full cursor-pointer list-none items-center gap-1.5 rounded-md py-0.5 select-none hover:text-foreground focus-visible:outline-2 [&::-webkit-details-marker]:hidden",
						failed && "text-destructive hover:text-destructive",
					),
				)
				.children(
					Icon(h, toolIcon(row, busy), cx("h-lh w-4 shrink-0", running && "animate-spin")),
					label === null ? h.code.class(LABEL).children(row.name) : h.span.class(LABEL).children(label),
					h.span.class(GIST).children(failed ? "não deu certo" : Tools.gist(row.name, row.input)),
					Icon(h, "chevron-right", "size-4 shrink-0 opacity-50 transition-transform group-open/tool:rotate-90"),
				),
			h.div.class("mt-1.5 ml-5 flex max-w-xl flex-col gap-2 wrap-anywhere").children(
				Fields(h, Tools.fields(row.input), { keys: TOOL_KEYS, labels: TOOL_LABELS }),
				toolOutput(h, row.result?.text ?? "", failed),
			),
		);
};

const spacing = (joined: boolean): string => (joined ? "mt-1.5" : "mt-5");

const HOURS = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" });

const messageTime = (at: number | null) => at === null ? {} : { "data-hour": HOURS.format(at) };

const youView = (h: Tags, row: Kind<"you">, botId: Bot.Id, joined: boolean) => {
	if (row.images.length === 0 && row.from === null) {
		return Bubble(h, "you", { joined }).attrs(messageTime(row.at)).children(row.text);
	}
	return h.div.class("flex flex-col items-end gap-1.5", spacing(joined)).children(
		row.from !== null && h.span.class("text-xs text-muted-foreground").children("Agente externo: ", h.strong.class("font-medium text-foreground").children(row.from)),
		Media(h, botId, row.images, "you"),
		row.text !== "" && Bubble(h, "you", { flush: true }).attrs(messageTime(row.at)).children(row.text),
	);
};

const lane = <R>(h: Tags, options: { readonly name: string; readonly face: boolean }, content: View.Input<Message, R>) =>
	h.div.class("flex items-end gap-2").children(
		options.face ? Avatar(h, { name: options.name, state: "idle", size: FACE }) : h.span.class("w-7 shrink-0"),
		h.div.class("min-w-0 flex-1").children(content),
	);

const WIDE_CHARACTERS = 700;
const WIDE_LINES = 14;

const TABLE_LINE = /^\s*\|.*\|\s*$/u;

const isWide = (text: string): boolean => {
	const lines = text.split("\n").filter((line) => !TABLE_LINE.test(line));
	return lines.join("\n").length > WIDE_CHARACTERS || lines.length > WIDE_LINES;
};

const filesView = (h: Tags, row: Kind<"reply">, spoken: boolean) =>
	row.files.length > 0 && h.div.class(cx("flex flex-col", spoken && "mt-2.5")).children([...new Set(row.files)].map((path) => File(h, { key: `${row.seq}:${path}`, props: { path } })));

const partsView = (h: Tags, row: Kind<"reply">) => {
	const parts = sections(row.text);
	const wide = isWide(row.text);
	const trailing = parts.at(-1)?.table !== false && row.files.length > 0;
	return [
		...parts.map((part, index) =>
			Bubble(h, "bot", { flush: true, wide: wide || part.table }).attrs(messageTime(row.at))
				.key(`part:${index}`)
				.children(
					h.div.class("markdown").children(Prose(h, part)),
					index === parts.length - 1 && !part.table && filesView(h, row, true),
				)),
		trailing && Bubble(h, "bot", { flush: true }).attrs(messageTime(row.at)).key("files").children(filesView(h, row, false)),
	];
};

const replyView = (h: Tags, row: Kind<"reply">, botId: Bot.Id, place: Place, name: string, beside: string | null) => {
	const pages = [...new Set(row.media.filter(Conversation.isPageName))];
	const pictures = [...new Set(row.media.filter((item) => !Conversation.isPageName(item)))];
	return lane(
		h,
		{ name, face: place.face },
		h.div.class("flex flex-col items-start gap-1.5", spacing(place.joined)).children(
			row.reminderAt !== null && h.div.class("flex items-center gap-1.5 pl-1 text-xs text-muted-foreground").children(
				Icon(h, "recent", "size-3.5"), `Lembrete das ${HOURS.format(row.reminderAt)}`,
			),
			partsView(h, row),
			Media(h, botId, pictures, "bot"),
			pages.map((page) =>
				Frame(h, {
					key: `${row.seq}:${page}`,
					props: { botId, name: page, beside: beside === page },
					onEmit: { Opened: ({ name: opened, mode }) => TranscriptMessage.OpenedVisual({ name: opened, mode }) },
				})),
		),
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

const routineView = (h: Tags, row: Kind<"routine">) => {
	const head = h.span.children("Rotina ", h.strong.children(row.name), ` · ${HOURS.format(row.at)}`);
	return h.details
		.attr("data-event", "")
		.class("group/routine mx-auto mt-4 max-w-4/5 text-center text-xs text-muted-foreground [[data-event]+&]:mt-1 [&_strong]:font-medium [&_strong]:text-foreground")
		.children(
			h.summary
				.class("inline-flex cursor-pointer list-none items-center gap-1.5 rounded select-none hover:text-foreground focus-visible:outline-2 [&::-webkit-details-marker]:hidden")
				.children(Icon(h, "recent", "h-lh w-4 shrink-0"), head, Icon(h, "chevron-right", "size-3.5 shrink-0 opacity-50 transition-transform group-open/routine:rotate-90")),
			eventBody(h, h.p.class("whitespace-pre-wrap text-foreground").children(Tools.truncate(row.prompt))),
		);
};

const askedView = (h: Tags, row: Kind<"asked">) =>
	eventLine(h, {
		tone: null,
		icon: "send",
		head: [h.span.class(LABEL).children("Perguntou para ", h.strong.children(row.peer)), h.span.class(GIST).children(Tools.oneLine(row.prompt))],
		peer: row.peer,
		body: null,
	});

const answeredView = (h: Tags, row: Kind<"answered">, level: Detail) =>
	eventLine(h, {
		tone: row.failed ? "err" : null,
		icon: row.failed ? "circle-cross" : "chat",
		head: [
			h.span.class(LABEL).children(h.strong.children(row.peer), row.failed ? " não conseguiu" : " respondeu"),
			level === "full" && h.span.class(GIST).children(Tools.oneLine(row.text)),
		],
		peer: row.peer,
		body: null,
	});

const happeningView = (h: Tags, row: Kind<"routine" | "resumed" | "asked" | "answered" | "warning" | "error" | "stopped">, level: Detail) => {
	switch (row.kind) {
		case "routine":
			return routineView(h, row);
		case "resumed":
			return eventLine(h, { tone: null, icon: "reset", head: [h.span.children("Retomou o trabalho depois que o mimo abriu de novo")], peer: null, body: null });
		case "asked":
			return askedView(h, row);
		case "answered":
			return answeredView(h, row, level);
		case "warning":
			return eventLine(h, { tone: "warn", icon: "warning", head: [h.span.children(row.text)], peer: null, body: null });
		case "error":
			return eventLine(h, {
				tone: "err",
				icon: "circle-cross",
				head: [h.span.children(row.text)],
				peer: null,
				body: Conversation.asksRelogin(row.text)
					? h.div.class("mt-2").children(Button(h, { variant: "outline", size: "xs" }).on("click", TranscriptMessage.ClickedRelogin()).children("Abrir Contas"))
					: null,
			});
		case "stopped":
			return eventLine(h, { tone: null, icon: "square", head: [h.span.children("Você parou")], peer: null, body: null });
	}
};

const youRow = (h: Tags, row: Kind<"you">, index: number, botId: Bot.Id, joined: boolean, found: number | null) => {
	if (found !== null) {
		return youView(h, row, botId, joined).key(`${index}:found:${found}`).onMount(Reveal());
	}
	if (row.from === null) {
		return youView(h, row, botId, joined).key(String(index)).onMount(Sent({ at: row.at }));
	}
	return youView(h, row, botId, joined).key(String(index));
};

const plainRow = (h: Tags, row: Feed.Row, index: number, level: Detail, botId: Bot.Id, joined: boolean, face: boolean, name: string, busy: boolean, found: number | null, beside: string | null) => {
	switch (row.kind) {
		case "you":
			return youRow(h, row, index, botId, joined, found);
		case "reply":
			if (found !== null) {
				return replyView(h, row, botId, { joined, face }, name, beside).key(`${index}:found:${found}`).onMount(Reveal());
			}
			return replyView(h, row, botId, { joined, face }, name, beside).key(String(index));
		case "summary":
			return summaryView(h, row).key(String(index));
		case "tool":
			return h.div.key(String(index)).class(cx("mt-3", LANE)).children(toolView(h, row, busy));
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
	readonly shift: number;
	readonly level: Detail;
	readonly name: string;
	readonly botId: Bot.Id;
	readonly busy: boolean;
	readonly found: Found | null;
	readonly beside: string | null;
	readonly rows: readonly Feed.Row[];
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

const Replied = Schema.Struct({ answers: Schema.Record(Schema.String, Schema.Unknown) });
const decodeReplied = Schema.decodeUnknownOption(Schema.fromJsonString(Replied));
const Other = Schema.Struct({ other: Schema.String });
const isOther = Schema.is(Other);

const answerText = (field: Conversation.Field, value: unknown): string | null => {
	if (field.kind === "secret") {
		return null;
	}
	if (value === true) {
		return "sim";
	}
	if (value === false) {
		return "não";
	}
	if (typeof value === "string") {
		return value;
	}
	if (isOther(value)) {
		return value.other;
	}
	return null;
};

const sameForm = (form: Conversation.Form, input: unknown): boolean =>
	Option.exists(decodeForm(input), (other) => other.title === form.title && other.fields.map((field) => field.name).join() === form.fields.map((field) => field.name).join());

const repliedWith = (rows: readonly Feed.Row[], index: number, form: Conversation.Form): string | null => {
	const call = rows.slice(0, index).findLast((row): row is Kind<"tool"> => row.kind === "tool" && row.name === ASK_USER && sameForm(form, row.input));
	if (call?.result === null || call?.result === undefined || call.result.failed) {
		return null;
	}
	return Option.match(decodeReplied(call.result.text), {
		onNone: () => null,
		onSome: ({ answers }) => {
			const said = form.fields.flatMap((field) => Option.toArray(Option.fromNullishOr(answerText(field, answers[field.name]))));
			if (said.length === 0) {
				return null;
			}
			return said.join(" · ");
		},
	});
};

const saidView = (h: Tags, text: string) => h.p.class("mt-1.5 ml-auto w-fit max-w-4/5 text-right text-xs text-muted-foreground").children(text);

const rowView = (h: Tags, row: Feed.Row, index: number, scope: Scope, place: Place) => {
	const key = String(index);
	const bubble = { name: scope.name, face: place.face };
	if (row.kind === "approval") {
		const form = Option.filter(decodeForm(row.approval.input), () => row.approval.toolName === ASK_USER);
		if (Option.isSome(form) && row.outcome !== null) {
			if (row.outcome === "denied") {
				return saidView(h, "Você recusou a pergunta").key(key);
			}
			const said = repliedWith(scope.rows, index + scope.shift, form.value);
			return saidView(h, said === null ? "Você respondeu" : `Você respondeu: ${said}`).key(key);
		}
		if (Option.isSome(form)) {
			return lane(h, bubble, Inquiry(h, { key: row.approval.id, props: { botId: scope.botId, name: scope.name, approval: row.approval, form: form.value, outcome: row.outcome } })).key(key);
		}
		return lane(h, bubble, Approval(h, { key: row.approval.id, props: { botId: scope.botId, name: scope.name, approval: row.approval, outcome: row.outcome } })).key(key);
	}
	if (row.kind === "tool" && row.name === CONNECT_GMAIL) {
		return lane(h, bubble, Connect(h, { key: `connect:${key}`, props: { result: row.result, message: connectMessage(row.input) } })).key(key);
	}
	const reason = handoffReason(row);
	if (reason !== null && row.kind === "tool") {
		return lane(h, bubble, Handoff(h, { key: `handoff:${key}`, props: { botId: scope.botId, reason, result: row.result } })).key(key);
	}
	return h.lazy(plainRow, row, index, scope.level, scope.botId, place.joined, place.face, scope.name, scope.busy, isFound(row, scope.found) ? (scope.found?.nonce ?? null) : null, scope.beside);
};

type Entry = { readonly kind: "row"; readonly row: Feed.Row; readonly index: number } | { readonly kind: "work"; readonly tools: readonly { readonly row: Kind<"tool">; readonly index: number }[] };

const entriesOf = (rows: readonly { readonly row: Feed.Row; readonly index: number }[]): readonly Entry[] =>
	rows.reduce<Entry[]>((entries, { row, index }) => {
		if (row.kind !== "tool" || !verbose(row)) {
			entries.push({ kind: "row", row, index });
			return entries;
		}
		const last = entries.at(-1);
		if (last?.kind === "work") {
			entries[entries.length - 1] = { kind: "work", tools: [...last.tools, { row, index }] };
			return entries;
		}
		entries.push({ kind: "work", tools: [{ row, index }] });
		return entries;
	}, []);

const lastRowOf = (entry: Entry | undefined): Feed.Row | undefined => {
	if (entry === undefined) {
		return undefined;
	}
	if (entry.kind === "row") {
		return entry.row;
	}
	return entry.tools.at(-1)?.row;
};

const thinkingText = (preparing: string | null): string => {
	if (preparing === null) {
		return "Pensando";
	}
	return Tools.doing(preparing);
};

const doingText = (row: Kind<"tool">, preparing: string | null): string => {
	if (row.result !== null) {
		return thinkingText(preparing);
	}
	const gist = Tools.oneLine(Tools.gist(row.name, row.input));
	if (gist === "") {
		return Tools.doing(row.name);
	}
	return `${Tools.doing(row.name)} · ${gist}`;
};

const workView = (h: Tags, tools: readonly { readonly row: Kind<"tool">; readonly index: number }[], live: { readonly running: boolean; readonly since: number | null; readonly preparing: string | null }) => {
	const first = tools[0]?.row;
	const last = tools.at(-1)?.row;
	if (first === undefined || last === undefined) {
		return null;
	}
	const key = `work:${first.id}`;
	if (live.running) {
		return Progress(h, { key, props: { text: doingText(last, live.preparing), since: live.since ?? first.at } });
	}
	const end = Math.max(...tools.map(({ row }) => row.settledAt ?? row.at));
	return h.details
		.key(key)
		.class("group/work mt-3 pl-9 text-xs text-muted-foreground")
		.children(
			h.summary
				.class("flex w-fit max-w-full cursor-pointer list-none items-center gap-1.5 rounded-md py-0.5 select-none hover:text-foreground focus-visible:outline-2 [&::-webkit-details-marker]:hidden")
				.children(
					Icon(h, "chevron-right", "size-3.5 shrink-0 opacity-70 transition-transform group-open/work:rotate-90"),
					h.span.class("truncate").children(`${Tools.tally(tools.map(({ row }) => row.name))} · ${lasted(end - first.at)}`),
				),
			h.div.class("mt-1 ml-5 flex flex-col").children(tools.map(({ row, index }) => toolView(h, row, false).key(String(index)))),
		);
};

const SINCE = "mt-6 flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border";

const Unseen = Schema.Struct({ from: Schema.Number, to: Schema.Number });
type Unseen = typeof Unseen.Type;

const unseen = (seq: number, since: Unseen): boolean => seq > since.from && seq <= since.to;

const MARKED: ReadonlySet<Feed.Row["kind"]> = new Set(["reply", "routine", "approval", "tool"]);

const newSince = (row: Feed.Row | undefined, since: Unseen | null): boolean => {
	if (since === null || row === undefined) {
		return false;
	}
	if (row.kind === "you") {
		return row.from !== null && unseen(row.seq, since);
	}
	return MARKED.has(row.kind) && "seq" in row && unseen(row.seq, since);
};

const pageNames = (rows: readonly Feed.Row[]): readonly string[] => rows.flatMap((row) => (row.kind === "reply" ? row.media.filter(Conversation.isPageName) : []));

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

const laidOut = (feed: Feed.Feed, older: Feed.Earlier | null, failures: readonly Feed.Failure[], preview: Conversation.Preparing = null) => {
	const { feed: merged, shift } = Feed.joined(feed, older);
	const rows = Feed.withFailures(Feed.withPreview(merged, preview), failures.map((failure) => ({ ...failure, at: failure.at + shift })));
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

const startOf = (rows: readonly Feed.Row[], from: number | null, target: number): number => {
	const paged = from ?? Feed.pageStart(rows, rows.length);
	if (target === -1) {
		return paged;
	}
	return Math.max(0, Math.min(paged, target - SURROUND_ROWS));
};

interface Viewing {
	readonly level: Detail;
	readonly name: string;
	readonly botId: Bot.Id;
	readonly found: Found | null;
	readonly beside: string | null;
	readonly since: Unseen | null;
}

const quiet = (row: Feed.Row | undefined): boolean =>
	(row?.kind === "reply" && row.at === null) || (row?.kind === "tool" && row.result === null && !verbose(row));

const briefActivity = (rows: readonly Feed.Row[], preparing: string | null): string | null => {
	const last = rows.at(-1);
	if (preparing !== null) {
		return Tools.doing(preparing);
	}
	if (last?.kind === "asked") {
		return `Esperando ${last.peer}`;
	}
	if (last?.kind === "tool" && last.result === null && verbose(last)) {
		return Tools.doing(last.name);
	}
	const visible = rows.findLast((row) => !verbose(row));
	if (quiet(visible)) {
		return null;
	}
	return "Pensando";
};

const typing = (h: Tags, name: string, text: string) =>
	h.div.attr("role", "status").class("mt-4 flex items-center gap-2 text-xs text-muted-foreground").children(
		Avatar(h, { name, state: "working", size: FACE }),
		h.span.class("flex h-8 items-center gap-1 rounded-2xl rounded-bl-md bg-muted px-3.5").attr("aria-hidden", "true").children(
			[0, 1, 2].map((index) => h.span.key(String(index)).class("size-1.5 rounded-full bg-muted-foreground motion-safe:animate-twinkle").style({ animationDuration: "1.2s", animationDelay: `${index * 160}ms` })),
		),
		h.span.class("sr-only").children(text),
	);

const arrange = (feed: Feed.Feed, rows: readonly Feed.Row[], start: number, shift: number, viewing: Viewing, preparing: string | null) => {
	const busy = feed.turn !== "idle";
	const scope: Scope = { shift, level: viewing.level, name: viewing.name, botId: viewing.botId, busy, found: viewing.found, beside: viewing.beside, rows };
	const visible = rows
		.slice(start)
		.map((row, offset) => ({ row, index: start + offset - shift }))
		.filter(({ row }) => viewing.level === "full" || !verbose(row));
	const entries = entriesOf(visible);
	const fresh = entries.findIndex((entry) => newSince(entry.kind === "row" ? entry.row : entry.tools[0]?.row, viewing.since));
	const working = feed.turn === "thinking" || feed.turn === "working";
	const entryView = (h: Tags, entry: Entry, position: number) => {
		if (entry.kind === "work") {
			return workView(h, entry.tools, { running: working && position === entries.length - 1, since: feed.startedAt, preparing });
		}
		return rowView(h, entry.row, entry.index, scope, placeOf(entry.row, lastRowOf(entries[position - 1])));
	};
	return {
		entries,
		cut: fresh === -1 ? entries.length : fresh,
		entryView,
		activity: viewing.level === "brief" && working && !feed.routine ? briefActivity(rows, preparing) : null,
		thinking: viewing.level === "full" && working && entries.at(-1)?.kind !== "work" && (preparing !== null || !quiet(lastRowOf(entries.at(-1)))),
	};
};

const isEmpty = (feed: Feed.Feed, rows: readonly Feed.Row[]) => rows.length === 0 && feed.turn === "idle";

const pendingBrowser = (h: Tags, props: { readonly botId: Bot.Id; readonly askedBy: Bot.Id | null; readonly name: string }, pages: Parameters<typeof Browsing.find>[0], rows: readonly Feed.Row[], start: number) => {
	if (props.askedBy !== null) {
		return null;
	}
	const reason = Option.getOrNull(Browsing.find(pages, props.botId))?.asking;
	if (!reason || rows.slice(start).some((row) => row.kind === "tool" && row.result === null && handoffReason(row) !== null)) {
		return null;
	}
	return lane(h, { name: props.name, face: true }, Handoff(h, { key: "pending", props: { botId: props.botId, reason, result: null } }));
};

export const Transcript = Html.component({
	name: "Transcript",
	props: Schema.Struct({
		botId: Bot.Id,
		askedBy: Schema.NullOr(Bot.Id),
		name: Schema.String,
		level: Detail,
		failures: Schema.Array(Feed.Failure),
		found: Schema.NullOr(Found),
		since: Schema.NullOr(Unseen),
		beside: Schema.NullOr(Schema.String),
	}),
	model: Schema.Struct({ from: Schema.NullOr(Schema.Int), preview: Conversation.Preparing, older: Schema.NullOr(Feed.Earlier), loading: Schema.Boolean, failed: Schema.Boolean }),
	message: TranscriptMessage,
	events: TranscriptEvents,
	slots: ["dock"],
	queries: {
		pages: { query: Browsing.Watch, args: () => ({}) },
		feed: { query: Watch, args: ({ props }) => ({ botId: props.botId, askedBy: props.askedBy }), onChange: () => TranscriptMessage.ChangedFeed() },
		preparing: { query: Preparing, args: ({ props }) => ({ botId: props.botId, askedBy: props.askedBy }), onChange: () => TranscriptMessage.ChangedPreparing() },
	},
}).make({
	init: () => ({ from: null, preview: null, older: null, loading: false, failed: false }),
	update: {
		ReachedEarlier: ($) => {
			const feed = AsyncResult.getOrElse($.queries.feed, () => Feed.empty);
			const { rows, merged } = laidOut(feed, $.model.older, $.props.failures);
			const start = startOf(rows, $.model.from, rows.findIndex((row) => isFound(row, $.props.found)));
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
			const base = startOf(before, $.model.from, before.findIndex((row) => isFound(row, $.props.found)));
			return $.evolve({ from: Feed.pageStart(after, base + after.length - before.length), older, loading: false, failed: false });
		},
		FailedEarlier: ($) => $.evolve({ loading: false, failed: true }),
		ClickedPeer: ($, { peer }) => $.emit(TranscriptEvents.OpenedPeer({ peer })),
		Painted: ($) => $.emit(TranscriptEvents.Painted()),
		OpenedVisual: ($, { name, mode }) => $.emit(TranscriptEvents.OpenedVisual({ name, mode })),
		ClickedRelogin: ($) => $.emit(TranscriptEvents.OpenedAccounts()),
		ChangedPreparing: ($) => {
			const live = AsyncResult.getOrElse($.queries.preparing, () => null);
			if (live === null) {
				return $.model;
			}
			return $.evolve({ preview: live.kind === "answer" ? live : null });
		},
		ChangedFeed: ($) => {
			const feed = AsyncResult.getOrElse($.queries.feed, () => Feed.empty);
			const preview = $.model.preview;
			const next = $.evolve({ preview: preview?.kind === "answer" && preview.turnId === feed.awaiting ? preview : null });
			const beside = $.props.beside;
			if (beside === null) {
				return next;
			}
			const pages = pageNames(Feed.joined(feed, $.model.older).feed.rows);
			const at = pages.lastIndexOf(beside);
			const newest = pages.at(-1);
			if (at === -1 || newest === undefined || at === pages.length - 1 || newest === beside) {
				return next;
			}
			return next.emit(TranscriptEvents.Followed({ name: newest }));
		},
	},
	view: (h, model) => {
		const { name } = h.props;
		const feed = AsyncResult.getOrElse(h.queries.feed, () => Feed.empty);
		const live = AsyncResult.getOrElse(h.queries.preparing, () => null);
		const { rows, merged, shift } = laidOut(feed, model.older, h.props.failures, live ?? model.preview);
		const target = rows.findIndex((row) => isFound(row, h.props.found));
		const start = startOf(rows, model.from, target);
		const preparing = live?.kind === "tool" ? live.toolName : null;
		const { entries, cut, entryView, thinking, activity } = arrange(feed, rows, start, shift, h.props, preparing);
		const pending = pendingBrowser(h, h.props, h.queries.pages, rows, start);
		const empty = pending === null && isEmpty(feed, rows);
		return h.div.class(SCROLL).attr("data-scroller", "").children(
			feed.ready && empty && emptyView(h, name).onMount(painted),
			feed.ready &&
				!empty &&
				h.div.class("column shrink-0 grow pt-2 pb-11").onMount(painted).children(
					markers(h, { start, shift, more: merged.earlier, loading: model.loading, failed: model.failed, found: target === -1 ? h.props.found : null }),
					entries.slice(0, cut).map((entry, position) => entryView(h, entry, position)),
					cut < entries.length && h.div.key("since").class(SINCE).children("Desde que você saiu"),
					entries.slice(cut).map((entry, offset) => entryView(h, entry, cut + offset)),
					pending,
					activity !== null && typing(h, name, activity).key("activity"),
					thinking && Progress(h, { key: `thinking:${feed.startedAt ?? 0}`, props: { text: thinkingText(preparing), since: feed.startedAt ?? 0 } }),
				),
			h.div.class(DOCK).children(h.slots.dock),
		);
	},
}).pipe(Component.provide(Layer.mergeAll(Watch.layer, Preparing.layer, Browsing.Watch.layer)));
