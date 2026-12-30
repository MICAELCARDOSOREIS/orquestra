import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
	root: path.resolve(__dirname, "src/renderer"),
	base: "./",
	plugins: [react()],
	server: {
		host: "127.0.0.1",
		port: 5178,
		strictPort: true,
	},
	build: {
		target: "es2022",
		outDir: path.resolve(__dirname, "dist"),
		emptyOutDir: true,
		sourcemap: false,
		rollupOptions: {
			output: {
				manualChunks(id) {
					if (id.includes("node_modules/@xterm/")) return "vendor-xterm";
					if (
						id.includes("node_modules/react/") ||
						id.includes("node_modules/react-dom/") ||
						id.includes("node_modules/scheduler/")
					) {
						return "vendor-react";
					}
					if (id.includes("node_modules/lucide-react/")) return "vendor-icons";
					return undefined;
				},
			},
		},
	},
});
