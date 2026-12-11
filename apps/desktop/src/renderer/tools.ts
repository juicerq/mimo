import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const LABELS = new Map<string, string>([
	["bash", "Rodou um comando"],
	["read", "Leu um arquivo"],
	["write", "Escreveu um arquivo"],
	["edit", "Mexeu num arquivo"],
	["glob", "Procurou arquivos"],
	["grep", "Procurou no código"],
	["web_search", "Procurou na web"],
	["websearch", "Procurou na web"],
	["web_fetch", "Abriu uma página"],
	["webfetch", "Abriu uma página"],
	["current_time", "Viu as horas"],
	["save_memory", "Guardou na memória"],
	["remove_memory", "Tirou da memória"],
	["search_history", "Procurou no que já foi dito"],
	["read_history", "Releu o que já foi dito"],
	["browse", "Usou o navegador"],
	["list_bots", "Viu os outros bots"],
	["set_purpose", "Atualizou o propósito"],
	["ask_bot", "Perguntou para outro bot"],
	["ask_user", "Perguntou a você"],
	["connect_gmail", "Conectou o Gmail"],
	["disconnect_gmail", "Desconectou o Gmail"],
	["list_accounts", "Viu as contas do Gmail"],
	["list_unread", "Viu os e-mails novos"],
	["read_thread", "Leu um e-mail"],
	["send_email", "Enviou um e-mail"],
	["create_draft", "Guardou um rascunho"],
	["list_routines", "Viu as rotinas"],
	["create_routine", "Criou uma rotina"],
	["update_routine", "Mudou uma rotina"],
	["delete_routine", "Apagou uma rotina"],
]);

const PRIMARY = new Map<string, string>([
	["bash", "command"],
	["read", "file_path"],
	["write", "file_path"],
	["edit", "file_path"],
	["glob", "pattern"],
	["grep", "pattern"],
	["web_search", "query"],
	["websearch", "query"],
	["webfetch", "url"],
]);

const DETAIL_CHARACTERS = 600;
const GIST_CHARACTERS = 160;

export const label = (name: string): string | null => LABELS.get(name.toLowerCase()) ?? null;

export const oneLine = (text: string): string => text.replaceAll(/\s+/gu, " ").trim().slice(0, GIST_CHARACTERS);

export const truncate = (text: string): string => {
	if (text.length <= DETAIL_CHARACTERS) {
		return text;
	}
	return `${text.slice(0, DETAIL_CHARACTERS)}…`;
};

const valueText = (value: unknown): string => {
	if (Predicate.isString(value)) {
		return value;
	}
	if (Array.isArray(value) && value.every(Predicate.isString)) {
		return value.join(", ");
	}
	return JSON.stringify(value) ?? "";
};

export const fields = (input: unknown, whole = false): readonly (readonly [string, string])[] => {
	if (!Predicate.isObject(input)) {
		return [];
	}
	return Object.entries(input).map(([key, value]) => [key, whole ? valueText(value) : truncate(valueText(value))]);
};

const decodeObject = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)));

const OUTPUT_FIELDS = 8;

export const outputFields = (text: string): readonly (readonly [string, string])[] | null =>
	Option.match(decodeObject(text), {
		onNone: () => null,
		onSome: (value) => {
			const rows = fields(value);
			if (rows.length === 0 || rows.length > OUTPUT_FIELDS) {
				return null;
			}
			return rows;
		},
	});

export const long = (input: unknown): boolean => fields(input, true).some(([, value]) => value.length > DETAIL_CHARACTERS);

export const gist = (name: string, input: unknown): string => {
	const rows = fields(input);
	const primary = PRIMARY.get(name.toLowerCase());
	const row = rows.find(([key]) => key === primary) ?? rows[0];
	return (row?.[1] ?? "").replace(/^https?:\/\//u, "").replaceAll(/\s+/gu, " ");
};
