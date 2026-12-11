import { Database } from "bun:sqlite";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import * as Migrations from "../apps/agent/src/migrations.ts";

const ROOT = join(import.meta.dirname, "..");
const MAIN = join(ROOT, "apps/desktop/out/main/index.js");
const ELECTRON = join(ROOT, "node_modules/electron/dist/electron");
const DEADLINE_MS = 60_000;
const SETTLE_MS = 3_000;
const SCHEME_MS = 5_000;
const COMMAND_MS = 10_000;
const MIGRATION_KEY = /^(\d+)_(.+)$/u;

interface Target {
	readonly type: string;
	readonly url: string;
	readonly webSocketDebuggerUrl: string;
}

interface Screen {
	readonly mounted: boolean;
	readonly bar: boolean;
	readonly unavailable: string;
	readonly background: string;
	readonly dark: boolean;
	readonly text: string;
}

interface Reply {
	readonly id?: number;
	readonly method?: string;
	readonly params?: {
		readonly type?: string;
		readonly args?: readonly { readonly value?: unknown; readonly description?: string }[];
		readonly exceptionDetails?: { readonly text: string; readonly exception?: { readonly description?: string } };
		readonly entry?: { readonly level: string; readonly text: string };
	};
	readonly result?: { readonly result?: { readonly value?: string } };
}

const SCREEN = `JSON.stringify((() => {
	const root = document.querySelector("#root");
	return {
		mounted: (root?.children.length ?? 0) > 0,
		bar: document.querySelector('[aria-label="Bots"]') !== null,
		unavailable: document.querySelector("#root > p")?.textContent ?? "",
		background: getComputedStyle(document.body).backgroundColor,
		dark: document.documentElement.classList.contains("dark"),
		text: (document.body.innerText ?? "").slice(0, 300),
	};
})())`;

function fail(reason: string, details: readonly string[] = []): never {
	process.stderr.write(`smoke: ${reason}\n${details.map((line) => `  ${line}\n`).join("")}`);
	process.exit(1);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const within = <T>(work: Promise<T>, ms: number, message: string) =>
	new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(message)), ms);
		void work.then(resolve, reject).finally(() => clearTimeout(timer));
	});

const freePort = () => {
	const server = Bun.serve({ port: 0, fetch: () => new Response() });
	const port = server.port ?? fail("no free port for the DevTools protocol");
	void server.stop(true);
	return port;
};

const registry = () => {
	const keys = Object.keys(Migrations.all);
	const parsed = keys.flatMap((key) => {
		const match = MIGRATION_KEY.exec(key);
		if (match === null) {
			return [];
		}
		return [{ id: Number(match[1]), name: match[2] ?? "" }];
	});
	return {
		expected: parsed.toSorted((left, right) => left.id - right.id).map((migration) => migration.name),
		skipped: keys.filter((key) => !MIGRATION_KEY.test(key)),
	};
};

const appliedMigrations = (database: string) =>
	new Database(database, { readonly: true })
		.query<{ name: string }, []>("SELECT name FROM effect_sql_migrations ORDER BY migration_id")
		.all()
		.map((row) => row.name);

const targets = async (port: number): Promise<readonly Target[]> => {
	try {
		const response = await fetch(`http://127.0.0.1:${port}/json/list`);
		const listed: readonly Target[] = await response.json();
		return listed;
	} catch {
		return [];
	}
};

const page = async (port: number, until: number) => {
	while (Date.now() < until) {
		const found = (await targets(port)).find((target) => target.type === "page" && target.url.endsWith("/renderer/index.html"));
		if (found) {
			return found;
		}
		await sleep(250);
	}
	throw new Error("the window never loaded the production renderer");
};

type Params = NonNullable<Reply["params"]>;

