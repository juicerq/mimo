import * as Bot from "@mimo/contracts/bot";
import * as Images from "@agent/images.ts";
import * as Transcript from "@agent/transcript.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { net, protocol } from "electron";
import { pathToFileURL } from "node:url";

const SCHEME = "mimo-image";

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
			if (!isBot(url.hostname) || !Transcript.isImageName(name)) {
				return new Response("", { status: 404 });
			}
			return await net.fetch(pathToFileURL(images.file(url.hostname, name)).toString());
		})),
		() => Effect.sync(() => protocol.unhandle(SCHEME)),
	);
}));
