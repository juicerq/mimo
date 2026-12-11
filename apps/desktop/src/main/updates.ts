import * as Home from "@agent/home.ts";
import * as Startup from "@agent/startup.ts";
import { UpdateRpcs } from "@mimo/contracts/rpcs";
import type * as Update from "@mimo/contracts/update";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as PlatformError from "effect/PlatformError";
import { app } from "electron";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";

class Failed extends Schema.TaggedError<Failed>()("Updates.Failed", {
	step: Schema.String,
	output: Schema.String,
}) {}

const BRANCH = "main";
const UPSTREAM = `origin/${BRANCH}`;

const SWAP = `pid=$1 root=$2 next=$3
shift 3
while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
rm -rf "$root.prev"
if mv "$root" "$root.prev"; then
	mv "$next" "$root" || mv "$root.prev" "$root"
fi
exec "$@"`;

type State =
	| { readonly kind: "unavailable" }
	| { readonly kind: "current" }
	| { readonly kind: "checking" }
	| { readonly kind: "latest" }
	| { readonly kind: "failed" }
	| { readonly kind: "ready"; readonly from: string; readonly to: string; readonly commits: number }
	| { readonly kind: "restarting" };

type Outcome = "unavailable" | "latest" | "ready" | "failed";

const decodeCount = Schema.decodeUnknownEffect(Schema.NumberFromString.check(Schema.isInt()));

const inside = (root: string, path: string): boolean => {
	const rest = relative(root, path);
	return rest === "" || (rest !== ".." && !rest.startsWith(`..${sep}`) && !isAbsolute(rest));
};

const shown = (state: State): Update.Update => {
	switch (state.kind) {
		case "unavailable":
			return { kind: "unavailable" };
		case "current":
			return { kind: "current" };
		case "checking":
			return { kind: "checking" };
		case "latest":
			return { kind: "latest" };
		case "failed":
			return { kind: "failed" };
		case "ready":
			return { kind: "ready", commits: state.commits };
		case "restarting":
			return { kind: "restarting" };
	}
};

