import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const LABEL = "regras";
const HEADING = /^##\s+Verificação\s*$/u;
const RULES = /^(\.oxlintrc\.json|tsconfig\.json|knip\.json|bunfig\.toml|checks\/.*|\.github\/.*)$/u;

const git = (...args: readonly string[]) => {
	const result = Bun.spawnSync(["git", ...args], { cwd: ROOT, stderr: "pipe" });
	if (result.exitCode !== 0) {
		process.stderr.write(`pr: git ${args.join(" ")} failed\n${result.stderr.toString()}`);
		process.exit(1);
	}
	return result.stdout.toString().trim();
};

const required = (name: string) => {
	const value = process.env[name] ?? "";
	if (value === "") {
		process.stderr.write(`pr: ${name} is required\n`);
		process.exit(1);
	}
	return value;
};

const visible = (markdown: string) => markdown.replaceAll(/<!--[\s\S]*?(-->|$)/gu, "");

const section = (markdown: string) => {
	const lines = visible(markdown).split("\n");
	const fence = { open: false };
	const start = lines.findIndex((line) => {
		if (/^\s*(```|~~~)/u.test(line)) {
			fence.open = !fence.open;
		}
		return !fence.open && HEADING.test(line);
	});
	if (start === -1) {
		return null;
	}
	const rest = lines.slice(start + 1);
	const end = rest.findIndex((line) => /^##\s/u.test(line));
	return rest.slice(0, end === -1 ? rest.length : end).join("\n").trim();
};

const placeholder = section(readFileSync(join(ROOT, ".github/pull_request_template.md"), "utf8")) ?? "";

const verification = (body: string) => {
	const written = section(body);
	if (written === null) {
		return "o corpo do PR não tem a seção ## Verificação (AGENTS.md, Verificação)";
	}
	if (placeholder !== "" && written.includes(placeholder)) {
		return "a seção ## Verificação ainda tem o texto do modelo: troque pelo comando, a saída real e, quando houver tela, o que apareceu";
	}
	if (written.replaceAll(/\s+/gu, " ").length < 40) {
		return "a seção ## Verificação está vazia: registre o comando, a saída real e, quando houver tela, o que apareceu";
	}
	return null;
};

const scriptsOf = (source: string) => {
	const manifest: { readonly scripts?: unknown; readonly devDependencies?: Record<string, unknown> } = JSON.parse(source);
	return JSON.stringify([manifest.scripts, manifest.devDependencies?.["@juicerq/check"]]);
};

const rulesChanged = (base: string, head: string) => {
	const changed = git("diff", "--no-renames", "--name-only", `${base}...${head}`).split("\n");
	const manifest = changed.includes("package.json") && scriptsOf(git("show", `${git("merge-base", base, head)}:package.json`)) !== scriptsOf(git("show", `${head}:package.json`));
	return [...changed.filter((path) => RULES.test(path)), ...(manifest ? ["package.json (scripts ou @juicerq/check)"] : [])];
};

const labels = (process.env["PR_LABELS"] ?? "").split(",").map((label) => label.trim());
const rules = rulesChanged(required("MIMO_CHECK_BASE"), required("PR_HEAD"));
const problems = [
	verification(process.env["PR_BODY"] ?? ""),
	rules.length > 0 && !labels.includes(LABEL)
		? `este PR muda as regras do CI (${rules.join(", ")}). Afrouxar um check para o CI passar é o que o CI existe para impedir: se a mudança é de propósito, quem cuida do repositório lê o diff dessas regras e aplica o label ${LABEL}`
		: null,
].filter((problem) => problem !== null);

if (problems.length > 0) {
	process.stderr.write(problems.map((problem) => `pr: ${problem}\n`).join(""));
	process.exit(1);
}
process.stdout.write(`pr: ok${rules.length > 0 ? ` (regras mudadas com o label ${LABEL}: ${rules.join(", ")})` : ""}\n`);
