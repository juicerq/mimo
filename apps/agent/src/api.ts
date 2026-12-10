import * as Bot from "@mimo/contracts/bot";
import * as Conversation from "@mimo/contracts/conversation";
import { AgentRpcs } from "@mimo/contracts/rpcs";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Actions from "./actions.ts";
import * as Bots from "./bots.ts";
import * as Browser from "./browser.ts";
import * as Conversations from "./conversations.ts";
import * as Gmail from "./gmail.ts";
import * as Logins from "./logins.ts";
import * as Preferences from "./preferences.ts";
import * as Providers from "./providers.ts";
import * as Records from "./records.ts";

const refused = (error: { readonly message: string }) => new Conversation.Refused({ reason: error.message });

export const layer = AgentRpcs.toLayer(Effect.gen(function* () {
	const preferences = yield* Preferences.Service;
	const bots = yield* Bots.Service;
	const conversations = yield* Conversations.Service;
	const records = yield* Records.Service;
	const providers = yield* Providers.Service;
	const logins = yield* Logins.Service;
	const gmail = yield* Gmail.Service;
	const browser = yield* Browser.Service;
	const actions = yield* Actions.Service;
	const reactivity = yield* Reactivity.Reactivity;

	const found = Effect.fn("Api.found")(function* (botId: Bot.Id) {
		const bot = yield* bots.read(botId);
		if (Option.isNone(bot)) {
			return yield* new Bot.Missing({ id: botId });
		}
		return bot.value;
	});

	const listed = Effect.gen(function* () {
		const all = yield* bots.list;
		const last = yield* records.lastMessages.pipe(Effect.orElseSucceed((): ReadonlyMap<string, Bot.LastMessage> => new Map()));
		return yield* Effect.forEach(all, (bot) => conversations.state(bot.id).pipe(Effect.map((state): Bot.Listed => ({
			id: bot.id,
			name: bot.name,
			createdAt: bot.createdAt,
			state,
			last: last.get(bot.id) ?? null,
		}))));
	});

	return AgentRpcs.of({
		"Preferences.read": () => preferences.read,
		"Preferences.save": (changes) => preferences.save(changes),

		"Bots.watch": () => reactivity.stream(["bots", "records"], listed),
		"Bots.create": Effect.fn("Api.createBot")(function* ({ name }) {
			const model = yield* providers.initial.pipe(Effect.mapError(refused));
			return yield* bots.create({ name, model });
		}),
		"Bots.delete": Effect.fn("Api.deleteBot")(function* ({ botId }) {
			const bot = yield* found(botId);
			yield* conversations.forget(botId);
			yield* bots.remove(botId).pipe(
				Effect.andThen(actions.record({ kind: "delete_bot", botId, summary: bot.name }, { result: "ok" })),
				Effect.ensuring(conversations.release(botId)),
			);
		}),

		"Bot.read": ({ botId }) => found(botId),
		"Bot.models": () => providers.catalog,
		"Bot.selectModel": Effect.fn("Api.selectModel")(function* ({ botId, model }) {
			yield* found(botId);
			yield* providers.describe(model).pipe(Effect.mapError(refused));
			return yield* bots.update(botId, { model });
		}),
		"Bot.setPurpose": ({ botId, purpose }) => bots.update(botId, { purpose: purpose || null }),

		"Conversation.watch": (chat) => conversations.watch(chat),
		"Conversation.send": Effect.fn("Api.send")(function* ({ botId, id, text, images }) {
			if (text.length === 0 && images.length === 0) {
				return yield* new Conversation.Refused({ reason: "Escreva alguma coisa ou cole uma imagem." });
			}
			yield* conversations.send(botId, id, text, images);
		}),
		"Conversation.answer": ({ botId, id, approved }) => conversations.answer(botId, id, approved),
		"Conversation.cancel": ({ botId }) => conversations.cancel(botId),

		"Providers.accounts": () => providers.accounts,

		"Login.watch": () => logins.watch,
		"Login.start": ({ target }) => logins.start(target),
		"Login.answer": ({ target, text }) => logins.answer(target, text),
		"Login.cancel": ({ target }) => logins.cancel(target),

		"Gmail.accounts": () => gmail.accounts,
		"Gmail.disconnect": ({ email }) => gmail.disconnect(Option.some(email)).pipe(Effect.mapError(refused)),

		"Browser.watch": () => browser.watch,
		"Browser.present": ({ botId, open }) => browser.present(botId, open),
		"Browser.answer": ({ botId, helped }) => browser.answer(botId, helped),
	});
}));
