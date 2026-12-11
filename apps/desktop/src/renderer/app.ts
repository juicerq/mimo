import * as Bot from "@mimo/contracts/bot";
import * as Preferences from "@mimo/contracts/preferences";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Mount from "effect/ui/Mount";
import * as Html from "effect/ui/html/Html";
import * as HtmlHead from "effect/ui/html/HtmlHead";
import * as HtmlSubscription from "effect/ui/html/HtmlSubscription";
import * as Api from "./api.ts";
import { Avatar } from "./avatar.ts";
import { Bar } from "./bar.ts";
import { Conversation } from "./conversation.ts";
import { Head, Thread } from "./head.ts";
import { Info } from "./info.ts";
import { Painted } from "./paint.ts";
import { Detail, Theme, Width } from "@mimo/contracts/preferences";
import { Viewer } from "./viewer.ts";
import { Mode, Panel, Shown } from "./visual.ts";

const OVERLAY = "(width < 72rem)";
const TIGHT = "(width < 90rem)";
const WIDTH_CLASSES: Record<Width, string> = {
	comfortable: "",
	wide: "[--column-width:72rem]",
	full: "[--column-width:100%]",
};
const DARK = "(prefers-color-scheme: dark)";

export const unavailable = (message: string): string => `Não foi possível abrir o Mimo: ${message}`;

export const surroundings = () => ({ dark: matchMedia(DARK).matches, narrow: matchMedia(OVERLAY).matches });

const ShellModel = Schema.Struct({
	theme: Schema.NullOr(Theme),
	scheme: Theme,
	level: Detail,
	width: Width,
	pinned: Schema.Array(Schema.String),
	favorites: Schema.Array(Schema.String),
	chosen: Schema.NullOr(Schema.String),
	thread: Schema.NullOr(Thread),
	docked: Schema.Boolean,
	overlay: Schema.Boolean,
	overlaid: Schema.Boolean,
	tight: Schema.Boolean,
	found: Schema.NullOr(Schema.Struct({ botId: Bot.Id, seq: Schema.Number, nonce: Schema.Number })),
	settled: Schema.Boolean,
	seen: Schema.Record(Schema.String, Schema.Number),
	dismissed: Schema.Record(Schema.String, Schema.Number),
	beside: Schema.NullOr(Shown),
	full: Schema.NullOr(Shown),
});
type ShellModel = typeof ShellModel.Type;

const ShellMessage = UiSchema.TaggedEnum({
	SelectedBot: { botId: Bot.Id },
	FoundMessage: { botId: Bot.Id, seq: Schema.Number },
	ChangedTheme: { theme: Theme },
	ChangedLevel: { level: Detail },
	ChangedWidth: { width: Width },
	ChangedPinned: { pinned: Schema.Array(Schema.String) },
	ChangedFavorites: { favorites: Schema.Array(Schema.String) },
	ChangedScheme: { dark: Schema.Boolean },
	ChangedOverlay: { overlay: Schema.Boolean },
	ChangedTight: { tight: Schema.Boolean },
	OpenedPeer: { fromId: Bot.Id, from: Schema.String, peer: Schema.String },
	ClickedBack: {},
	ToggledInfo: {},
	ClosedInfo: {},
	PressedEscape: {},
	Painted: {},
	OpenedVisual: { botId: Bot.Id, name: Schema.String, mode: Mode },
	Followed: { botId: Bot.Id, name: Schema.String },
	ClosedBeside: {},
	ExpandedBeside: {},
	ClosedFull: {},
	Saw: { botId: Bot.Id, seq: Schema.Number },
	Dismissed: { botId: Bot.Id, seq: Schema.Number },
});
type ShellMessage = typeof ShellMessage.Type;

const silent = Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop });

const preferencesOf = (model: ShellModel): Preferences.Preferences => ({
	...(model.theme === null ? {} : { "mimo:theme": model.theme }),
	"mimo:detail": model.level,
	"mimo:width": model.width,
	"mimo:pinned": model.pinned,
	"mimo:favorites": model.favorites,
	...(model.chosen === null ? {} : { "mimo:bot": model.chosen }),
	"mimo:info": model.docked ? "open" : "closed",
	"mimo:seen": model.seen,
	"mimo:dismissed": model.dismissed,
});

const save = (model: ShellModel) => Api.SavePreferences.make(preferencesOf(model)).pipe(silent);

const themeOf = (model: Pick<ShellModel, "theme" | "scheme">): Theme => model.theme ?? model.scheme;

const activity = (bot: Bot.Listed): number => bot.last?.at ?? DateTime.toEpochMillis(DateTime.makeUnsafe(bot.createdAt));

