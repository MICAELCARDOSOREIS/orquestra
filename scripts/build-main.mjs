import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

const shared = {
	bundle: true,
	platform: "node",
	target: "node22",
	format: "cjs",
	sourcemap: true,
	external: ["electron", "node-pty"],
};

await Promise.all([
	build({
		...shared,
		entryPoints: [path.join(root, "src/main/index.ts")],
		outfile: path.join(root, "dist-electron/main.cjs"),
	}),
	build({
		...shared,
		entryPoints: [path.join(root, "src/preload/index.ts")],
		outfile: path.join(root, "dist-electron/preload.cjs"),
	}),
]);
