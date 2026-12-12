import * as Bot from "@mimo/contracts/bot";
import * as Contract from "@mimo/contracts/whatsapp";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Home from "./home.ts";

export interface Device {
	readonly status: () => Contract.Status;
	readonly chats: () => readonly Contract.Chat[];
	readonly connect: () => Promise<void>;
	readonly disconnect: () => Promise<void>;
	readonly close: () => Promise<void>;
	readonly latest: (chat: string) => number;
	readonly read: (chat: string, limit: number) => readonly unknown[];
	readonly download: (chat: string, id: string) => Promise<string>;
	readonly send: (chat: string, text: string) => Promise<string>;
}

export class Transport extends Context.Service<Transport, {
	readonly make: (path: string, notify: () => void) => Device;
}>()("Whatsapp.Transport") {}

const Grant = Schema.Struct({
	botId: Bot.Id, chat: Schema.String, prompt: Schema.NullOr(Schema.String), cursor: Schema.Number, revision: Schema.String,
});
const decode = Schema.decodeUnknownEffect(Schema.Array(Grant));
const missing = "Conversa indisponível. Confira a conexão e o acesso deste bot em Configurações → Aplicativos → WhatsApp.";
const failed = () => "Não consegui abrir os dados locais do WhatsApp. Confira a conexão e o cofre do sistema.";
const access = <A>(read: () => A) => Effect.try({ try: read, catch: failed });

const make = Effect.gen(function* () {
	const home = yield* Home.Service;
	const sql = yield* SqlClient.SqlClient;
	const random = yield* SecureRandom.SecureRandom;
	const transport = yield* Transport;
	const updates = yield* PubSub.sliding<boolean>(1);
	const run = yield* FiberSet.makeRuntime();
	const device = yield* Effect.acquireRelease(
		Effect.sync(() => transport.make(home.data("whatsapp"), () => { run(PubSub.publish(updates, true)); })),
		(current) => Effect.promise(() => current.close()),
	);

	const grants = sql`SELECT * FROM whatsapp_access`.pipe(Effect.flatMap(decode), Effect.orDie);
	const settings = Effect.gen(function* () {
		const all = yield* grants;
		const chats = (yield* access(device.chats)).map((chat) => ({
			...chat, bots: all.filter((item) => item.chat === chat.id).map((item) => item.botId),
		}));
		return { ...device.status(), chats };
	});

	const change = Effect.fn("Whatsapp.change")(function* (input: Contract.Change) {
		switch (input.action) {
			case "connect":
				return yield* Effect.tryPromise({ try: device.connect, catch: failed });
			case "disconnect":
				yield* sql`DELETE FROM whatsapp_access`.pipe(Effect.orDie);
				return yield* Effect.tryPromise({ try: device.disconnect, catch: () => "Remova também o dispositivo no WhatsApp do celular." });
			case "access":
				if (!input.allow) {
					yield* sql`DELETE FROM whatsapp_access WHERE botId = ${input.botId} AND chat = ${input.chat}`.pipe(Effect.orDie);
					return;
				}
				if (!(yield* access(device.chats)).some((chat) => chat.id === input.chat)) {
					return yield* Effect.fail(missing);
				}
				yield* sql`INSERT OR IGNORE INTO whatsapp_access(botId, chat, revision) VALUES (${input.botId}, ${input.chat}, ${yield* random.uuidV4()})`.pipe(Effect.orDie);
		}
	});

	const list = Effect.fn("Whatsapp.list")(function* (botId: Bot.Id) {
		const all = (yield* grants).filter((grant) => grant.botId === botId);
		return (yield* access(device.chats)).flatMap((chat) => {
			const grant = all.find((item) => item.chat === chat.id);
			if (!grant) {
				return [];
			}
			return [{ ...chat, watching: grant.prompt }];
		});
	});

	const allowed = Effect.fnUntraced(function* (botId: Bot.Id, id: string) {
		const found = (yield* list(botId)).find((chat) => chat.id === id);
		if (!found) {
			return yield* Effect.fail(missing);
		}
		return found;
	});

	const read = Effect.fn("Whatsapp.read")(function* (botId: Bot.Id, id: string, limit: number) {
		yield* allowed(botId, id);
		return yield* access(() => device.read(id, limit));
	});

	const download = Effect.fn("Whatsapp.download")(function* (botId: Bot.Id, chat: string, id: string) {
		yield* allowed(botId, chat);
		return yield* Effect.tryPromise({ try: () => device.download(chat, id), catch: () => "Não consegui baixar. Use uma imagem ou documento disponível de até 16 MB." });
	});

	const send = Effect.fn("Whatsapp.send")(function* (botId: Bot.Id, id: string, text: string) {
		yield* allowed(botId, id);
		return yield* Effect.tryPromise({ try: () => device.send(id, text), catch: () => "Envio não confirmado. Confira no WhatsApp antes de tentar de novo." });
	});

	const watch = Effect.fn("Whatsapp.watch")(function* (botId: Bot.Id, id: string, prompt: string | null) {
		yield* allowed(botId, id);
		const cursor = yield* access(() => device.latest(id));
		const changed = yield* sql`UPDATE whatsapp_access SET prompt = ${prompt}, cursor = ${cursor}, revision = ${yield* random.uuidV4()}
			WHERE botId = ${botId} AND chat = ${id} RETURNING chat`.pipe(Effect.orDie);
		if (!changed.length) {
			return yield* Effect.fail(missing);
		}
	});

	const pending = Effect.gen(function* () {
		const all = yield* grants;
		return yield* access(() => all.flatMap(({ botId, chat, prompt, revision, cursor }) => {
			if (!prompt) {
				return [];
			}
			const latest = device.latest(chat);
			if (latest <= cursor) {
				return [];
			}
			return [{ botId, chat, prompt, revision, latest }];
		}));
	});
	const complete = (revision: string, latest: number) => sql`UPDATE whatsapp_access SET cursor = max(cursor, ${latest})
		WHERE revision = ${revision}`.pipe(Effect.asVoid, Effect.orDie);

	return { settings, change, list, allowed, read, download, send, watch, pending, complete, updates: Stream.fromPubSub(updates) };
});

export class Service extends Context.Service<Service, Effect.Success<typeof make>>()("Whatsapp.Service") {}
export const layer = Layer.effect(Service, make);
