const LABEL = "regras";
const HEADING = /^ {0,3}##\s+Verificação\s*#*\s*$/u;
const SECTION = /^ {0,3}#{1,2}\s/u;
const FENCE = /^ {0,3}(`{3,}|~{3,})/u;
const RULES = /^(\.oxlintrc\.json|tsconfig\.json|knip\.json|bunfig\.toml|checks\/.*|\.github\/.*)$/u;

const git = (...args: readonly string[]) => {
	const result = Bun.spawnSync(["git", ...args], { stderr: "pipe" });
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

const outsideFences = (lines: readonly string[]) => {
	const open = { marker: "" };
	return lines.map((line) => {
		const fence = FENCE.exec(line)?.[1] ?? "";
		if (open.marker === "") {
			open.marker = fence;
			return fence === "";
		}
		if (fence.startsWith(open.marker.charAt(0)) && fence.length >= open.marker.length && line.trim() === fence) {
			open.marker = "";
		}
		return false;
	});
};

const section = (markdown: string) => {
	const lines = visible(markdown).split("\n");
	const outside = outsideFences(lines);
	const start = lines.findIndex((line, index) => outside[index] === true && HEADING.test(line));
	if (start === -1) {
		return null;
	}
	const end = lines.findIndex((line, index) => index > start && outside[index] === true && SECTION.test(line));
	return lines.slice(start + 1, end === -1 ? lines.length : end).join("\n").trim();
};

const verification = (body: string, base: string) => {
	const written = section(body);
	if (written === null) {
		return "o corpo do PR não tem a seção ## Verificação (AGENTS.md, Verificação)";
	}
	const placeholder = section(git("show", `${base}:.github/pull_request_template.md`)) ?? "";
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
const base = required("MIMO_CHECK_BASE");
const rules = rulesChanged(base, required("PR_HEAD"));
const problems = [
	verification(process.env["PR_BODY"] ?? "", base),
	rules.length > 0 && !labels.includes(LABEL)
		? `este PR muda as regras do CI (${rules.join(", ")}). Afrouxar um check para o CI passar é o que o CI existe para impedir: se a mudança é de propósito, quem cuida do repositório lê o diff dessas regras e aplica o label ${LABEL}`
		: null,
].filter((problem) => problem !== null);

if (problems.length > 0) {
	process.stderr.write(problems.map((problem) => `pr: ${problem}\n`).join(""));
	process.exit(1);
}
process.stdout.write(`pr: ok${rules.length > 0 ? ` (regras mudadas com o label ${LABEL}: ${rules.join(", ")})` : ""}\n`);
