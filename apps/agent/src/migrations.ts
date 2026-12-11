import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Transcript from "./transcript.ts";

const tableExists = Effect.fnUntraced(function* (table: string) {
	const sql = yield* SqlClient.SqlClient;
	const rows = yield* sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${table}`;
	return rows.length > 0;
});

const columnExists = Effect.fnUntraced(function* (table: string, column: string) {
	const sql = yield* SqlClient.SqlClient;
	const rows = yield* sql.unsafe<{ name: string }>(`PRAGMA table_info(${table})`);
	return rows.some((row) => row.name === column);
});

const createSchema = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`CREATE TABLE actions (
		seq integer PRIMARY KEY AUTOINCREMENT NOT NULL,
		at text NOT NULL,
		kind text NOT NULL,
		botId text NOT NULL,
		account text,
		summary text NOT NULL,
		result text NOT NULL,
		detail text NOT NULL,
		error text
	)`;
	yield* sql`CREATE TABLE bots (
		id text PRIMARY KEY NOT NULL,
		name text NOT NULL,
		createdAt text NOT NULL,
		provider text NOT NULL,
		modelId text NOT NULL,
		reasoning text NOT NULL,
		purpose text
	)`;
	yield* sql`CREATE UNIQUE INDEX bot_name ON bots (lower("name"))`;
	yield* sql`CREATE TABLE conversations (
		id text PRIMARY KEY NOT NULL,
		botId text NOT NULL REFERENCES bots(id) ON DELETE cascade,
		askedBy text REFERENCES bots(id) ON DELETE cascade
	)`;
	yield* sql`CREATE TABLE turns (
		seq integer PRIMARY KEY AUTOINCREMENT NOT NULL,
		id text NOT NULL,
		conversationId text NOT NULL REFERENCES conversations(id) ON DELETE cascade,
		status text NOT NULL,
		finalSpeech text,
		failure text,
		startedAt integer NOT NULL,
		interruptedBy text,
		CONSTRAINT turn_status CHECK(status in ('running', 'stopping', 'finished', 'failed', 'interrupted'))
	)`;
	yield* sql`CREATE UNIQUE INDEX turns_id_unique ON turns (id)`;
	yield* sql`CREATE UNIQUE INDEX active_turn ON turns (conversationId) WHERE status in ('running', 'stopping')`;
	yield* sql`CREATE TABLE compactions (
		seq integer PRIMARY KEY AUTOINCREMENT NOT NULL,
		conversationId text NOT NULL REFERENCES conversations(id) ON DELETE cascade,
		start integer NOT NULL,
		summary text NOT NULL
	)`;
	yield* sql`CREATE TABLE deliveries (
		seq integer PRIMARY KEY AUTOINCREMENT NOT NULL,
		conversationId text NOT NULL REFERENCES conversations(id) ON DELETE cascade,
		id text NOT NULL,
		entry text NOT NULL,
		turnId text NOT NULL REFERENCES turns(id) ON DELETE cascade
	)`;
	yield* sql`CREATE UNIQUE INDEX delivery_identity ON deliveries (conversationId, id)`;
	yield* sql`CREATE TABLE memories (
		botId text NOT NULL REFERENCES bots(id) ON DELETE cascade,
		position integer NOT NULL,
		text text NOT NULL,
		PRIMARY KEY(botId, position)
	)`;
	yield* sql`CREATE UNIQUE INDEX memory_text ON memories (botId, text)`;
	yield* sql`CREATE TABLE messages (
		seq integer PRIMARY KEY AUTOINCREMENT NOT NULL,
		conversationId text NOT NULL REFERENCES conversations(id) ON DELETE cascade,
		id text NOT NULL,
		message text NOT NULL
	)`;
	yield* sql`CREATE UNIQUE INDEX message_identity ON messages (conversationId, id)`;
	yield* sql`CREATE TABLE preferences (key text PRIMARY KEY NOT NULL, value text NOT NULL)`;
	yield* sql`CREATE TABLE records (
		seq integer PRIMARY KEY AUTOINCREMENT NOT NULL,
		conversationId text NOT NULL REFERENCES conversations(id) ON DELETE cascade,
		id text NOT NULL,
		turnId text REFERENCES turns(id) ON DELETE cascade,
		at integer NOT NULL,
		kind text NOT NULL,
		event text NOT NULL
	)`;
	yield* sql`CREATE UNIQUE INDEX record_identity ON records (conversationId, id)`;
	yield* sql`CREATE INDEX record_order ON records (conversationId, seq)`;
	yield* sql`CREATE INDEX record_kind ON records (conversationId, kind, seq)`;
	yield* sql`CREATE TABLE routines (
		id text PRIMARY KEY NOT NULL,
		botId text NOT NULL REFERENCES bots(id) ON DELETE cascade,
		name text NOT NULL,
		prompt text NOT NULL,
		everyMinutes integer NOT NULL,
		createdAt text NOT NULL,
		nextRunAt text NOT NULL,
		lastRunAt text,
		lastError text,
		enabled integer NOT NULL
	)`;
	yield* sql`CREATE UNIQUE INDEX routine_name ON routines (botId, name)`;
	yield* sql`CREATE TABLE speeches (
		conversationId text NOT NULL REFERENCES conversations(id) ON DELETE cascade,
		turnId text NOT NULL REFERENCES turns(id) ON DELETE cascade,
		callId text NOT NULL,
		text text NOT NULL,
		done integer NOT NULL,
		PRIMARY KEY(conversationId, callId)
	)`;
	yield* sql`CREATE TABLE model_catalogs (provider text PRIMARY KEY NOT NULL, entry text NOT NULL)`;
});

const finishDrizzle = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	if (!(yield* columnExists("turns", "interruptedBy"))) {
		yield* sql`ALTER TABLE turns ADD interruptedBy text`;
	}
	yield* sql`DROP TABLE IF EXISTS imports`;
	yield* sql`CREATE TABLE IF NOT EXISTS model_catalogs (provider text PRIMARY KEY NOT NULL, entry text NOT NULL)`;
	if (yield* columnExists("bots", "prompt")) {
		yield* sql`ALTER TABLE bots RENAME COLUMN prompt TO purpose`;
	}
});

const baseline = Effect.gen(function* () {
	if (yield* tableExists("bots")) {
		return yield* finishDrizzle;
	}
	return yield* createSchema;
});

const LegacyText = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String });
const LegacyCall = Schema.Struct({ type: Schema.Literal("toolCall"), id: Schema.String, name: Schema.String, arguments: Schema.optionalKey(Schema.Unknown) });
const LegacyPart = Schema.Union([LegacyText, LegacyCall, Schema.Struct({ type: Schema.String })]);

const LegacyMessage = Schema.Union([
	Schema.Struct({
		role: Schema.Literal("user"),
		content: Schema.Union([Schema.String, Schema.Array(LegacyPart)]),
		timestamp: Schema.optionalKey(Schema.Number),
	}),
	Schema.Struct({
		role: Schema.Literal("assistant"),
		content: Schema.Array(LegacyPart),
		stopReason: Schema.optionalKey(Schema.String),
		timestamp: Schema.optionalKey(Schema.Number),
	}),
	Schema.Struct({
		role: Schema.Literal("toolResult"),
		toolCallId: Schema.String,
		toolName: Schema.String,
		content: Schema.optionalKey(Schema.NullOr(Schema.Array(LegacyPart))),
		isError: Schema.optionalKey(Schema.Boolean),
		timestamp: Schema.optionalKey(Schema.Number),
	}),
]);
type LegacyMessage = typeof LegacyMessage.Type;
type LegacyPart = typeof LegacyPart.Type;

const decodeLegacy = Schema.decodeUnknownOption(Schema.fromJsonString(LegacyMessage));
const isCurrent = Schema.is(Transcript.schema);
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeItem = Schema.encodeEffect(Schema.fromJsonString(Transcript.schema));

function partsText(parts: readonly LegacyPart[] | string): string {
	if (typeof parts === "string") {
		return parts;
	}
	return parts.flatMap((part) => part.type === "text" && "text" in part ? [part.text] : []).join("");
}

function legacyItem(message: LegacyMessage): Transcript.Item {
	const at = message.timestamp ?? 0;
	switch (message.role) {
		case "user":
			return { kind: "entry", text: partsText(message.content), at };
		case "assistant":
			return {
				kind: "assistant",
				text: partsText(message.content),
				calls: message.content.flatMap((part) => part.type === "toolCall" && "id" in part ? [{ id: part.id, name: part.name, input: part.arguments ?? {} }] : []),
				cut: message.stopReason === "aborted" || message.stopReason === "error",
				at,
			};
		case "toolResult":
			return { kind: "result", callId: message.toolCallId, name: message.toolName, output: partsText(message.content ?? []), failed: message.isError ?? false, at };
	}
}

function convert(raw: string): Option.Option<Transcript.Item> {
	const current = decodeJson(raw).pipe(Option.filter(isCurrent));
	if (Option.isSome(current)) {
		return Option.none();
	}
	return Option.some(Option.match(decodeLegacy(raw), {
		onNone: () => ({ kind: "entry", text: raw, at: 0 }) satisfies Transcript.Item,
		onSome: legacyItem,
	}));
}

const SUMMARY_PREFIX = "[resumo]\n";

function summaryText(raw: string): string {
	const text = Option.match(decodeLegacy(raw), {
		onNone: () => raw,
		onSome: (message) => message.role === "user" ? partsText(message.content) : raw,
	});
	if (text.startsWith(SUMMARY_PREFIX)) {
		return text.slice(SUMMARY_PREFIX.length);
	}
	return text;
}

function renumbered(raw: string): readonly (readonly [number, number])[] {
	return Option.match(decodeLegacy(raw), {
		onNone: () => [],
		onSome: (message) => {
			if (message.role !== "assistant") {
				return [];
			}
			const calls = message.content.flatMap((part, index) => part.type === "toolCall" ? [index] : []);
			return calls.flatMap((part, call) => part === call ? [] : [[part, call] as const]);
		},
	});
}

const transcript = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	const messages = yield* sql<{ seq: number; conversationId: string; id: string; message: string }>`SELECT seq, conversationId, id, message FROM messages`;
	yield* sql`CREATE TEMP TABLE renamed_calls (conversationId text NOT NULL, before text NOT NULL, after text NOT NULL, PRIMARY KEY (conversationId, before))`;
	for (const row of messages) {
		for (const [part, call] of renumbered(row.message)) {
			yield* sql`UPDATE messages SET id = ${Transcript.resultId(row.id, call)} WHERE conversationId = ${row.conversationId} AND id = ${Transcript.resultId(row.id, part)}`;
			yield* sql`INSERT INTO renamed_calls ${sql.insert({ conversationId: row.conversationId, before: Transcript.callKey(row.id, part), after: Transcript.callKey(row.id, call) })}`;
		}
		const item = convert(row.message);
		if (Option.isSome(item)) {
			const message = yield* encodeItem(item.value);
			yield* sql`UPDATE messages SET message = ${message} WHERE seq = ${row.seq}`;
		}
	}
	for (const path of ["$.id", "$.approval.id"]) {
		yield* sql`UPDATE records SET event = json_set(event, ${path}, renamed.after) FROM renamed_calls renamed WHERE renamed.conversationId = records.conversationId AND renamed.before = json_extract(records.event, ${path})`;
	}
	yield* sql`DROP TABLE renamed_calls`;
	const compactions = yield* sql<{ seq: number; summary: string }>`SELECT seq, summary FROM compactions`;
	for (const row of compactions) {
		yield* sql`UPDATE compactions SET summary = ${summaryText(row.summary)} WHERE seq = ${row.seq}`;
	}
	yield* sql`UPDATE bots SET provider = 'codex' WHERE provider = 'openai-codex'`;
	yield* sql`UPDATE bots SET reasoning = 'none' WHERE reasoning = 'off'`;
	yield* sql`ALTER TABLE bots RENAME COLUMN reasoning TO effort`;
	yield* sql`DELETE FROM model_catalogs`;
});

const providerSessions = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`CREATE TABLE provider_sessions (
		conversationId text PRIMARY KEY NOT NULL REFERENCES conversations(id) ON DELETE cascade,
		provider text NOT NULL,
		modelId text NOT NULL,
		sessionId text NOT NULL,
		covered integer NOT NULL
	)`;
});

const accounts = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`CREATE TABLE accounts (id text PRIMARY KEY NOT NULL, provider text NOT NULL, createdAt text NOT NULL)`;
	yield* sql`ALTER TABLE bots ADD account text`;
	yield* sql`ALTER TABLE provider_sessions ADD account text`;
	yield* sql`DROP TABLE model_catalogs`;
	yield* sql`CREATE TABLE model_catalogs (account text PRIMARY KEY NOT NULL, entry text NOT NULL)`;
});

const speechMedia = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`ALTER TABLE speeches ADD media text NOT NULL DEFAULT '[]'`;
});

const spends = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`CREATE TABLE spends (
		turnId text PRIMARY KEY NOT NULL REFERENCES turns(id) ON DELETE cascade,
		conversationId text NOT NULL REFERENCES conversations(id) ON DELETE cascade,
		at integer NOT NULL,
		account text NOT NULL,
		modelId text NOT NULL,
		input integer NOT NULL,
		output integer NOT NULL,
		cached integer NOT NULL
	)`;
	yield* sql`CREATE INDEX spends_at ON spends (at)`;
});

const accountNames = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`CREATE TABLE account_names (id text PRIMARY KEY NOT NULL, name text NOT NULL)`;
});

const settledTurns = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`UPDATE turns SET interruptedBy = 'closed' WHERE status IN ('running', 'stopping') AND interruptedBy IS NULL`;
});

const browserProfiles = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`CREATE TABLE browser_profiles (
		id text PRIMARY KEY NOT NULL,
		botId text NOT NULL REFERENCES bots(id) ON DELETE cascade,
		name text NOT NULL,
		createdAt text NOT NULL
	)`;
	yield* sql`CREATE UNIQUE INDEX browser_profile_name ON browser_profiles (botId, lower("name"))`;
});

const speechFiles = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`ALTER TABLE speeches ADD files text NOT NULL DEFAULT '[]'`;
	yield* sql`ALTER TABLE speeches ADD alert text`;
});

const reminders = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`CREATE TABLE reminders (
		id text PRIMARY KEY NOT NULL,
		botId text NOT NULL REFERENCES bots(id) ON DELETE cascade,
		text text NOT NULL,
		due integer NOT NULL
	)`;
	yield* sql`CREATE INDEX reminders_due ON reminders (due)`;
});

const conversationIndexes = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`CREATE INDEX turn_order ON turns (conversationId, seq)`;
	yield* sql`CREATE INDEX message_order ON messages (conversationId, seq)`;
	yield* sql`CREATE INDEX record_turn ON records (turnId, kind, seq)`;
});

const sessionInstructions = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`ALTER TABLE provider_sessions ADD COLUMN instructionsHash text`;
});

const browserSites = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`CREATE TABLE browser_sites (
		profileId text NOT NULL REFERENCES browser_profiles(id) ON DELETE cascade,
		origin text NOT NULL,
		sealed text,
		PRIMARY KEY (profileId, origin)
	)`;
});

const learning = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`ALTER TABLE provider_sessions ADD memoryHash text`;
	yield* sql`ALTER TABLE memories ADD skill text COLLATE NOCASE`;
	yield* sql`ALTER TABLE memories ADD version integer NOT NULL DEFAULT 0`;
	yield* sql`ALTER TABLE memories ADD changed integer NOT NULL DEFAULT 0`;
	yield* sql`CREATE UNIQUE INDEX skill_name ON memories (botId, skill)`;
	yield* sql`CREATE INDEX memory_recent ON memories (botId, changed, position)`;
	yield* sql`CREATE TABLE skill_versions (
		botId text NOT NULL,
		position integer NOT NULL,
		version integer NOT NULL,
		skill text,
		text text NOT NULL,
		PRIMARY KEY (botId, position, version),
		FOREIGN KEY (botId, position) REFERENCES memories(botId, position) ON DELETE CASCADE
	)`;
	yield* sql`CREATE VIRTUAL TABLE memory_search USING fts5(skill, text, content='memories', tokenize='unicode61 remove_diacritics 2')`;
	yield* sql`INSERT INTO memory_search(memory_search) VALUES('rebuild')`;
	yield* sql`CREATE TRIGGER memory_insert AFTER INSERT ON memories BEGIN
		INSERT INTO memory_search(rowid, skill, text) VALUES(new.rowid, new.skill, new.text);
	END`;
	yield* sql`CREATE TRIGGER memory_delete AFTER DELETE ON memories BEGIN
		INSERT INTO memory_search(memory_search, rowid, skill, text) VALUES('delete', old.rowid, old.skill, old.text);
	END`;
	yield* sql`CREATE TRIGGER memory_update AFTER UPDATE ON memories BEGIN
		INSERT INTO memory_search(memory_search, rowid, skill, text) VALUES('delete', old.rowid, old.skill, old.text);
		INSERT INTO memory_search(rowid, skill, text) VALUES(new.rowid, new.skill, new.text);
	END`;
});

const archive = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`ALTER TABLE compactions ADD titles text NOT NULL DEFAULT '[]'`;
	yield* sql`CREATE INDEX compactions_by_chat ON compactions (conversationId, seq)`;
	yield* sql`CREATE TABLE archive_entries (
		id integer PRIMARY KEY,
		conversationId text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
		messageId integer NOT NULL,
		spoken integer NOT NULL,
		kind text NOT NULL,
		text text NOT NULL,
		UNIQUE(conversationId, messageId)
	)`;
	yield* sql`CREATE VIRTUAL TABLE archive_search USING fts5(text, content='archive_entries', content_rowid='id', tokenize='trigram remove_diacritics 1')`;
	yield* sql`CREATE TRIGGER archive_insert AFTER INSERT ON archive_entries BEGIN
		INSERT INTO archive_search(rowid, text) VALUES(new.id, new.text);
	END`;
	yield* sql`CREATE TRIGGER archive_delete AFTER DELETE ON archive_entries BEGIN
		INSERT INTO archive_search(archive_search, rowid, text) VALUES('delete', old.id, old.text);
	END`;
	yield* sql`CREATE TABLE experiences (
		conversationId text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
		last integer NOT NULL,
		span integer NOT NULL,
		title text NOT NULL,
		firstMessage integer NOT NULL,
		nextMessage integer NOT NULL,
		cut integer NOT NULL,
		start integer NOT NULL,
		PRIMARY KEY(conversationId, last, span)
	)`;
});

const recall = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`CREATE TABLE memory_changes (
		id integer PRIMARY KEY,
		botId text NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
		changed integer NOT NULL,
		signatures text NOT NULL
	)`;
	yield* sql`CREATE INDEX changes_by_bot ON memory_changes (botId, id)`;
	yield* sql`CREATE TABLE skill_merges (
		id integer PRIMARY KEY,
		botId text NOT NULL,
		position integer NOT NULL,
		version integer NOT NULL,
		UNIQUE(botId, position, version),
		FOREIGN KEY (botId, position, version) REFERENCES skill_versions(botId, position, version) ON DELETE CASCADE
	)`;
	yield* sql`ALTER TABLE memories ADD merged integer REFERENCES skill_merges(id) ON DELETE CASCADE`;
	yield* sql`ALTER TABLE memories ADD aliases text NOT NULL DEFAULT ''`;
	yield* sql`ALTER TABLE skill_versions ADD aliases text NOT NULL DEFAULT ''`;
	yield* sql`ALTER TABLE archive_entries ADD at integer NOT NULL DEFAULT 0`;
	yield* sql`CREATE INDEX merged_skills ON memories (merged) WHERE merged IS NOT NULL`;
	yield* sql`CREATE INDEX recent_skills ON memories (botId, changed, position) WHERE skill IS NOT NULL AND merged IS NULL`;
	yield* sql`DROP INDEX skill_name`;
	yield* sql`DROP INDEX memory_text`;
	yield* sql`CREATE UNIQUE INDEX skill_name ON memories (botId, skill) WHERE merged IS NULL`;
	yield* sql`CREATE UNIQUE INDEX memory_text ON memories (botId, text) WHERE merged IS NULL`;
	yield* sql`DROP TRIGGER memory_insert`;
	yield* sql`DROP TRIGGER memory_update`;
	yield* sql`DROP TRIGGER memory_delete`;
	yield* sql`DROP TABLE memory_search`;
	yield* sql`CREATE VIEW current_memories AS SELECT rowid, * FROM memories WHERE merged IS NULL`;
	yield* sql`CREATE VIRTUAL TABLE memory_search USING fts5(skill, text, aliases, content='current_memories', tokenize='unicode61 remove_diacritics 2')`;
	yield* sql`INSERT INTO memory_search(memory_search) VALUES('rebuild')`;
	yield* sql`CREATE TRIGGER memory_insert AFTER INSERT ON memories WHEN new.merged IS NULL BEGIN
		INSERT INTO memory_search(rowid, skill, text, aliases) VALUES(new.rowid, new.skill, new.text, new.aliases);
	END`;
	yield* sql`CREATE TRIGGER memory_delete AFTER DELETE ON memories WHEN old.merged IS NULL BEGIN
		INSERT INTO memory_search(memory_search, rowid, skill, text, aliases) VALUES('delete', old.rowid, old.skill, old.text, old.aliases);
	END`;
	yield* sql`CREATE TRIGGER memory_update AFTER UPDATE ON memories BEGIN
		INSERT INTO memory_search(memory_search, rowid, skill, text, aliases) SELECT 'delete', old.rowid, old.skill, old.text, old.aliases WHERE old.merged IS NULL;
		INSERT INTO memory_search(rowid, skill, text, aliases) SELECT new.rowid, new.skill, new.text, new.aliases WHERE new.merged IS NULL;
	END`;
});

const notebook = Effect.gen(function* () {
	const sql = yield* SqlClient.SqlClient;
	yield* sql`DROP TABLE archive_entries`;
	yield* sql`DROP TABLE archive_search`;
	yield* sql`DROP TABLE experiences`;
	yield* sql`DROP TABLE memory_changes`;
	yield* sql`UPDATE memories SET aliases = '' WHERE aliases <> ''`;
	yield* sql`ALTER TABLE bots ADD memoryRevision integer NOT NULL DEFAULT 0`;
	yield* sql`CREATE TABLE memory_summaries (
		botId text NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
		first integer NOT NULL,
		size integer NOT NULL,
		title text NOT NULL,
		PRIMARY KEY (botId, first, size)
	)`;
});

export const all = {
	"1_baseline": baseline,
	"2_transcript": transcript,
	"3_provider_sessions": providerSessions,
	"4_accounts": accounts,
	"5_speech_media": speechMedia,
	"6_spends": spends,
	"7_account_names": accountNames,
	"8_settled_turns": settledTurns,
	"9_browser_profiles": browserProfiles,
	"10_speech_files": speechFiles,
	"11_reminders": reminders,
	"12_conversation_indexes": conversationIndexes,
	"13_session_instructions": sessionInstructions,
	"14_browser_sites": browserSites,
	"15_learning": learning,
	"16_archive": archive,
	"17_recall": recall,
	"18_notebook": notebook,
};
