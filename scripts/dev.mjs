import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

function run(cmd, args, opts = {}) {
	return new Promise((resolve, reject) => {
		const child = spawn(cmd, args, { cwd: root, stdio: "inherit", ...opts });
		child.once("error", reject);
		child.once("exit", (code) => {
			if (code === 0) resolve();
			else reject(new Error(`${cmd} saiu com código ${code}`));
		});
	});
}

await run(process.execPath, ["scripts/build-main.mjs"]);

const viteBin = path.join(root, "node_modules/.bin/vite");
const electronBin = path.join(root, "node_modules/.bin/electron");

const vite = spawn(viteBin, [], { cwd: root, stdio: "inherit" });

async function waitForServer(url, timeoutMs = 15_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const res = await fetch(url);
			if (res.ok) return;
		} catch {
			// servidor ainda subindo
		}
		await sleep(200);
	}
	throw new Error(`Servidor Vite não respondeu em ${url}`);
}

const url = "http://127.0.0.1:5178";
await waitForServer(url);

const electron = spawn(electronBin, [".", "--ozone-platform-hint=auto"], {
	cwd: root,
	stdio: "inherit",
	env: { ...process.env, ORQUESTRA_DEV_URL: url },
});

const cleanup = () => {
	vite.kill("SIGTERM");
	electron.kill("SIGTERM");
};

process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);

electron.on("exit", (code) => {
	vite.kill("SIGTERM");
	process.exit(code ?? 0);
});