const mostRecent = (bots: readonly Bot.Listed[]): Bot.Listed | null =>
	bots.reduce<Bot.Listed | null>((best, bot) => (best === null || activity(bot) > activity(best) ? bot : best), null);

const selectedBot = (bots: readonly Bot.Listed[] | null, chosen: string | null): Bot.Listed | null => {
	if (bots === null) {
		return null;
	}
	return bots.find((entry) => entry.id === chosen) ?? mostRecent(bots);
};

const liveThread = (thread: Thread | null, bots: readonly Bot.Listed[] | null): Thread | null => {
	if (thread === null || bots === null) {
		return thread;
	}
	if (bots.some((entry) => entry.id === thread.botId) && bots.some((entry) => entry.id === thread.askedBy)) {
		return thread;
	}
	return null;
};

const painted = Painted().pipe(Mount.map(() => ShellMessage.Painted()));

const emptyView = (h: Html.H<ShellMessage>) =>
	h.div
		.onMount(painted)
		.class("flex w-full min-w-0 flex-1 flex-col items-center justify-center p-6 text-center text-balance")
		.children(
			h.div.class("flex max-w-sm flex-col items-center gap-2").children(
				h.div.class("mb-2").children(Avatar(h, { name: "mimo", state: "idle", size: 80, look: "pointer" })),
				h.div.attrs({ role: "heading", "aria-level": "2" }).class("text-lg font-semibold tracking-tight").children("Crie seu primeiro bot"),
				h.div.class("text-sm/relaxed text-muted-foreground").children("Dê um nome a ele na barra ao lado, como Finanças ou Casa. Cada bot cuida de um assunto e lembra o que você contar."),
			),
		);

const conversationView = (
	h: Html.H<ShellMessage>,
	options: {
		readonly bots: readonly Bot.Listed[] | null;
		readonly bot: Bot.Listed | null;
		readonly thread: Thread | null;
		readonly level: Detail;
		readonly found: ShellModel["found"];
		readonly seen: ShellModel["seen"];
		readonly dismissed: ShellModel["dismissed"];
		readonly beside: ShellModel["beside"];
	},
) => {
	const { bots, bot, thread, level, found, seen, dismissed, beside } = options;
	if (thread !== null) {
		return Conversation(h, {
			key: `${thread.botId}:${thread.askedBy}`,
			props: {
				botId: thread.botId,
				askedBy: thread.askedBy,
				name: thread.peer,
				level,
				note: `${thread.asker} e ${thread.peer} conversam aqui. Você só lê.`,
				found: null,
				seen: null,
				dismissed: null,
				beside: null,
			},
			onEmit: {
				Painted: () => ShellMessage.Painted(),
				OpenedPeer: ({ peer }) => ShellMessage.OpenedPeer({ fromId: thread.botId, from: thread.peer, peer }),
				OpenedVisual: ({ name, mode }) => ShellMessage.OpenedVisual({ botId: thread.botId, name, mode }),
				Followed: () => {},
				Saw: () => {},
				Dismissed: () => {},
			},
		});
	}
	if (bot !== null) {
		return Conversation(h, {
			key: bot.id,
			props: {
				botId: bot.id,
				askedBy: null,
				name: bot.name,
				level,
				note: null,
				found: found !== null && found.botId === bot.id ? { seq: found.seq, nonce: found.nonce } : null,
				seen: seen[bot.id] ?? null,
				dismissed: dismissed[bot.id] ?? null,
				beside: beside !== null && beside.botId === bot.id ? beside.name : null,
			},
			onEmit: {
				Painted: () => ShellMessage.Painted(),
				OpenedPeer: ({ peer }) => ShellMessage.OpenedPeer({ fromId: bot.id, from: bot.name, peer }),
				OpenedVisual: ({ name, mode }) => ShellMessage.OpenedVisual({ botId: bot.id, name, mode }),
				Followed: ({ name }) => ShellMessage.Followed({ botId: bot.id, name }),
				Saw: ({ seq }) => ShellMessage.Saw({ botId: bot.id, seq }),
				Dismissed: ({ seq }) => ShellMessage.Dismissed({ botId: bot.id, seq }),
			},
		});
	}
	if (bots?.length === 0) {
		return emptyView(h);
	}
	return null;
};

