import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as Markdown from "effect/ui/html/Markdown";
import * as MarkdownParser from "effect/ui/html/MarkdownParser";
import type * as Html from "effect/ui/html/Html";
import { Highlighted } from "./highlight.ts";
import { Icon } from "./ui.ts";

const COPIED = "1500 millis";
const COPY =
	"group/copy grid size-6 place-items-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-copied:text-success";

const CopyCode = Mount.make("CopyCode", {}, (node: HTMLButtonElement) =>
	Stream.fromEventListener(node, "click").pipe(
		Stream.runForEach(() =>
			Effect.tryPromise({
				try: () => navigator.clipboard.writeText(node.closest("[data-code]")?.querySelector("code")?.textContent ?? ""),
				catch: () => "clipboard",
			}).pipe(
				Effect.andThen(Effect.sync(() => node.setAttribute("data-copied", ""))),
				Effect.andThen(Effect.sleep(COPIED)),
				Effect.andThen(Effect.sync(() => node.removeAttribute("data-copied"))),
				Effect.ignore,
			),
		),
		Effect.as(Component.noop),
	),
);

const link = <M>(h: Html.H<M>, link: Markdown.Link, content: Markdown.InlineContent<M>) =>
	h.a.attr("href", link.url).attr("target", "_blank").attr("rel", "noreferrer").children(content);

const code = <M>(h: Html.H<M>, { language, value }: Markdown.CodeBlock) =>
	h.div.attr("data-code", "").class("group/code overflow-hidden rounded-xl bg-background").children(
		h.div.class("flex h-8 items-center justify-between pr-1.5 pl-3.5 text-xs text-muted-foreground").children(
			h.span.children(Option.getOrElse(language, () => "")),
			h.button
				.attrs({ type: "button", "aria-label": "Copiar código", title: "Copiar código" })
				.class(COPY)
				.onMount(CopyCode())
				.children(Icon(h, "copy", "size-4 group-data-copied/copy:hidden"), Icon(h, "check", "hidden size-4 group-data-copied/copy:block")),
		),
		h.pre.children(h.code.children(Highlighted(h, language, value))),
	);

const table = <M>(h: Html.H<M>, _table: Markdown.Table, header: Parameters<Markdown.Views<M>["Table"]>[2], rows: Parameters<Markdown.Views<M>["Table"]>[3]) =>
	h.div.class("overflow-x-auto").children(h.table.children(h.thead.children(header), h.tbody.children(rows)));

interface Section {
	readonly table: boolean;
	readonly document: Markdown.Document;
}

export const sections = (text: string): readonly Section[] =>
	MarkdownParser.parseMarkdownLenient(text, { islands: {} }).document.blocks.reduce<readonly Section[]>((found, block) => {
		const last = found.at(-1);
		if (block._tag !== "Table" && last !== undefined && !last.table) {
			return [...found.slice(0, -1), { table: false, document: { blocks: [...last.document.blocks, block] } }];
		}
		return [...found, { table: block._tag === "Table", document: { blocks: [block] } }];
	}, []);

export const Prose = <M>(h: Html.H<M>, section: Section) => Markdown.viewBlocks(h, section.document, { views: { Link: link, CodeBlock: code, Table: table } });
