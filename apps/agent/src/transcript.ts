import * as Conversation from "@mimo/contracts/conversation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const Entry = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("user"), text: Schema.String, images: Schema.Array(Schema.String) }),
	Schema.Struct({ kind: Schema.Literal("external"), from: Schema.String, text: Schema.String, images: Schema.Array(Schema.String) }),
	Schema.Struct({ kind: Schema.Literal("ask"), source: Schema.optionalKey(Schema.String), peer: Schema.String, text: Schema.String, recall: Schema.optionalKey(Schema.String), direct: Schema.optionalKey(Schema.Boolean) }),
	Schema.Struct({ kind: Schema.Literal("answer"), peer: Schema.String, text: Schema.String, failed: Schema.Boolean }),
	Schema.Struct({ kind: Schema.Literal("routine"), simple: Schema.optionalKey(Schema.Boolean), name: Schema.String, text: Schema.String }),
	Schema.Struct({ kind: Schema.Literal("summary"), text: Schema.String }),
	Schema.Struct({ kind: Schema.Literal("resume"), images: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))) }),
]);
export type Entry = typeof Entry.Type;

const Call = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	input: Schema.Unknown,
});
type Call = typeof Call.Type;

export const schema = Schema.Union([
	Schema.Struct({ kind: Schema.Literal("entry"), text: Schema.String, at: Schema.Number }),
	Schema.Struct({ kind: Schema.Literal("assistant"), text: Schema.String, calls: Schema.Array(Call), cut: Schema.Boolean, at: Schema.Number }),
	Schema.Struct({ kind: Schema.Literal("result"), callId: Schema.String, name: Schema.String, output: Schema.String, failed: Schema.Boolean, at: Schema.Number }),
]);
export type Item = typeof schema.Type;
export type Assistant = Extract<Item, { kind: "assistant" }>;
export type Result = Extract<Item, { kind: "result" }>;

export interface Row {
	readonly seq: number;
	readonly id: string;
	readonly item: Item;
}

const SUMMARY_MARK = "[resumo]";
const RESUME_MARK = "[retomada]";
const RESUME = "O mimo fechou enquanto você trabalhava no último pedido e abriu de novo. Continue o trabalho de onde parou, a partir do que já está nesta conversa. Uma ação que ficou sem resultado tem o aviso de que pode ou não ter acontecido: confira antes de repetir. Uma pergunta a outro bot que esperava resposta se perdeu; pergunte de novo se ainda precisar. Se o trabalho já estava pronto, diga isso numa fala curta.";
const ROUTINE_MARK = /^\[rotina(?:: (?<name>[^\]\n]+))?\]\n/u;
const EXTERNAL_MARK = /^\[agente externo: (?<from>[^\]\n]+)\]\n/u;
const PEER_MARK = /^\[(?<kind>pergunta|resposta|erro) de (?<peer>[^\]\n]+)\]\n/u;
const MEDIA_MARK = /^\[(?:imagem|video): (?<name>[a-f0-9]{16}\.[a-z0-9]{3,4})\]\n/u;
const PEER_MARKS = { ask: "pergunta", answer: "resposta", failure: "erro" } as const;
const CUT = "Interrompido: o mimo fechou antes desta ação terminar, então ela pode ou não ter acontecido.";

export function isMediaName(name: string): boolean {
	return MEDIA_MARK.test(`[imagem: ${name}]\n`);
}

export function isImageName(name: string): boolean {
	return isMediaName(name) && !Conversation.isVideoName(name);
}

const mediaMark = (name: string): string => Conversation.isVideoName(name) ? `[video: ${name}]` : `[imagem: ${name}]`;

export function markMedia(names: readonly string[], text: string): string {
	if (names.length === 0) {
		return text;
	}
	return [...names.map(mediaMark), text].join("\n");
}

function splitMedia(text: string): { names: readonly string[]; text: string } {
	const names: string[] = [];
	let rest = text;
	let mark = MEDIA_MARK.exec(rest);
	while (mark?.groups?.name) {
		names.push(mark.groups.name);
		rest = rest.slice(mark[0].length);
		mark = MEDIA_MARK.exec(rest);
	}
	return { names, text: rest };
}

function peerMark(entry: Extract<Entry, { kind: "ask" | "answer" }>): string {
	if (entry.kind === "ask") {
		return PEER_MARKS.ask;
	}
	if (entry.failed) {
		return PEER_MARKS.failure;
	}
	return PEER_MARKS.answer;
}

export function entryImages(entry: Entry): readonly string[] {
	switch (entry.kind) {
		case "user":
		case "external":
		case "resume":
			return entry.images;
		case "ask":
		case "answer":
		case "routine":
		case "summary":
			return [];
	}
}

