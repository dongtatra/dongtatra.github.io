// Interactive, animated explainers for blog posts.
// A post opts in with an empty element such as <figure class="explainer" data-explainer="huffman"></figure>.
// If the paragraph just before it holds only a static image, that image is the no-JS / RSS fallback and is hidden here.

import type { Frame } from './mlo-frames';

const NS = 'http://www.w3.org/2000/svg';
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
const C = { ink: '#222', muted: '#667', line: '#c9ced9', blue: '#2f6db5', green: '#3c8a3a', amber: '#c27c00', red: '#c0392b', purple: '#6b4fa8', accent: '#fc3d21' };

type Attrs = Record<string, string | number>;
function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, parent?: Element, text?: string): SVGElementTagNameMap[K] {
	const e = document.createElementNS(NS, tag);
	for (const k in attrs) e.setAttribute(k, String(attrs[k]));
	if (text !== undefined) e.textContent = text;
	parent?.appendChild(e);
	return e;
}
function set(e: Element, attrs: Attrs) {
	for (const k in attrs) e.setAttribute(k, String(attrs[k]));
}
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function tween(ms: number, fn: (t: number) => void): Promise<void> {
	if (REDUCE || ms <= 0) {
		fn(1);
		return Promise.resolve();
	}
	return new Promise((resolve) => {
		const t0 = performance.now();
		const step = (now: number) => {
			const t = Math.min(1, Math.max(0, (now - t0) / ms));
			fn(ease(t));
			if (t < 1) requestAnimationFrame(step);
			else resolve();
		};
		requestAnimationFrame(step);
	});
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, REDUCE ? 0 : ms));
const H2 = (p: number) => (p <= 0 || p >= 1 ? 0 : -p * Math.log2(p) - (1 - p) * Math.log2(1 - p));

function onVisibility(target: Element, enter: () => void, leave?: () => void) {
	new IntersectionObserver(
		(entries) => entries.forEach((e) => (e.isIntersecting ? enter() : leave?.())),
		{ threshold: 0.35 },
	).observe(target);
}

