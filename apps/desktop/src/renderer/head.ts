import * as Bot from "@mimo/contracts/bot";
import { ArrowLeft, Bot as BotGlyph, Copy, Minus, Square, X } from "lucide";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Api from "./api.ts";
import { STATE_LABELS } from "./avatar.ts";
import { Icon, IconButton } from "./ui.ts";

export const Thread = Schema.Struct({ botId: Bot.Id, askedBy: Bot.Id, peer: Schema.String, asker: Schema.String });
export type Thread = typeof Thread.Type;

const WindowMessage = UiSchema.TaggedEnum({ ClickedMinimize: {}, ClickedMaximize: {}, ClickedClose: {} });

const silent = Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop });

export const WindowControls = Html.component({
	name: "WindowControls",
	model: Schema.Struct({}),
	message: WindowMessage,
	queries: { maximized: { query: Api.Maximized, args: () => ({}) } },
}).make({
	init: () => ({}),
	update: {
		ClickedMinimize: ($) => $.run(Api.Minimize.make().pipe(silent)),
		ClickedMaximize: ($) => $.run(Api.ToggleMaximized.make().pipe(silent)),
		ClickedClose: ($) => $.run(Api.Close.make().pipe(silent)),
	},
	view: (h) => {
		const maximized = AsyncResult.getOrElse(h.queries.maximized, () => false);
		return h.div.class("ml-1 flex items-center gap-0.5").children(
			IconButton(h, { label: "Minimizar" }).on("click", WindowMessage.ClickedMinimize()).children(Icon(h, Minus)),
			maximized
				? IconButton(h, { label: "Restaurar" }).on("click", WindowMessage.ClickedMaximize()).children(Icon(h, Copy, "-scale-x-100"))
				: IconButton(h, { label: "Maximizar" }).on("click", WindowMessage.ClickedMaximize()).children(Icon(h, Square)),
			IconButton(h, { label: "Fechar o app", class: "hover:bg-destructive hover:text-destructive-foreground dark:hover:bg-destructive" })
				.attr("title", "Fechar")
				.on("click", WindowMessage.ClickedClose())
				.children(Icon(h, X)),
		);
	},
}).pipe(Component.provide(Layer.mergeAll(Api.Maximized.layer, Api.Minimize.layer, Api.ToggleMaximized.layer, Api.Close.layer)));

const HeadEvents = UiSchema.TaggedEnum({ ClickedBack: {}, ToggledInfo: {} });

const HeadMessage = UiSchema.TaggedEnum({ ClickedBackButton: {}, ClickedInfoButton: {} });

const TITLE = "min-w-0 flex-1 truncate text-base font-semibold";

export const Head = Html.component({
	name: "Head",
	props: Schema.Struct({ bot: Schema.NullOr(Bot.Listed), thread: Schema.NullOr(Thread), info: Schema.Boolean }),
	model: Schema.Struct({}),
	message: HeadMessage,
	events: HeadEvents,
}).make({
	init: () => ({}),
	update: {
		ClickedBackButton: ($) => $.emit(HeadEvents.ClickedBack()),
		ClickedInfoButton: ($) => $.emit(HeadEvents.ToggledInfo()),
	},
	view: (h) => {
		const { bot, thread, info } = h.props;
		if (thread !== null) {
			return h.header.class("drag flex h-bar shrink-0 items-center gap-3 border-b pr-3 pl-3").children(
				IconButton(h, { label: "Voltar" }).on("click", HeadMessage.ClickedBackButton()).children(Icon(h, ArrowLeft)),
				h.h2.class(TITLE).children(`${thread.asker} e ${thread.peer}`),
				WindowControls(h, {}),
			);
		}
		return h.header.class("drag flex h-bar shrink-0 items-center gap-3 border-b pr-3 pl-5").children(
			h.h2.class(TITLE).children(bot?.name ?? "", bot !== null && h.span.class("sr-only").children(`, ${STATE_LABELS[bot.state.kind]}`)),
			bot !== null && IconButton(h, { label: "Sobre o bot" })
				.attr("aria-pressed", info ? "true" : "false")
				.on("click", HeadMessage.ClickedInfoButton())
				.children(Icon(h, BotGlyph)),
			WindowControls(h, {}),
		);
	},
});