const DESCRIBERS: Readonly<Record<string, (params: Params) => string | null>> = {
	"Runtime.exceptionThrown": (params) => `exception: ${params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text}`,
	"Runtime.consoleAPICalled": (params) => {
		if (params.type !== "error") {
			return null;
		}
		return `console.error: ${(params.args ?? []).map((arg) => arg.description ?? JSON.stringify(arg.value)).join(" ")}`;
	},
	"Log.entryAdded": (params) => {
		if (params.entry?.level !== "error") {
			return null;
		}
		return `log: ${params.entry.text}`;
	},
};

const describe = (reply: Reply) => {
	const describer = DESCRIBERS[reply.method ?? ""];
	if (describer === undefined || reply.params === undefined) {
		return null;
	}
	return describer(reply.params);
};

const connect = async (target: Target) => {
	const socket = new WebSocket(target.webSocketDebuggerUrl);
	const errors: string[] = [];
	const pending = new Map<number, { readonly resolve: (reply: Reply) => void; readonly reject: (error: Error) => void }>();
	const counter = { next: 1 };
	socket.addEventListener("message", (event) => {
		const reply: Reply = JSON.parse(String(event.data));
		const error = describe(reply);
		if (error !== null) {
			errors.push(error);
		}
		if (reply.id !== undefined) {
			pending.get(reply.id)?.resolve(reply);
			pending.delete(reply.id);
		}
	});
	socket.addEventListener("close", () => {
		for (const waiting of pending.values()) {
			waiting.reject(new Error("the renderer closed the DevTools connection"));
		}
		pending.clear();
	});
	const opened = new Promise((resolve, reject) => {
		socket.addEventListener("open", resolve);
		socket.addEventListener("error", () => reject(new Error("the DevTools connection failed")));
	});
	await within(opened, COMMAND_MS, `the DevTools connection did not open in ${COMMAND_MS / 1000}s`);
	const send = (method: string, params: Record<string, unknown> = {}) => {
		const id = counter.next++;
		const answered = new Promise<Reply>((resolve, reject) => pending.set(id, { resolve, reject }));
		socket.send(JSON.stringify({ id, method, params }));
		return within(answered, COMMAND_MS, `the renderer did not answer ${method} in ${COMMAND_MS / 1000}s`);
	};
	const read = async (): Promise<Screen> => {
		const reply = await send("Runtime.evaluate", { expression: SCREEN, returnByValue: true });
		const value = reply.result?.result?.value;
		if (value === undefined) {
			throw new Error("the renderer did not return the screen");
		}
		const screen: Screen = JSON.parse(value);
		return screen;
	};
	await send("Runtime.enable");
	await send("Log.enable");
	return { send, read, errors, close: () => socket.close() };
};

const inspect = async (target: Target, until: number) => {
	const cdp = await connect(target);
	const poll = async (done: (screen: Screen) => boolean, limit: number) => {
		while (Date.now() < limit) {
			const screen = await cdp.read();
			if (done(screen)) {
				return screen;
			}
			await sleep(250);
		}
		return cdp.read();
	};
	const opened = await poll((screen) => screen.unavailable !== "" || (screen.mounted && screen.bar), until);
	await sleep(SETTLE_MS);
	const light = await cdp.read();
	await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
	const dark = await poll((screen) => screen.dark, Math.min(until, Date.now() + SCHEME_MS));
	cdp.close();
	return { opened, light, dark, errors: cdp.errors };
};

const launch = (run: string, port: number) => {
	const home = join(run, "home");
	mkdirSync(join(run, "data"), { recursive: true });
	mkdirSync(join(home, ".config"), { recursive: true });
	const flags = ["--ozone-platform=headless", "--disable-gpu", `--remote-debugging-port=${port}`, ...(process.env["CI"] ? ["--no-sandbox"] : [])];
	const app = Bun.spawn([ELECTRON, MAIN, ...flags], {
		env: { PATH: process.env["PATH"] ?? "", HOME: home, XDG_CONFIG_HOME: join(home, ".config"), MIMO_DATA_DIR: join(run, "data") },
		stdout: "pipe",
		stderr: "pipe",
		detached: true,
	});
	const output = Promise.all([new Response(app.stdout).text(), new Response(app.stderr).text()]).then((parts) => parts.join(""));
	const signal = (name: NodeJS.Signals) => {
		try {
			process.kill(-app.pid, name);
		} catch {
			return;
		}
	};
	const stop = async () => {
		signal("SIGTERM");
		await Promise.race([app.exited, sleep(5_000)]);
		signal("SIGKILL");
		return output;
	};
	return { exited: app.exited, stop };
};

