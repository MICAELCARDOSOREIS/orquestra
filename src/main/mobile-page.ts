/** Página do celular. Todo texto vindo dos agentes entra por `textContent`, nunca como HTML. */

const STYLE = `
:root { color-scheme: dark; font: 16px/1.45 system-ui, sans-serif; background: #111; color: #f5f5f5; }
body { margin: 0; padding: max(16px, env(safe-area-inset-top)) 16px 32px; max-width: 640px; margin-inline: auto; }
h1 { font-size: 20px; margin: 4px 0 16px; }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
li { background: #1f1f1f; border: 1px solid #333; border-radius: 14px; padding: 14px; }
li[data-state=waiting] { border-color: #fbbf24; }
.topo { display: flex; justify-content: space-between; gap: 12px; }
.topo strong, .topo small { display: block; overflow-wrap: anywhere; }
small, .estado { color: #b5b5b5; font-size: 14px; }
.estado { white-space: nowrap; }
[data-state=waiting] .estado { color: #fbbf24; } [data-state=done] .estado { color: #86efac; } [data-state=working] .estado { color: #93c5fd; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 45vh; overflow: auto; background: #0c0c0c; padding: 12px; border-radius: 10px; font-size: 13px; }
button, input, textarea { font: inherit; min-height: 46px; border-radius: 10px; box-sizing: border-box; }
input, textarea { width: 100%; padding: 10px 12px; background: #0c0c0c; color: inherit; border: 1px solid #555; }
button { padding: 0 16px; border: 1px solid #555; background: #2b2b2b; color: inherit; flex: 1; }
button.principal { background: #93c5fd; border-color: #93c5fd; color: #0b1a2e; font-weight: 600; }
button:disabled { opacity: .5; }
:focus-visible { outline: 3px solid #93c5fd; outline-offset: 2px; }
.acoes { display: flex; gap: 10px; margin-top: 10px; }
fieldset { border: 0; padding: 0; margin: 10px 0; } legend { margin-bottom: 6px; }
label.opcao { display: flex; gap: 10px; align-items: flex-start; padding: 10px 0; }
label.opcao input { width: 20px; min-height: 20px; flex: none; }
label.opcao small { display: block; }
.aviso { color: #fbbf24; }
form.parear { display: grid; gap: 12px; }
#codigo { text-transform: uppercase; letter-spacing: .2em; font-size: 22px; text-align: center; }
`;

