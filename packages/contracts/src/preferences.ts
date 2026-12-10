import * as Schema from "effect/Schema";

export const Theme = Schema.Literals(["light", "dark"]);
export type Theme = typeof Theme.Type;

export const Detail = Schema.Literals(["brief", "full"]);
export type Detail = typeof Detail.Type;

export const schema = Schema.Struct({
	"mimo:theme": Schema.optionalKey(Theme),
	"mimo:detail": Schema.optionalKey(Detail),
	"mimo:bot": Schema.optionalKey(Schema.String),
	"mimo:info": Schema.optionalKey(Schema.Literals(["open", "closed"])),
});
export type Preferences = typeof schema.Type;
