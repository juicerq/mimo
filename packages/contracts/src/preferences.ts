import * as Schema from "effect/Schema";

export const schema = Schema.Struct({
	"mimo:theme": Schema.optionalKey(Schema.Literals(["light", "dark"])),
	"mimo:detail": Schema.optionalKey(Schema.Literals(["brief", "full"])),
	"mimo:bot": Schema.optionalKey(Schema.String),
	"mimo:info": Schema.optionalKey(Schema.Literals(["open", "closed"])),
});
export type Preferences = typeof schema.Type;
