/** Ajustes para o app instalado (AppImage ou .deb), sem Node nem repositório por perto. */

import fs from "node:fs";
import path from "node:path";

const BUNDLE_PATH_VARS = ["PATH", "LD_LIBRARY_PATH", "XDG_DATA_DIRS", "GSETTINGS_SCHEMA_DIR"];

/**
 * O AppImage aponta estas variáveis para dentro de si. Os terminais herdariam as bibliotecas dele, e
 * uma sessão persistente continuaria com elas depois de o AppImage ser desmontado.
 */
export function dropBundlePaths(env: NodeJS.ProcessEnv): void {
	const appDir = env.APPDIR;
	if (!appDir) return;
	for (const name of BUNDLE_PATH_VARS) {
		const value = env[name];
		if (value === undefined) continue;
		const kept = value.split(":").filter((dir) => dir && dir !== appDir && !dir.startsWith(`${appDir}/`));
		if (kept.length > 0) env[name] = kept.join(":");
		else delete env[name];
	}
}

const quote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

/**
 * Cria `<dir>/orquestra`, que roda a CLI com o Node do próprio Electron. O endereço é o mesmo em todas
 * as aberturas, embora o AppImage seja montado em uma pasta nova a cada vez.
 */
export function writeCliLauncher(dir: string, execPath: string, cliScript: string): string {
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const file = path.join(dir, "orquestra");
	const tmp = `${file}.${process.pid}`;
	fs.writeFileSync(tmp, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${quote(execPath)} ${quote(cliScript)} "$@"\n`, { mode: 0o700 });
	fs.renameSync(tmp, file);
	return file;
}