const Shell = Html.component({
	name: "Shell",
	props: Schema.Struct({ preferences: Preferences.schema, dark: Schema.Boolean, narrow: Schema.Boolean }),
	model: ShellModel,
	message: ShellMessage,
	queries: {
		bots: { query: Api.Bots, args: () => ({}) },
		catalog: { query: Api.Models, args: () => ({}) },
		accounts: { query: Api.Accounts, args: () => ({}) },
	},
}).make({
	init: ($) => ({
		theme: $.props.preferences["mimo:theme"] ?? null,
		scheme: $.props.dark ? "dark" : "light",
		level: $.props.preferences["mimo:detail"] ?? "brief",
		width: $.props.preferences["mimo:width"] ?? "comfortable",
		pinned: $.props.preferences["mimo:pinned"] ?? [],
		favorites: $.props.preferences["mimo:favorites"] ?? [],
		chosen: $.props.preferences["mimo:bot"] ?? null,
		thread: null,
		docked: $.props.preferences["mimo:info"] === "open",
		overlay: $.props.narrow,
		overlaid: false,
		tight: false,
		found: null,
		settled: false,
		seen: $.props.preferences["mimo:seen"] ?? {},
		dismissed: $.props.preferences["mimo:dismissed"] ?? {},
		beside: null,
		full: null,
	}),
	update: {
		SelectedBot: ($, { botId }) => {
			const next = { ...$.model, chosen: botId, thread: null, found: null };
			return $.set(next).run(save(next));
		},
		FoundMessage: ($, { botId, seq }) => {
			const next = { ...$.model, chosen: botId, thread: null, found: { botId, seq, nonce: ($.model.found?.nonce ?? 0) + 1 } };
			return $.set(next).run(save(next));
		},
		ChangedTheme: ($, { theme }) => {
			const next = { ...$.model, theme };
			return $.set(next).run(save(next));
		},
		ChangedLevel: ($, { level }) => {
			const next = { ...$.model, level };
			return $.set(next).run(save(next));
		},
		ChangedWidth: ($, { width }) => {
			const next = { ...$.model, width };
			return $.set(next).run(save(next));
		},
		ChangedPinned: ($, { pinned }) => {
			const next = { ...$.model, pinned };
			return $.set(next).run(save(next));
		},
		ChangedFavorites: ($, { favorites }) => {
			const next = { ...$.model, favorites };
			return $.set(next).run(save(next));
		},
		ChangedScheme: ($, { dark }) => $.evolve({ scheme: dark ? "dark" : "light" }),
		ChangedOverlay: ($, { overlay }) => $.evolve({ overlay, overlaid: false }),
		ChangedTight: ($, { tight }) => $.evolve({ tight }),
		OpenedPeer: ($, { fromId, from, peer }) => {
			const bots = AsyncResult.getOrElse($.queries.bots, () => null);
			const target = bots?.find((entry) => entry.name.toLowerCase() === peer.toLowerCase());
			if (target === undefined) {
				return $.model;
			}
			return $.set({ ...$.model, found: null, thread: { botId: target.id, askedBy: fromId, peer: target.name, asker: from } });
		},
		ClickedBack: ($) => $.evolve({ thread: null, found: null }),
		ToggledInfo: ($) => {
			if ($.model.overlay) {
				return $.evolve({ overlaid: !$.model.overlaid });
			}
			const next = { ...$.model, docked: !$.model.docked };
			return $.set(next).run(save(next));
		},
		ClosedInfo: ($) => $.evolve({ overlaid: false }),
		Painted: ($) => {
			if ($.model.settled) {
				return $.model;
			}
			return $.evolve({ settled: true }).run(Api.Settle.make().pipe(silent));
		},
		PressedEscape: ($) => $.evolve({ overlaid: false, full: null }),
		OpenedVisual: ($, { botId, name, mode }) => {
			if (mode === "full") {
				return $.evolve({ full: { botId, name } });
			}
			return $.evolve({ beside: { botId, name } });
		},
		Followed: ($, { botId, name }) => $.evolve({ beside: { botId, name } }),
		ClosedBeside: ($) => $.evolve({ beside: null }),
		ExpandedBeside: ($) => $.evolve({ full: $.model.beside }),
		ClosedFull: ($) => $.evolve({ full: null }),
		Saw: ($, { botId, seq }) => {
			if (($.model.seen[botId] ?? -1) >= seq) {
				return $.model;
			}
			const next = { ...$.model, seen: { ...$.model.seen, [botId]: seq } };
			return $.set(next).run(save(next));
		},
		Dismissed: ($, { botId, seq }) => {
			const next = { ...$.model, dismissed: { ...$.model.dismissed, [botId]: seq } };
			return $.set(next).run(save(next));
		},
	},
	subscriptions: ({ model }) => [
		HtmlSubscription.onMediaQuery(OVERLAY, (overlay) => ShellMessage.ChangedOverlay({ overlay })),
		HtmlSubscription.onMediaQuery(TIGHT, (tight) => ShellMessage.ChangedTight({ tight })),
		HtmlSubscription.onMediaQuery(DARK, (dark) => ShellMessage.ChangedScheme({ dark })),
		...(model.overlaid || model.full !== null ? [HtmlSubscription.keySequences([{ key: "Escape", message: ShellMessage.PressedEscape(), whileTyping: true }])] : []),
	],
	head: ({ model }) => {
		if (themeOf(model) === "dark") {
			return [HtmlHead.htmlClass("dark")];
		}
		return [];
	},
	view: (h, model) => {
		const bots = AsyncResult.getOrElse(h.queries.bots, () => null);
		const bot = selectedBot(bots, model.chosen);
		const thread = liveThread(model.thread, bots);
		const beside = model.beside !== null && bot !== null && thread === null && model.beside.botId === bot.id ? model.beside : null;
		const open = beside === null && (model.overlay ? model.overlaid : model.docked);
		return h.div.class("flex h-screen", WIDTH_CLASSES[model.width]).children(
			Bar(h, {
				props: { selected: bot?.id ?? null, theme: themeOf(model), level: model.level, width: model.width, pinned: model.pinned, rail: model.tight && beside !== null },
				onEmit: {
					Selected: ({ botId }) => ShellMessage.SelectedBot({ botId }),
					Created: ({ botId }) => ShellMessage.SelectedBot({ botId }),
					Found: ({ botId, seq }) => ShellMessage.FoundMessage({ botId, seq }),
					ChangedTheme: ({ theme }) => ShellMessage.ChangedTheme({ theme }),
					ChangedLevel: ({ level }) => ShellMessage.ChangedLevel({ level }),
					ChangedWidth: ({ width }) => ShellMessage.ChangedWidth({ width }),
					ChangedPinned: ({ pinned }) => ShellMessage.ChangedPinned({ pinned }),
				},
			}),
			h.div.class("flex min-w-0 flex-1 flex-col").children(
				Head(h, {
					props: { bot, thread, info: open },
					onEmit: { ClickedBack: () => ShellMessage.ClickedBack(), ToggledInfo: () => ShellMessage.ToggledInfo() },
				}),
				h.div.class("flex min-h-0 flex-1").children(
					h.main.class("flex min-w-0 flex-1 flex-col").children(
						conversationView(h, { bots, bot, thread, level: model.level, found: model.found, seen: model.seen, dismissed: model.dismissed, beside }),
					),
					beside !== null && Panel(h, {
						key: `beside:${beside.botId}`,
						props: { shown: beside, full: false, tight: model.tight },
						onEmit: { Closed: () => ShellMessage.ClosedBeside(), Expanded: () => ShellMessage.ExpandedBeside() },
					}),
					bot !== null && thread === null && Info(h, {
						props: { botId: bot.id, name: bot.name, open, overlay: model.overlay, favorites: model.favorites },
						onEmit: {
							Closed: () => ShellMessage.ClosedInfo(),
							ChangedFavorites: ({ favorites }) => ShellMessage.ChangedFavorites({ favorites }),
						},
					}),
				),
			),
			model.full !== null && Panel(h, {
				key: `full:${model.full.botId}:${model.full.name}`,
				props: { shown: model.full, full: true, tight: model.tight },
				onEmit: { Closed: () => ShellMessage.ClosedFull(), Expanded: () => ShellMessage.ClosedFull() },
			}),
			Viewer(h, {}),
		);
	},
}).pipe(Component.provide(Layer.mergeAll(Api.Bots.layer, Api.SavePreferences.layer, Api.Settle.layer)));

const reason = (failure: AsyncResult.Failure<unknown, { readonly message: string }>): string =>
	Option.match(AsyncResult.error(failure), {
		onNone: () => Cause.pretty(failure.cause),
		onSome: (error) => error.message,
	});

export const App = Html.component({
	name: "App",
	props: Schema.Struct({ dark: Schema.Boolean, narrow: Schema.Boolean }),
	model: Schema.Struct({}),
	message: Schema.Never,
	queries: { preferences: { query: Api.ReadPreferences, args: () => ({}) } },
}).make({
	init: () => ({}),
	update: ($) => $.model,
	view: (h) =>
		AsyncResult.match(h.queries.preferences, {
			onInitial: () => h.div.attr("data-booting", ""),
			onFailure: (failure) => h.p.attr("role", "alert").children(unavailable(reason(failure))),
			onSuccess: ({ value }) => Shell(h, { props: { preferences: value, dark: h.props.dark, narrow: h.props.narrow } }),
		}),
}).pipe(Component.provide(Api.layer));
