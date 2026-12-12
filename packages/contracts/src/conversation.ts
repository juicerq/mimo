import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Bot from "./bot.ts";

export const Chat = Schema.Struct({
	botId: Bot.Id,
	askedBy: Schema.optionalKey(Bot.Id),
});
export type Chat = typeof Chat.Type;

export const NO_FINAL = "O bot terminou sem enviar uma resposta final.";

const RELOGIN = "Entre de novo na conta em Configurações, Contas.";
export const relogin = (service: string): string => `Perdi o acesso ao ${service}. ${RELOGIN}`;
export const asksRelogin = (message: string): boolean => message.endsWith(RELOGIN);

export const Interruption = Schema.Literals(["user", "message", "closed", "shutdown"]);
export type Interruption = typeof Interruption.Type;

export const Approval = Schema.Struct({
	id: Schema.String,
	bot: Schema.String,
	toolName: Schema.String,
	message: Schema.optionalKey(Schema.NonEmptyString),
	input: Schema.Unknown,
});
export type Approval = typeof Approval.Type;

export const FieldKind = Schema.Literals(["text", "choice", "secret", "confirm"]);
export type FieldKind = typeof FieldKind.Type;

export const Field = Schema.Struct({
	name: Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9_-]{0,39}$/u)),
	label: Schema.NonEmptyString,
	kind: FieldKind,
	options: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
	recommended: Schema.optionalKey(Schema.NonEmptyString),
});
export type Field = typeof Field.Type;

export const Form = Schema.Struct({
	title: Schema.String,
	fields: Schema.Array(Field),
});
export type Form = typeof Form.Type;

export const Answers = Schema.Record(Schema.String, Schema.String);
export type Answers = typeof Answers.Type;

export const Alert = Schema.Struct({
	action: Schema.optionalKey(Schema.NonEmptyString),
});
export type Alert = typeof Alert.Type;

const Names = Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([])));

export const Event = Schema.Union([
	Schema.Struct({ type: Schema.Literal("user"), text: Schema.String, images: Schema.Array(Schema.String) }),
	Schema.Struct({ type: Schema.Literal("external"), from: Schema.String, text: Schema.String, images: Schema.Array(Schema.String) }),
	Schema.Struct({ type: Schema.Literal("summary"), text: Schema.String }),
	Schema.Struct({ type: Schema.Literal("warning"), text: Schema.String }),
	Schema.Struct({ type: Schema.Literal("routine"), checked: Schema.optionalKey(Schema.Boolean), name: Schema.String, prompt: Schema.String }),
	Schema.Struct({ type: Schema.Literal("resumed") }),
	Schema.Struct({ type: Schema.Literal("reply"), text: Schema.String, media: Names, files: Names, reminderAt: Schema.optionalKey(Schema.Int), alert: Schema.optionalKey(Alert) }),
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

export const Recorded = Schema.Struct({
	turnId: Schema.NullOr(Schema.String),
	seq: Schema.Number,
	at: Schema.Number,
	event: Event,
});
export type Recorded = typeof Recorded.Type;

export const PriorAlert = Schema.Struct({ seq: Schema.Number, text: Schema.String, alert: Alert });
export type PriorAlert = typeof PriorAlert.Type;

export const Batch = Schema.Struct({
	priorAlert: Schema.optionalKey(PriorAlert),
	reset: Schema.Boolean,
	cursor: Schema.Number,
	earlier: Schema.Boolean,
	events: Schema.Array(Recorded),
});
export type Batch = typeof Batch.Type;

export const Page = Schema.Struct({
	earlier: Schema.Boolean,
	events: Schema.Array(Recorded),
});
export type Page = typeof Page.Type;

export const Preparing = Schema.NullOr(Schema.Union([
	Schema.Struct({ kind: Schema.Literal("tool"), toolName: Schema.String }),
	Schema.Struct({ kind: Schema.Literal("answer"), turnId: Schema.String, text: Schema.String }),
]));
export type Preparing = typeof Preparing.Type;

const VIDEO_EXTENSIONS: ReadonlySet<string> = new Set(["mp4", "webm", "mov"]);

const extensionOf = (name: string): string => name.split(".").at(-1) ?? "";

export const isVideoName = (name: string): boolean => VIDEO_EXTENSIONS.has(extensionOf(name));

export const isPageName = (name: string): boolean => extensionOf(name) === "html";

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
