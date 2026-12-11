import { UpdateRpcs } from "@mimo/contracts/rpcs";
import type * as Update from "@mimo/contracts/update";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { app } from "electron";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

class Failed extends Schema.TaggedError<Failed>()("Updates.Failed", {
	step: Schema.String,
	output: Schema.String,
}) {}

const ENTRY = join(import.meta.dirname, "index.js");
const ROOT = resolve(import.meta.dirname, "../../../..");
const NEXT = `${ROOT}.next`;
const BRANCH = "main";

const SWAP = `pid=$1 root=$2 next=$3
shift 3
while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
rm -rf "$root.prev"
if mv "$root" "$root.prev"; then
	mv "$next" "$root" || mv "$root.prev" "$root"
fi
exec "$root/apps/desktop/bin/mimo" "$@"`;

export const handlers = UpdateRpcs.toLayer(Effect.gen(function* () {
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
	const fs = yield* FileSystem.FileSystem;
	const state = yield* SubscriptionRef.make<Update.Update>({ kind: "current" });
	const prepared = yield* Ref.make(Option.none<string>());
	const lock = yield* Semaphore.make(1);
	const devServer = yield* Config.option(Config.String("ELECTRON_RENDERER_URL"));
	const bunHome = yield* Config.String("BUN_INSTALL").pipe(Config.withDefault(join(homedir(), ".bun")));
	const path = yield* Config.String("PATH").pipe(Config.withDefault(""));
	const env = { PATH: [join(bunHome, "bin"), path].filter((part) => part !== "").join(":") };

	const run = (cwd: string, command: string, args: readonly string[]) => Effect.scoped(Effect.gen(function* () {
		const handle = yield* spawner.spawn(ChildProcess.make(command, args, { cwd, env, extendEnv: true }));
		const [output, code] = yield* Effect.all([handle.all.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode], { concurrency: "unbounded" });
		if (code !== 0) {
			return yield* new Failed({ step: [command, ...args].join(" "), output: output.slice(-2000) });
		}
		return output.trim();
	})).pipe(Effect.mapError((error) => error._tag === "Updates.Failed" ? error : new Failed({ step: command, output: error.message })));

	const git = (cwd: string, ...args: readonly string[]) => run(cwd, "git", args);

	const prepare = Effect.gen(function* () {
		if (!(yield* fs.exists(join(ROOT, ".git")))) {
			return;
		}
		if ((yield* git(ROOT, "symbolic-ref", "--short", "HEAD")) !== BRANCH || (yield* git(ROOT, "status", "--porcelain", "--untracked-files=no")) !== "") {
			return;
		}
		yield* git(ROOT, "fetch", "--quiet", "origin", BRANCH);
		const head = yield* git(ROOT, "rev-parse", "HEAD");
		const target = yield* git(ROOT, "rev-parse", `origin/${BRANCH}`);
		if (head === target || Option.contains(yield* Ref.get(prepared), target)) {
			return;
		}
		const ahead = yield* git(ROOT, "merge-base", "--is-ancestor", "HEAD", `origin/${BRANCH}`).pipe(
			Effect.as(true),
			Effect.catchTag("Updates.Failed", () => Effect.succeed(false)),
		);
		if (!ahead) {
			return;
		}
		yield* SubscriptionRef.set(state, { kind: "current" });
		yield* Ref.set(prepared, Option.none());
		yield* fs.remove(NEXT, { recursive: true, force: true });
		const url = yield* git(ROOT, "remote", "get-url", "origin");
		yield* git(ROOT, "clone", "--quiet", "--reference-if-able", ROOT, "--dissociate", "--branch", BRANCH, url, NEXT);
		yield* run(NEXT, "bun", ["install", "--frozen-lockfile"]);
		yield* run(NEXT, "bun", ["run", "build"]);
		const built = yield* git(NEXT, "rev-parse", "HEAD");
		const commits = Number(yield* git(NEXT, "rev-list", "--count", `${head}..HEAD`));
		yield* Ref.set(prepared, Option.some(built));
		yield* SubscriptionRef.set(state, { kind: "ready", commits });
		yield* Effect.logInfo("update.ready").pipe(Effect.annotateLogs({ from: head, to: built, commits }));
	}).pipe(
		lock.withPermits(1),
		Effect.catch((error) => Effect.logWarning("update.prepare_failed", error)),
	);

	const apply = lock.withPermits(1)(Effect.gen(function* () {
		if ((yield* SubscriptionRef.get(state)).kind !== "ready") {
			return;
		}
		yield* SubscriptionRef.set(state, { kind: "restarting" });
		yield* Effect.sync(() => {
			const args = process.argv.slice(1).filter((arg) => resolve(arg) !== ENTRY);
			spawn("sh", ["-c", SWAP, "mimo-update", String(process.pid), ROOT, NEXT, ...args], { detached: true, stdio: "ignore" }).unref();
			app.quit();
		});
	}));

	if (Option.isNone(devServer)) {
		yield* prepare.pipe(Effect.repeat(Schedule.spaced("1 hour")), Effect.delay("30 seconds"), Effect.forkScoped);
	}

	return UpdateRpcs.of({
		"Update.watch": () => SubscriptionRef.changes(state),
		"Update.apply": () => apply,
	});
}));
