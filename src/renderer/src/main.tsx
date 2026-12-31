import "@xterm/xterm/css/xterm.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./tokens.css";
import "./styles.css";
import "./workspace.css";
import "./dialogs.css";
import "./interface.css";

// Diferencia o foco programático dos menus abertos com mouse do foco pelo teclado.
window.addEventListener("pointerdown", () => {
	document.documentElement.dataset.pointerFocus = "true";
}, true);
window.addEventListener("keydown", (event) => {
	if (["Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(event.key)) {
		delete document.documentElement.dataset.pointerFocus;
	}
}, true);

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Elemento #root não encontrado.");

createRoot(rootEl).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