export function entryText(entry: Entry): string {
	switch (entry.kind) {
		case "routine":
			return `[rotina: ${entry.name}]\n${entry.text}`;
		case "ask":
		case "answer":
			return `[${peerMark(entry)} de ${entry.peer}]\n${entry.text}`;
		case "summary":
			return `${SUMMARY_MARK}\n${entry.text}`;
		case "resume":
			return `${RESUME_MARK}\n${RESUME}`;
		case "user":
			return markMedia(entry.images, entry.text);
		case "external":
			return `[agente externo: ${entry.from}]\n${markMedia(entry.images, entry.text)}`;
	}
}

function peerEntry(text: string): Entry | null {
	const peer = PEER_MARK.exec(text);
	if (!peer?.groups?.peer) {
		return null;
	}
	const body = text.slice(peer[0].length);
	if (peer.groups.kind === PEER_MARKS.ask) {
		return { kind: "ask", peer: peer.groups.peer, text: body };
	}
	return { kind: "answer", peer: peer.groups.peer, text: body, failed: peer.groups.kind === PEER_MARKS.failure };
}

export function entryOf(text: string): Entry {
	const external = EXTERNAL_MARK.exec(text);
	if (external?.groups?.from) {
		const pasted = splitMedia(text.slice(external[0].length));
		return { kind: "external", from: external.groups.from, text: pasted.text, images: pasted.names };
	}
	const routine = ROUTINE_MARK.exec(text);
	if (routine) {
		return { kind: "routine", name: routine.groups?.name ?? "rotina", text: text.slice(routine[0].length) };
	}
	const peer = peerEntry(text);
	if (peer) {
		return peer;
	}
	if (text.startsWith(`${SUMMARY_MARK}\n`)) {
		return { kind: "summary", text: text.slice(SUMMARY_MARK.length + 1) };
	}
	if (text.startsWith(`${RESUME_MARK}\n`)) {
		return { kind: "resume", images: [] };
	}
	const pasted = splitMedia(text);
	return { kind: "user", text: pasted.text, images: pasted.names };
}

const RESULT_PREFIX = "result:";

export function callKey(rowId: string, index: number): string {
	return `${rowId}:${index}`;
}

export function resultId(rowId: string, index: number): string {
	return `${RESULT_PREFIX}${callKey(rowId, index)}`;
}

export function callKeyOf(resultId: string): string {
	return resultId.slice(RESULT_PREFIX.length);
}

const outputFor = (reason: Conversation.Interruption | "dropped" | null) => {
	if (reason === "message") {
		return { interrupted: "Uma nova mensagem interrompeu a ação antes do resultado. Ela pode ou não ter acontecido." };
	}
	if (reason === "dropped") {
		return { interrupted: "A conexão com o modelo caiu antes do resultado desta ação. Ela pode ou não ter acontecido; confira antes de repetir." };
	}
	return { warning: CUT };
};

export function unanswered(rows: readonly Row[], reason: Conversation.Interruption | "dropped" | null): readonly { id: string; item: Result }[] {
	const output = JSON.stringify(outputFor(reason));
	const answered = new Set(rows.map((row) => row.id));
	return rows.flatMap((row) => {
		if (row.item.kind !== "assistant" || row.item.cut) {
			return [];
		}
		const { at } = row.item;
		return row.item.calls.flatMap((call, index) => {
			const id = resultId(row.id, index);
			if (answered.has(id)) {
				return [];
			}
			const item: Result = { kind: "result", callId: call.id, name: call.name, output, failed: false, at };
			return [{ id, item }];
		});
	});
}

export function ordered(rows: readonly Row[]): readonly Item[] {
	const results = new Map(rows.filter((row) => row.item.kind === "result").map((row) => [row.id, row.item]));
	const referenced = new Set(rows.flatMap((row) => row.item.kind === "assistant" ? row.item.calls.map((_, index) => resultId(row.id, index)) : []));
	const items: Item[] = [];
	for (const row of rows) {
		if (row.item.kind === "result" && referenced.has(row.id)) {
			continue;
		}
		items.push(row.item);
		if (row.item.kind !== "assistant" || row.item.cut) {
			continue;
		}
		for (const [index] of row.item.calls.entries()) {
			const result = results.get(resultId(row.id, index));
			if (result) {
				items.push(result);
			}
		}
	}
	return items;
}

export function summaryStart(items: readonly Item[]): number {
	for (let index = items.length - 1; index >= 0; index -= 1) {
		const item = items[index];
		if (item?.kind === "entry" && entryOf(item.text).kind === "summary") {
			return index;
		}
	}
	return 0;
}

export function estimateTokens(item: Item): number {
	switch (item.kind) {
		case "entry":
			return Math.ceil(item.text.length / 4);
		case "assistant":
			return Math.ceil((item.text.length + JSON.stringify(item.calls).length) / 4);
		case "result":
			return Math.ceil(item.output.length / 4);
	}
}