interface Shell {
	controls: HTMLDivElement;
	svg: SVGSVGElement;
	status: HTMLParagraphElement;
}
function shell(fig: HTMLElement, title: string, w: number, h: number, label: string): Shell {
	fig.innerHTML = '';
	const head = document.createElement('div');
	head.className = 'explainer-head';
	head.innerHTML = `<div class="explainer-title"><span class="explainer-tag">Interactive</span>${title}</div>`;
	const controls = document.createElement('div');
	controls.className = 'explainer-controls';
	head.appendChild(controls);
	const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': label });
	const status = document.createElement('p');
	status.className = 'explainer-status';
	status.setAttribute('aria-live', 'polite');
	fig.append(head, svg, status);
	return { controls, svg, status };
}
function button(parent: HTMLElement, label: string, onClick: () => void): HTMLButtonElement {
	const b = document.createElement('button');
	b.type = 'button';
	b.textContent = label;
	b.addEventListener('click', onClick);
	parent.appendChild(b);
	return b;
}
function slider(parent: HTMLElement, label: string, min: number, max: number, step: number, value: number, onInput: (v: number) => void) {
	const wrap = document.createElement('label');
	const text = document.createElement('span');
	const input = document.createElement('input');
	Object.assign(input, { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
	input.addEventListener('input', () => onInput(Number(input.value)));
	wrap.append(text, input);
	parent.appendChild(wrap);
	return { input, setText: (s: string) => (text.textContent = s) };
}

// ---------------------------------------------------------------------------
// 1. Noisy channel: bits travel through a BSC or BEC
// ---------------------------------------------------------------------------
function channel(fig: HTMLElement) {
	const W = 900, H = 310;
	const { controls, svg, status } = shell(fig, 'Bits through a noisy channel', W, H, 'Animated bits passing through a noisy channel');
	let mode: 'bsc' | 'bec' = 'bsc';
	let p = 0.1;
	let paused = false, visible = false, raf = 0, last = 0, spawnAcc = 0;
	let sent = 0, damaged = 0;
	const received: { v: string; kind: 'ok' | 'flip' | 'erase' }[] = [];

	const bsc = button(controls, 'Bit flips (BSC)', () => setMode('bsc'));
	const bec = button(controls, 'Erasures (BEC)', () => setMode('bec'));
	const sl = slider(controls, '', 0, 0.5, 0.01, p, (v) => {
		p = v;
		reset();
	});
	const pause = button(controls, 'Pause', () => {
		paused = !paused;
		pause.textContent = paused ? 'Play' : 'Pause';
		loop();
	});

	// static scene
	const box = (x: number, label: string, sub: string, c: string) => {
		el('rect', { x, y: 95, width: 110, height: 90, rx: 12, fill: '#f6f7fa', stroke: c, 'stroke-width': 2.5 }, svg);
		el('text', { x: x + 55, y: 135, 'text-anchor': 'middle', 'font-size': 17, 'font-weight': 700, fill: c }, svg, label);
		el('text', { x: x + 55, y: 158, 'text-anchor': 'middle', 'font-size': 13, fill: C.muted }, svg, sub);
	};
	box(15, 'Sender', 'random bits', C.blue);
	box(775, 'Receiver', 'what arrives', C.green);
	el('line', { x1: 125, y1: 140, x2: 775, y2: 140, stroke: C.line, 'stroke-width': 2, 'stroke-dasharray': '6 6' }, svg);
	const chan = el('rect', { x: 360, y: 80, width: 180, height: 120, rx: 14, fill: '#fff4f2', stroke: C.red, 'stroke-width': 2.5 }, svg);
	const chanLabel = el('text', { x: 450, y: 104, 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 700, fill: C.red }, svg, 'noisy channel');
	// noise squiggle
	let d = 'M372,182';
	for (let x = 376; x <= 528; x += 4) d += ` L${x},${182 + Math.sin(x * 0.9) * 6 + Math.cos(x * 2.3) * 4}`;
	el('path', { d, fill: 'none', stroke: C.red, 'stroke-width': 1.5, opacity: 0.6 }, svg);
	const bitsLayer = el('g', {}, svg);
	el('text', { x: 125, y: 236, 'font-size': 13, fill: C.muted }, svg, 'last 24 bits received:');
	const strip = el('g', {}, svg);
	const stats = el('text', { x: 450, y: 300, 'text-anchor': 'middle', 'font-size': 15, fill: C.ink }, svg);

	type Bit = { g: SVGGElement; circle: SVGCircleElement; text: SVGTextElement; x: number; v: string; kind: 'ok' | 'flip' | 'erase'; hit: boolean };
	let bits: Bit[] = [];

	function capacity() {
		return mode === 'bsc' ? 1 - H2(p) : 1 - p;
	}
	function setMode(m: 'bsc' | 'bec') {
		mode = m;
		bsc.classList.toggle('on', m === 'bsc');
		bec.classList.toggle('on', m === 'bec');
		chanLabel.textContent = m === 'bsc' ? 'flips bits' : 'erases bits';
		reset();
	}
	function reset() {
		sl.setText(`${mode === 'bsc' ? 'p' : 'ε'} = ${p.toFixed(2)}`);
		sent = damaged = 0;
		received.length = 0;
		bits.forEach((b) => b.g.remove());
		bits = [];
		drawStrip();
		updateText();
	}
	function updateText() {
		const rate = sent ? ((100 * damaged) / sent).toFixed(1) : '0.0';
		const cap = capacity().toFixed(2);
		stats.textContent = `sent ${sent} · ${mode === 'bsc' ? 'flipped' : 'erased'} ${damaged} (${rate}%) · capacity ${mode === 'bsc' ? '1 − H₂(p)' : '1 − ε'} = ${cap} bit per use`;
		status.textContent =
			mode === 'bsc'
				? p >= 0.5
					? 'At p = 0.5 the output is independent of the input: nothing gets through, capacity is 0.'
					: `Each bit is flipped with probability ${p.toFixed(2)} and the receiver cannot tell which ones. Even so, a good code can deliver ${cap} bit per channel use with almost no errors.`
				: `Each bit is lost with probability ${p.toFixed(2)}, but the receiver knows which ones (shown as ?). Known losses are cheaper: capacity is ${cap}, against ${(1 - H2(p)).toFixed(2)} for hidden flips at the same rate.`;
	}
	function drawStrip() {
		strip.innerHTML = '';
		received.slice(-24).forEach((r, i) => {
			const x = 125 + i * 27;
			const fill = r.kind === 'flip' ? C.red : r.kind === 'erase' ? C.amber : '#e9ecf2';
			const color = r.kind === 'ok' ? C.ink : '#fff';
			el('rect', { x, y: 245, width: 23, height: 26, rx: 5, fill }, strip);
			el('text', { x: x + 11.5, y: 263, 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 700, fill: color, 'font-family': 'DM Mono, monospace' }, strip, r.v);
		});
	}
	function spawn() {
		const v = Math.random() < 0.5 ? '0' : '1';
		const g = el('g', {}, bitsLayer);
		const circle = el('circle', { r: 15, cx: 0, cy: 140, fill: '#fff', stroke: C.blue, 'stroke-width': 2.5 }, g);
		const text = el('text', { x: 0, y: 145, 'text-anchor': 'middle', 'font-size': 15, 'font-weight': 700, fill: C.blue, 'font-family': 'DM Mono, monospace' }, g, v);
		bits.push({ g, circle, text, x: 130, v, kind: 'ok', hit: false });
		sent++;
	}
	function frame(now: number) {
		const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
		last = now;
		spawnAcc += dt;
		if (spawnAcc > 0.28) {
			spawnAcc = 0;
			spawn();
		}
		for (const b of bits) {
			b.x += 300 * dt;
			if (!b.hit && b.x >= 450) {
				b.hit = true;
				if (Math.random() < p) {
					damaged++;
					if (mode === 'bsc') {
						b.v = b.v === '0' ? '1' : '0';
						b.kind = 'flip';
						set(b.circle, { fill: C.red, stroke: C.red });
						set(b.text, { fill: '#fff' });
					} else {
						b.v = '?';
						b.kind = 'erase';
						set(b.circle, { fill: C.amber, stroke: C.amber });
						set(b.text, { fill: '#fff' });
					}
					b.text.textContent = b.v;
				} else {
					set(b.circle, { stroke: C.green });
					set(b.text, { fill: C.green });
				}
			}
			b.g.setAttribute('transform', `translate(${b.x},0)`);
		}
		const done = bits.filter((b) => b.x >= 760);
		if (done.length) {
			done.forEach((b) => {
				b.g.remove();
				received.push({ v: b.v, kind: b.kind });
			});
			bits = bits.filter((b) => b.x < 760);
			if (received.length > 48) received.splice(0, received.length - 48);
			drawStrip();
		}
		updateText();
		raf = requestAnimationFrame(frame);
	}
	function loop() {
		cancelAnimationFrame(raf);
		if (visible && !paused && !REDUCE) {
			last = performance.now();
			raf = requestAnimationFrame(frame);
		}
	}
	setMode('bsc');
	if (REDUCE) {
		// Show a static snapshot instead of a moving stream.
		for (let i = 0; i < 24; i++) {
			const hit = Math.random() < p;
			received.push({ v: hit ? (Math.random() < 0.5 ? '0' : '1') : Math.random() < 0.5 ? '0' : '1', kind: hit ? 'flip' : 'ok' });
		}
		drawStrip();
		pause.disabled = true;
	}
	void chan;
	onVisibility(fig, () => ((visible = true), loop()), () => ((visible = false), loop()));
}

// ---------------------------------------------------------------------------
// 2. Huffman tree, merge by merge
// ---------------------------------------------------------------------------
function huffman(fig: HTMLElement) {
	const W = 900, H = 400;
	const { controls, svg, status } = shell(fig, 'Building a Huffman code', W, H, 'Animated construction of a Huffman tree');
	type N = { id: string; label: string; w: number; kids?: [string, string]; leaf: boolean; color: string };
	const nodes: Record<string, N> = {
		A: { id: 'A', label: 'A', w: 0.4, leaf: true, color: C.blue },
		B: { id: 'B', label: 'B', w: 0.2, leaf: true, color: C.green },
		C: { id: 'C', label: 'C', w: 0.2, leaf: true, color: C.green },
		D: { id: 'D', label: 'D', w: 0.1, leaf: true, color: C.amber },
		E: { id: 'E', label: 'E', w: 0.1, leaf: true, color: C.amber },
		DE: { id: 'DE', label: '0.2', w: 0.2, kids: ['D', 'E'], leaf: false, color: '#555' },
		BC: { id: 'BC', label: '0.4', w: 0.4, kids: ['B', 'C'], leaf: false, color: '#555' },
		N6: { id: 'N6', label: '0.6', w: 0.6, kids: ['BC', 'DE'], leaf: false, color: '#555' },
		R: { id: 'R', label: '1.0', w: 1, kids: ['A', 'N6'], leaf: false, color: '#555' },
	};
	const steps = [
		{ forest: ['D', 'E', 'B', 'C', 'A'], next: ['D', 'E'], text: 'Start with the five symbols, least likely first. The two smallest, D and E (0.1 each), merge first.' },
		{ forest: ['B', 'C', 'DE', 'A'], next: ['B', 'C'], text: 'D + E become one node of weight 0.2. The smallest weights are now 0.2 three times; B and C merge next (any tie-break gives an optimal code).' },
		{ forest: ['DE', 'BC', 'A'], next: ['DE', 'BC'], text: 'B + C → 0.4. Now the D+E node (0.2) and one of the 0.4 nodes are the two smallest: merge the D+E node with B+C.' },
		{ forest: ['A', 'N6'], next: ['A', 'N6'], text: 'Those two become 0.6. Only A (0.4) and the 0.6 node remain.' },
		{ forest: ['R'], next: [], text: 'A + 0.6 → the root, weight 1.0. Every symbol is now a leaf of one tree.' },
		{ forest: ['R'], next: [], text: 'Label left branches 0 and right branches 1. Each code is the path from the root: A = 0, B = 100, C = 101, D = 110, E = 111. Average length 0.4×1 + 0.6×3 = 2.2 bits, against 2.12 bits of entropy.' },
	];
	const created = (id: string, k: number) => {
		const order: Record<string, number> = { DE: 1, BC: 2, N6: 3, R: 4 };
		return nodes[id].leaf || order[id] <= k;
	};
	function layout(k: number) {
		const pos: Record<string, { x: number; y: number }> = {};
		const leafCount = (id: string): number => (nodes[id].kids ? nodes[id].kids!.reduce((s, c) => s + leafCount(c), 0) : 1);
		const forest = steps[k].forest;
		const GAP = 112, TGAP = 46;
		const total = forest.reduce((s, id) => s + leafCount(id) * GAP, 0) + TGAP * (forest.length - 1);
		let cursor = (W - total) / 2 + GAP / 2;
		const place = (id: string, depth: number): number => {
			const n = nodes[id];
			let x: number;
			if (n.kids) {
				const xs = n.kids.map((c) => place(c, depth + 1));
				x = (xs[0] + xs[1]) / 2;
			} else {
				x = cursor;
				cursor += GAP;
			}
			pos[id] = { x, y: 62 + depth * 92 };
			return x;
		};
		forest.forEach((id) => {
			place(id, 0);
			cursor += TGAP;
		});
		return pos;
	}
	const edgeLayer = el('g', {}, svg);
	const nodeLayer = el('g', {}, svg);
	const views: Record<string, { g: SVGGElement; shape: SVGElement; code?: SVGTextElement }> = {};
	const edges: { p: string; c: string; line: SVGLineElement; bit: SVGGElement }[] = [];
	for (const id in nodes) {
		const n = nodes[id];
		const g = el('g', { opacity: 0 }, nodeLayer);
		let shape: SVGElement;
		if (n.leaf) {
			shape = el('rect', { x: -40, y: -26, width: 80, height: 52, rx: 12, fill: '#fff', stroke: n.color, 'stroke-width': 2.5 }, g);
			el('text', { x: 0, y: -2, 'text-anchor': 'middle', 'font-size': 19, 'font-weight': 700, fill: n.color }, g, n.label);
			el('text', { x: 0, y: 17, 'text-anchor': 'middle', 'font-size': 13, fill: C.muted }, g, `p = ${n.w}`);
			const code = el('text', { x: 0, y: 50, 'text-anchor': 'middle', 'font-size': 17, 'font-weight': 700, fill: n.color, 'font-family': 'DM Mono, monospace', opacity: 0 }, g, '');
			views[id] = { g, shape, code };
		} else {
			shape = el('circle', { r: 25, fill: '#fff', stroke: '#555', 'stroke-width': 2.5 }, g);
			el('text', { x: 0, y: 6, 'text-anchor': 'middle', 'font-size': 15, 'font-weight': 700, fill: '#444' }, g, n.label);
			views[id] = { g, shape };
			n.kids!.forEach((c, i) => {
				const line = el('line', { stroke: '#9aa0ad', 'stroke-width': 2.5, opacity: 0 }, edgeLayer);
				const bit = el('g', { opacity: 0 }, edgeLayer);
				el('circle', { r: 12, fill: '#fff', stroke: '#9aa0ad', 'stroke-width': 1.5 }, bit);
				el('text', { y: 5, 'text-anchor': 'middle', 'font-size': 13, 'font-weight': 700, fill: '#333' }, bit, String(i));
				edges.push({ p: id, c, line, bit });
			});
		}
	}
	const codes: Record<string, string> = { A: '0', B: '100', C: '101', D: '110', E: '111' };
	let cur: Record<string, { x: number; y: number }> = layout(0);
	let step = 0, busy = false, playing = false;

	function paint(k: number, pos: Record<string, { x: number; y: number }>, appear = 1) {
		for (const id in nodes) {
			const v = views[id], on = created(id, k);
			const isNew = !nodes[id].leaf && !created(id, k - 1) && on;
			const p = pos[id] ?? { x: W / 2, y: 62 };
			v.g.setAttribute('transform', `translate(${p.x},${p.y}) scale(${isNew ? 0.6 + 0.4 * appear : 1})`);
			v.g.setAttribute('opacity', String(on ? (isNew ? appear : 1) : 0));
			const hl = steps[k].next.includes(id);
			set(v.shape, { stroke: hl ? C.accent : nodes[id].color, 'stroke-width': hl ? 4 : 2.5 });
			if (v.code) {
				v.code.textContent = codes[id];
				v.code.setAttribute('opacity', k === 5 ? String(appear) : '0');
			}
		}
		for (const e of edges) {
			const on = created(e.p, k);
			const isNew = !created(e.p, k - 1) && on;
			const a = pos[e.p], b = pos[e.c];
			if (!on || !a || !b) {
				e.line.setAttribute('opacity', '0');
				e.bit.setAttribute('opacity', '0');
				continue;
			}
			const sy = a.y + 25, ty = b.y - (nodes[e.c].leaf ? 26 : 25);
			set(e.line, { x1: a.x, y1: sy, x2: b.x, y2: ty, opacity: on ? (isNew ? appear : 1) : 0 });
			e.bit.setAttribute('transform', `translate(${(a.x + b.x) / 2},${(sy + ty) / 2})`);
			e.bit.setAttribute('opacity', k === 5 ? String(appear) : '0');
		}
	}
	async function go(k: number) {
		if (busy || k < 0 || k >= steps.length) return;
		busy = true;
		const from = cur, to = layout(k);
		const forward = k > step;
		step = k;
		status.textContent = steps[k].text;
		await tween(forward ? 750 : 400, (t) => {
			const mid: Record<string, { x: number; y: number }> = {};
			for (const id in to) {
				const a = from[id] ?? to[id], b = to[id];
				mid[id] = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
			}
			paint(k, mid, forward ? t : 1);
		});
		cur = to;
		busy = false;
		prev.disabled = step === 0;
		next.disabled = step === steps.length - 1;
	}
	async function play() {
		if (playing) return;
		playing = true;
		playBtn.textContent = 'Playing…';
		if (step === steps.length - 1) {
			cur = layout(0);
			step = 0;
			paint(0, cur);
			status.textContent = steps[0].text;
			await sleep(900);
		}
		while (step < steps.length - 1) {
			await go(step + 1);
			await sleep(1700);
		}
		playing = false;
		playBtn.textContent = 'Replay';
	}
	const prev = button(controls, '◀ Back', () => !playing && go(step - 1));
	const next = button(controls, 'Next ▶', () => !playing && go(step + 1));
	const playBtn = button(controls, 'Play', play);
	paint(0, cur);
	status.textContent = steps[0].text;
	prev.disabled = true;
	let started = false;
	onVisibility(fig, () => {
		if (started) return;
		started = true;
		if (REDUCE) {
			go(steps.length - 1);
			playBtn.textContent = 'Replay';
		} else setTimeout(play, 500);
	});
}

// ---------------------------------------------------------------------------
// 3. Hamming (7,4): flip any bit, then decode
// ---------------------------------------------------------------------------
function hamming(fig: HTMLElement) {
	const W = 900, H = 440;
	const { controls, svg, status } = shell(fig, 'Hamming (7,4): be the noise', W, H, 'Interactive Hamming code: click bits to flip them and watch the decoder correct one error');
	const SENT = [0, 1, 1, 0, 0, 1, 1]; // positions 1..7 = p1 p2 d1 p3 d2 d3 d4, data 1011
	const ROLE = ['p₁', 'p₂', 'd₁', 'p₃', 'd₂', 'd₃', 'd₄'];
	const CIRCLES = [
		{ name: 'A', parity: 'p₁', pos: [1, 3, 5, 7], c: C.blue },
		{ name: 'B', parity: 'p₂', pos: [2, 3, 6, 7], c: C.green },
		{ name: 'C', parity: 'p₃', pos: [4, 5, 6, 7], c: C.amber },
	];
	let r = SENT.slice();
	let busy = false;

	// Venn
	const ax = 260, ay = 150, R = 125;
	const centers = [[ax, ay], [ax - 77, ay + 133], [ax + 77, ay + 133]];
	const circleEls = CIRCLES.map((c, i) => {
		const e = el('circle', { cx: centers[i][0], cy: centers[i][1], r: R, fill: c.c, 'fill-opacity': 0.07, stroke: c.c, 'stroke-width': 2.5 }, svg);
		return e;
	});
	const labelPos = [[ax + 105, ay - 95], [ax - 77 - 125, ay + 133 + 95], [ax + 77 + 125, ay + 133 + 95]];
	CIRCLES.forEach((c, i) => el('text', { x: labelPos[i][0], y: labelPos[i][1], 'text-anchor': 'middle', 'font-size': 20, 'font-weight': 700, fill: c.c }, svg, c.name));
	// node offsets: p1, p2, d1, p3, d2, d3, d4
	const off = [[0, -67], [-125, 183], [-67, 54], [125, 183], [67, 54], [0, 179], [0, 93]];
	const nodeEls = off.map(([dx, dy], i) => {
		const g = el('g', { transform: `translate(${ax + dx},${ay + dy})`, style: 'cursor:pointer', tabindex: 0, role: 'button', 'aria-label': `bit ${i + 1}` }, svg);
		const ring = el('circle', { r: 21, fill: '#fff', stroke: '#666', 'stroke-width': 2 }, g);
		const t = el('text', { y: 7, 'text-anchor': 'middle', 'font-size': 19, 'font-weight': 700, fill: C.ink }, g, '');
		el('text', { y: 38, 'text-anchor': 'middle', 'font-size': 12, fill: C.muted }, g, ROLE[i]);
		g.addEventListener('click', () => flip(i));
		g.addEventListener('keydown', (e) => (e as KeyboardEvent).key === 'Enter' && flip(i));
		return { g, ring, t };
	});

	// right panel: received word
	const PX = 520;
	el('text', { x: PX, y: 34, 'font-size': 14, 'font-weight': 700, fill: C.ink }, svg, 'Received word (click a bit to flip it)');
	const cells = r.map((_, i) => {
		const x = PX + i * 52;
		el('text', { x: x + 21, y: 58, 'text-anchor': 'middle', 'font-size': 12, fill: C.muted }, svg, String(i + 1));
		const g = el('g', { style: 'cursor:pointer' }, svg);
		const rect = el('rect', { x, y: 64, width: 42, height: 40, rx: 8, fill: '#f3f5f9', stroke: '#c9ced9', 'stroke-width': 1.5 }, g);
		const t = el('text', { x: x + 21, y: 91, 'text-anchor': 'middle', 'font-size': 19, 'font-weight': 700, fill: C.ink, 'font-family': 'DM Mono, monospace' }, g, '');
		el('text', { x: x + 21, y: 122, 'text-anchor': 'middle', 'font-size': 12, fill: C.muted }, svg, ROLE[i]);
		g.addEventListener('click', () => flip(i));
		return { rect, t };
	});
	const checkEls = CIRCLES.map((_, i) => el('text', { x: PX, y: 172 + i * 34, 'font-size': 15, fill: C.ink }, svg, ''));
	const syn = el('text', { x: PX, y: 292, 'font-size': 18, 'font-weight': 700, fill: C.ink }, svg, '');
	const res = el('text', { x: PX, y: 330, 'font-size': 15, fill: C.ink }, svg, '');
	const res2 = el('text', { x: PX, y: 354, 'font-size': 15, fill: C.ink }, svg, '');
	const dataLine = el('text', { x: PX, y: 400, 'font-size': 14, fill: C.muted }, svg, 'Sent: data 1011 → codeword 0110011');

	const parity = (ci: number) => CIRCLES[ci].pos.reduce((s, p) => s + r[p - 1], 0) % 2;
	const syndrome = () => parity(2) * 4 + parity(1) * 2 + parity(0);

	function render(highlight = -1) {
		r.forEach((b, i) => {
			const wrong = b !== SENT[i];
			const n = nodeEls[i], c = cells[i];
			n.t.textContent = String(b);
			c.t.textContent = String(b);
			const hl = i === highlight;
			set(n.ring, { fill: hl ? C.purple : wrong ? C.red : '#fff', stroke: hl ? C.purple : wrong ? C.red : '#666' });
			set(n.t, { fill: hl || wrong ? '#fff' : C.ink });
			set(c.rect, { fill: hl ? C.purple : wrong ? C.red : '#f3f5f9', stroke: hl ? C.purple : wrong ? C.red : '#c9ced9' });
			set(c.t, { fill: hl || wrong ? '#fff' : C.ink });
		});
		CIRCLES.forEach((c, i) => {
			const bad = parity(i) === 1;
			set(circleEls[i], { 'fill-opacity': bad ? 0.24 : 0.07, 'stroke-width': bad ? 5 : 2.5 });
			const sum = c.pos.map((p) => r[p - 1]).join('+');
			checkEls[i].textContent = `${c.name} (${c.parity}): bits ${c.pos.join(',')} → ${sum} = ${bad ? 'odd ✗' : 'even ✓'}`;
			checkEls[i].setAttribute('fill', bad ? C.red : C.green);
		});
		const s = syndrome();
		const bits = `${parity(2)}${parity(1)}${parity(0)}`;
		syn.textContent = s ? `syndrome (C B A) = ${bits} → position ${s}` : `syndrome (C B A) = 000 → no error seen`;
		syn.setAttribute('fill', s ? C.red : C.green);
		const nerr = r.reduce((n, b, i) => n + (b !== SENT[i] ? 1 : 0), 0);
		correct.disabled = s === 0 || busy;
		if (!busy) {
			res.textContent = nerr === 0 ? 'The word matches what was sent.' : s ? 'Press "Correct" to let the decoder fix it.' : `${nerr} errors, but every circle still checks out:`;
			res2.textContent = nerr > 0 && s === 0 ? 'the errors formed another valid codeword, so they go unnoticed.' : '';
			res.setAttribute('fill', nerr > 0 && s === 0 ? C.red : C.ink);
		}
		status.textContent =
			nerr === 0
				? 'Every circle holds an even number of 1s. Click any bit (in the circles or the word) to flip it, as noise would.'
				: nerr === 1
					? `One bit flipped. Exactly the circles containing it fail, and that pattern (the syndrome) is the binary number of its position: ${s}.`
					: `${nerr} bits flipped. Hamming (7,4) has minimum distance 3, so it guarantees to correct only one error; with two, the syndrome points to the wrong bit.`;
	}
	function flip(i: number) {
		if (busy) return;
		r[i] ^= 1;
		render();
	}
	async function decode() {
		const s = syndrome();
		if (!s || busy) return;
		busy = true;
		const i = s - 1;
		res.textContent = `Decoder flips bit ${s} (${ROLE[i]})…`;
		res2.textContent = '';
		for (let k = 0; k < 3; k++) {
			render(i);
			await sleep(220);
			render();
			await sleep(160);
		}
		r[i] ^= 1;
		busy = false;
		const ok = r.every((b, j) => b === SENT[j]);
		render(ok ? -1 : i);
		const data = [r[2], r[4], r[5], r[6]].join('');
		res.textContent = ok ? `Corrected. Decoded data = ${data}, as sent.` : `Decoded data = ${data}, but 1011 was sent.`;
		res2.textContent = ok ? '' : 'The decoder flipped an innocent bit.';
		res.setAttribute('fill', ok ? C.green : C.red);
		status.textContent = ok
			? 'All three circles are even again: one error, located and fixed with only 3 parity bits for 4 data bits.'
			: `Two errors produced syndrome ${s}, which points at bit ${s}, a bit that was never wrong. Flipping it makes three errors that happen to form a valid codeword, so the circles pass but the data is wrong. Stronger codes (larger minimum distance) are needed for more errors.`;
	}
	const random = button(controls, 'Random error', () => {
		if (busy) return;
		r = SENT.slice();
		r[Math.floor(Math.random() * 7)] ^= 1;
		render();
	});
	const correct = button(controls, 'Correct', decode);
	button(controls, 'Reset', () => {
		if (busy) return;
		r = SENT.slice();
		render();
	});
	void random;
	void dataLine;
	render();
	let started = false;
	onVisibility(fig, async () => {
		if (started) return;
		started = true;
		await sleep(700);
		if (r.every((b, j) => b === SENT[j])) {
			r[5] ^= 1; // flip d3, as in the static figure
			render();
			await sleep(1600);
			await decode();
		}
	});
}

// ---------------------------------------------------------------------------
// 4. Water-filling over three eigen-channels
// ---------------------------------------------------------------------------
function waterfill(fig: HTMLElement) {
	const W = 900, H = 380;
	const { controls, svg, status } = shell(fig, 'Water-filling: pour in the power', W, H, 'Animated water-filling power allocation over three channels');
	const floors = [0.5, 1, 4]; // N/λ
	const lam = floors.map((f) => 1 / f);
	const BASE = 330, SC = 42, VW = 140, GAP = 40, X0 = 55, TOP = 6.2;
	let P = 0, shown = 0;

	el('line', { x1: X0 - 20, y1: BASE, x2: X0 + 3 * VW + 2 * GAP + 20, y2: BASE, stroke: '#444', 'stroke-width': 2.5 }, svg);
	const parts = floors.map((f, i) => {
		const x = X0 + i * (VW + GAP);
		el('path', { d: `M${x},${BASE - TOP * SC} L${x},${BASE} L${x + VW},${BASE} L${x + VW},${BASE - TOP * SC}`, fill: 'none', stroke: '#9aa0ad', 'stroke-width': 2 }, svg);
		const water = el('rect', { x: x + 1.5, width: VW - 3, y: BASE, height: 0, fill: C.blue, 'fill-opacity': 0.35 }, svg);
		const surface = el('line', { x1: x + 1.5, x2: x + VW - 1.5, y1: BASE, y2: BASE, stroke: C.blue, 'stroke-width': 2.5, opacity: 0 }, svg);
		el('rect', { x: x + 1.5, width: VW - 3, y: BASE - f * SC, height: f * SC, fill: '#d6d9df' }, svg);
		el('text', { x: x + VW / 2, y: BASE - (f * SC) / 2 + 5, 'text-anchor': 'middle', 'font-size': 14, fill: '#333' }, svg, `N/λ = ${f}`);
		el('text', { x: x + VW / 2, y: BASE + 26, 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 700, fill: C.ink }, svg, `channel ${i + 1}: λ = ${lam[i]}`);
		const pl = el('text', { x: x + VW / 2, y: 0, 'text-anchor': 'middle', 'font-size': 15, 'font-weight': 700, fill: C.blue }, svg, '');
		return { water, surface, pl, f };
	});
	const level = el('line', { x1: X0 - 20, x2: X0 + 3 * VW + 2 * GAP + 20, stroke: C.blue, 'stroke-width': 2, 'stroke-dasharray': '8 6' }, svg);
	const levelText = el('text', { x: X0 + 3 * VW + 2 * GAP + 26, 'font-size': 14, 'font-weight': 700, fill: C.blue }, svg, '');
	const PX = 700;
	el('rect', { x: PX - 14, y: 40, width: 214, height: 230, rx: 12, fill: '#fafbfd', stroke: '#d5d9e3' }, svg);
	const tP = el('text', { x: PX, y: 72, 'font-size': 15, 'font-weight': 700, fill: C.ink }, svg, '');
	el('text', { x: PX, y: 110, 'font-size': 14, 'font-weight': 700, fill: C.blue }, svg, 'water-filling');
	const tW = el('text', { x: PX, y: 134, 'font-size': 20, 'font-weight': 700, fill: C.blue }, svg, '');
	el('text', { x: PX, y: 172, 'font-size': 14, 'font-weight': 700, fill: C.amber }, svg, 'equal power');
	const tE = el('text', { x: PX, y: 196, 'font-size': 20, 'font-weight': 700, fill: C.amber }, svg, '');
	const tG = el('text', { x: PX, y: 240, 'font-size': 14, fill: C.ink }, svg, '');

	function alloc(total: number) {
		const sorted = floors.map((f, i) => ({ f, i })).sort((a, b) => a.f - b.f);
		let mu = sorted[0].f;
		for (let k = 1; k <= sorted.length; k++) {
			const m = (total + sorted.slice(0, k).reduce((s, x) => s + x.f, 0)) / k;
			if (k === sorted.length || m <= sorted[k].f) {
				mu = m;
				break;
			}
		}
		return { mu, p: floors.map((f) => Math.max(0, mu - f)) };
	}
	function draw(total: number) {
		const { mu, p } = alloc(total);
		const y = BASE - Math.min(mu, TOP) * SC;
		parts.forEach((pt, i) => {
			const filled = p[i] > 1e-9;
			set(pt.water, { y: filled ? y : BASE, height: filled ? (mu - pt.f) * SC : 0 });
			set(pt.surface, { y1: y, y2: y, opacity: filled ? 1 : 0 });
			pt.pl.textContent = filled ? `P = ${p[i].toFixed(2)}` : total > 0 ? 'P = 0' : '';
			set(pt.pl, { y: Math.min(y, BASE - pt.f * SC) - 10, fill: filled ? C.blue : C.red });
		});
		set(level, { y1: y, y2: y, opacity: total > 0 ? 1 : 0 });
		set(levelText, { y: y + 5, opacity: total > 0 ? 1 : 0 });
		levelText.textContent = `μ = ${mu.toFixed(2)}`;
		const cw = p.reduce((s, pi, i) => s + Math.log2(1 + pi * lam[i]), 0);
		const ce = lam.reduce((s, l) => s + Math.log2(1 + (total / 3) * l), 0);
		tP.textContent = `total power P = ${total.toFixed(1)}`;
		tW.textContent = `${cw.toFixed(2)} bit/s/Hz`;
		tE.textContent = `${ce.toFixed(2)} bit/s/Hz`;
		tG.textContent = ce > 0 ? `gain: +${((100 * (cw - ce)) / ce).toFixed(0)}%` : '';
		const active = p.filter((x) => x > 1e-9).length;
		status.textContent =
			total === 0
				? 'Each floor is noise ÷ channel gain: the weak channel 3 has a high floor. Pour in power and watch where it goes.'
				: active < 3
					? `With P = ${total.toFixed(1)}, the water level μ = ${mu.toFixed(2)} is below channel 3's floor, so it gets no power at all. Water-filling beats equal power by ${((100 * (cw - ce)) / ce).toFixed(0)}%.`
					: `Above P = 6.5 the water reaches channel 3 too. At high power every channel is used and the gain over equal power shrinks to ${((100 * (cw - ce)) / ce).toFixed(0)}%: water-filling matters most when power is scarce.`;
	}
	async function animateTo(target: number) {
		const from = shown;
		await tween(Math.abs(target - from) * 500 + 300, (t) => {
			shown = from + (target - from) * t;
			draw(shown);
		});
		shown = target;
		draw(target);
	}
	let anim: Promise<void> = Promise.resolve();
	const sl = slider(controls, '', 0, 10, 0.1, 0, (v) => {
		P = v;
		sl.setText(`P = ${v.toFixed(1)}`);
		shown = v;
		draw(v);
	});
	sl.setText('P = 0.0');
	button(controls, 'Pour', () => {
		anim = anim.then(async () => {
			shown = 0;
			draw(0);
			await sleep(200);
			await animateTo(P > 0 ? P : 3);
			P = shown;
			sl.input.value = String(P);
			sl.setText(`P = ${P.toFixed(1)}`);
		});
	});
	draw(0);
	let started = false;
	onVisibility(fig, () => {
		if (started) return;
		started = true;
		anim = anim.then(async () => {
			await sleep(400);
			await animateTo(3);
			P = 3;
			sl.input.value = '3';
			sl.setText('P = 3.0');
		});
	});
}

// ---------------------------------------------------------------------------
// 5. TWT planner: wake interval and wake duration to element fields and average current
// ---------------------------------------------------------------------------
function twt(fig: HTMLElement) {
	const W = 900, H = 400;
	const { controls, svg, status } = shell(fig, 'TWT planner', W, H, 'Average radio current against TWT wake interval, compared with DTIM power save');
	const X0 = 80, X1 = 730, Y0 = 30, Y1 = 340, MAX_S = 3600;
	// Fit to the nRF7002 datasheet at 2.4 GHz: 18.2 µA floor, 60 mA listening, 678 µC per 8.192 ms wake.
	const FLOOR = 18.2, RX_MA = 60, FIXED_UC = 678 - RX_MA * 8.192;
	const DTIM: [string, number][] = [['DTIM 1', 3470], ['DTIM 3', 1120], ['DTIM 10', 340]];
	const span = Math.log10(MAX_S) + 1;
	const x = (s: number) => X0 + ((X1 - X0) * (Math.log10(s) + 1)) / span;
	const y = (uA: number) => Y1 - ((Y1 - Y0) * (Math.log10(Math.min(uA, 1e5)) - 1)) / 4;
	const perWake = (units: number) => FIXED_UC + RX_MA * units * 0.256;
	const current = (s: number, units: number) => FLOOR + perWake(units) / s;
	const fmtI = (uA: number) => (uA >= 1000 ? `${(uA / 1000).toFixed(2)} mA` : `${uA.toFixed(1)} µA`);
	const fmtT = (s: number) => (s < 1 ? `${Math.round(s * 1000)} ms` : s < 120 ? `${+s.toFixed(1)} s` : `${+(s / 60).toFixed(1)} min`);
	// Smallest exponent that lets the mantissa fit in 16 bits.
	function encode(us: number) {
		let e = 0;
		while (Math.floor(us / 2 ** e) > 65535) e++;
		const m = Math.floor(us / 2 ** e);
		return { m, e, us: m * 2 ** e };
	}

	for (const [uA, t] of [[10, '10 µA'], [100, '100 µA'], [1000, '1 mA'], [10000, '10 mA'], [100000, '100 mA']] as [number, string][]) {
		el('line', { x1: X0, x2: X1, y1: y(uA), y2: y(uA), stroke: '#eef0f5' }, svg);
		el('text', { x: X0 - 8, y: y(uA) + 4, 'text-anchor': 'end', 'font-size': 12, fill: C.muted }, svg, t);
	}
	for (const [s, t] of [[0.1, '0.1 s'], [1, '1 s'], [10, '10 s'], [60, '1 min'], [600, '10 min'], [3600, '1 h']] as [number, string][]) {
		el('line', { x1: x(s), x2: x(s), y1: Y0, y2: Y1, stroke: '#eef0f5' }, svg);
		el('text', { x: x(s), y: Y1 + 20, 'text-anchor': 'middle', 'font-size': 12, fill: C.muted }, svg, t);
	}
	el('text', { x: (X0 + X1) / 2, y: Y1 + 44, 'text-anchor': 'middle', 'font-size': 13, fill: C.muted }, svg, 'TWT wake interval (log scale)');
	for (const [n, uA] of DTIM) {
		el('line', { x1: X0, x2: X1, y1: y(uA), y2: y(uA), stroke: C.amber, 'stroke-width': 1.6, 'stroke-dasharray': '6 4' }, svg);
		el('text', { x: X1 + 10, y: y(uA) + 4, 'font-size': 13, 'font-weight': 600, fill: C.amber }, svg, `${n}: ${(uA / 1000).toFixed(2)} mA`);
	}
	const curve = el('polyline', { fill: 'none', stroke: C.blue, 'stroke-width': 3 }, svg);
	const guide = el('line', { y2: Y1, stroke: C.blue, 'stroke-width': 1.2, 'stroke-dasharray': '3 3' }, svg);
	const dot = el('circle', { r: 7, fill: C.blue, stroke: '#fff', 'stroke-width': 2 }, svg);
	const tag = el('text', { 'font-size': 15, 'font-weight': 700, fill: C.ink, stroke: '#fff', 'stroke-width': 4, 'paint-order': 'stroke' }, svg);

	let interval = 10, units = 32;
	function draw() {
		const wake = units * 0.000256;
		const pts: string[] = [];
		for (let i = 0; i <= 120; i++) {
			const s = 10 ** (-1 + (i / 120) * span);
			pts.push(`${x(s).toFixed(1)},${y(current(s, units)).toFixed(1)}`);
		}
		set(curve, { points: pts.join(' ') });
		const enc = encode(Math.round(interval * 1e6));
		const uA = current(interval, units);
		const px = x(interval), py = y(uA);
		set(dot, { cx: px, cy: py });
		set(guide, { x1: px, x2: px, y1: py });
		set(tag, { x: px + (px > 560 ? -12 : 12), y: py - 12, 'text-anchor': px > 560 ? 'end' : 'start' });
		tag.textContent = fmtI(uA);
		si.setText(`Every ${fmtT(interval)}`);
		sd.setText(`Awake ${(wake * 1000).toFixed(1)} ms`);
		const beaten = DTIM.filter(([, d]) => uA < d).map(([n]) => n);
		const verdict = beaten.length === 3 ? 'below DTIM 10 power save' : beaten.length ? `below ${beaten[beaten.length - 1]} but not DTIM ${beaten.length === 1 ? 3 : 10}` : 'worse than simply waking for every beacon';
		status.textContent = `Mantissa ${enc.m}, exponent ${enc.e} (${(enc.us / 1000).toLocaleString('en-US')} ms), wake duration field ${units}. Duty cycle ${((100 * wake) / interval).toPrecision(2)}%. Estimated ${fmtI(uA)}, ${verdict}. A downlink packet waits up to ${fmtT(interval)}, ${fmtT(interval / 2)} on average.`;
	}
	const si = slider(controls, '', -1, Math.log10(MAX_S), 0.01, 1, (v) => {
		interval = 10 ** v;
		draw();
	});
	const sd = slider(controls, '', 1, 255, 1, units, (v) => {
		units = v;
		draw();
	});
	si.input.setAttribute('aria-label', 'Wake interval');
	sd.input.setAttribute('aria-label', 'Wake duration');
	// Keep the sliders still while the labels change length.
	for (const s of [si, sd]) (s.input.previousElementSibling as HTMLElement).style.minWidth = '7em';
	let run = 0;
	function go(s: number) {
		const id = ++run, from = Math.log10(interval), to = Math.log10(s);
		tween(600, (t) => {
			if (id !== run) return;
			interval = t === 1 ? s : 10 ** (from + (to - from) * t);
			si.input.value = String(Math.log10(interval));
			draw();
		});
	}
	si.input.addEventListener('input', () => run++);
	for (const [t, s] of [['100 ms', 0.1], ['10 s', 10], ['1 min', 60]] as [string, number][]) button(controls, t, () => go(s));
	draw();
}

// ---------------------------------------------------------------------------
// 6. Beamforming: the interference field of a small array, with a client that can walk away from its beam
// ---------------------------------------------------------------------------
function beam(fig: HTMLElement) {
	const W = 900, H = 400, STEP = 3, LAMBDA = 40, MM_PER_PX = 54.5 / LAMBDA; // 5.5 GHz
	const { controls, svg, status } = shell(fig, 'Beam, null and a moving client', W, H, 'Field strength around an antenna array with two movable clients');
	// The field is drawn on a canvas under the SVG.
	const stage = document.createElement('div');
	stage.style.position = 'relative';
	const cv = document.createElement('canvas');
	const cols = Math.ceil(W / STEP), rows = Math.ceil(H / STEP);
	cv.width = cols;
	cv.height = rows;
	Object.assign(cv.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
	svg.before(stage);
	stage.append(cv, svg);
	svg.style.position = 'relative';
	const ctx = cv.getContext('2d')!;

	type Vec = Float64Array; // interleaved re, im per antenna
	type Pt = { x: number; y: number };
	let n = 4, mode: 'fixed' | 'beam' | 'null' = 'beam';
	const A: Pt = { x: 640, y: 130 }, B: Pt = { x: 640, y: 290 };
	let sounded = { A: { ...A }, B: { ...B } };
	let w: Vec = new Float64Array(16);
	let grid = new Float32Array(0);

	// Direct path plus one reflection from the wall above and one from the wall below.
	function chan(x: number, y: number, out: Vec | Float32Array, o = 0) {
		for (let i = 0; i < n; i++) {
			const ay = 200 + ((i - (n - 1) / 2) * LAMBDA) / 2;
			let re = 0, im = 0;
			for (const [sy, g] of [[ay, 1], [-ay - 40, 0.45], [880 - ay, 0.45]]) {
				const d = Math.max(6, Math.hypot(x - 40, y - sy)), a = g / Math.sqrt(d), ph = (-2 * Math.PI * d) / LAMBDA;
				re += a * Math.cos(ph);
				im += a * Math.sin(ph);
			}
			out[o + 2 * i] = re;
			out[o + 2 * i + 1] = im;
		}
	}
	// Received power relative to the average of the single antennas, in dB.
	function rel(h: Vec | Float32Array, o = 0) {
		let re = 0, im = 0, p = 0;
		for (let i = 0; i < n; i++) {
			const a = h[o + 2 * i], b = h[o + 2 * i + 1];
			re += a * w[2 * i] - b * w[2 * i + 1];
			im += a * w[2 * i + 1] + b * w[2 * i];
			p += a * a + b * b;
		}
		return 10 * Math.log10(Math.max(1e-9, (re * re + im * im) / (p / n)));
	}
	const at = (p: Pt) => {
		const h = new Float64Array(16);
		chan(p.x, p.y, h);
		return h;
	};
	function weights() {
		w = new Float64Array(16);
		if (mode === 'fixed') {
			[0, 2.1, 4.4, 1.2, 5.3, 3.1, 0.7, 2.6].slice(0, n).forEach((f, i) => {
				w[2 * i] = Math.cos(f) / Math.sqrt(n);
				w[2 * i + 1] = Math.sin(f) / Math.sqrt(n);
			});
			return;
		}
		const a = at(sounded.A), b = at(sounded.B);
		let re = 0, im = 0, bb = 0;
		if (mode === 'null')
			for (let i = 0; i < 2 * n; i += 2) {
				// projection of conj(a) on conj(b)
				re += b[i] * a[i] + b[i + 1] * a[i + 1];
				im += b[i + 1] * a[i] - b[i] * a[i + 1];
				bb += b[i] ** 2 + b[i + 1] ** 2;
			}
		if (bb) {
			re /= bb;
			im /= bb;
		}
		let norm = 0;
		for (let i = 0; i < 2 * n; i += 2) {
			w[i] = a[i] - (re * b[i] + im * b[i + 1]);
			w[i + 1] = -a[i + 1] - (im * b[i] - re * b[i + 1]);
			norm += w[i] ** 2 + w[i + 1] ** 2;
		}
		norm = Math.sqrt(norm) || 1;
		for (let i = 0; i < 2 * n; i++) w[i] /= norm;
	}
	function rebuild() {
		grid = new Float32Array(cols * rows * 2 * n);
		for (let r = 0, o = 0; r < rows; r++) for (let c = 0; c < cols; c++, o += 2 * n) chan((c + 0.5) * STEP, (r + 0.5) * STEP, grid, o);
	}
	const STOPS = [[255, 255, 255], [198, 219, 239], [82, 140, 200], [16, 52, 110]];
	function paint() {
		const img = ctx.createImageData(cols, rows);
		for (let k = 0; k < cols * rows; k++) {
			const t = 3 * Math.min(0.9999, Math.max(0, (rel(grid, k * 2 * n) + 10) / 18)), i = Math.floor(t), f = t - i;
			for (let q = 0; q < 3; q++) img.data[4 * k + q] = STOPS[i][q] + (STOPS[i + 1][q] - STOPS[i][q]) * f;
			img.data[4 * k + 3] = 255;
		}
		ctx.putImageData(img, 0, 0);
	}

	const ants = el('g', {}, svg);
	const fmt = (v: number) => (v < -30 ? 'below −30 dB' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)} dB`);
	function marker(p: Pt, name: string) {
		const g = el('g', { role: 'button', tabindex: 0, 'aria-label': `Client ${name}. Use the arrow keys to move it.` }, svg);
		g.style.cursor = 'grab';
		g.style.touchAction = 'none';
		el('circle', { r: 50, fill: 'transparent' }, g);
		el('circle', { r: 13, fill: '#fff', stroke: C.accent, 'stroke-width': 3 }, g);
		el('text', { y: 5, 'text-anchor': 'middle', 'font-size': 14, 'font-weight': 700, fill: C.ink }, g, name);
		const tag = el('text', { x: 22, y: 5, 'font-size': 16, 'font-weight': 700, fill: C.ink, stroke: '#fff', 'stroke-width': 5, 'paint-order': 'stroke' }, g);
		const move = (x: number, y: number) => {
			p.x = Math.min(W - 150, Math.max(150, x));
			p.y = Math.min(H - 20, Math.max(20, y));
			readout();
		};
		g.addEventListener('pointerdown', (e) => {
			g.setPointerCapture(e.pointerId);
			e.preventDefault();
			g.focus();
		});
		g.addEventListener('pointermove', (e) => {
			if (!g.hasPointerCapture(e.pointerId)) return;
			const b = svg.getBoundingClientRect();
			move(((e.clientX - b.left) * W) / b.width, ((e.clientY - b.top) * H) / b.height);
		});
		g.addEventListener('keydown', (e) => {
			const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key];
			if (!d) return;
			e.preventDefault();
			move(p.x + d[0] * 2, p.y + d[1] * 2);
		});
		return { g, tag };
	}
	const ma = marker(A, 'A'), mb = marker(B, 'B');
	const mm = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) * MM_PER_PX;

	function readout() {
		const a = rel(at(A)), b = rel(at(B)), max = 10 * Math.log10(n);
		set(ma.g, { transform: `translate(${A.x} ${A.y})` });
		set(mb.g, { transform: `translate(${B.x} ${B.y})` });
		ma.tag.textContent = fmt(a);
		mb.tag.textContent = fmt(b);
		const da = mm(A, sounded.A), db = mm(B, sounded.B);
		if (mode === 'fixed') status.textContent = `The antennas transmit with fixed phases that know nothing about the clients. A gets ${fmt(a)} and B gets ${fmt(b)} relative to one antenna at the same total power. Drag a client: a move of a few centimetres can turn a good spot into a bad one.`;
		else if (mode === 'beam')
			status.textContent = da < 1
				? `Every path adds up in phase at A: ${fmt(a)}, the full ${max.toFixed(1)} dB that ${n} antennas can give. Now drag A without sounding again.`
				: `A has moved ${da.toFixed(0)} mm since the last sounding. Its gain is ${fmt(a)} instead of +${max.toFixed(1)} dB, because the weights still fit the old position. Press Sound to measure again.`;
		else
			status.textContent = da < 1 && db < 1
				? `A keeps ${fmt(a)} while B receives ${fmt(b)} of A's signal. This null is what lets MU-MIMO send to both at once. Now move B slightly.`
				: `A moved ${da.toFixed(0)} mm and B moved ${db.toFixed(0)} mm. A now gets ${fmt(a)}, and B hears A's signal at ${fmt(b)}. Nulls are much narrower than beams, so they fail first.`;
	}
	function refresh() {
		for (const [b, m] of [[bf, 'fixed'], [bb, 'beam'], [bn, 'null']] as [HTMLButtonElement, string][]) {
			b.classList.toggle('on', m === mode);
			b.setAttribute('aria-pressed', String(m === mode));
		}
		weights();
		paint();
		readout();
	}
	function sound() {
		sounded = { A: { ...A }, B: { ...B } };
		refresh();
	}
	const pick = (m: typeof mode) => () => {
		mode = m;
		sound();
	};
	const bf = button(controls, 'Fixed phases', pick('fixed'));
	const bb = button(controls, 'Beam to A', pick('beam'));
	const bn = button(controls, 'Beam to A, null at B', pick('null'));
	const sl = slider(controls, '', 2, 8, 1, n, (v) => {
		n = v;
		setup();
	});
	button(controls, 'Sound', sound);
	function setup() {
		sl.setText(`${n} antennas`);
		ants.replaceChildren();
		for (let i = 0; i < n; i++) el('circle', { cx: 40, cy: 200 + ((i - (n - 1) / 2) * LAMBDA) / 2, r: 5, fill: C.ink }, ants);
		rebuild();
		sound();
	}
	setup();
}

// ---------------------------------------------------------------------------
// 7. WPS: the registration protocol, and where each kind of wrong password stops it
// ---------------------------------------------------------------------------
function wps(fig: HTMLElement) {
	const W = 900, H = 470, L = 250, R = 650, Y0 = 84, DY = 42;
	const { controls, svg, status } = shell(fig, 'M1 to M8, and where a wrong PIN stops', W, H, 'Message sequence between a WPS Enrollee and Registrar');
	type Msg = [name: string, fromRight: boolean, text: string];
	const FULL: Msg[] = [
		['M1', false, 'nonce, public key'],
		['M2', true, 'nonce, public key'],
		['M3', false, 'commitment to both halves'],
		['M4', true, 'commitment, secret 1'],
		['M5', false, 'secret 1'],
		['M6', true, 'secret 2'],
		['M7', false, 'secret 2, AP settings'],
		['M8', true, 'credential'],
	];
	const NACK: Msg = ['NACK', false, 'config error 18'];
	const DONE = 'Both halves matched on both sides.';
	const CASES: Record<string, { left: string; right: string; msgs: Msg[]; end: string }> = {
		'Push button': {
			left: 'Client (Enrollee)', right: 'AP (Registrar)',
			msgs: FULL.map((m) => (m[0] === 'M7' ? ['M7', false, 'secret 2'] : m) as Msg),
			end: 'The same eight messages run with the fixed password 00000000. Everything is encrypted, but nothing proves which device is on the other side.',
		},
		'Right PIN': {
			left: 'AP (Enrollee)', right: 'External Registrar', msgs: FULL,
			end: `${DONE} The AP already gives its current network name and key to the Registrar in M7, before M8.`,
		},
		'Wrong first half': {
			left: 'AP (Enrollee)', right: 'External Registrar', msgs: [...FULL.slice(0, 4), NACK],
			end: 'The AP opens secret 1 from M4, finds that the first half does not match, and answers NACK instead of M5. The sender now knows that these 4 digits are wrong: at most 10,000 tries.',
		},
		'Wrong second half': {
			left: 'AP (Enrollee)', right: 'External Registrar', msgs: [...FULL.slice(0, 6), NACK],
			end: 'M5 arrived, so the first half is right. The NACK after M6 says only the second half is wrong. With the checksum digit, at most 1,000 tries remain.',
		},
	};
	const heads = [L, R].map((x) => {
		el('rect', { x: x - 115, y: 16, width: 230, height: 36, rx: 8, fill: '#f4f6fb', stroke: C.line }, svg);
		el('line', { x1: x, x2: x, y1: 52, y2: H - 14, stroke: C.line, 'stroke-width': 2 }, svg);
		return el('text', { x, y: 40, 'text-anchor': 'middle', 'font-size': 17, 'font-weight': 700, fill: C.ink }, svg);
	});
	const layer = el('g', {}, svg);
	const buttons: [string, HTMLButtonElement][] = [];
	let run = 0;
	async function play(name: string) {
		const id = ++run, c = CASES[name];
		for (const [n, b] of buttons) {
			b.classList.toggle('on', n === name);
			b.setAttribute('aria-pressed', String(n === name));
		}
		layer.replaceChildren();
		heads[0].textContent = c.left;
		heads[1].textContent = c.right;
		status.textContent = `${name}: running…`;
		for (const [i, [m, fromRight, text]] of c.msgs.entries()) {
			const y = Y0 + i * DY + 10, a = fromRight ? R : L, d = fromRight ? -1 : 1, b = fromRight ? L : R;
			const col = m === 'NACK' ? C.red : fromRight ? C.purple : C.blue;
			el('text', { x: (L + R) / 2, y: y - 8, 'text-anchor': 'middle', 'font-size': 16, 'font-weight': 600, fill: m === 'NACK' ? C.red : C.ink }, layer, `${m}: ${text}`);
			const line = el('line', { x1: a, x2: a, y1: y, y2: y, stroke: col, 'stroke-width': 3 }, layer);
			const tip = el('polygon', { points: `0,0 ${-11 * d},-6 ${-11 * d},6`, fill: col }, layer);
			await tween(260, (t) => {
				if (id !== run) return;
				set(line, { x2: a + (b - a) * t - 6 * d });
				set(tip, { transform: `translate(${a + (b - a) * t} ${y})` });
			});
			if (id !== run) return;
			await sleep(120);
			if (id !== run) return;
		}
		if (c.msgs.length < 8) {
			const y = Y0 + c.msgs.length * DY + 14;
			el('text', { x: (L + R) / 2, y, 'text-anchor': 'middle', 'font-size': 17, 'font-weight': 700, fill: C.red }, layer, 'Session ends here');
		}
		status.textContent = c.end;
	}
	for (const n of Object.keys(CASES)) buttons.push([n, button(controls, n, () => void play(n))]);
	let seen = false;
	heads[0].textContent = CASES['Push button'].left;
	heads[1].textContent = CASES['Push button'].right;
	status.textContent = 'Choose a case to see how far the exchange goes.';
	onVisibility(svg, () => {
		if (!seen) void play('Push button');
		seen = true;
	});
}

// ---------------------------------------------------------------------------
// 8. BSS color: two cells on one channel, taking turns or transmitting together
// ---------------------------------------------------------------------------
function color(fig: HTMLElement) {
	const W = 900, H = 400, P = 20, REF = 21, NOISE = -94;
	const { controls, svg, status } = shell(fig, 'Two cells, one channel', W, H, 'Two access points and their clients, with throughput when they take turns and when they reuse the channel');
	const SNR = [5, 8, 10, 13, 17, 21, 22.5, 24, 28, 30, 33.5, 36];
	const RATE = [8.6, 17.2, 25.8, 34.4, 51.6, 68.8, 77.4, 86, 103.2, 114.7, 129, 143.4];
	const loss = (d: number) => 47.2 + 20 * Math.log10(Math.min(d, 5)) + (d > 5 ? 35 * Math.log10(d / 5) : 0);
	const lin = (x: number) => 10 ** (x / 10);
	const rate = (s: number) => SNR.reduce((r, q, i) => (s >= q ? RATE[i] : r), 0);
	const sinr = (s: number, i: number) => s - 10 * Math.log10(lin(NOISE) + lin(i));
	const neg = (x: number) => `${x < 0 ? '−' : ''}${Math.abs(x).toFixed(0)} dBm`;

	const X0 = 110, SC = 15, Y = 96;
	let D = 35, d = 4, pd = -70, same = false;
	const path = el('line', { x1: X0, y1: Y, y2: Y, stroke: C.line, 'stroke-width': 2, 'stroke-dasharray': '5 5' }, svg);
	const heard = el('text', { y: Y - 34, 'text-anchor': 'middle', 'font-size': 16, 'font-weight': 600, fill: C.ink }, svg);
	const node = (name: string, r: number) => {
		const g = el('g', {}, svg);
		const c = el('circle', { r, stroke: '#fff', 'stroke-width': 3 }, g);
		el('text', { y: 5, 'text-anchor': 'middle', 'font-size': r > 15 ? 14 : 12, 'font-weight': 700, fill: '#fff' }, g, name);
		const t = el('text', { y: r + 19, 'text-anchor': 'middle', 'font-size': 14, fill: C.muted }, g);
		return { g, c, t };
	};
	const links = [0, 1].map(() => el('line', { y1: Y, y2: Y, 'stroke-width': 5, 'stroke-linecap': 'round' }, svg));
	const apA = node('AP1', 21), apB = node('AP2', 21), stA = node('A', 13), stB = node('B', 13);

	const BX = 190, BW = 560, MAX = 287;
	const bar = (y: number, name: string) => {
		el('text', { x: BX - 12, y: y + 22, 'text-anchor': 'end', 'font-size': 16, 'font-weight': 600, fill: C.ink }, svg, name);
		el('rect', { x: BX, y, width: BW, height: 34, rx: 4, fill: '#f1f3f8' }, svg);
		return {
			a: el('rect', { x: BX, y, height: 34, rx: 4 }, svg),
			b: el('rect', { y, height: 34, rx: 4 }, svg),
			t: el('text', { x: BX + BW + 12, y: y + 22, 'font-size': 16, 'font-weight': 700, fill: C.ink }, svg),
		};
	};
	el('text', { x: BX, y: 208, 'font-size': 14, fill: C.muted }, svg, 'Downlink throughput, Mbit/s (AP1 part, then AP2 part)');
	const turns = bar(222, 'Take turns'), reuse = bar(278, 'Transmit together');
	const verdict = el('text', { x: W / 2, y: 362, 'text-anchor': 'middle', 'font-size': 18, 'font-weight': 700 }, svg);

	function draw() {
		const rssi = P - loss(D), allowed = !same && rssi < pd;
		const p = pd <= -82 ? P : Math.min(P, REF - (pd + 82));
		const full = rate(P - loss(d) - NOISE);
		const a = rate(sinr(p - loss(d), P - loss(D - d))), b = rate(sinr(P - loss(d), p - loss(D - d)));
		const ca = C.blue, cb = same ? C.blue : C.purple;
		const xa = X0, xb = X0 + D * SC;
		set(path, { x2: xb });
		set(heard, { x: (xa + xb) / 2 });
		heard.textContent = `AP1 hears AP2 at ${neg(rssi)}`;
		for (const [n, x, f, t] of [[apA, xa, ca, 'color 7'], [apB, xb, cb, same ? 'color 7' : 'color 42'], [stA, xa + d * SC, ca, ''], [stB, xb - d * SC, cb, '']] as [typeof apA, number, string, string][]) {
			set(n.g, { transform: `translate(${x} ${Y})` });
			set(n.c, { fill: f });
			n.t.textContent = t;
		}
		set(links[0], { x1: xa, x2: xa + d * SC, stroke: ca });
		set(links[1], { x1: xb, x2: xb - d * SC, stroke: cb });
		const fill = (o: typeof turns, u: number, v: number) => {
			set(o.a, { width: (u / MAX) * BW, fill: ca });
			set(o.b, { x: BX + (u / MAX) * BW, width: (v / MAX) * BW, fill: cb });
		};
		fill(turns, full / 2, full / 2);
		turns.t.textContent = full.toFixed(0);
		if (allowed) {
			fill(reuse, a, b);
			reuse.t.textContent = (a + b).toFixed(0);
		} else {
			fill(reuse, 0, 0);
			reuse.t.textContent = 'not allowed';
		}
		const gain = (a + b) / full - 1;
		verdict.textContent = !allowed ? 'AP1 waits' : Math.abs(gain) < 0.02 ? 'No difference' : gain > 0 ? `Reuse wins: +${(gain * 100).toFixed(0)}%` : `Reuse loses: −${(-gain * 100).toFixed(0)}%`;
		set(verdict, { fill: !allowed ? C.muted : gain > 0.02 ? C.green : gain < -0.02 ? C.red : C.muted });
		status.textContent = same
			? 'Color collision: both cells use color 7, so AP1 believes that AP2 is part of its own network. It must wait for every frame above −82 dBm, whatever the OBSS PD level is.'
			: !allowed
				? `AP2 arrives at ${neg(rssi)}, which is not below the OBSS PD level of ${neg(pd)}. AP1 knows that the frame is foreign, but it still waits.`
				: `AP1 ignores AP2 and transmits at ${p} dBm instead of ${P}. Its client gets ${a.toFixed(0)} Mbit/s${a ? '' : ', because the signal is now too weak against AP2'}, and AP2's client gets ${b.toFixed(0)}. ${gain > 0.02 ? 'Both cells are small enough for this to pay off.' : 'Two weak transmissions are not better than one good one at a time.'}`;
		sD.setText(`APs ${D} m apart`);
		sd.setText(`Client at ${d} m`);
		sp.setText(`OBSS PD ${neg(pd)}`);
		bt.textContent = same ? 'Use different colors' : 'Use the same color';
	}
	const sD = slider(controls, '', 20, 45, 1, D, (v) => { D = v; draw(); });
	const sd = slider(controls, '', 2, 10, 1, d, (v) => { d = v; draw(); });
	const sp = slider(controls, '', -82, -62, 1, pd, (v) => { pd = v; draw(); });
	for (const [s, t] of [[sD, 'Distance between the access points'], [sd, 'Distance from each client to its access point'], [sp, 'OBSS PD level']] as [typeof sD, string][]) {
		s.input.setAttribute('aria-label', t);
		(s.input.previousElementSibling as HTMLElement).style.minWidth = '9.5em';
	}
	const bt = button(controls, 'Use the same color', () => {
		same = !same;
		draw();
	});
	draw();
}

// ---------------------------------------------------------------------------
// 9. OFDMA: the same downlink data sent one client at a time, or in parallel
// ---------------------------------------------------------------------------
function ofdma(fig: HTMLElement) {
	const W = 900, H = 400, X0 = 24, TW = 852;
	const { controls, svg, status } = shell(fig, 'One by one, or all together', W, H, 'Timeline of downlink data sent to clients one at a time and with OFDMA');
	const SIZES = [100, 200, 500, 1300, 4000, 16000];
	const HUES = [C.blue, C.purple, C.green, C.amber];
	// Data bits per symbol at MCS 7, one stream, when 80 MHz is split into this many equal units.
	const BITS: Record<number, number> = { 1: 4900, 2: 2340, 4: 1170, 8: 510, 16: 240 };
	const TONES: Record<number, number> = { 1: 996, 2: 484, 4: 242, 8: 106, 16: 52 };
	const ACCESS = 43 + 67.5, SU_PRE = 43.2, MU_PRE = 51.2, ACK = 48;
	const data = (bytes: number, bits: number) => Math.ceil((8 * (bytes + 60) + 22) / bits) * 13.6;

	let n = 8, si = 3, gap = true;
	const head = (y: number) => el('text', { x: X0, y, 'font-size': 16, 'font-weight': 600, fill: C.ink }, svg);
	const h1 = head(34), h2 = head(154);
	const lane1 = el('g', {}, svg), lane2 = el('g', {}, svg);
	const verdict = el('text', { x: W / 2, y: 384, 'text-anchor': 'middle', 'font-size': 18, 'font-weight': 700 }, svg);
	const rect = (g: SVGElement, x: number, y: number, w: number, h: number, fill: string, stroke = '#fff') =>
		el('rect', { x, y, width: Math.max(w, 0.5), height: h, fill, stroke, 'stroke-width': h > 12 && w > 4 ? 1 : 0.4 }, g);

	function draw() {
		const bytes = SIZES[si], ru = [1, 2, 4, 8, 16].find((k) => k >= n) as number;
		const one = data(bytes, BITS[1]), par = data(bytes, BITS[ru]);
		const pre1 = ACCESS + SU_PRE, pre2 = ACCESS + (gap ? 116 : 0) + MU_PRE;
		const ack2 = 16 + 47.2 + Math.ceil(390 / BITS[ru]) * 13.6;
		const t1 = n * (pre1 + one + ACK), t2 = pre2 + par + ack2;
		const k = TW / Math.max(t1, t2);
		lane1.replaceChildren();
		lane2.replaceChildren();
		for (let i = 0; i < n; i++) {
			const x = X0 + i * (pre1 + one + ACK) * k;
			rect(lane1, x, 46, pre1 * k, 60, '#d5d9e4');
			rect(lane1, x + pre1 * k, 46, one * k, 60, HUES[i % 4]);
			rect(lane1, x + (pre1 + one) * k, 46, ACK * k, 60, '#d5d9e4');
		}
		const top = 166, full = 170, h = full / ru;
		rect(lane2, X0, top, pre2 * k, full, '#d5d9e4');
		for (let i = 0; i < ru; i++) rect(lane2, X0 + pre2 * k, top + i * h, par * k, h, i < n ? HUES[i % 4] : '#fff', i < n ? '#fff' : C.line);
		rect(lane2, X0 + (pre2 + par) * k, top, ack2 * k, full, '#d5d9e4');
		h1.textContent = `One client at a time: ${t1.toFixed(0)} µs`;
		h2.textContent = `OFDMA, ${TONES[ru]}-tone units: ${t2.toFixed(0)} µs`;
		const g = t1 / t2;
		verdict.textContent = g > 1.05 ? `OFDMA is ${g.toFixed(1)}× faster` : g < 0.95 ? `OFDMA is slower (${g.toFixed(2)}×)` : 'About the same';
		set(verdict, { fill: g > 1.05 ? C.green : g < 0.95 ? C.red : C.muted });
		const share = (n * one) / t1;
		status.textContent = `Grey is overhead: waiting, preambles and acknowledgements. One at a time, data fills ${(share * 100).toFixed(0)}% of the airtime. `
			+ (n === 1
				? 'With one client there is nothing to share.'
				: ru > n
					? `${ru - n} of the ${ru} units are empty, because ${n} does not match a unit size. A smarter scheduler would give them to somebody.`
					: share > 0.5
						? 'The data itself is long, so there is little overhead left to save.'
						: 'OFDMA pays this overhead once for everybody.');
		sn.setText(`${n} client${n > 1 ? 's' : ''}`);
		ss.setText(bytes < 1000 ? `${bytes} bytes each` : `${bytes / 1000} kB each`);
		set(bt, { 'aria-pressed': String(gap) });
		bt.classList.toggle('on', gap);
	}
	const sn = slider(controls, '', 1, 16, 1, n, (v) => { n = v; draw(); });
	const ss = slider(controls, '', 0, SIZES.length - 1, 1, si, (v) => { si = v; draw(); });
	for (const [s, t] of [[sn, 'Number of clients'], [ss, 'Data for each client']] as [typeof sn, string][]) {
		s.input.setAttribute('aria-label', t);
		(s.input.previousElementSibling as HTMLElement).style.minWidth = '8.5em';
	}
	const bt = button(controls, 'Measured 150 µs gap', () => {
		gap = !gap;
		draw();
	});
	draw();
}

// ---------------------------------------------------------------------------
// 10. MLO: one link, EMLSR and STR on two links that other networks also use
// ---------------------------------------------------------------------------
function mlo(fig: HTMLElement) {
	const W = 900, H = 400, X0 = 120, TW = 756, SHOW = 40, LONG = 60000, BUSY = 3, SWITCH = 0.096;
	const { controls, svg, status } = shell(fig, 'Two links, three kinds of client', W, H, 'Timelines of two busy links and the airtime used by a single link, EMLSR or STR client');
	type Mode = 'one' | 'emlsr' | 'str';
	const NAMES: Record<Mode, string> = { one: 'One link', emlsr: 'EMLSR', str: 'STR' };
	let mode: Mode = 'emlsr', b1 = 0.5, b2 = 0.3, speed = 0.5;

	// Busy and free periods of another network, always the same for the same setting.
	const line = (busyShare: number, seed: number) => {
		let s = seed;
		const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
		const ex = (m: number) => -m * Math.log(rnd());
		const out: [number, number, boolean][] = [];
		if (busyShare <= 0) return [[0, LONG, false]] as typeof out;
		let t = 0, busy = rnd() < busyShare;
		while (t < LONG) {
			const d = busy ? ex(BUSY) : ex((BUSY * (1 - busyShare)) / busyShare);
			out.push([t, Math.min(LONG, t + d), busy]);
			t += d;
			busy = !busy;
		}
		return out;
	};

	const lab = (y: number, text: string, sub: string) => {
		el('text', { x: X0 - 12, y, 'text-anchor': 'end', 'font-size': 16, 'font-weight': 600, fill: C.ink }, svg, text);
		el('text', { x: X0 - 12, y: y + 18, 'text-anchor': 'end', 'font-size': 13, fill: C.muted }, svg, sub);
	};
	lab(48, '6 GHz', 'link 1');
	lab(114, '5 GHz', 'link 2');
	const lanes = el('g', {}, svg);
	el('text', { x: X0, y: 172, 'font-size': 14, fill: C.muted }, svg, 'Grey: other networks. Color: this client. 40 ms shown.');
	const rows = (['one', 'emlsr', 'str'] as Mode[]).map((m, i) => {
		const y = 204 + i * 60;
		el('text', { x: X0 - 12, y: y + 24, 'text-anchor': 'end', 'font-size': 16, 'font-weight': 600, fill: C.ink }, svg, NAMES[m]);
		el('rect', { x: X0, y, width: 470, height: 36, rx: 4, fill: '#f1f3f8' }, svg);
		return {
			m,
			bar: el('rect', { x: X0, y, height: 36, rx: 4 }, svg),
			t: el('text', { x: X0 + 484, y: y + 24, 'font-size': 16, 'font-weight': 700, fill: C.ink }, svg),
		};
	});
	const modeButtons = (['one', 'emlsr', 'str'] as Mode[]).map((m) => ({
		m,
		b: button(controls, NAMES[m], () => { mode = m; draw(); }),
	}));

	function draw() {
		const A = line(b1, 11), B = line(b2, 97);
		lanes.replaceChildren();
		const px = (t: number) => X0 + (t / SHOW) * TW;
		const block = (y: number, a: number, b: number, fill: string) => {
			if (a < SHOW && b > a) el('rect', { x: px(a), y, width: Math.max(0.6, px(Math.min(b, SHOW)) - px(a)), height: 46, fill }, lanes);
		};
		for (const [k, L] of [A, B].entries()) {
			const y = 30 + k * 66;
			el('rect', { x: X0, y, width: TW, height: 46, fill: '#f7f8fb', stroke: C.line }, lanes);
			for (const [a, b, busy] of L) if (busy) block(y, a, b, '#c3c8d6');
		}
		// Walk through both timelines, one constant stretch at a time.
		let i = 0, j = 0, t = 0, radio = 1, one = 0, em = 0, st = 0, wait1 = 0, wait2 = 0;
		while (t < LONG && i < A.length && j < B.length) {
			const end = Math.min(A[i][1], B[j][1]), d = end - t, f1 = !A[i][2], f2 = !B[j][2];
			if (f1) { one += d; st += d; }
			if (f2) st += d * speed;
			const want = f1 ? 1 : f2 ? 2 : 0;
			let from = t;
			if (want && want !== radio) { from = Math.min(end, t + SWITCH); radio = want; }
			if (want) em += (end - from) * (want === 1 ? 1 : speed);
			if (!f1) {
				const w = A[i][1] - t;
				wait1 += d * (w - d / 2);
				if (!f2) wait2 += (d * d) / 2;
			}
			if (f1 && (mode !== 'emlsr' || want === 1)) block(30, mode === 'emlsr' ? from : t, end, C.blue);
			if (f2 && (mode === 'str' || (mode === 'emlsr' && want === 2))) block(96, mode === 'emlsr' ? from : t, end, C.purple);
			t = end;
			if (A[i][1] <= t) i++;
			if (B[j][1] <= t) j++;
		}
		const val: Record<Mode, number> = { one: one / LONG, emlsr: em / LONG, str: st / LONG };
		const w1 = wait1 / LONG, w2 = wait2 / LONG;
		for (const r of rows) {
			set(r.bar, { width: (val[r.m] / 2) * 470, fill: r.m === mode ? C.accent : '#aab1c4' });
			r.t.textContent = `${(val[r.m] * 100).toFixed(0)}%  ·  wait ${(r.m === 'one' ? w1 : w2).toFixed(1)} ms`;
		}
		for (const x of modeButtons) {
			x.b.classList.toggle('on', x.m === mode);
			x.b.setAttribute('aria-pressed', String(x.m === mode));
		}
		const g = val.emlsr / val.one, h = val.str / val.one;
		status.textContent = `Throughput is relative to link 1 without neighbors. ${mode === 'one'
			? `The client ignores link 2, so it waits ${w1.toFixed(1)} ms on average when link 1 is taken.`
			: mode === 'emlsr'
				? `EMLSR gives ${g.toFixed(2)}× the throughput of one link. It uses link 2 only while link 1 is busy${g < 1.1 ? ', so there is little to gain here' : ''}.`
				: `STR gives ${h.toFixed(2)}× the throughput of one link, because both radios work at the same time. EMLSR reaches ${g.toFixed(2)}×.`}`;
		s1.setText(`Link 1 busy ${(b1 * 100).toFixed(0)}%`);
		s2.setText(`Link 2 busy ${(b2 * 100).toFixed(0)}%`);
		s3.setText(`Link 2 speed ${(speed * 100).toFixed(0)}%`);
	}
	const s1 = slider(controls, '', 0, 90, 5, b1 * 100, (v) => { b1 = v / 100; draw(); });
	const s2 = slider(controls, '', 0, 90, 5, b2 * 100, (v) => { b2 = v / 100; draw(); });
	const s3 = slider(controls, '', 25, 100, 25, speed * 100, (v) => { speed = v / 100; draw(); });
	for (const [s, t] of [[s1, 'Time that link 1 is busy'], [s2, 'Time that link 2 is busy'], [s3, 'Speed of link 2 compared with link 1']] as [typeof s1, string][]) {
		s.input.setAttribute('aria-label', t);
		(s.input.previousElementSibling as HTMLElement).style.minWidth = '9.5em';
	}
	draw();
}

// ---------------------------------------------------------------------------
// 11. Packet viewer: packet list, field tree and bytes, linked to each other
// ---------------------------------------------------------------------------
const FRAME_SETS: Record<string, { title: string; load: () => Promise<{ frames: Frame[] }> }> = {
	mlo: { title: 'The connection, frame by frame', load: () => import('./mlo-frames') },
	'bss-color': { title: 'A color collision, frame by frame', load: () => import('./bss-color-frames') },
	ofdma: { title: 'An OFDMA round, frame by frame', load: () => import('./ofdma-frames') },
	twt: { title: 'A TWT agreement, frame by frame', load: () => import('./twt-frames') },
	beamforming: { title: 'Two soundings, frame by frame', load: () => import('./beamforming-frames') },
	wps: { title: 'A WPS push-button exchange, frame by frame', load: () => import('./wps-frames') },
	mrsno: { title: 'RSN overriding on an AP MLD, frame by frame (captured)', load: () => import('./mrsno-frames') },
	easymesh: { title: 'An EasyMesh agent onboarding, CMDU by CMDU (captured)', load: () => import('./easymesh-frames') },
	wds: { title: 'A WDS backhaul: Multi-AP association and 4-address frames (captured)', load: () => import('./wds-frames') },
	kv: { title: 'A Neighbor Report and a BSS Transition, frame by frame', load: () => import('./kv-frames') },
	blockack: { title: 'A Block Ack agreement, frame by frame', load: () => import('./blockack-frames') },
};
// The post picks a set with data-frames="…"; the default is the MLO one.
async function packets(fig: HTMLElement) {
	const set = FRAME_SETS[fig.dataset.frames ?? 'mlo'];
	if (!set) return;
	const { frames } = await set.load();
	type Node = Frame['tree'][number];
	type Row = { node: Node; btn: HTMLButtonElement; kids?: HTMLElement; parent?: Row };
	const div = (cls: string, label: string, parent: HTMLElement = fig) => {
		const d = document.createElement('div');
		d.className = cls;
		d.setAttribute('role', 'group');
		d.setAttribute('aria-label', label);
		parent.appendChild(d);
		return d;
	};
	const { controls, svg, status } = shell(fig, set.title, 1, 1, '');
	svg.remove();
	fig.classList.add('pk');
	const list = div('pk-list', 'Frames');
	const panes = div('pk-panes', 'Selected frame');
	const tree = div('pk-tree', 'Fields', panes);
	const hex = div('pk-hex', 'Bytes', panes);
	fig.appendChild(status);

	const OPEN = /^(Tagged|Tag: VHT Cap|VHT Capabilities Info|HE PHY Capabilities|Ext Tag: HE Cap|IEEE 802\.11 (VHT|HE) NDP|Sounding Dialog|STA list|STA Info|Action: (VHT|HE) Comp|VHT MIMO|HE MIMO|Average SNR|Feedback Matrices|Subcarrier -|VHT information|User Info: client \d+, RU 6|Tag: (Target Wake|Extended Cap)|Octet 10|HE MAC|Request Type|Parameter set|Broadcast TWT Info|Restricted TWT Traffic|TWT Flow|Frame Control: c811|QoS Control|Radiotap Header .*(26|28|40)|HE (information|Data [345]|Control)|HE-MU info|IEEE 802\.11 (Trigger|Block|QoS Null)|Common Info|User Info: client|Client \d|Ext Tag: (Multi|TID|HE Op|BSS Color|Spatial)|BSS Color Information|SR Control|New BSS Color Info|Tag: (Reduced|Event)|BSS Color Bitmap|Per-STA|STA Info \(|STA Profile|Fixed|802\.1X|Key Data \(|MLO|MAC Address KDE|EML Control|EMLSR Link|Tag: Vendor Specific: Wi-Fi|Extensible Auth|Wi-Fi Protected Setup:|Encrypted Settings|IEEE 802\.11 Wireless Management|Ext Tag: AKM Suite|Tag: Vendor Specific: Ieee 802\.11: M|IEEE 1905\.1a|Flags: 0x[048c]0|AutoconfigFreqBand|SearchedRole|Controller Capability|Link metric query|1905 neighbor device|Non-1905 neighbor device list|Operating channel report|Channel selection response|Metric reporting policy|AP operational BSS|Frame Control Field: 0x[48]803|Flags: 0x0[123]$|Multi-AP (Extension|Profile)$|Layer 2 Update)/;
	const narrow = matchMedia('(max-width: 640px)');
	let cur = 0, rows: Row[] = [], bytes: HTMLElement[] = [], chars: HTMLElement[] = [], sel: Row | undefined;

	const head = document.createElement('div');
	head.className = 'pk-row pk-headrow';
	for (const h of ['No.', 'Source', 'Destination', frames[0].time ? 'Time' : 'Length', 'Info']) head.appendChild(document.createElement('span')).textContent = h;
	list.appendChild(head);
	const items = frames.map((f, i) => {
		const b = button(list, '', () => show(i));
		b.className = 'pk-row';
		for (const v of [f.no ?? i + 1, f.src, f.dst, f.time ?? f.hex.length / 2, f.info]) b.appendChild(document.createElement('span')).textContent = String(v);
		return b;
	});

	function open(r: Row, on: boolean) {
		if (!r.kids) return;
		r.kids.hidden = !on;
		r.btn.setAttribute('aria-expanded', String(on));
	}
	function add(node: Node, parent: HTMLElement, depth: number, up?: Row) {
		const btn = button(parent, node[0], () => {
			if (r.kids && (sel === r || r.kids.hidden)) open(r, !!r.kids.hidden);
			select(r);
		});
		btn.className = 'pk-node';
		btn.style.paddingLeft = `${1.3 + depth * 1.05}rem`;
		const r: Row = { node, btn, parent: up };
		rows.push(r);
		if (node[4]) {
			r.kids = document.createElement('div');
			parent.appendChild(r.kids);
			for (const k of node[4]) add(k, r.kids, depth + 1, r);
			open(r, OPEN.test(node[0]));
		}
	}
	function select(r: Row) {
		sel?.btn.classList.remove('on');
		sel = r;
		r.btn.classList.add('on');
		for (let p = r.parent; p; p = p.parent) open(p, true);
		const [label, off, len, filter] = r.node;
		const up = r.parent?.node;
		bytes.forEach((b, i) => {
			const on = i >= off && i < off + len;
			const near = !!up && i >= up[1] && i < up[1] + up[2];
			for (const e of [b, chars[i]]) {
				e.classList.toggle('on', on);
				e.classList.toggle('near', near && !on);
			}
		});
		status.textContent = '';
		const strong = document.createElement('strong');
		strong.textContent = label.replace(/^[.01 ]+ = /, '');
		status.append(strong, document.createElement('br'), `Offset ${off}, ${len} byte${len === 1 ? '' : 's'}`);
		if (filter) {
			const code = document.createElement('code');
			code.textContent = filter;
			status.append(' · Wireshark field ', code);
		}
		// scroll inside the panes only, never the page
		const into = (pane: HTMLElement, e: HTMLElement) => {
			const a = pane.getBoundingClientRect(), b = e.getBoundingClientRect();
			if (b.top < a.top || b.bottom > a.bottom) pane.scrollTop += b.top - a.top - a.height / 3;
		};
		into(tree, r.btn);
		if (bytes[off]) into(hex, bytes[off]);
	}
	function pick(i: number) {
		// deepest field that holds byte i; bit lines share the bytes of their field
		let best: Row | undefined;
		for (const r of rows) {
			const [, off, len] = r.node;
			if (i >= off && i < off + len && (!best || len < best.node[2])) best = r;
		}
		if (best) select(best);
	}
	function drawBytes() {
		const per = narrow.matches ? 8 : 16;
		const h = frames[cur].hex;
		hex.textContent = '';
		bytes = [];
		chars = [];
		for (let o = 0; o < h.length / 2; o += per) {
			const line = hex.appendChild(document.createElement('div'));
			const at = line.appendChild(document.createElement('span'));
			at.className = 'pk-off';
			at.textContent = o.toString(16).padStart(4, '0');
			const left = line.appendChild(document.createElement('span'));
			left.className = 'pk-bytes';
			const right = line.appendChild(document.createElement('span'));
			right.className = 'pk-text';
			for (let i = o; i < o + per; i++) {
				const v = h.slice(i * 2, i * 2 + 2);
				const b = left.appendChild(document.createElement('span'));
				b.textContent = v || '  ';
				if (!v) continue;
				const n = parseInt(v, 16);
				const c = right.appendChild(document.createElement('span'));
				c.textContent = n > 32 && n < 127 ? String.fromCharCode(n) : '·';
				for (const e of [b, c]) e.addEventListener('click', () => pick(i));
				bytes.push(b);
				chars.push(c);
			}
		}
	}
	function show(i: number) {
		cur = i;
		items.forEach((b, k) => {
			b.classList.toggle('on', k === i);
			b.setAttribute('aria-pressed', String(k === i));
		});
		tree.textContent = '';
		tree.scrollTop = 0;
		rows = [];
		sel = undefined;
		for (const n of frames[i].tree) add(n, tree, 0);
		drawBytes();
		const focus = frames[i].focus;
		select(rows.find((r) => (focus ? r.node[0].startsWith(focus) : /^(Ext Tag: (Multi|TID)|Key Data \(|EML Control)/.test(r.node[0]))) ?? rows[0]);
	}
	button(controls, 'Expand all', () => rows.forEach((r) => open(r, true)));
	button(controls, 'Collapse all', () => {
		rows.forEach((r) => open(r, false));
		select(rows[0]);
	});
	narrow.addEventListener('change', () => {
		drawBytes();
		if (sel) select(sel);
	});
	show(0);
}

// ---------------------------------------------------------------------------
const REGISTRY: Record<string, (fig: HTMLElement) => void> = { channel, huffman, hamming, waterfill, twt, beam, wps, color, ofdma, mlo, packets };

document.querySelectorAll<HTMLElement>('[data-explainer]').forEach((fig) => {
	const make = REGISTRY[fig.dataset.explainer ?? ''];
	if (!make) return;
	// Hide the static fallback image in the paragraph just before, if that paragraph is only an image.
	const prev = fig.previousElementSibling;
	if (prev && prev.tagName === 'P' && prev.children.length === 1 && prev.querySelector('img') && !prev.textContent?.trim()) {
		prev.classList.add('explainer-fallback');
	}
	make(fig);
});
