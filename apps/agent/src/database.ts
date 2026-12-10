import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import * as SqliteMigrator from "@effect/sql-sqlite-node/SqliteMigrator";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import * as Home from "./home.ts";
import * as Migrations from "./migrations.ts";

const FILE = "mimo.sqlite";

const client = Layer.effectContext(Effect.gen(function* () {
	const home = yield* Home.Service;
	const fs = yield* FileSystem.FileSystem;
	yield* fs.makeDirectory(home.data(), { recursive: true, mode: 0o700 });
	const filename = home.data(FILE);
	const sqlite = yield* SqliteClient.make({ filename });
	yield* fs.chmod(filename, 0o600);
	yield* sqlite`PRAGMA foreign_keys = ON`;
	yield* sqlite`PRAGMA synchronous = FULL`;
	return Context.make(SqliteClient.SqliteClient, sqlite).pipe(Context.add(SqlClient.SqlClient, sqlite));
}));

const migrator = SqliteMigrator.layer({ loader: SqliteMigrator.fromRecord(Migrations.all) });

export const layer = migrator.pipe(
	Layer.provideMerge(client),
	Layer.provideMerge(Reactivity.layer),
);
