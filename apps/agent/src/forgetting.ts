import { hash } from "node:crypto";
import type * as Bot from "@mimo/contracts/bot";
import * as Schema from "effect/Schema";
import * as History from "./history.ts";

export const Change = Schema.Struct({
	id: Schema.Int,
	changed: Schema.Int,
	signatures: Schema.fromJsonString(Schema.Array(Schema.String)),
});
type Change = typeof Change.Type;

const generic = new Set("pessoa usuario usuaria prefere prefiro gosta gosto favorito favorita favoritos favoritas preferido preferida sempre costuma normalmente padrao usar use deve dele dela".split(" "));

function words(text: string) {
	const terms = History.keywords(text, Number.MAX_SAFE_INTEGER).filter((word) => !generic.has(word));
	return new Set([...terms, ...(text.match(/\b\d{1,2}\b/gu) ?? [])]);
}

const fingerprint = (id: Bot.Id, word: string) => hash("sha256", `${id}/${word}`).slice(0, 24);

function removed(previous: string, replacement: string) {
	const keep = words(replacement);
	return [...words(previous)].filter((word) => !keep.has(word));
}

export function aliases(previous: string, replacement: string, suggestions: string): string {
	const retired = new Set(removed(previous, replacement));
	return History.keywords(suggestions).filter((word) => !retired.has(word)).join(" ");
}

export function signatures(id: Bot.Id, previous: Bot.Memory, replacement: string): readonly string[] {
	return removed(previous.text, replacement).map((word) => fingerprint(id, word));
}

export function review(id: Bot.Id, changes: readonly Change[]): History.Review {
	if (!changes.length) {
		return (text) => text;
	}
	const last = changes.reduce((at, item) => Math.max(at, item.changed), 0);
	const index = new Map<string, Change[]>();
	for (const change of changes) {
		for (const key of change.signatures) {
			const entries = index.get(key) ?? [];
			entries.push(change);
			index.set(key, entries);
		}
	}
	const obsolete = (line: string, at: number) => {
		const matched = new Set<number>();
		for (const word of words(line)) {
			const known = index.get(fingerprint(id, word));
			if (!known) {
				continue;
			}
			for (const change of known) {
				if (at > change.changed) {
					continue;
				}
				if (change.signatures.length === 1 || matched.has(change.id)) {
					return true;
				}
				matched.add(change.id);
			}
		}
		return false;
	};
	return (text, at = 0) => {
		if (at > last) {
			return text;
		}
		return text.split(/(?<=[.!?]\s|\n)/u).filter((part) => !obsolete(part, at)).join("");
	};
}
