import * as Login from "@mimo/contracts/login";
import * as Model from "@mimo/contracts/model";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

export const MIMO_SERVER = "mimo";

export type Event =
	| { readonly kind: "session"; readonly id: string }
	| { readonly kind: "draft"; readonly text: string }
	| { readonly kind: "call"; readonly id: string; readonly name: string; readonly input: unknown }
	| { readonly kind: "result"; readonly id: string; readonly name: string; readonly output: string; readonly failed: boolean }
	| { readonly kind: "usage"; readonly contextTokens: number };

export class Failed extends Schema.TaggedError<Failed>()("Provider.Failed", {
	provider: Model.Provider,
	reason: Schema.String,
}) {
	override get message(): string {
		return `${Model.PROVIDER_NAMES[this.provider]}: ${this.reason}`;
	}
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
	readonly model: Model.Selection;
	readonly instructions: string;
	readonly session: Option.Option<string>;
	readonly passage: string;
	readonly text: string;
	readonly pictures: ReadonlyArray<Picture>;
	readonly tools: Tools;
	readonly cwd: string;
}

export interface Completion {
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
	readonly models: Effect.Effect<ReadonlyArray<Model.Option>, Failed>;
	readonly account: Effect.Effect<Model.Account>;
	readonly turn: (input: Turn) => Stream.Stream<Event, Failed, Scope.Scope>;
	readonly complete: (input: Completion) => Effect.Effect<string, Failed>;
	readonly login: (interaction: Interaction) => Effect.Effect<Option.Option<string>, Failed>;
}

export const toolName = (name: string): string => {
	const prefix = `mcp__${MIMO_SERVER}__`;
	if (name.startsWith(prefix)) {
		return name.slice(prefix.length);
	}
	return name;
};
