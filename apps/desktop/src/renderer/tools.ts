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
	["save_skill", "Aprendeu uma habilidade"],
	["search_memory", "Consultou a memória"],
	["remove_memory", "Tirou da memória"],
	["search_history", "Procurou no que já foi dito"],
	["zoom_memory", "Consultou a memória"],
	["summarize_memory", "Resumiu memórias"],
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
	["list_whatsapp", "Buscou conversas no WhatsApp"],
	["read_whatsapp", "Leu mensagens do WhatsApp"],
	["send_whatsapp", "Enviou uma mensagem no WhatsApp"],
	["download_whatsapp", "Baixou um anexo do WhatsApp"],
	["watch_whatsapp", "Atualizou o acompanhamento no WhatsApp"],
	["send_email", "Enviou um e-mail"],
	["create_draft", "Guardou um rascunho"],
	["set_reminder", "Marcou um lembrete"],
	["cancel_reminder", "Cancelou um lembrete"],
	["list_reminders", "Consultou os lembretes"],
	["list_routines", "Viu as rotinas"],
	["save_mission", "Atualizou uma missão"],
	["list_missions", "Conferiu as missões"],
	["close_mission", "Encerrou uma missão"],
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

const DOING = new Map<string, string>([
	["bash", "Rodando um comando"],
	["read", "Lendo um arquivo"],
	["write", "Escrevendo um arquivo"],
	["edit", "Mexendo num arquivo"],
	["glob", "Procurando arquivos"],
	["grep", "Procurando no código"],
	["web_search", "Pesquisando na web"],
	["websearch", "Pesquisando na web"],
	["web_fetch", "Abrindo uma página"],
	["webfetch", "Abrindo uma página"],
	["browse", "Usando o navegador"],
	["ask_bot", "Perguntando para outro bot"],
	["list_bots", "Procurando quem pode ajudar"],
	["save_memory", "Guardando na memória"],
	["save_skill", "Aprendendo uma habilidade"],
	["search_memory", "Consultando a memória"],
	["set_reminder", "Marcando o lembrete"],
	["list_reminders", "Conferindo os lembretes"],
	["cancel_reminder", "Cancelando o lembrete"],
	["read_thread", "Lendo um e-mail"],
	["list_unread", "Conferindo os e-mails"],
	["create_draft", "Escrevendo um rascunho"],
	["ask_user", "Esperando sua resposta"],
	["search_history", "Procurando no que já foi dito"],
	["zoom_memory", "Consultando a memória"],
	["summarize_memory", "Resumindo memórias"],
	["read_history", "Relendo o que já foi dito"],
]);

interface Tally {
	readonly one: string;
	readonly many: (count: number) => string;
}

const TALLIES = new Map<string, Tally>([
	["search", { one: "pesquisou na web", many: (count) => `fez ${count} pesquisas na web` }],
	["fetch", { one: "abriu uma página", many: (count) => `abriu ${count} páginas` }],
	["read", { one: "leu um arquivo", many: (count) => `leu ${count} arquivos` }],
	["write", { one: "mexeu num arquivo", many: (count) => `mexeu em ${count} arquivos` }],
	["run", { one: "rodou um comando", many: (count) => `rodou ${count} comandos` }],
	["find", { one: "procurou nos arquivos", many: () => "procurou nos arquivos" }],
	["browse", { one: "usou o navegador", many: () => "usou o navegador" }],
	["other", { one: "deu mais um passo", many: (count) => `deu mais ${count} passos` }],
	["alone", { one: "deu um passo", many: (count) => `deu ${count} passos` }],
]);

const GROUPS = new Map<string, string>([
	["web_search", "search"],
	["websearch", "search"],
	["web_fetch", "fetch"],
	["webfetch", "fetch"],
	["read", "read"],
	["write", "write"],
	["edit", "write"],
	["bash", "run"],
	["glob", "find"],
	["grep", "find"],
	["browse", "browse"],
]);

const TALLY_PARTS = 3;

const joined = (parts: readonly string[]): string => {
	if (parts.length <= 1) {
		return parts.join("");
	}
	return `${parts.slice(0, -1).join(", ")} e ${parts.at(-1) ?? ""}`;
};

export const doing = (name: string): string => DOING.get(name.toLowerCase()) ?? "Trabalhando";

export const tally = (names: readonly string[]): string => {
	const counts = new Map<string, number>();
	for (const name of names) {
		const label = LABELS.get(name.toLowerCase());
		const group = GROUPS.get(name.toLowerCase()) ?? (label === undefined ? "other" : `${label.charAt(0).toLowerCase()}${label.slice(1)}`);
		counts.set(group, (counts.get(group) ?? 0) + 1);
	}
	const ranked = [...counts].filter(([group]) => group !== "other").sort((left, right) => right[1] - left[1]);
	const shown = ranked.slice(0, TALLY_PARTS);
	const rest = names.length - shown.reduce((sum, [, count]) => sum + count, 0);
	const leftover = shown.length === 0 ? "alone" : "other";
	const parts = [...shown, ...(rest > 0 ? [[leftover, rest] as const] : [])].map(([group, count]) => {
		const words = TALLIES.get(group);
		if (words === undefined) {
			return group;
		}
		if (count !== 1) {
			return words.many(count);
		}
		return words.one;
	});
	const text = joined(parts);
	return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
};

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
