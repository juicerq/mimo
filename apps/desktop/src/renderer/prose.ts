import * as Markdown from "effect/ui/html/Markdown";
import * as MarkdownParser from "effect/ui/html/MarkdownParser";
import type * as Html from "effect/ui/html/Html";

const link = <M>(h: Html.H<M>, link: Markdown.Link, content: Markdown.InlineContent<M>) =>
	h.a.attr("href", link.url).attr("target", "_blank").attr("rel", "noreferrer").children(content);

export const Prose = <M>(h: Html.H<M>, text: string) => {
	const { document } = MarkdownParser.parseMarkdownLenient(text, { islands: {} });
	return Markdown.viewBlocks(h, document, { views: { Link: link } });
};
