// Gives every diagnostic code on the error reference a stable anchor: the
// code in lower case (AVX_W41 → #avx_w41). Editors, the CLI and the language
// server link there, so a link keeps working when a heading is reworded.
//
// A code with a section of its own (### AVX_C04 — …) gets the anchor on that
// heading; one that is only a table row ([AVX_W41] | …) gets it on the row.
// Existing heading ids stay, so older links keep working too.

const CODE = /\bAVX_[A-Z]+\d+\b/;
const HEADINGS = new Set(['h2', 'h3', 'h4', 'h5', 'h6']);

/** @param {any} node */
function textOf(node) {
	if (node.type === 'text') return node.value;
	return (node.children ?? []).map(textOf).join('');
}

/**
 * @param {any} node
 * @param {(node: any) => void} visit
 */
function walk(node, visit) {
	visit(node);
	for (const child of node.children ?? []) walk(child, visit);
}

/** The code a heading or table row is about, if it starts with one. */
function leadingCode(node) {
	const first = node.tagName === 'tr' ? node.children?.find((cell) => cell.type === 'element') : node;
	const match = first && textOf(first).trim().replace(/^\[/, '').match(CODE);
	return match && textOf(first).trim().replace(/^\[/, '').startsWith(match[0]) ? match[0] : null;
}

/** @param {any} node @param {string} code */
function mark(node, code) {
	node.properties ??= {};
	node.properties.dataAvxCode = code;
}

/**
 * @param {{ pages?: RegExp }} [options] Which pages get anchors.
 */
export default function rehypeErrorCodeAnchors({ pages = /troubleshooting[\\/]errors\.mdx?$/ } = {}) {
	return (tree, file) => {
		const path = file.path ?? file.history?.[0] ?? '';
		if (!pages.test(path)) return;

		const anchored = new Set();
		const rows = [];

		walk(tree, (node) => {
			if (node.type !== 'element') return;
			if (node.tagName === 'tr') {
				rows.push(node);
				return;
			}
			if (!HEADINGS.has(node.tagName)) return;
			const code = leadingCode(node);
			if (!code || anchored.has(code)) return;
			anchored.add(code);
			mark(node, code);
			// The heading keeps its own id; the anchor sits at its start.
			node.children.unshift({
				type: 'element',
				tagName: 'span',
				properties: { id: code.toLowerCase(), className: ['avx-code-anchor'] },
				children: [],
			});
		});

		for (const row of rows) {
			const code = leadingCode(row);
			if (!code || anchored.has(code) || row.properties?.id) continue;
			anchored.add(code);
			mark(row, code);
			row.properties.id = code.toLowerCase();
		}
	};
}
