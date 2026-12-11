import * as Schema from "effect/Schema";
import * as Model from "./model.ts";

export const NAME_RULE = "Use um nome de 1 a 80 caracteres visíveis.";

export const Id = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("Bot.Id"));
export type Id = typeof Id.Type;

export const Name = Schema.Trim.check(
	Schema.isMinLength(1, { message: NAME_RULE }),
	Schema.isMaxLength(80, { message: NAME_RULE }),
	Schema.isPattern(/^[^\p{Cc}\p{Cf}]+$/u, { message: NAME_RULE }),
);

export const mention = (name: string) => `@${name}, `;

export function addressed<T extends Pick<Bot, "id" | "name">>(bots: readonly T[], current: Id, text: string) {
	const candidates = bots.filter(({ name }) => {
		const prefix = `@${name}`;
		return text.toLowerCase().startsWith(prefix.toLowerCase()) && /^(?:[,:]\s*|\s+)/u.test(text.slice(prefix.length));
	});
	const explicit = candidates.filter(({ name }) => /^[,:]/u.test(text.slice(name.length + 1)));
	const target = explicit.length ? explicit : candidates;
	const [bot] = target;
	if (!bot || bot.id === current || target.length !== 1) {
		return null;
	}
	const prompt = text.slice(bot.name.length + 1).replace(/^[,:]?\s*/u, "").trim();
	if (!prompt || prompt.includes("@")) {
		return null;
	}
	return { bot: bot.name, prompt };
}

export const MEMORY_LIMIT = 2_000;
export const SkillName = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(80));
export const Memory = Schema.Struct({
	index: Schema.Int,
	text: Schema.String,
	skill: Schema.NullOr(SkillName),
	version: Schema.Int,
});
export type Memory = typeof Memory.Type;
export const MemoryChange = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("save"), previous: Schema.NullOr(Memory), text: Schema.String }),
	Schema.Struct({ kind: Schema.Literal("remove"), previous: Memory }),
	Schema.Struct({ kind: Schema.Literal("restore"), previous: Memory }),
]);

export const Purpose = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(4_000));

export const schema = Schema.Struct({
	id: Id,
	name: Schema.String,
	createdAt: Schema.String,
	model: Model.Selection,
	purpose: Schema.NullOr(Schema.String),
});
export type Bot = typeof schema.Type;

export const LastMessage = Schema.Struct({
	from: Schema.Literals(["you", "bot"]),
	text: Schema.String,
	at: Schema.Number,
});
export type LastMessage = typeof LastMessage.Type;

export const State = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("idle") }),
	Schema.Struct({ kind: Schema.Literal("working") }),
	Schema.Struct({ kind: Schema.Literal("waiting"), tool: Schema.String }),
	Schema.Struct({ kind: Schema.Literal("failed"), message: Schema.String }),
]);
export type State = typeof State.Type;

export const Listed = Schema.Struct({
	id: Id,
	name: Schema.String,
	createdAt: Schema.String,
	state: State,
	last: Schema.NullOr(LastMessage),
});
export type Listed = typeof Listed.Type;

export class Missing extends Schema.TaggedError<Missing>()("Bot.Missing", {
	id: Id,
}) {
	override get message(): string {
		return "Este bot não existe mais.";
	}
}

export class Taken extends Schema.TaggedError<Taken>()("Bot.Taken", {
	botName: Schema.String,
}) {
	override get message(): string {
		return `Você já tem um bot chamado ${this.botName}.`;
	}
}

export class Deleting extends Schema.TaggedError<Deleting>()("Bot.Deleting", {
	id: Id,
}) {
	override get message(): string {
		return "Este bot está sendo apagado.";
	}
}
