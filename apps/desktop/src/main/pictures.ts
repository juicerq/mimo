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
			return new Response(file.body, { status: file.status, headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": PAGE_POLICY } });
		})),
		() => Effect.sync(() => protocol.unhandle(SCHEME)),
	);
}));
