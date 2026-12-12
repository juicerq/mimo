import * as Bot from "@mimo/contracts/bot";
import * as Conversation from "@mimo/contracts/conversation";
import { AgentRpcs } from "@mimo/contracts/rpcs";
import * as Usage from "@mimo/contracts/usage";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Actions from "./actions.ts";
import * as Bots from "./bots.ts";
import * as Browser from "./browser.ts";
import * as Conversations from "./conversations.ts";
import * as Gmail from "./gmail.ts";
import * as Logins from "./logins.ts";
import * as Memory from "./memory.ts";
import * as Preferences from "./preferences.ts";
import * as Profiles from "./profiles.ts";
import * as Providers from "./providers.ts";
import * as WhatsApp from "./whatsapp.ts";
import * as Records from "./records.ts";
import * as Search from "./search.ts";
import * as Startup from "./startup.ts";

const DAY = 86_400_000;

const refused = (error: { readonly message: string }) => new Conversation.Refused({ reason: error.message });

export const layer = AgentRpcs.toLayer(Effect.gen(function* () {
	const preferences = yield* Preferences.Service;
	const memory = yield* Memory.Service;
	const bots = yield* Bots.Service;
	const conversations = yield* Conversations.Service;
	const whatsapp = yield* WhatsApp.Service;
	const records = yield* Records.Service;
	const providers = yield* Providers.Service;
	const logins = yield* Logins.Service;
	const gmail = yield* Gmail.Service;
	const browser = yield* Browser.Service;
	const profiles = yield* Profiles.Service;
	const actions = yield* Actions.Service;
	const startup = yield* Startup.Service;
	const reactivity = yield* Reactivity.Reactivity;

	const found = Effect.fn("Api.found")(function* (botId: Bot.Id) {
		const bot = yield* bots.read(botId);
		if (Option.isNone(bot)) {
			return yield* new Bot.Missing({ id: botId });
		}
		return bot.value;
	});

	const listed = Effect.gen(function* () {
		const all = yield* conversations.listed;
		const last = yield* records.lastMessages.pipe(Effect.orDie);
		return all.map(({ bot, state }): Bot.Listed => ({
			id: bot.id,
			name: bot.name,
			createdAt: bot.createdAt,
			state,
			last: last.get(bot.id) ?? null,
		}));
	});

	return AgentRpcs.of({
		"Startup.settle": () => startup.settle,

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

		"Memory.watch": ({ botId, query, limit }) => memory.watch(botId, query, limit),
		"Memory.change": Effect.fn("Api.changeMemory")(function* ({ botId, change }) {
			yield* found(botId);
			yield* memory.change(botId, change).pipe(Effect.mapError(refused));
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
		"Conversation.earlier": ({ chat, before, until }) => conversations.earlier(chat, { before, ...until !== undefined && { until } }),
		"Conversation.preparing": (chat) => conversations.preparing(chat),
		"Conversation.send": Effect.fn("Api.send")(function* ({ botId, id, text, images }) {
			if (text.length === 0 && images.length === 0) {
				return yield* new Conversation.Refused({ reason: "Escreva alguma coisa ou cole uma imagem." });
			}
			yield* conversations.send(botId, id, text, images);
		}),
		"Conversation.answer": ({ botId, id, approved, answers }) => conversations.answer(botId, id, { approved, answers: answers ?? {} }),
		"Conversation.cancel": ({ botId }) => conversations.cancel(botId),

		"Search.run": Effect.fn("Api.search")(function* ({ query }) {
			const all = yield* bots.list;
			const rows = yield* records.spoken();
			return Search.run({ bots: all.map((bot) => ({ id: bot.id, name: bot.name, purpose: bot.purpose })), rows, query });
		}, Effect.orDie),

		"Providers.accounts": () => providers.accounts,
		"Providers.disconnect": ({ account }) => providers.disconnect(account).pipe(Effect.mapError(refused)),
		"Providers.rename": ({ account, name }) => providers.rename(account, name).pipe(Effect.mapError(refused)),

		"Usage.limits": () => providers.limits,
		"Usage.spent": Effect.fn("Api.spent")(function* () {
			const now = yield* Clock.currentTimeMillis;
			const rows = yield* records.spent(now - Usage.DAYS * DAY).pipe(Effect.orDie);
			const names = new Map((yield* bots.list.pipe(Effect.orDie)).map((bot) => [bot.id, bot.name]));
			return rows
				.flatMap((row): readonly Usage.Spent[] => {
					const name = names.get(row.botId);
					if (name === undefined) {
						return [];
					}
					return [{ ...row, name }];
				})
				.toSorted((left, right) => right.input + right.output - (left.input + left.output));
		}),

		"Login.watch": () => logins.watch,
		"Login.start": ({ target }) => logins.start(target),
		"Login.answer": ({ target, text }) => logins.answer(target, text),
		"Login.cancel": ({ target }) => logins.cancel(target),

		"WhatsApp.settings": () => whatsapp.settings.pipe(Effect.mapError((reason) => new Conversation.Refused({ reason }))),
		"WhatsApp.change": ({ change }) => whatsapp.change(change).pipe(Effect.mapError((reason) => new Conversation.Refused({ reason }))),
		"Gmail.accounts": () => gmail.accounts,
		"Gmail.disconnect": ({ email }) => gmail.disconnect(Option.some(email)).pipe(Effect.mapError(refused)),

		"Browser.watch": () => browser.watch,
		"Browser.present": ({ botId, open, editing }) => browser.present(botId, open, editing),
		"Browser.answer": ({ botId, helped }) => browser.answer(botId, helped),

		"Profiles.catalog": () => profiles.catalog,
		"Profiles.default": ({ id }) => profiles.setDefault(id).pipe(Effect.mapError(refused)),
		"Profiles.access": Effect.fn("Api.profileAccess")(function* ({ botId, id, allow }) {
			yield* found(botId);
			yield* profiles.access(botId, id, allow).pipe(Effect.mapError(refused));
			yield* browser.checkAccess(botId);
		}),
		"Profiles.create": ({ name }) => profiles.create(null, name).pipe(Effect.mapError(refused)),
		"Profiles.rename": ({ id, name }) => profiles.rename(id, name).pipe(Effect.mapError(refused)),
		"Profiles.clear": Effect.fn("Api.clearProfile")(function* ({ id }) {
			yield* profiles.lookup(id).pipe(Effect.mapError(refused));
			yield* browser.erase(id).pipe(Effect.mapError(refused));
			yield* profiles.clear(id);
		}),
		"Profiles.remove": Effect.fn("Api.removeProfile")(function* ({ id }) {
			yield* profiles.lookup(id).pipe(Effect.mapError(refused));
			yield* browser.erase(id).pipe(Effect.mapError(refused));
			yield* profiles.remove(id);
		}),
	});
}));
