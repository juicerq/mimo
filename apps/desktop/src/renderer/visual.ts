import * as Bot from "@mimo/contracts/bot";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Divider } from "./divider.ts";
import { cx, Icon, IconButton } from "./ui.ts";

const SCHEME = "mimo-image";
const TOKENS = ["background", "foreground", "muted", "muted-foreground", "border", "primary", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5"] as const;
const LOWEST = 72;
const TALLEST = 520;
const FULLEST = 4000;
const UNTITLED = "Página";
const ACTION = "cursor-pointer rounded text-muted-foreground hover:text-foreground focus-visible:outline-2";
const BESIDE = "relative page-width flex shrink-0 flex-col border-l bg-background";
const BESIDE_WIDTH = "[--page-default:48%]";
const BESIDE_WIDTH_TIGHT = "[--page-default:42%]";

export const Mode = Schema.Literals(["beside", "full"]);
export type Mode = typeof Mode.Type;

export const Shown = Schema.Struct({ botId: Bot.Id, name: Schema.String });
export type Shown = typeof Shown.Type;

const Report = Schema.Struct({ type: Schema.Literal("mimo:page"), height: Schema.Number, title: Schema.String });
const decodeReport = Schema.decodeUnknownOption(Report);

const sourceOf = (botId: Bot.Id, name: string): string => `${SCHEME}://${botId}/${name}`;

const themeOf = () => {
	const root = getComputedStyle(document.documentElement);
	const tokens: Record<string, string> = Object.fromEntries(TOKENS.map((name) => [name, root.getPropertyValue(`--${name}`).trim()]));
	tokens.muted = `color-mix(in oklab, ${tokens.foreground ?? "currentColor"} 18%, transparent)`;
	tokens.font = getComputedStyle(document.body).fontFamily;
	return { type: "mimo:theme", tokens, scheme: document.documentElement.classList.contains("dark") ? "dark" : "light" };
};

const Bridge = Mount.makeStream("Bridge", { args: { tallest: Schema.Number } }, (node: HTMLIFrameElement, { tallest }) =>
	Stream.callback<string>((queue) =>
		Effect.acquireRelease(
			Effect.sync(() => {
				const post = () => node.contentWindow?.postMessage(themeOf(), "*");
				const listen = (event: MessageEvent) => {
					if (event.source !== node.contentWindow) {
						return;
					}
					Option.match(decodeReport(event.data), {
						onNone: () => {},
						onSome: (report) => {
							if (tallest > 0) {
								node.style.height = `${Math.min(tallest, Math.max(LOWEST, report.height))}px`;
							}
							Queue.offerUnsafe(queue, report.title);
						},
					});
				};
				const observer = new MutationObserver(post);
				observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
				window.addEventListener("message", listen);
				node.addEventListener("load", post);
				post();
				return { post, listen, observer };
			}),
			({ post, listen, observer }) =>
				Effect.sync(() => {
					observer.disconnect();
					window.removeEventListener("message", listen);
					node.removeEventListener("load", post);
				}),
		),
	),
);

const SIZES = { chat: "block h-40 w-full", beside: "block min-h-0 w-full flex-1", full: "block h-40 w-full max-w-5xl shrink-0" } as const;
const HEIGHTS = { chat: TALLEST, beside: 0, full: FULLEST } as const;

const frame = <M>(h: Html.H<M>, shown: Shown, place: keyof typeof SIZES, titled: (title: string) => M) =>
	h.iframe
		.key(shown.name)
		.attrs({ src: sourceOf(shown.botId, shown.name), sandbox: "allow-scripts", title: "Visual enviado pelo bot" })
		.class(SIZES[place])
		.onMount(Bridge({ tallest: HEIGHTS[place] }).pipe(Mount.map(titled)));

const FrameMessage = UiSchema.TaggedEnum({ Titled: { title: Schema.String }, Clicked: { mode: Mode } });
const FrameEvents = UiSchema.TaggedEnum({ Opened: { name: Schema.String, mode: Mode } });

export const Frame = Html.component({
	name: "Frame",
	props: Schema.Struct({ botId: Bot.Id, name: Schema.String, beside: Schema.Boolean }),
	model: Schema.Struct({ title: Schema.String }),
	message: FrameMessage,
	events: FrameEvents,
}).make({
	init: () => ({ title: "" }),
	update: {
		Titled: ($, { title }) => $.evolve({ title }),
		Clicked: ($, { mode }) => $.emit(FrameEvents.Opened({ name: $.props.name, mode })),
	},
	view: (h, model) => {
		const title = model.title || UNTITLED;
		if (h.props.beside) {
			return h.p.class("mt-1.5 text-xs text-muted-foreground").children(model.title === "" ? "Aberto ao lado" : `${model.title} · aberto ao lado`);
		}
		return h.figure.class("mt-1.5 w-full max-w-[min(100%,48rem)] overflow-hidden rounded-2xl rounded-bl-sm bg-muted").children(
			h.figcaption.class("flex items-center gap-3 px-4 pt-2.5 text-xs").children(
				h.span.class("min-w-0 flex-1 truncate font-medium").children(title),
				h.button.attr("type", "button").class(ACTION).on("click", FrameMessage.Clicked({ mode: "beside" })).children("Abrir ao lado"),
				h.button.attr("type", "button").class(ACTION).on("click", FrameMessage.Clicked({ mode: "full" })).children("Tela cheia"),
			),
			frame(h, { botId: h.props.botId, name: h.props.name }, "chat", (next) => FrameMessage.Titled({ title: next })),
		);
	},
});

const PanelMessage = UiSchema.TaggedEnum({ Titled: { title: Schema.String }, ClickedFull: {}, ClickedClose: {} });
const PanelEvents = UiSchema.TaggedEnum({ Closed: {}, Expanded: {} });

export const Panel = Html.component({
	name: "Panel",
	props: Schema.Struct({ shown: Shown, full: Schema.Boolean, tight: Schema.Boolean }),
	model: Schema.Struct({ title: Schema.String }),
	message: PanelMessage,
	events: PanelEvents,
}).make({
	init: () => ({ title: "" }),
	update: {
		Titled: ($, { title }) => $.evolve({ title }),
		ClickedFull: ($) => $.emit(PanelEvents.Expanded()),
		ClickedClose: ($) => $.emit(PanelEvents.Closed()),
	},
	view: (h, model) => {
		const { shown, full, tight } = h.props;
		const title = model.title || UNTITLED;
		return h.section
			.attrs({ "aria-label": title, ...(full ? { role: "dialog", "aria-modal": "true" } : {}) })
			.class(full ? "fixed inset-0 z-50 flex flex-col bg-background" : cx(BESIDE, tight ? BESIDE_WIDTH_TIGHT : BESIDE_WIDTH))
			.children(
				!full && Divider(h, "page"),
				h.header.class("flex h-11 shrink-0 items-center gap-3 border-b pr-2 pl-4 text-sm").children(
					h.span.class("min-w-0 flex-1 truncate font-medium").children(title),
					!full && h.button.attr("type", "button").class(`${ACTION} text-xs`).on("click", PanelMessage.ClickedFull()).children("Tela cheia"),
					IconButton(h, { label: full ? "Sair da tela cheia" : "Fechar" }).on("click", PanelMessage.ClickedClose()).children(Icon(h, "close")),
				),
				full
					? h.div.class("flex min-h-0 flex-1 items-center-safe justify-center overflow-auto px-10 py-8").children(frame(h, shown, "full", (next) => PanelMessage.Titled({ title: next })))
					: frame(h, shown, "beside", (next) => PanelMessage.Titled({ title: next })),
			);
	},
});
