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
const readSites = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ origin: Schema.String, saved: Schema.Number })));
const readSaved = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ sealed: Schema.String })));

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
			const sites = yield* sql`SELECT origin, sealed IS NOT NULL AS saved FROM browser_sites WHERE profileId = ${id} ORDER BY origin`.pipe(Effect.flatMap(readSites), Effect.orDie);
			return sites.map(({ origin, saved }) => ({ origin, saved: saved === 1 }));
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
		"Sites.save": Effect.fnUntraced(function* ({ botId, id, origin, credential, key }) {
			yield* site(botId, id, origin);
			const sealed = yield* Vault.seal(id, origin, key, credential);
			yield* sql`INSERT INTO browser_sites (profileId, origin, sealed) VALUES (${id}, ${origin}, ${sealed})
				ON CONFLICT(profileId, origin) DO UPDATE SET sealed = excluded.sealed`.pipe(Effect.orDie);
		}),
		"Sites.fill": Effect.fnUntraced(function* ({ botId, id, origin, key }) {
			yield* site(botId, id, origin);
			const view = yield* browser.visible(botId, id).pipe(Effect.mapError(failed));
			const [saved] = yield* sql`SELECT sealed FROM browser_sites WHERE profileId = ${id} AND origin = ${origin} AND sealed IS NOT NULL`.pipe(Effect.flatMap(readSaved), Effect.orDie);
			if (!saved) {
				return yield* refused("Nenhum login salvo para este site.");
			}
			const login = yield* Vault.unlock(id, origin, key, saved.sealed);
			const current = yield* browser.visible(botId, id).pipe(Effect.mapError(failed));
			if (view !== current) {
				return yield* refused("A página mudou. Confira o endereço.");
			}
			yield* view.enter(origin, login.username, login.password).pipe(Effect.mapError(failed));
		}),
	});
}));
