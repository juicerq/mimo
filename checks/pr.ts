import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const LABEL = "regras";
const TEMPLATE = "Informe os checks executados e seus resultados.";
const RULES = /^(\.oxlintrc\.json|tsconfig\.json|knip\.json|bunfig\.toml|checks\/.*|\.github\/.*)$/u;

const git = (...args: readonly string[]) => {
	const result = Bun.spawnSync(["git", ...args], { cwd: ROOT, stderr: "pipe" });
	if (result.exitCode !== 0) {
		process.stderr.write(`pr: git ${args.join(" ")} failed\n${result.stderr.toString()}`);
		process.exit(1);
	}
	return result.stdout.toString().trim();
};

const verification = (body: string) => {
	const start = body.search(/^##\s+Verificação\s*$/mu);
	if (start === -1) {
		return "o corpo do PR não tem a seção ## Verificação (AGENTS.md, Verificação)";
	}
	const section = body.slice(start).split("\n").slice(1).join("\n").split(/^##\s/mu)[0] ?? "";
	if (section.includes(TEMPLATE)) {
		return "a seção ## Verificação ainda tem o texto do modelo: troque pelo comando, a saída real e, quando houver tela, o que apareceu";
	}
	if (section.replaceAll(/\s+/gu, " ").trim().length < 40) {
		return "a seção ## Verificação está vazia: registre o comando, a saída real e, quando houver tela, o que apareceu";
	}
	return null;
};

const scriptsOf = (source: string) => {
	const manifest: { readonly scripts?: unknown; readonly devDependencies?: Record<string, unknown> } = JSON.parse(source);
	return JSON.stringify([manifest.scripts, manifest.devDependencies?.["@juicerq/check"]]);
};

const rulesChanged = (base: string) => {
	const changed = git("diff", "--name-only", base, "HEAD").split("\n").filter((path) => RULES.test(path));
	const manifest = git("diff", "--name-only", base, "HEAD", "--", "package.json") !== "" && scriptsOf(git("show", `${base}:package.json`)) !== scriptsOf(git("show", "HEAD:package.json"));
	return [...changed, ...(manifest ? ["package.json (scripts ou @juicerq/check)"] : [])];
};

const body = process.env["PR_BODY"] ?? "";
const labels = (process.env["PR_LABELS"] ?? "").split(",").map((label) => label.trim());
const base = process.env["MIMO_CHECK_BASE"] ?? "";
if (base === "") {
	process.stderr.write("pr: MIMO_CHECK_BASE is required\n");
	process.exit(1);
}

const rules = rulesChanged(base);
const problems = [
	verification(body),
	rules.length > 0 && !labels.includes(LABEL)
		? `este PR muda as regras do CI (${rules.join(", ")}). Afrouxar um check para o CI passar é o que o CI existe para impedir: se a mudança é de propósito, quem cuida do repositório lê o diff dessas regras e aplica o label ${LABEL}`
		: null,
].filter((problem) => problem !== null);

if (problems.length > 0) {
	process.stderr.write(problems.map((problem) => `pr: ${problem}\n`).join(""));
	process.exit(1);
}
process.stdout.write(`pr: ok${rules.length > 0 ? ` (regras mudadas com o label ${LABEL}: ${rules.join(", ")})` : ""}\n`);
