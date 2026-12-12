import type * as Bot from "@mimo/contracts/bot";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export interface Action {
	readonly kind: "send_email" | "send_whatsapp" | "delete_routine" | "delete_bot";
	readonly botId: Bot.Id;
	readonly account?: string;
	readonly summary: string;
	readonly detail?: Readonly<Record<string, string>>;
}

type Outcome = { readonly result: "ok" } | { readonly result: "failed"; readonly error: string };

const encodeDetail = Schema.encodeEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)));

export interface Interface {
	readonly record: (action: Action, outcome: Outcome) => Effect.Effect<void>;
}

export class Service extends Context.Service<Service, Interface>()("Actions.Service") {}

const make = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;

	const record = Effect.fn("Actions.record")(function* (action: Action, outcome: Outcome) {
		const at = DateTime.formatIso(yield* DateTime.now);
		const detail = yield* encodeDetail(action.detail ?? {});
		yield* sql`INSERT INTO actions ${sql.insert({
			at,
			kind: action.kind,
			botId: action.botId,
			account: action.account ?? null,
			summary: action.summary,
			result: outcome.result,
			detail,
			error: outcome.result === "failed" ? outcome.error : null,
		})}`;
	}, Effect.orDie);

	return Service.of({ record });
});

export const layer = Layer.effect(Service, make);