const summarize = (lines: readonly string[]) => {
	const summary = process.env["GITHUB_STEP_SUMMARY"];
	if (summary) {
		appendFileSync(summary, `${lines.join("\n")}\n`);
	}
};

if (!existsSync(MAIN)) {
	fail("no production build: run bun run build first");
}
if (!existsSync(ELECTRON)) {
	fail("no Electron binary: run bun install");
}

const observe = async (port: number, exited: Promise<number>) => {
	const until = Date.now() + DEADLINE_MS;
	const target = await Promise.race([page(port, until), exited.then(() => null)]);
	if (target === null) {
		throw new Error("the app exited before the window loaded");
	}
	return inspect(target, until);
};

const run = mkdtempSync(process.env["MIMO_SMOKE_DIR"] ?? "/var/tmp/mimo-smoke-");
const port = freePort();
const app = launch(run, port);
const observed = await observe(port, app.exited).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))));
const log = await app.stop();
if (observed instanceof Error) {
	fail(observed.message, [`run dir: ${run}`, "app output (tail):", ...log.split("\n").slice(-30)]);
}
const screens = observed;

const database = join(run, "data", "mimo.sqlite");
const { expected, skipped } = registry();
const applied = existsSync(database) ? appliedMigrations(database) : [];

const problems = [
	...(skipped.length === 0 ? [] : [`migrations.ts has keys the Migrator skips without a word, because they are not <number>_<name>: ${skipped.join(", ")}`]),
	...(screens.opened.mounted ? [] : ["the screen never mounted into #root"]),
	...(screens.opened.unavailable === "" ? [] : [`the screen fell back to the unavailable message: ${screens.opened.unavailable}`]),
	...(screens.opened.bar ? [] : ['the bot bar ([aria-label="Bots"]) never appeared']),
	...(screens.light.background === "rgba(0, 0, 0, 0)" ? ["the stylesheet never applied: the body has no background"] : []),
	...(screens.light.dark ? ["a light system scheme left the dark class on <html>"] : []),
	...(screens.dark.dark ? [] : ["a dark system scheme never put the dark class on <html>: the theme does not apply"]),
	...(screens.dark.dark && screens.dark.background === screens.light.background ? [`the dark class changed nothing: the background stayed ${screens.light.background}`] : []),
	...(log.includes("O Mimo não conseguiu abrir") ? ["the main process reported a startup failure"] : []),
	...(existsSync(database) ? [] : [`the agent never created ${database}`]),
	...(applied.join(",") === expected.join(",") ? [] : [`applied migrations (${applied.join(", ")}) differ from migrations.ts (${expected.join(", ")})`]),
	...screens.errors,
];

const report = [
	"### Smoke do build de produção",
	"",
	`- tela: ${JSON.stringify(screens.light.text)}`,
	`- tema: claro ${screens.light.background}, escuro ${screens.dark.background} (classe dark: ${screens.dark.dark})`,
	`- migrações aplicadas: ${applied.length} de ${expected.length}`,
	`- erros na tela: ${screens.errors.length}`,
];
summarize(report);
process.stdout.write(`${report.slice(2).map((line) => `smoke: ${line.slice(2)}`).join("\n")}\n`);

if (problems.length > 0) {
	fail("the production build did not open cleanly", [...problems, "", `run dir: ${run}`, "app output (tail):", ...log.split("\n").slice(-25)]);
}
rmSync(run, { recursive: true, force: true });
process.stdout.write("smoke: ok\n");