const SCRIPT = `
const ESTADOS = { working: "Trabalhando", waiting: "Esperando você", done: "Terminou", idle: "Parado" };
const app = document.getElementById("app");
const aviso = document.getElementById("aviso");
let timer = 0, assinatura = "";
const el = (tag, props = {}, ...filhos) => {
	const n = Object.assign(document.createElement(tag), props);
	n.append(...filhos.filter((f) => f !== null && f !== undefined && f !== false));
	return n;
};
const api = async (rota, corpo) => {
	const res = await fetch("/api/" + rota, corpo === undefined ? {} : {
		method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
	});
	const data = await res.json();
	if (!res.ok) throw Object.assign(new Error(data.error || "Falha."), { status: res.status });
	return data;
};
const enviar = async (botoes, rota, corpo) => {
	botoes.forEach((b) => { b.disabled = true; });
	aviso.textContent = "";
	try { await api(rota, corpo); } catch (e) { aviso.textContent = e.message || "Sem conexão com o computador."; }
	assinatura = "";
	if (document.activeElement) document.activeElement.blur();
	await atualizar();
};
function pedido(item) {
	const r = item.request, caixa = el("div");
	const botao = (texto, principal, acao) => el("button", { type: "button", textContent: texto, className: principal ? "principal" : "", onclick: acao });
	if (r.kind === "question") {
		const respostas = {};
		const mandar = botao("Enviar resposta", true, () => enviar([mandar], "decidir", { id: r.id, decision: { behavior: "answer",
			answers: Object.fromEntries(r.questions.map((q) => [q.question, respostas[q.question].join(", ")])) } }));
		mandar.disabled = true;
		r.questions.forEach((q, i) => {
			respostas[q.question] = [];
			caixa.append(el("fieldset", {}, el("legend", { textContent: q.question }), ...q.options.map((o) => el("label", { className: "opcao" },
				el("input", { type: q.multiSelect ? "checkbox" : "radio", name: r.id + i, value: o.label, onchange: (e) => {
					respostas[q.question] = [...e.target.closest("fieldset").querySelectorAll("input:checked")].map((x) => x.value);
					mandar.disabled = !r.questions.every((p) => respostas[p.question].length > 0);
				} }),
				el("span", { textContent: o.label }, o.description && el("small", { textContent: o.description }))))));
		});
		caixa.append(el("div", { className: "acoes" }, mandar));
		return caixa;
	}
	const plano = r.kind === "plan";
	const nota = plano && el("textarea", { rows: 2, placeholder: "O que mudar no plano (opcional)", ariaLabel: "O que mudar no plano" });
	const negar = botao(plano ? "Pedir mudanças" : "Negar", false, () => enviar(botoes, "decidir", { id: r.id, decision: { behavior: "deny", message: nota ? nota.value : "" } }));
	const permitir = !r.truncated && botao(plano ? "Aprovar plano" : "Permitir uma vez", true, () => enviar(botoes, "decidir", { id: r.id, decision: { behavior: "allow" } }));
	const botoes = [negar, permitir].filter(Boolean);
	// Um pedido novo pode surgir sob o dedo.
	botoes.forEach((b) => { b.disabled = true; setTimeout(() => { b.disabled = false; }, 800); });
	caixa.append(el("p", { textContent: r.title }), el("pre", { textContent: r.detail, tabIndex: 0 }));
	if (r.truncated) caixa.append(el("p", { className: "aviso", textContent: "O pedido é longo demais. Leia e aprove no computador, ou negue por aqui." }));
	if (nota) caixa.append(nota);
	caixa.append(el("div", { className: "acoes" }, ...botoes));
	return caixa;
}
function responder(item) {
	const campo = el("textarea", { rows: 2, placeholder: "Próxima instrução", ariaLabel: "Mensagem para " + item.name });
	const mandar = el("button", { type: "button", textContent: "Enviar", className: "principal" });
	mandar.onclick = () => { if (campo.value.trim()) enviar([mandar], "responder", { nodeId: item.nodeId, text: campo.value }); };
	return el("details", {}, el("summary", { textContent: "Responder" }), campo, el("div", { className: "acoes" }, mandar));
}
function mostrar(items) {
	const nova = JSON.stringify(items);
	// Não redesenha o que está sendo preenchido, a menos que o pedido tenha mudado.
	const pedidos = JSON.stringify(items.map((i) => i.request && i.request.id));
	const ocupado = app.querySelector("details[open], input:checked") || /TEXTAREA|INPUT/.test(document.activeElement?.tagName);
	if (nova === assinatura || (ocupado && pedidos === app.dataset.pedidos && assinatura)) return;
	assinatura = nova;
	app.dataset.pedidos = pedidos;
	if (items.length === 0) { app.replaceChildren(el("p", { textContent: "Nenhum agente aberto." })); return; }
	const ordem = { waiting: 0, done: 1, working: 2, idle: 3 };
	app.replaceChildren(el("ul", {}, ...items.sort((a, b) => ordem[a.state] - ordem[b.state] || b.since - a.since).map((item) => {
		const li = el("li", {}, el("div", { className: "topo" },
			el("div", {}, el("strong", { textContent: item.name }), el("small", { textContent: item.workspace })),
			el("span", { className: "estado", textContent: ESTADOS[item.state] })));
		li.dataset.state = item.state;
		if (item.request) li.append(pedido(item)); else if (item.canReply) li.append(responder(item));
		return li;
	})));
}
function parear(codigo) {
	clearTimeout(timer);
	assinatura = "";
	const campo = el("input", { id: "codigo", autocomplete: "off", maxLength: 8, value: codigo || "", required: true });
	const form = el("form", { className: "parear" }, el("label", { htmlFor: "codigo", textContent: "Código mostrado no computador, em Configurações → Agentes" }),
		campo, el("button", { className: "principal", textContent: "Conectar este aparelho" }));
	form.onsubmit = async (e) => {
		e.preventDefault();
		aviso.textContent = "";
		try { await api("parear", { code: campo.value }); app.replaceChildren(); atualizar(); }
		catch (err) { aviso.textContent = err.message; }
	};
	app.replaceChildren(form);
}
async function atualizar() {
	clearTimeout(timer);
	if (document.hidden) return;
	try { mostrar((await api("agentes")).items); if (aviso.dataset.rede) { aviso.textContent = ""; delete aviso.dataset.rede; } }
	catch (e) {
		if (e.status === 401) return parear(inicial);
		aviso.textContent = "Sem conexão com o computador. Tentando de novo…"; aviso.dataset.rede = "1";
	}
	clearTimeout(timer);
	timer = setTimeout(atualizar, 3000);
}
const inicial = location.hash.slice(1);
history.replaceState(null, "", "/");
document.addEventListener("visibilitychange", atualizar);
atualizar();
`;

export function mobilePage(nonce: string): string {
	return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Orquestra</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<h1>Central de agentes</h1>
<p id="aviso" class="aviso" role="alert"></p>
<main id="app"></main>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
