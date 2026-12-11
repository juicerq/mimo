import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const MIGRATIONS = "apps/agent/src/migrations.ts";
const VENDORED = "packages/codex-app-server/";
const DIRECTIVE = new RegExp(["(oxlint|eslint)-(disable|enable)", "@ts-(ignore|nocheck|expect-error)", `@effect-${"diagnostics"}`].join("|"), "u");
const BANNED_NAMES = new Set(["utils", "util", "helpers", "helper", "common", "misc", "shared", "lib"]);
const DOCS = /^(CONTEXT|AGENTS|CODE_STANDARDS|README)\.md$|^docs\/.*\.md$|^\.agents\/skills\/.*\.md$/u;
const PATH_TOKEN = /^[\w.@-]+(\/[\w.@-]+)+\/?$/u;
const MODULE_TOKEN = /^[a-z][\w-]*\.ts$/u;
const OWNER = /`([^`]+\.ts)`\s*\(([^)]*)\)/gu;
const DECLARATION = /^(import|export|const|let|function|class|type|interface)\b/u;

interface Problem {
	readonly where: string;
	readonly what: string;
}

const git = (...args: readonly string[]) => {
	const result = Bun.spawnSync(["git", ...args], { cwd: ROOT, stderr: "pipe" });
	if (result.exitCode !== 0) {
		return null;
	}
	return result.stdout.toString().trim();
};

const files = (git("ls-files", "--cached", "--others", "--exclude-standard") ?? "").split("\n").filter((path) => path !== "" && existsSync(join(ROOT, path)));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const lineOf = (text: string, index: number) => text.slice(0, index).split("\n").length;

const isCode = (path: string) => /\.(ts|js|mjs|cjs)$/u.test(path) && !path.startsWith(VENDORED) && /^(apps|packages|checks)\//u.test(path);

const directives = (): readonly Problem[] =>
	files.filter(isCode).flatMap((path) =>
		read(path)
			.split("\n")
			.flatMap((line, index) =>
				DIRECTIVE.test(line)
					? [{ where: `${path}:${index + 1}`, what: "diretiva que desliga um check no código: a exceção mora na configuração (.oxlintrc.json, tsconfig.json, knip.json), onde aparece no diff das regras" }]
					: [],
			),
	);

const bannedNames = (): readonly Problem[] =>
	files
		.filter((path) => /^(apps|packages)\//u.test(path) && !path.startsWith(VENDORED) && BANNED_NAMES.has(basename(path).replace(/\.[^.]+$/u, "")))
		.map((path) => ({ where: path, what: "não existe utils: um helper com um só chamador mora com ele, e o resto mora no dono do conceito (CODE_STANDARDS.md, Quem é dono)" }));

const SOURCES = files.filter((path) => /^(apps|packages)\/[^/]+\/src\//u.test(path));
const MODULES = new Set(SOURCES.map((path) => basename(path)));

const located = (doc: string, token: string) => {
	const path = token.replace(/\/$/u, "");
	const first = path.split("/")[0] ?? "";
	const bases = [".", dirname(doc)].filter((base) => existsSync(join(ROOT, base, first)));
	if (bases.length === 0) {
		return true;
	}
	return bases.some((base) => existsSync(join(ROOT, base, path)));
};

const docPaths = (doc: string, text: string): readonly Problem[] =>
	[...text.matchAll(/`([^`\s<>*]+)`/gu)].flatMap((match) => {
		const token = match[1] ?? "";
		const where = `${doc}:${lineOf(text, match.index)}`;
		if (PATH_TOKEN.test(token) && !token.startsWith("~") && !located(doc, token)) {
			return [{ where, what: `\`${token}\` não existe` }];
		}
		if (MODULE_TOKEN.test(token) && !token.includes("/") && !MODULES.has(token) && !existsSync(join(ROOT, token))) {
			return [{ where, what: `nenhum módulo se chama \`${token}\`` }];
		}
		return [];
	});

const mentions = (source: string, token: string) => {
	if (/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/u.test(token)) {
		const name = token.split(".").at(-1) ?? token;
		return new RegExp(`(^|[^\\w$])${name.replaceAll("$", "\\$")}($|[^\\w$])`, "u").test(source);
	}
	return source.includes(token);
};

