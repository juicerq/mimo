import * as Login from "@mimo/contracts/login";
import * as Model from "@mimo/contracts/model";
import type * as Usage from "@mimo/contracts/usage";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

export const MIMO_SERVER = "mimo";
export const TOOL_WAIT_SECONDS = 86_400;

export type Event =
	| { readonly kind: "session"; readonly id: string }
	| { readonly kind: "preview"; readonly text: string }
	| { readonly kind: "draft"; readonly text: string }
	| { readonly kind: "preparing"; readonly id: string; readonly name: string }
	| { readonly kind: "call"; readonly id: string; readonly name: string; readonly input: unknown }
	| { readonly kind: "result"; readonly id: string; readonly name: string; readonly output: string; readonly failed: boolean }
	| { readonly kind: "usage"; readonly contextTokens: number }
	| { readonly kind: "spend"; readonly input: number; readonly output: number; readonly cached: number };

export class Failed extends Schema.TaggedError<Failed>()("Provider.Failed", {
	provider: Model.Provider,
	reason: Schema.String,
}) {
	override get message(): string {
		return `${Model.PROVIDER_NAMES[this.provider]}: ${this.reason}`;
	}
}

export interface Place {
	readonly id: Model.AccountId;
	readonly provider: Model.Provider;
	readonly origin: Model.Origin;
	readonly dir: Option.Option<string>;
}

export interface Tools {
	readonly url: string;
	readonly token: string;
}

export interface Picture {
	readonly path: string;
	readonly mimeType: string;
}

export interface Turn {
	readonly place: Place;
	readonly model: Model.Selection;
	readonly instructions: string;
	readonly session: Option.Option<string>;
	readonly text: string;
	readonly pictures: readonly Picture[];
	readonly tools: Tools;
	readonly cwd: string;
}

export interface Completion {
	readonly place: Place;
	readonly model: Model.Selection;
	readonly instructions: string;
	readonly prompt: string;
}

export interface Interaction {
	readonly emit: (event: Login.Event) => Effect.Effect<void>;
	readonly ask: (prompt: Login.Prompt) => Effect.Effect<string>;
}

export interface Interface {
	readonly provider: Model.Provider;
	readonly models: (place: Place) => Effect.Effect<readonly Model.Option[], Failed>;
	readonly account: (place: Place) => Effect.Effect<Pick<Model.Account, "status" | "email" | "detail">>;
	readonly limits: (place: Place) => Effect.Effect<readonly Usage.Window[], Failed>;
	readonly turn: (input: Turn) => Stream.Stream<Event, Failed, Scope.Scope>;
	readonly complete: (input: Completion) => Effect.Effect<string, Failed>;
	readonly login: (place: Place, interaction: Interaction) => Effect.Effect<Option.Option<string>, Failed>;
	readonly logout: (place: Place) => Effect.Effect<void, Failed>;
	readonly reconnect: (place: Place) => Effect.Effect<void, Failed>;
}

export type Trouble = "auth" | "transient" | "other";

const EXHAUSTED = /usage limit|limit reached|quota|insufficient|billing|credit balance/iu;
const AUTH = /\b401\b|unauthori[sz]ed|token_revoked|invalidated oauth|invalid (?:oauth|access|bearer|api) ?(?:token|key)|oauth token has expired|authentication_error|not logged in|please run \/login/iu;
const TRANSIENT = /\b(?:408|429|500|502|503|504|520|522|524|529)\b|overloaded|rate.?limit|timed? ?out|timeout|ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|socket hang up|network|connection (?:error|reset|closed|refused|lost)|stream (?:disconnected|closed|error|ended)|fetch failed|bad gateway|service unavailable|internal server error|server error|temporarily unavailable/iu;

export const troubleOf = (reason: string): Trouble => {
	if (EXHAUSTED.test(reason)) {
		return "other";
	}
	if (AUTH.test(reason)) {
		return "auth";
	}
	if (TRANSIENT.test(reason)) {
		return "transient";
	}
	return "other";
}

export const toolName = (name: string): string => {
	const prefix = `mcp__${MIMO_SERVER}__`;
	if (name.startsWith(prefix)) {
		return name.slice(prefix.length);
	}
	return name;
};
