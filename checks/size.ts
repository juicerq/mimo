import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const OUT = join(ROOT, "apps/desktop/out");
const BUDGETS = join(import.meta.dirname, "size.json");

interface Budgets {
	readonly renderer: number;
	readonly main: number;
}

const gzipped = (paths: readonly string[]) => paths.reduce((total, path) => total + Bun.gzipSync(readFileSync(path), { level: 9 }).byteLength, 0);

const assets = (directory: string) =>
	readdirSync(directory)
		.filter((name) => /\.(js|css)$/u.test(name))
		.map((name) => join(directory, name));

if (!existsSync(join(OUT, "main/index.js"))) {
	process.stderr.write("size: no production build: run bun run build first\n");
	process.exit(1);
}

const budgets: Budgets = JSON.parse(readFileSync(BUDGETS, "utf8"));
const measured = [
	{ name: "renderer", bytes: gzipped(assets(join(OUT, "renderer/assets"))), budget: budgets.renderer },
	{ name: "main", bytes: gzipped([join(OUT, "main/index.js")]), budget: budgets.main },
];

const kb = (bytes: number) => `${(bytes / 1000).toFixed(1)} kB`;
const lines = measured.map((part) => `${part.name}: ${kb(part.bytes)} gzip de ${kb(part.budget)} (${((part.bytes / part.budget) * 100).toFixed(1)}%)`);
const summary = process.env["GITHUB_STEP_SUMMARY"];
if (summary) {
	appendFileSync(summary, ["### Tamanho do build", "", ...lines.map((line) => `- ${line}`), ""].join("\n"));
}
process.stdout.write(lines.map((line) => `size: ${line}\n`).join(""));

const over = measured.filter((part) => part.bytes > part.budget);
if (over.length > 0) {
	process.stderr.write(
		[
			`size: ${over.map((part) => part.name).join(" e ")} passou do orçamento em checks/size.json.`,
			"  O bundle cresceu mais do que o código novo explica: procure um import que puxa uma biblioteca inteira (o índice de um pacote, todas as linguagens do highlight.js), uma dependência nova que tem uma alternativa menor ou código que a tela não usa.",
			"  Subir o orçamento é mudar uma regra: só com o label regras no PR, depois de quem cuida do repositório concordar.",
			"",
		].join("\n"),
	);
	process.exit(1);
}
