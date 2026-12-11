import type * as Bot from "@mimo/contracts/bot";
import * as Conversation from "@mimo/contracts/conversation";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Home from "./home.ts";
import type * as Provider from "./provider.ts";
import * as Transcript from "./transcript.ts";

const EXTENSIONS: Readonly<Record<string, string>> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/gif": "gif",
	"image/webp": "webp",
	"video/mp4": "mp4",
	"video/webm": "webm",
	"video/quicktime": "mov",
};

const MEGABYTE = 1_000_000;

interface Kind {
	readonly stored: string;
	readonly limit: number;
}

const KINDS: Readonly<Record<string, Kind>> = {
	png: { stored: "png", limit: 20 * MEGABYTE },
	jpg: { stored: "jpg", limit: 20 * MEGABYTE },
	jpeg: { stored: "jpg", limit: 20 * MEGABYTE },
	gif: { stored: "gif", limit: 20 * MEGABYTE },
	webp: { stored: "webp", limit: 20 * MEGABYTE },
	mp4: { stored: "mp4", limit: 64 * MEGABYTE },
	webm: { stored: "webm", limit: 64 * MEGABYTE },
	mov: { stored: "mov", limit: 64 * MEGABYTE },
	html: { stored: "html", limit: 4 * MEGABYTE },
};

const MIME_TYPES: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
};

class Refused extends Schema.TaggedError<Refused>()("Images.Refused", {
	reason: Schema.String,
}) {
	override get message(): string {
		return this.reason;
	}
}

type Attachment = { readonly kind: "media"; readonly name: string } | { readonly kind: "file"; readonly path: string };

export interface Interface {
	readonly attach: (botId: Bot.Id, source: string) => Effect.Effect<Attachment, Refused>;
	readonly save: (botId: Bot.Id, pasted: Conversation.Pasted) => Effect.Effect<string, Refused>;
	readonly keep: (botId: Bot.Id, source: string) => Effect.Effect<string, Refused>;
	readonly path: (botId: Bot.Id, names: readonly string[]) => readonly string[];
	readonly file: (botId: Bot.Id, name: string) => string;
	readonly pictures: (botId: Bot.Id, names: readonly string[]) => Effect.Effect<readonly Provider.Picture[]>;
	readonly videos: (botId: Bot.Id, names: readonly string[]) => Effect.Effect<readonly string[]>;
}

export class Service extends Context.Service<Service, Interface>()("Images.Service") {}

const make = Effect.gen(function* () {
	const fs = yield* FileSystem.FileSystem;
	const platform = yield* Path.Path;
	const home = yield* Home.Service;
	const digest = yield* Digest.Digest;

	const file = (botId: Bot.Id, name: string) => home.data("bots", botId, "images", name);

	const store = Effect.fnUntraced(function* (botId: Bot.Id, bytes: Uint8Array, extension: string) {
		const name = `${(yield* digest.digestHex(Digest.sha256, bytes)).slice(0, 16)}.${extension}`;
		yield* fs.makeDirectory(home.data("bots", botId, "images"), { recursive: true, mode: 0o700 }).pipe(Effect.orDie);
		yield* fs.writeFile(file(botId, name), bytes, { mode: 0o600 }).pipe(Effect.orDie);
		return name;
	});

	const save = Effect.fn("Images.save")(function* (botId: Bot.Id, pasted: Conversation.Pasted) {
		const extension = EXTENSIONS[pasted.mimeType];
		if (!extension) {
			return yield* new Refused({ reason: "Este tipo de arquivo não entra na conversa." });
		}
		const bytes = yield* Effect.fromResult(Base64.decode(pasted.data)).pipe(Effect.mapError(() => new Refused({ reason: "O arquivo anexado está corrompido." })));
		return yield* store(botId, bytes, extension);
	});

	const keep = Effect.fn("Images.keep")(function* (botId: Bot.Id, source: string) {
		if (!platform.isAbsolute(source)) {
			return yield* new Refused({ reason: `Use o caminho completo do arquivo, e não ${source}.` });
		}
		const kind = KINDS[platform.extname(source).slice(1).toLowerCase()];
		if (!kind) {
			return yield* new Refused({ reason: `Não anexo ${platform.basename(source)}. Aceito imagem (png, jpg, gif, webp), vídeo (mp4, webm, mov) e página .html.` });
		}
		const info = yield* fs.stat(source).pipe(Effect.mapError(() => new Refused({ reason: `Não achei o arquivo ${source}.` })));
		if (info.type !== "File") {
			return yield* new Refused({ reason: `${source} não é um arquivo.` });
		}
		if (info.size > BigInt(kind.limit)) {
			return yield* new Refused({ reason: `${platform.basename(source)} passa do limite de ${kind.limit / MEGABYTE} MB.` });
		}
		const bytes = yield* fs.readFile(source).pipe(Effect.mapError(() => new Refused({ reason: `Não consegui ler ${source}.` })));
		return yield* store(botId, bytes, kind.stored);
	});

	const attach = Effect.fn("Images.attach")(function* (botId: Bot.Id, source: string) {
		if (!platform.isAbsolute(source)) {
			return yield* new Refused({ reason: `Use o caminho completo do arquivo, e não ${source}.` });
		}
		if (KINDS[platform.extname(source).slice(1).toLowerCase()]) {
			return { kind: "media", name: yield* keep(botId, source) } satisfies Attachment;
		}
		const info = yield* fs.stat(source).pipe(Effect.mapError(() => new Refused({ reason: `Não achei o arquivo ${source}.` })));
		if (info.type !== "File") {
			return yield* new Refused({ reason: `${source} não é um arquivo.` });
		}
		return { kind: "file", path: platform.normalize(source) } satisfies Attachment;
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

	const videos = Effect.fn("Images.videos")(function* (botId: Bot.Id, names: readonly string[]) {
		const found = yield* Effect.forEach(names.filter((name) => Conversation.isVideoName(name) && Transcript.isMediaName(name)), (name) => {
			const path = file(botId, name);
			return fs.exists(path).pipe(
				Effect.map((exists): readonly string[] => exists ? [path] : []),
				Effect.orElseSucceed((): readonly string[] => []),
			);
		});
		return found.flat();
	});

	return Service.of({ attach, save, keep, path: (botId, names) => names.map((name) => file(botId, name)), file, pictures, videos });
});

export const layer = Layer.effect(Service, make);
