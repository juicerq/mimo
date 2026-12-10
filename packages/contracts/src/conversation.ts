import * as Schema from "effect/Schema";
import * as Bot from "./bot.ts";

export const Chat = Schema.Struct({
	botId: Bot.Id,
	askedBy: Schema.optionalKey(Bot.Id),
});
export type Chat = typeof Chat.Type;

export const Interruption = Schema.Literals(["user", "message", "closed"]);
export type Interruption = typeof Interruption.Type;

export const Approval = Schema.Struct({
	id: Schema.String,
	bot: Schema.String,
	toolName: Schema.String,
	input: Schema.Unknown,
});
export type Approval = typeof Approval.Type;

export const Event = Schema.Union([
	Schema.Struct({ type: Schema.Literal("user"), text: Schema.String, images: Schema.Array(Schema.String) }),
	Schema.Struct({ type: Schema.Literal("summary"), text: Schema.String }),
	Schema.Struct({ type: Schema.Literal("warning"), text: Schema.String }),
	Schema.Struct({ type: Schema.Literal("routine"), name: Schema.String, prompt: Schema.String }),
	Schema.Struct({ type: Schema.Literal("reply"), text: Schema.String }),
	Schema.Struct({ type: Schema.Literal("tool"), id: Schema.String, toolName: Schema.String, input: Schema.Unknown }),
	Schema.Struct({ type: Schema.Literal("asked"), id: Schema.String, peer: Schema.String, prompt: Schema.String }),
	Schema.Struct({ type: Schema.Literal("answered"), peer: Schema.String, text: Schema.String, failed: Schema.Boolean }),
	Schema.Struct({ type: Schema.Literal("tool-result"), id: Schema.String, toolName: Schema.String, output: Schema.String }),
	Schema.Struct({ type: Schema.Literal("tool-warned"), message: Schema.String }),
	Schema.Struct({ type: Schema.Literal("tool-failed"), id: Schema.String, toolName: Schema.String, message: Schema.String }),
	Schema.Struct({ type: Schema.Literal("approval"), approval: Approval }),
	Schema.Struct({ type: Schema.Literal("approval-resolved"), id: Schema.String, outcome: Schema.Literals(["approved", "denied"]) }),
	Schema.Struct({ type: Schema.Literal("usage"), contextTokens: Schema.Number }),
	Schema.Struct({ type: Schema.Literal("turn-started") }),
	Schema.Struct({ type: Schema.Literal("turn-finished") }),
	Schema.Struct({ type: Schema.Literal("turn-failed"), message: Schema.String }),
	Schema.Struct({ type: Schema.Literal("turn-cancelled"), reason: Interruption }),
]);
export type Event = typeof Event.Type;

export const Batch = Schema.Struct({
	reset: Schema.Boolean,
	cursor: Schema.Number,
	events: Schema.Array(Event),
});
export type Batch = typeof Batch.Type;

export const Pasted = Schema.Struct({
	mimeType: Schema.NonEmptyString,
	data: Schema.NonEmptyString,
});
export type Pasted = typeof Pasted.Type;

export class Refused extends Schema.TaggedError<Refused>()("Conversation.Refused", {
	reason: Schema.String,
}) {
	override get message(): string {
		return this.reason;
	}
}

export class Broken extends Schema.TaggedError<Broken>()("Conversation.Broken", {
	reason: Schema.String,
}) {
	override get message(): string {
		return `Não foi possível salvar a conversa: ${this.reason}. Reinicie o mimo antes de continuar.`;
	}
}
