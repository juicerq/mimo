import * as Bots from "@agent/bots.ts";
import * as Browser from "@agent/browser.ts";
import * as Profiles from "@agent/profiles.ts";
import type * as Bot from "@mimo/contracts/bot";
import * as Contract from "@mimo/contracts/browser";
import * as Conversation from "@mimo/contracts/conversation";
import { SiteRpcs } from "@mimo/contracts/rpcs";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Vault from "./vault.ts";

const refused = (reason: string) => new Conversation.Refused({ reason });
const failed = (error: Browser.Failed) => refused(error.reason);
const readSites = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ origin: Schema.String, saved: Schema.Number, automatic: Schema.NullOr(Schema.Number) })));

export const handlers = SiteRpcs.toLayer(Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const bots = yield* Bots.Service;
	const profiles = yield* Profiles.Service;
	const browser = yield* Browser.Service;

	const owned = Effect.fnUntraced(function* (botId: Bot.Id, id: Contract.ProfileId) {
		if (Option.isNone(yield* bots.read(botId))) {
			return yield* refused("Este bot não existe mais.");
		}
		const profile = (yield* profiles.list(botId)).find((entry) => entry.id === id);
		if (!profile) {
			return yield* refused("Este perfil não existe mais.");
		}
		return profile;
	});

	const site = Effect.fnUntraced(function* (botId: Bot.Id, id: Contract.ProfileId, origin: string) {
		if (Contract.originOf(origin) !== origin) {
			return yield* refused("Confira o endereço HTTPS do site.");
		}
		return yield* owned(botId, id);
	});

	return SiteRpcs.of({
		"Sites.list": Effect.fnUntraced(function* ({ botId, id }) {
			yield* owned(botId, id);
			const sites = yield* sql`SELECT origin, sealed IS NOT NULL AS saved, instr(sealed, ${Vault.AUTOMATIC}) = 1 AS automatic FROM browser_sites WHERE profileId = ${id} ORDER BY origin`.pipe(Effect.flatMap(readSites), Effect.orDie);
			return sites.map(({ origin, saved, automatic }) => ({ origin, saved: saved === 1, automatic: automatic === 1 }));
		}),
		"Sites.visit": Effect.fnUntraced(function* ({ botId, id, origin }) {
			const profile = yield* site(botId, id, origin);
			yield* browser.visit(botId, profile, origin).pipe(Effect.mapError(failed));
			yield* profiles.remember(id, origin);
		}),
		"Sites.remove": Effect.fnUntraced(function* ({ botId, id, origin }) {
			yield* site(botId, id, origin);
			yield* browser.erase(botId, id, origin).pipe(Effect.mapError(failed));
			yield* sql`DELETE FROM browser_sites WHERE profileId = ${id} AND origin = ${origin}`.pipe(Effect.orDie);
		}),
		"Sites.save": Effect.fnUntraced(function* ({ botId, id, origin, credential, key, intent }) {
			yield* site(botId, id, origin);
			const view = intent === "save" ? null : yield* browser.visible(botId, id).pipe(Effect.mapError(failed));
			const sealed = yield* Vault.seal(id, origin, key, credential);
			if (view && intent !== "save") {
				const login = yield* Vault.unlock(id, origin, key, sealed);
				if (view !== (yield* browser.visible(botId, id).pipe(Effect.mapError(failed)))) {
					return yield* refused("A página mudou. Confira o endereço.");
				}
				yield* view.enter(origin, login, intent).pipe(Effect.mapError(failed));
			}
			yield* sql`INSERT INTO browser_sites (profileId, origin, sealed) VALUES (${id}, ${origin}, ${sealed})
				ON CONFLICT(profileId, origin) DO UPDATE SET sealed = excluded.sealed`.pipe(Effect.orDie);
			if (view) {
				yield* browser.present(botId, true);
				yield* browser.answer(botId, true);
			}
		}),
		"Sites.fill": Effect.fnUntraced(function* ({ botId, id, origin, key, authorize }) {
			yield* site(botId, id, origin);
			const view = yield* browser.visible(botId, id).pipe(Effect.mapError(failed));
			const saved = yield* profiles.login(id, origin);
			if (Option.isNone(saved)) {
				return yield* refused("Nenhum login salvo para este site.");
			}
			const login = yield* Vault.unlock(id, origin, key, saved.value);
			const current = yield* browser.visible(botId, id).pipe(Effect.mapError(failed));
			if (view !== current) {
				return yield* refused("A página mudou. Confira o endereço.");
			}
			yield* view.enter(origin, login, "fill").pipe(Effect.mapError(failed));
			if (authorize && key !== null) {
				const sealed = yield* Vault.seal(id, origin, null, { kind: "manual", username: login.username, password: login.password });
				yield* sql`UPDATE browser_sites SET sealed = ${sealed} WHERE profileId = ${id} AND origin = ${origin} AND sealed = ${saved.value}`.pipe(Effect.orDie);
			}
		}),
	});
}));