const owners = (doc: string, text: string): readonly Problem[] =>
	text.split("\n").flatMap((line, index) => {
		if (!line.startsWith("_Dono_")) {
			return [];
		}
		return [...line.matchAll(OWNER)].flatMap((match) => {
			const path = match[1] ?? "";
			const where = `${doc}:${index + 1}`;
			if (!existsSync(join(ROOT, path))) {
				return [{ where, what: `o dono \`${path}\` não existe` }];
			}
			const source = read(path);
			return [...(match[2] ?? "").matchAll(/`([^`]+)`/gu)]
				.map((symbol) => symbol[1] ?? "")
				.filter((symbol) => !/[<>\s/]/u.test(symbol) && !mentions(source, symbol))
				.map((symbol) => ({ where, what: `\`${path}\` não tem \`${symbol}\`: atualize a linha _Dono_ quando a posse mudar (AGENTS.md)` }));
		});
	});

const documentation = (): readonly Problem[] =>
	files.filter((path) => DOCS.test(path)).flatMap((doc) => {
		const text = read(doc);
		return [...docPaths(doc, text), ...owners(doc, text)];
	});

const declarations = (source: string) => {
	const chunks: string[][] = [];
	for (const line of source.split("\n")) {
		if (DECLARATION.test(line) || chunks.length === 0) {
			chunks.push([]);
		}
		chunks.at(-1)?.push(line);
	}
	return chunks.map((chunk) => chunk.join("\n").trimEnd()).filter((chunk) => chunk !== "");
};

const registered = (source: string) => {
	const block = source.slice(source.indexOf("export const all = {"));
	return [...block.matchAll(/^\t"([^"]+)":\s*(\w+),?$/gmu)].map((match) => `${match[1]}: ${match[2]}`);
};

const baseOf = () => {
	const configured = process.env["MIMO_CHECK_BASE"];
	if (configured !== undefined && configured !== "") {
		return { ref: git("rev-parse", "--verify", `${configured}^{commit}`), configured };
	}
	return { ref: git("merge-base", "HEAD", "origin/main"), configured: null };
};

const migrations = (): { readonly problems: readonly Problem[]; readonly note: string } => {
	const base = baseOf();
	if (base.ref === null && base.configured !== null) {
		return { problems: [{ where: MIGRATIONS, what: `MIMO_CHECK_BASE=${base.configured} não é um commit deste clone: busque o histórico (fetch-depth: 0)` }], note: "" };
	}
	if (base.ref === null) {
		return { problems: [], note: "migrações: sem origin/main para comparar neste clone; o CI compara" };
	}
	const short = base.ref.slice(0, 7);
	const shipped = git("show", `${base.ref}:${MIGRATIONS}`);
	if (shipped === null) {
		return { problems: [], note: `migrações: ${MIGRATIONS} não existe em ${short}` };
	}
	const current = read(MIGRATIONS);
	const kept = new Set(declarations(current));
	const changed = declarations(shipped)
		.filter((chunk) => !chunk.startsWith("export const all") && !kept.has(chunk))
		.map((chunk) => ({ where: MIGRATIONS, what: `\`${chunk.split("\n")[0]}\` mudou desde ${short}` }));
	const before = registered(shipped);
	const after = registered(current);
	const reordered = before.some((entry, index) => after[index] !== entry)
		? [{ where: MIGRATIONS, what: `as migrações de ${short} (${before.join(", ")}) precisam continuar no começo de all, na mesma ordem` }]
		: [];
	const problems = [...changed, ...reordered].map((problem) => ({
		...problem,
		what: `${problem.what}. Uma migração que já está na main já rodou no ~/.mimo de alguém: escreva uma migração nova no fim de all em vez de mudar uma antiga (README.md, Desenvolvimento)`,
	}));
	return { problems, note: `migrações: comparadas com ${short}` };
};

const checked = migrations();
const problems = [...directives(), ...bannedNames(), ...documentation(), ...checked.problems];

if (checked.note !== "") {
	process.stdout.write(`repo: ${checked.note}\n`);
}
if (problems.length > 0) {
	process.stderr.write(`repo: ${problems.length} problema${problems.length === 1 ? "" : "s"}\n${problems.map((problem) => `  ${problem.where}  ${problem.what}\n`).join("")}`);
	process.exit(1);
}
process.stdout.write(`repo: ok (${files.filter(isCode).length} arquivos de código, ${files.filter((path) => DOCS.test(path)).length} documentos)\n`);
