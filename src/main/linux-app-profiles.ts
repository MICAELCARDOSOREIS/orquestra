/**
 * Regras puras para perfis isolados de apps singleton (Spotify, Chrome/Chromium,
 * Brave, Firefox, VS Code) e sanitização do diretório de perfil por card.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROMIUM_STYLE_RE =
	/(?:^|\/)(?:spotify|google-chrome(?:-stable|-beta|-unstable)?|chromium(?:-browser)?|brave(?:-browser)?|code|codium)$/i;
const FIREFOX_STYLE_RE = /(?:^|\/)(?:firefox(?:-esr|-developer-edition|-nightly)?|librewolf)$/i;
const SAFE_NODE_ID_RE = /^[a-zA-Z0-9._-]+$/;

/**
 * Resolve e garante um diretório privado (`0700`) para perfil isolado do app.
 * Bloqueia path traversal em `nodeId`.
 */
export function resolveSafeProfileDir(
	nodeId: string,
	baseDir: string = path.join(os.homedir(), ".local", "share", "orquestra", "linux-profiles"),
): string {
	if (!nodeId || !SAFE_NODE_ID_RE.test(nodeId) || nodeId === "." || nodeId === "..") {
		throw new Error(`Identificador de card inválido para perfil isolado: "${nodeId}".`);
	}
	const resolvedBase = path.resolve(baseDir);
	const profileDir = path.resolve(resolvedBase, nodeId);
	if (!profileDir.startsWith(`${resolvedBase}${path.sep}`)) {
		throw new Error("Caminho de perfil isolado fora do diretório permitido.");
	}
	fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
	return profileDir;
}

/**
 * Acrescenta flags de perfil isolado quando o usuário habilita `isolatedProfile`
 * e ainda não informou uma flag própria de perfil/dados.
 */
export function applyIsolatedProfileArgs(
	command: string,
	args: readonly string[],
	profileDir: string,
): string[] {
	const nextArgs = [...args];
	const base = path.basename(command);

	if (CHROMIUM_STYLE_RE.test(base) || CHROMIUM_STYLE_RE.test(command)) {
		const hasUserData = nextArgs.some(
			(a) => a === "--user-data-dir" || a.startsWith("--user-data-dir="),
		);
		if (!hasUserData) {
			nextArgs.push(`--user-data-dir=${profileDir}`);
		}
		return nextArgs;
	}

	if (FIREFOX_STYLE_RE.test(base) || FIREFOX_STYLE_RE.test(command)) {
		const hasProfile = nextArgs.some(
			(a) => a === "-profile" || a === "--profile" || a === "-P" || a.startsWith("--profile="),
		);
		if (!hasProfile) {
			nextArgs.push("-no-remote", "-profile", profileDir);
		}
		return nextArgs;
	}

	return nextArgs;
}
