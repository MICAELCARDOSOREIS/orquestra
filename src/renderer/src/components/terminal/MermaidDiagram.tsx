import { useEffect, useId, useState } from "react";

/** Diagrama Mermaid. A biblioteca é grande e só é carregada quando aparece o primeiro. */
export function MermaidDiagram({ source }: { source: string }) {
	const id = `mermaid-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
	const [svg, setSvg] = useState<string | null>(null);

	useEffect(() => {
		let active = true;
		setSvg(null);
		void import("mermaid")
			.then(async ({ default: mermaid }) => {
				// `strict`: o texto vem de agentes; sem HTML, scripts nem cliques.
				mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "dark", suppressErrorRendering: true });
				const { svg: next } = await mermaid.render(id, source);
				if (active) setSvg(next);
			})
			.catch(() => {
				// sintaxe inválida ou ainda incompleta: fica o texto
			});
		return () => {
			active = false;
		};
	}, [id, source]);

	return svg ? (
		// O SVG já sai higienizado pelo Mermaid (DOMPurify).
		<div className="chat-mermaid" role="img" aria-label={`Diagrama: ${source.slice(0, 200)}`} dangerouslySetInnerHTML={{ __html: svg }} />
	) : (
		<pre className="md-code-block">
			<code>{source}</code>
		</pre>
	);
}
