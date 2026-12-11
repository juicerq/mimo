import * as Bot from "@mimo/contracts/bot";
import * as Conversation from "@mimo/contracts/conversation";
import * as Images from "@agent/images.ts";
import * as Transcript from "@agent/transcript.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { net, protocol } from "electron";
import { pathToFileURL } from "node:url";

const SCHEME = "mimo-image";
const PAGE_POLICY = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:";

const PAGE_HEAD = `<style>
:root{color-scheme:light dark}
html,body{margin:0;background:transparent}
html{scrollbar-width:thin;scrollbar-gutter:stable}
body{padding:14px 16px;color:var(--mimo-foreground,CanvasText);font:13px/1.55 var(--mimo-font,system-ui,sans-serif);font-variant-numeric:tabular-nums}
table{border-collapse:collapse}
th,td{border-bottom:1px solid var(--mimo-border,#8884);padding:6px 16px 6px 0;text-align:left}
th{font-weight:500;color:var(--mimo-muted-foreground,GrayText)}
</style>
<script>
(() => {
	const root = document.documentElement;
	const send = () => {
		if (!document.body) return;
		const height = Math.ceil(document.body.getBoundingClientRect().height);
		parent.postMessage({ type: "mimo:page", height, title: document.title.trim() }, "*");
	};
	addEventListener("message", (event) => {
		const data = event.data;
		if (event.source !== parent || data === null || typeof data !== "object" || data.type !== "mimo:theme") return;
		for (const [name, value] of Object.entries(data.tokens)) root.style.setProperty("--mimo-" + name, String(value));
		root.style.colorScheme = data.scheme === "dark" ? "dark" : "light";
		send();
	});
	addEventListener("DOMContentLoaded", () => {
		new ResizeObserver(send).observe(document.body);
		send();
	});
	addEventListener("load", send);
})();
</script>
`;

const DOCTYPE = /^\s*<!doctype[^>]*>/iu;

const withHead = (page: string): string => {
	const doctype = DOCTYPE.exec(page)?.[0] ?? "";
	return `${doctype || "<!doctype html>"}${PAGE_HEAD}${page.slice(doctype.length)}`;
};

const isBot = Schema.is(Bot.Id);

export function claim(): void {
	protocol.registerSchemesAsPrivileged([
		{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
	]);
}

export const layer = Layer.effectDiscard(Effect.gen(function* () {
	const images = yield* Images.Service;
	yield* Effect.acquireRelease(
		Effect.sync(() => protocol.handle(SCHEME, async (request) => {
			const url = new URL(request.url);
			const name = url.pathname.slice(1);
			if (!isBot(url.hostname) || !Transcript.isMediaName(name)) {
				return new Response("", { status: 404 });
			}
			const file = await net.fetch(pathToFileURL(images.file(url.hostname, name)).toString(), { headers: request.headers, bypassCustomProtocolHandlers: true });
			if (!Conversation.isPageName(name)) {
				return file;
			}
			if (!file.ok) {
				return file;
			}
			return new Response(withHead(await file.text()), { status: file.status, headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": PAGE_POLICY } });
		})),
		() => Effect.sync(() => protocol.unhandle(SCHEME)),
	);
}));
