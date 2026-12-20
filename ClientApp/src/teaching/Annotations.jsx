// Draws teaching annotations inside StackViewer's SVG overlay, in image pixel coordinates.
// Sizes are relative to the image, so marks scale with zoom like burned-in annotations and look
// the same on a phone as in the editor.

const annotationScale = (width, height) => Math.max(width, height) / 100;

const Arrow = ({ a, color, u }) => {
    const { from, to } = a;
    const dx = to.x - from.x, dy = to.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const head = Math.min(4 * u, len * 0.6);
    const back = { x: to.x - ux * head, y: to.y - uy * head };
    const left = { x: back.x - uy * head * 0.55, y: back.y + ux * head * 0.55 };
    const right = { x: back.x + uy * head * 0.55, y: back.y - ux * head * 0.55 };
    return (
        <g>
            <line x1={from.x} y1={from.y} x2={back.x} y2={back.y} stroke="#000" strokeOpacity="0.6"
                strokeWidth={u * 1.3} strokeLinecap="round" />
            <polygon points={`${to.x},${to.y} ${left.x},${left.y} ${right.x},${right.y}`} fill={color}
                stroke="#000" strokeOpacity="0.6" strokeWidth={u * 0.3} strokeLinejoin="round" />
            <line x1={from.x} y1={from.y} x2={back.x} y2={back.y} stroke={color} strokeWidth={u * 0.7}
                strokeLinecap="round" />
        </g>
    );
};

const Ellipse = ({ a, color, u }) => (
    <g fill="none">
        <ellipse cx={a.x + a.w / 2} cy={a.y + a.h / 2} rx={Math.abs(a.w / 2)} ry={Math.abs(a.h / 2)}
            stroke="#000" strokeOpacity="0.6" strokeWidth={u * 1.2} />
        <ellipse cx={a.x + a.w / 2} cy={a.y + a.h / 2} rx={Math.abs(a.w / 2)} ry={Math.abs(a.h / 2)}
            stroke={color} strokeWidth={u * 0.6} />
    </g>
);

const Label = ({ a, color, u }) => (
    <text x={a.x} y={a.y} fill={color} stroke="#000" strokeOpacity="0.75" strokeWidth={u * 0.8}
        paintOrder="stroke" fontSize={u * 4.5} fontWeight="700" fontFamily="Inter, system-ui, sans-serif"
        dominantBaseline="middle">
        {a.text}
    </text>
);

/**
 * annotations: the ones to show. layers: for colours. width/height: the image size.
 * highlightId: drawn with a dashed outline (the one selected in the editor).
 */
const Annotations = ({ annotations, layers, width, height, highlightId = null }) => {
    const u = annotationScale(width, height);
    const colorOf = (layerId) => layers.find(l => l.id === layerId)?.color ?? '#facc15';
    return (
        <g>
            {annotations.map(a => {
                const color = colorOf(a.layerId);
                const props = { a, color, u };
                const shape = a.kind === 'arrow' ? <Arrow {...props} />
                    : a.kind === 'ellipse' ? <Ellipse {...props} />
                        : a.kind === 'text' ? <Label {...props} /> : null;
                return (
                    <g key={a.id} opacity={highlightId && highlightId !== a.id ? 0.8 : 1}>
                        {shape}
                        {highlightId === a.id && <Highlight a={a} u={u} />}
                    </g>
                );
            })}
        </g>
    );
};

const Highlight = ({ a, u }) => {
    let box;
    if (a.kind === 'arrow') {
        box = { x: Math.min(a.from.x, a.to.x), y: Math.min(a.from.y, a.to.y), w: Math.abs(a.to.x - a.from.x), h: Math.abs(a.to.y - a.from.y) };
    } else if (a.kind === 'ellipse') {
        box = { x: Math.min(a.x, a.x + a.w), y: Math.min(a.y, a.y + a.h), w: Math.abs(a.w), h: Math.abs(a.h) };
    } else {
        const w = (a.text?.length ?? 1) * u * 2.6;
        box = { x: a.x, y: a.y - u * 2.5, w, h: u * 5 };
    }
    const pad = u * 2;
    return (
        <rect x={box.x - pad} y={box.y - pad} width={box.w + pad * 2} height={box.h + pad * 2} fill="none"
            stroke="#fff" strokeWidth={u * 0.3} strokeDasharray={`${u * 1.5} ${u}`} />
    );
};

export default Annotations;
