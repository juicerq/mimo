import * as Schema from "effect/Schema";

export const Theme = Schema.Literals(["light", "dark"]);
export type Theme = typeof Theme.Type;

export const Detail = Schema.Literals(["brief", "full"]);
export type Detail = typeof Detail.Type;

export const Width = Schema.Literals(["comfortable", "wide", "full"]);
export type Width = typeof Width.Type;

export const Keys = Schema.fromJsonString(Schema.Array(Schema.String));

export const Marks = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Number));
export type Marks = typeof Marks.Type;

export const schema = Schema.Struct({
	"mimo:theme": Schema.optionalKey(Theme),
	"mimo:detail": Schema.optionalKey(Detail),
	"mimo:width": Schema.optionalKey(Width),
	"mimo:bot": Schema.optionalKey(Schema.String),
	"mimo:info": Schema.optionalKey(Schema.Literals(["open", "closed"])),
	"mimo:pinned": Schema.optionalKey(Keys),
	"mimo:favorites": Schema.optionalKey(Keys),
	"mimo:seen": Schema.optionalKey(Marks),
	"mimo:dismissed": Schema.optionalKey(Marks),
});
export type Preferences = typeof schema.Type;
