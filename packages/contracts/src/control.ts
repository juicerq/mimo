import * as Schema from "effect/Schema";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as HttpApiSecurity from "effect/http-api/HttpApiSecurity";

export const FILE = "control.json";

export const Endpoint = Schema.Struct({
	url: Schema.String,
	token: Schema.String,
});
export type Endpoint = typeof Endpoint.Type;

export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Control.Unauthorized", {
	message: Schema.String,
}, { httpApiStatus: 401 }) {}

export class Missing extends Schema.TaggedError<Missing>()("Control.Missing", {
	bot: Schema.String,
	available: Schema.Array(Schema.String),
}, { httpApiStatus: 404 }) {
	override get message(): string {
		const names = this.available.join(", ");
		return `Não existe um bot chamado ${this.bot}. Bots: ${names || "nenhum ainda"}.`;
	}
}

export class Busy extends Schema.TaggedError<Busy>()("Control.Busy", {
	bot: Schema.String,
}, { httpApiStatus: 409 }) {
	override get message(): string {
		return `${this.bot} está ocupado com outra conversa.`;
	}
}

export class Refused extends Schema.TaggedError<Refused>()("Control.Refused", {
	reason: Schema.String,
}, { httpApiStatus: 422 }) {
	override get message(): string {
		return this.reason;
	}
}

export class Authorization extends HttpApiMiddleware.Service<Authorization>()("Control.Authorization", {
	requiredForClient: true,
	security: { bearer: HttpApiSecurity.bearer },
	error: Unauthorized,
}) {}

export const Listed = Schema.Struct({
	name: Schema.String,
	purpose: Schema.NullOr(Schema.String),
	state: Schema.Literals(["idle", "working", "waiting", "failed"]),
});
export type Listed = typeof Listed.Type;

export const Message = Schema.Struct({
	id: Schema.String.check(Schema.isUUID()),
	from: Schema.NonEmptyString,
	text: Schema.Trim,
	files: Schema.Array(Schema.NonEmptyString),
});
export type Message = typeof Message.Type;

export const Reply = Schema.Union([
	Schema.Struct({ status: Schema.Literal("working") }),
	Schema.Struct({ status: Schema.Literal("done"), text: Schema.String, files: Schema.Array(Schema.String) }),
	Schema.Struct({ status: Schema.Literal("failed"), reason: Schema.String }),
]);
export type Reply = typeof Reply.Type;

export class Bots extends HttpApiGroup.make("bots")
	.add(
		HttpApiEndpoint.get("list", "/bots", { success: Schema.Array(Listed) }),
		HttpApiEndpoint.post("send", "/bots/:name/messages", {
			params: { name: Schema.String },
			payload: Message,
			success: Schema.Struct({ id: Schema.String }),
			error: [Missing, Busy, Refused],
		}),
		HttpApiEndpoint.get("reply", "/bots/:name/messages/:id", {
			params: { name: Schema.String, id: Schema.String },
			success: Reply,
			error: Missing,
		}),
		HttpApiEndpoint.post("stop", "/bots/:name/stop", {
			params: { name: Schema.String },
			error: Missing,
		}),
	)
	.middleware(Authorization) {}

export class Api extends HttpApi.make("mimo-control").add(Bots) {}