export const handlers = UpdateRpcs.toLayer(Effect.gen(function* () {
	const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
	const fs = yield* FileSystem.FileSystem;
	const home = yield* Home.Service;
	const state = yield* SubscriptionRef.make<State>({ kind: "current" });
	const lock = yield* Semaphore.make(1);
	const devServer = yield* Config.option(Config.String("ELECTRON_RENDERER_URL"));
	const bunHome = yield* Config.String("BUN_INSTALL").pipe(Config.withDefault(join(homedir(), ".bun")));
	const path = yield* Config.String("PATH").pipe(Config.withDefault(""));
	const env = { PATH: [join(bunHome, "bin"), path].filter((part) => part !== "").join(":") };

	const text = (stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) => stream.pipe(Stream.decodeText(), Stream.mkString);

	const run = (cwd: string, command: string, args: readonly string[]) => Effect.scoped(Effect.gen(function* () {
		const handle = yield* spawner.spawn(ChildProcess.make(command, args, { cwd, env, extendEnv: true }));
		const [output, errors, code] = yield* Effect.all([text(handle.stdout), text(handle.stderr), handle.exitCode], { concurrency: "unbounded" });
		if (code !== 0) {
			return yield* new Failed({ step: [command, ...args].join(" "), output: `${output}${errors}`.slice(-2000) });
		}
		return output.trim();
	})).pipe(Effect.catchTag("PlatformError", (error) => Effect.fail(new Failed({ step: command, output: error.message }))));

	const git = (cwd: string, ...args: readonly string[]) => run(cwd, "git", args);

	const installed = (root: string) => Effect.gen(function* () {
		const data = yield* fs.realPath(home.data());
		if ([root, `${root}.next`, `${root}.prev`].some((dir) => inside(dir, data))) {
			return false;
		}
		return (yield* git(root, "rev-parse", "--abbrev-ref", "HEAD")) === BRANCH && (yield* git(root, "status", "--porcelain", "--untracked-files=no")) === "";
	});

	const prepare = (root: string, next: string): Effect.Effect<Outcome> => Effect.gen(function* () {
		if (!(yield* installed(root))) {
			yield* SubscriptionRef.set(state, { kind: "unavailable" });
			return "unavailable" as const;
		}
		yield* git(root, "fetch", "--quiet", "origin", BRANCH);
		const head = yield* git(root, "rev-parse", "HEAD");
		const target = yield* git(root, "rev-parse", UPSTREAM);
		const current = yield* SubscriptionRef.get(state);
		if (current.kind === "ready" && current.from === head && current.to === target) {
			return "ready" as const;
		}
		yield* SubscriptionRef.update(state, (now): State => now.kind === "checking" ? now : { kind: "current" });
		if (head === target || (yield* git(root, "merge-base", "HEAD", UPSTREAM)) !== head) {
			return "latest" as const;
		}
		yield* fs.remove(next, { recursive: true, force: true });
		yield* fs.makeDirectory(next, { recursive: true });
		yield* git(next, "init", "--quiet");
		yield* git(next, "fetch", "--quiet", root, `refs/remotes/${UPSTREAM}`);
		yield* git(next, "checkout", "--quiet", "-B", BRANCH, "FETCH_HEAD");
		if ((yield* git(next, "rev-parse", "HEAD")) !== target) {
			return yield* new Failed({ step: "fetch", output: `${UPSTREAM} mudou durante a preparação` });
		}
		yield* git(next, "remote", "add", "origin", yield* git(root, "remote", "get-url", "origin"));
		yield* run(next, "bun", ["install", "--frozen-lockfile"]);
		yield* run(next, "bun", ["run", "build"]);
		const commits = yield* git(root, "rev-list", "--count", `${head}..${target}`).pipe(
			Effect.flatMap((count) => decodeCount(count).pipe(Effect.mapError((error) => new Failed({ step: "rev-list --count", output: error.message })))),
		);
		yield* SubscriptionRef.set(state, { kind: "ready", from: head, to: target, commits });
		yield* Effect.logInfo("update.ready").pipe(Effect.annotateLogs({ from: head, to: target, commits }));
		return "ready" as const;
	}).pipe(
		lock.withPermits(1),
		Effect.catch((error) => Effect.logWarning("update.prepare_failed", error).pipe(Effect.as("failed" as const))),
	);

	const settle = (kind: "latest" | "failed") => Effect.gen(function* () {
		yield* SubscriptionRef.set(state, { kind });
		yield* Effect.sleep("4 seconds").pipe(
			Effect.andThen(SubscriptionRef.update(state, (now): State => now.kind === kind ? { kind: "current" } : now)),
			Effect.forkDetach,
		);
	});

	const check = (root: string, next: string) => Effect.gen(function* () {
		const current = yield* SubscriptionRef.get(state);
		if (current.kind !== "current" && current.kind !== "latest" && current.kind !== "failed") {
			return;
		}
		yield* SubscriptionRef.set(state, { kind: "checking" });
		const outcome = yield* prepare(root, next);
		if (outcome === "latest" || outcome === "failed") {
			yield* settle(outcome);
		}
	}).pipe(
		Effect.ensuring(SubscriptionRef.update(state, (now): State => now.kind === "checking" ? { kind: "current" } : now)),
	);

	const apply = (root: string, next: string) => lock.withPermits(1)(Effect.gen(function* () {
		const current = yield* SubscriptionRef.get(state);
		if (current.kind !== "ready") {
			return;
		}
		if (!(yield* installed(root)) || (yield* git(root, "rev-parse", "HEAD")) !== current.from) {
			yield* SubscriptionRef.set(state, { kind: "current" });
			return;
		}
		yield* SubscriptionRef.set(state, { kind: "restarting" });
		yield* Effect.sync(() => {
			app.relaunch({ execPath: "/bin/sh", args: ["-c", SWAP, "mimo-update", String(process.pid), root, next, process.execPath, ...process.argv.slice(1)] });
			app.quit();
		});
	})).pipe(Effect.catch((error) => Effect.logWarning("update.apply_failed", error)));

	const root = yield* Effect.cached(Option.isSome(devServer)
		? Effect.succeed(Option.none<string>())
		: git(import.meta.dirname, "rev-parse", "--show-toplevel").pipe(
			Effect.asSome,
			Effect.catch((error) => Effect.logInfo("update.unavailable", error).pipe(Effect.as(Option.none<string>()))),
		));

	const startup = yield* Startup.Service;

	yield* startup.after(root, { stagger: "800 millis" }).pipe(
		Effect.flatMap(Option.match({
			onNone: () => SubscriptionRef.set(state, { kind: "unavailable" }),
			onSome: (found) => prepare(found, `${found}.next`).pipe(Effect.repeat(Schedule.spaced("5 minutes")), Effect.delay("30 seconds"), Effect.asVoid),
		})),
		Effect.forkScoped,
	);

	const withRoot = (use: (found: string) => Effect.Effect<void>) => root.pipe(Effect.flatMap(Option.match({ onNone: () => Effect.void, onSome: use })));

	return UpdateRpcs.of({
		"Update.watch": () => SubscriptionRef.changes(state).pipe(Stream.map(shown)),
		"Update.check": () => withRoot((found) => check(found, `${found}.next`)),
		"Update.apply": () => withRoot((found) => apply(found, `${found}.next`)),
	});
}));
