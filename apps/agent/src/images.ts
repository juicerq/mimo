import type * as Bot from "@mimo/contracts/bot";
import type * as Conversation from "@mimo/contracts/conversation";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Home from "./home.ts";
import type * as Provider from "./provider.ts";
import * as Transcript from "./transcript.ts";

const EXTENSIONS: Readonly<Record<string, string>> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/gif": "gif",
	"image/webp": "webp",
};

const MIME_TYPES: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
};

export class Refused extends Schema.TaggedError<Refused>()("Images.Refused", {
	reason: Schema.String,
}) {
	override get message(): string {
		return this.reason;
	}
}

export interface Interface {
	readonly save: (botId: Bot.Id, pasted: Conversation.Pasted) => Effect.Effect<string, Refused>;
	readonly file: (botId: Bot.Id, name: string) => string;
	readonly pictures: (botId: Bot.Id, names: readonly string[]) => Effect.Effect<readonly Provider.Picture[]>;
}

export class Service extends Context.Service<Service, Interface>()("Images.Service") {}

const make = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const home = yield* Home.Service;
	const digest = yield* Digest.Digest;

	const file = (botId: Bot.Id, name: string) => home.data("bots", botId, "images", name);

	const save = Effect.fn("Images.save")(function* (botId: Bot.Id, pasted: Conversation.Pasted) {
		const extension = EXTENSIONS[pasted.mimeType];
		if (!extension) {
			return yield* new Refused({ reason: "Este tipo de imagem não entra na conversa." });
		}
		const bytes = yield* Effect.fromResult(Base64.decode(pasted.data)).pipe(Effect.mapError(() => new Refused({ reason: "A imagem colada está corrompida." })));
		const name = `${(yield* digest.digestHex(Digest.sha256, bytes)).slice(0, 16)}.${extension}`;
		const path = file(botId, name);
		yield* fs.makeDirectory(home.data("bots", botId, "images"), { recursive: true, mode: 0o700 }).pipe(Effect.orDie);
		yield* fs.writeFile(path, bytes, { mode: 0o600 }).pipe(Effect.orDie);
		return name;
	});

	const pictures = Effect.fn("Images.pictures")(function* (botId: Bot.Id, names: readonly string[]) {
		const found = yield* Effect.forEach(names.filter(Transcript.isImageName), (name) => {
			const path = file(botId, name);
			const mimeType = MIME_TYPES[name.split(".").at(-1) ?? ""];
			if (!mimeType) {
				return Effect.succeed([]);
			}
			return fs.exists(path).pipe(
				Effect.map((exists): readonly Provider.Picture[] => exists ? [{ path, mimeType }] : []),
				Effect.orElseSucceed(() => []),
			);
		});
		return found.flat();
	});

	return Service.of({ save, file, pictures });
});

export const layer = Layer.effect(Service, make);
