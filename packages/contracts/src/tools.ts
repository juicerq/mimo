import * as Schema from "effect/Schema";

export const Sent = Schema.Struct({ sent: Schema.Literal(true) });

export const Answered = Schema.Struct({ bot: Schema.String, reply: Schema.String });

export const AskReply = Schema.Union([Answered, Schema.Struct({ bot: Schema.String, sent: Schema.Literal(true), text: Schema.String }), Schema.Struct({ bot: Schema.String, status: Schema.Literal("perguntei") })]);
export type AskReply = typeof AskReply.Type;

export const Connected = Schema.Struct({ account: Schema.NullOr(Schema.String), refused: Schema.optionalKey(Schema.Boolean) });
export type Connected = typeof Connected.Type;

export const Handoff = Schema.Struct({ helped: Schema.Boolean });
