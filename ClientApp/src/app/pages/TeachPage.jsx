// Teaching editor: open a case bundle (zip from "Export for teaching"), build the teaching
// sequence, save the zip back. Runs entirely in the browser: no PACS, no patient data, no
// server work, so it can be used offline on any laptop.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listSeries, openBundle, saveBundle } from '../../teaching/bundle';
import {
    LAYER_COLORS, PART_TYPES, checkTeaching, imageFor, makePart, newId, normaliseTeaching, visibleAnnotations,
} from '../../teaching/model';
import StackViewer from '../../teaching/StackViewer';
import Annotations from '../../teaching/Annotations';
import PartPlayer from '../../teaching/PartPlayer';

const TOOLS = [
    { id: null, label: 'Scroll', hint: 'Scroll, zoom and pan the images' },
    { id: 'arrow', label: 'Arrow', hint: 'Drag from the tail to the point' },
    { id: 'ellipse', label: 'Circle', hint: 'Drag a box around the finding' },
    { id: 'text', label: 'Label', hint: 'Click where the label goes' },
];

const UNDO_LIMIT = 200;
const round1 = (n) => Math.round(n * 10) / 10;

const inputClass = 'w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1.5 text-sm';
const smallButton = 'px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40';
const headerButton = 'px-3 py-1.5 text-sm rounded border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40';

const TeachPage = () => {
    const [bundle, setBundle] = useState(null);
    const [teaching, setTeaching] = useState(null);
    const [error, setError] = useState(null);
    const [dirty, setDirty] = useState(false);
    const [selectedPartId, setSelectedPartId] = useState(null);
    const [tool, setTool] = useState(null);
    const [activeLayerId, setActiveLayerId] = useState(null);
    const [draft, setDraft] = useState(null);
    const [selectedMarkId, setSelectedMarkId] = useState(null);
    const [previewAt, setPreviewAt] = useState(null);
    const fileInput = useRef(null);
    const liveView = useRef(null);
    const undoStack = useRef([]);
    const redoStack = useRef([]);
    const lastEdit = useRef({ key: null, at: 0 });

    // Free the frame URLs when a bundle is replaced or the page closes
    useEffect(() => () => bundle?.close(), [bundle]);

    // Warn before leaving with unsaved work
    useEffect(() => {
        if (!dirty) return;
        const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [dirty]);

    const seriesList = useMemo(() => (bundle ? listSeries(bundle.caseData) : []), [bundle]);
    const seriesById = useMemo(() => new Map(seriesList.map(s => [s.id, s])), [seriesList]);
    const part = teaching?.parts.find(p => p.id === selectedPartId) ?? null;
    const partIndex = teaching?.parts.findIndex(p => p.id === selectedPartId) ?? -1;
    const series = part?.image ? seriesById.get(part.image.seriesId) ?? null : null;
    const frameUrls = useMemo(() => (series && bundle ? series.frames.map(bundle.frameUrl) : []), [series, bundle]);
    const problems = useMemo(() => (teaching && bundle ? checkTeaching(teaching, bundle.caseData) : []), [teaching, bundle]);

    // ── Editing with undo ───────────────────────────────────────────────────────────────
    // Edits with the same key close together (typing, scrolling) share one undo step.
    const update = useCallback((fn, key = null) => {
        setTeaching(prev => {
            const next = fn(prev);
            if (next === prev) return prev;
            const now = Date.now();
            const merge = key && lastEdit.current.key === key && now - lastEdit.current.at < 1500;
            if (!merge) {
                undoStack.current.push(prev);
                if (undoStack.current.length > UNDO_LIMIT) undoStack.current.shift();
            }
            lastEdit.current = { key, at: now };
            redoStack.current = [];
            return next;
        });
        setDirty(true);
    }, []);

    const undo = useCallback(() => {
        const prev = undoStack.current.pop();
        if (!prev) return;
        setTeaching(cur => { redoStack.current.push(cur); return prev; });
        lastEdit.current = { key: null, at: 0 };
        setDirty(true);
    }, []);

    const redo = useCallback(() => {
        const next = redoStack.current.pop();
        if (!next) return;
        setTeaching(cur => { undoStack.current.push(cur); return next; });
        setDirty(true);
    }, []);

    const updatePart = useCallback((changes, key) => {
        update(t => ({ ...t, parts: t.parts.map(p => (p.id === selectedPartId ? { ...p, ...changes } : p)) }), key);
    }, [update, selectedPartId]);

    const updateImage = useCallback((changes, key) => {
        update(t => ({
            ...t,
            parts: t.parts.map(p => (p.id === selectedPartId && p.image ? { ...p, image: { ...p.image, ...changes } } : p)),
        }), key);
    }, [update, selectedPartId]);

    // ── Opening and saving ──────────────────────────────────────────────────────────────
    const handleOpen = async (file) => {
        if (!file) return;
        if (dirty && !window.confirm('Discard the unsaved changes to this case?')) return;
        setError(null);
        try {
            const opened = await openBundle(file);
            const t = normaliseTeaching(opened.teaching);
            setBundle(opened);
            setTeaching(t);
            setSelectedPartId(t.parts[0]?.id ?? null);
            setActiveLayerId(t.layers[0]?.id ?? null);
            setSelectedMarkId(null);
            setTool(null);
            setDirty(false);
            undoStack.current = [];
            redoStack.current = [];
        } catch (e) {
            setError(e.message);
        }
    };

    const handleSave = () => {
        const blob = saveBundle(bundle, teaching);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = bundle.name.endsWith('.zip') ? bundle.name : `${bundle.name}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        setDirty(false);
    };

    // ── Parts ───────────────────────────────────────────────────────────────────────────
    const selectPart = (id) => { setSelectedPartId(id); setSelectedMarkId(null); setDraft(null); liveView.current = null; };

    const addPart = (type) => {
        const newPart = makePart(type, bundle.caseData, part);
        update(t => {
            const parts = [...t.parts];
            parts.splice(partIndex >= 0 ? partIndex + 1 : parts.length, 0, newPart);
            return { ...t, parts };
        });
        selectPart(newPart.id);
    };

    const suggestSequence = () => {
        const parts = [];
        let last = null;
        const push = (type, extra = {}) => { last = { ...makePart(type, bundle.caseData, last), ...extra }; parts.push(last); };
        push('history');
        seriesList.forEach(s => push('images', { title: s.label || 'Images', image: imageFor(s) }));
        push('quiz', { question: 'What is the most likely diagnosis?' });
        push('answer');
        if (bundle.caseData.case?.discussion) push('text');
        update(t => ({ ...t, parts }));
        selectPart(parts[0].id);
    };

    const movePart = (dir) => {
        update(t => {
            const i = t.parts.findIndex(p => p.id === selectedPartId);
            const j = i + dir;
            if (i < 0 || j < 0 || j >= t.parts.length) return t;
            const parts = [...t.parts];
            [parts[i], parts[j]] = [parts[j], parts[i]];
            return { ...t, parts };
        });
    };

    const deletePart = () => {
        const next = teaching.parts[partIndex + 1] ?? teaching.parts[partIndex - 1] ?? null;
        update(t => ({ ...t, parts: t.parts.filter(p => p.id !== selectedPartId) }));
        selectPart(next?.id ?? null);
    };

    // ── Layers ──────────────────────────────────────────────────────────────────────────
    const addLayer = () => {
        const layer = {
            id: newId('layer'),
            name: `Layer ${teaching.layers.length + 1}`,
            color: LAYER_COLORS[teaching.layers.length % LAYER_COLORS.length],
        };
        update(t => ({ ...t, layers: [...t.layers, layer] }));
        setActiveLayerId(layer.id);
    };

    const deleteLayer = (layerId) => {
        update(t => ({
            ...t,
            layers: t.layers.filter(l => l.id !== layerId),
            parts: t.parts.map(p => (p.image ? { ...p, image: { ...p.image, layers: p.image.layers.filter(id => id !== layerId) } } : p)),
        }));
        if (activeLayerId === layerId) setActiveLayerId(null);
    };

    const toggleLayerInPart = (layerId) => {
        const shown = part.image.layers ?? [];
        updateImage({ layers: shown.includes(layerId) ? shown.filter(id => id !== layerId) : [...shown, layerId] });
    };

    // ── Annotations ─────────────────────────────────────────────────────────────────────
    // Every mark on this frame (for the list), and the ones this part shows (for the image)
    const marksHere = part?.image
        ? teaching.annotations.filter(a => a.seriesId === part.image.seriesId && a.frame === part.image.frame)
        : [];
    const shownMarks = part?.image ? visibleAnnotations(teaching, part.image, part.image.frame) : [];
    const selectedMark = teaching?.annotations.find(a => a.id === selectedMarkId) ?? null;
    const usedLayerIds = new Set(teaching?.annotations.map(a => a.layerId) ?? []);

    const commitMark = (mark) => {
        let layerId = teaching.layers.some(l => l.id === activeLayerId) ? activeLayerId : null;
        const newLayer = layerId ? null : {
            id: newId('layer'),
            name: 'Findings',
            color: LAYER_COLORS[teaching.layers.length % LAYER_COLORS.length],
        };
        if (newLayer) { layerId = newLayer.id; setActiveLayerId(layerId); }
        const annotation = { id: newId('mark'), layerId, seriesId: part.image.seriesId, frame: part.image.frame, ...mark };
        update(t => ({
            ...t,
            layers: newLayer ? [...t.layers, newLayer] : t.layers,
            annotations: [...t.annotations, annotation],
            // Drawing on a layer shows it in this part
            parts: t.parts.map(p => (p.id === selectedPartId && p.image && !p.image.layers.includes(layerId)
                ? { ...p, image: { ...p.image, layers: [...p.image.layers, layerId] } } : p)),
        }));
        setSelectedMarkId(annotation.id);
        return annotation.id;
    };

    const updateMark = (id, changes, key) => {
        update(t => ({ ...t, annotations: t.annotations.map(a => (a.id === id ? { ...a, ...changes } : a)) }), key);
    };

    const deleteMark = useCallback((id) => {
        update(t => ({ ...t, annotations: t.annotations.filter(a => a.id !== id) }));
        setSelectedMarkId(null);
    }, [update]);

    const handleImagePointer = (phase, pt) => {
        if (!series) return;
        const min = Math.max(series.width, series.height) * 0.015;
        if (tool === 'text') {
            if (phase === 'down') {
                const id = commitMark({ kind: 'text', x: round1(pt.x), y: round1(pt.y), text: 'Label' });
                // After the click has finished moving focus to the image, put it in the label's box
                setTimeout(() => document.getElementById('mark-text-' + id)?.select(), 50);
            }
            return;
        }
        if (phase === 'down') {
            setDraft(tool === 'arrow'
                ? { kind: 'arrow', from: pt, to: pt }
                : { kind: 'ellipse', ox: pt.x, oy: pt.y, x: pt.x, y: pt.y, w: 0, h: 0 });
            return;
        }
        if (!draft) return;
        const next = draft.kind === 'arrow'
            ? { ...draft, to: pt }
            : { ...draft, x: Math.min(draft.ox, pt.x), y: Math.min(draft.oy, pt.y), w: Math.abs(pt.x - draft.ox), h: Math.abs(pt.y - draft.oy) };
        if (phase === 'move') { setDraft(next); return; }
        setDraft(null);
        if (next.kind === 'arrow' && Math.hypot(next.to.x - next.from.x, next.to.y - next.from.y) >= min) {
            commitMark({ kind: 'arrow', from: { x: round1(next.from.x), y: round1(next.from.y) }, to: { x: round1(next.to.x), y: round1(next.to.y) } });
        } else if (next.kind === 'ellipse' && next.w >= min && next.h >= min) {
            commitMark({ kind: 'ellipse', x: round1(next.x), y: round1(next.y), w: round1(next.w), h: round1(next.h) });
        }
    };

    const saveZoom = () => {
        const v = liveView.current;
        if (v) updateImage({ view: { x: round1(v.x), y: round1(v.y), w: round1(v.w), h: round1(v.h) } });
    };

    const changeSeries = (seriesId) => {
        const s = seriesById.get(seriesId);
        if (s) updateImage({ ...imageFor(s), layers: part.image.layers });
    };

    // ── Keyboard: undo/redo, delete a mark, Escape leaves the drawing tool ──────────────
    useEffect(() => {
        const onKey = (e) => {
            if (previewAt !== null) return;
            const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
            if (typing) return;
            const mod = e.ctrlKey || e.metaKey;
            if (mod && e.key.toLowerCase() === 'z') {
                e.preventDefault();
                if (e.shiftKey) redo(); else undo();
            } else if (mod && e.key.toLowerCase() === 'y') {
                e.preventDefault();
                redo();
            } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedMarkId) {
                e.preventDefault();
                deleteMark(selectedMarkId);
            } else if (e.key === 'Escape') {
                setTool(null);
                setSelectedMarkId(null);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [undo, redo, deleteMark, selectedMarkId, previewAt]);

    // ── Render ──────────────────────────────────────────────────────────────────────────
    return (
        <div className="h-screen bg-slate-100 dark:bg-slate-900 text-slate-800 dark:text-slate-100 flex flex-col">
            <header className="flex items-center gap-4 px-4 py-2.5 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                <h1 className="font-bold">Teaching editor</h1>
                {bundle && (
                    <span className="text-sm text-slate-500 truncate">
                        {bundle.caseData.case?.title || 'Untitled case'} <span className="opacity-60">({bundle.name})</span>
                        {dirty && <span className="ml-2 text-amber-600">● unsaved</span>}
                    </span>
                )}
                <div className="ml-auto flex items-center gap-2">
                    <input
                        ref={fileInput}
                        type="file"
                        accept=".zip,application/zip"
                        className="hidden"
                        onChange={(e) => { handleOpen(e.target.files?.[0]); e.target.value = ''; }}
                    />
                    <button onClick={() => fileInput.current?.click()} className={headerButton}>Open case zip…</button>
                    {bundle && (
                        <>
                            <button
                                onClick={() => setPreviewAt(Math.max(partIndex, 0))}
                                disabled={!teaching.parts.length}
                                className={headerButton}
                            >
                                Preview on phone
                            </button>
                            <button
                                onClick={handleSave}
                                title="Downloads the case zip with your teaching sequence in it"
                                className="px-3 py-1.5 text-sm rounded bg-teal-700 text-white hover:bg-teal-800"
                            >
                                Save zip
                            </button>
                        </>
                    )}
                </div>
            </header>

            {error && (
                <div className="m-4 p-3 rounded bg-red-50 text-red-700 border border-red-200 text-sm">{error}</div>
            )}

            {!bundle ? (
                <div
                    className="flex-1 m-4 border-2 border-dashed border-slate-300 dark:border-slate-600 rounded-lg flex flex-col gap-2 items-center justify-center text-slate-500"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => { e.preventDefault(); handleOpen(e.dataTransfer.files?.[0]); }}
                >
                    <div>Drop a case zip here, or use “Open case zip…”.</div>
                    <div className="text-xs">Case zips come from “Export for teaching”. Nothing leaves this computer.</div>
                </div>
            ) : (
                <div className="flex-1 flex min-h-0">
                    {/* ── Parts ─────────────────────────────────────────────── */}
                    <aside className="w-64 shrink-0 flex flex-col border-r border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                        <div className="px-3 pt-3 pb-1 text-xs font-bold uppercase text-slate-500">Teaching sequence</div>
                        <ol className="flex-1 overflow-y-auto">
                            {teaching.parts.map((p, i) => (
                                <li key={p.id}>
                                    <button
                                        onClick={() => selectPart(p.id)}
                                        className={`w-full text-left px-3 py-2 text-sm border-l-4 flex gap-2 ${p.id === selectedPartId
                                            ? 'border-teal-600 bg-teal-50 dark:bg-slate-700'
                                            : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-700/50'}`}
                                    >
                                        <span className="text-slate-400 w-5 text-right shrink-0">{i + 1}</span>
                                        <span className="min-w-0">
                                            <span className="block font-medium truncate">{p.title || PART_TYPES[p.type]?.label}</span>
                                            <span className="block text-xs text-slate-500 truncate">
                                                {PART_TYPES[p.type]?.label}
                                                {p.image && seriesById.get(p.image.seriesId) ? ` · ${seriesById.get(p.image.seriesId).label}` : ''}
                                            </span>
                                        </span>
                                    </button>
                                </li>
                            ))}
                            {teaching.parts.length === 0 && (
                                <li className="px-3 py-4 text-sm text-slate-500 space-y-3">
                                    <p>No parts yet. Add them below, or start from a suggested sequence.</p>
                                    <button onClick={suggestSequence} className="px-3 py-1.5 rounded bg-teal-700 text-white text-sm hover:bg-teal-800">
                                        Suggest a sequence
                                    </button>
                                </li>
                            )}
                        </ol>
                        {part && (
                            <div className="flex gap-1 px-3 py-2 border-t border-slate-200 dark:border-slate-700">
                                <button onClick={() => movePart(-1)} disabled={partIndex <= 0} className={smallButton} title="Move up">↑</button>
                                <button onClick={() => movePart(1)} disabled={partIndex >= teaching.parts.length - 1} className={smallButton} title="Move down">↓</button>
                                <button onClick={deletePart} className={smallButton + ' ml-auto text-red-600'}>Delete part</button>
                            </div>
                        )}
                        <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-700">
                            <div className="text-xs text-slate-500 mb-1">{part ? 'Add after this part' : 'Add a part'}</div>
                            <div className="flex flex-wrap gap-1">
                                {Object.entries(PART_TYPES).map(([type, { label, hint }]) => (
                                    <button key={type} onClick={() => addPart(type)} title={hint} className={smallButton}>+ {label}</button>
                                ))}
                            </div>
                        </div>
                        <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-700 text-xs max-h-40 overflow-y-auto">
                            {problems.length === 0
                                ? <span className="text-emerald-700 dark:text-emerald-400">✓ Ready to teach</span>
                                : (
                                    <ul className="text-amber-700 dark:text-amber-400 space-y-1">
                                        {problems.map(p => <li key={p}>• {p}</li>)}
                                    </ul>
                                )}
                        </div>
                    </aside>

                    {/* ── Images ─────────────────────────────────────────────── */}
                    <main className="flex-1 min-w-0 flex flex-col">
                        {!part ? (
                            <div className="flex-1 flex items-center justify-center text-slate-500 text-sm">Select or add a part.</div>
                        ) : !part.image ? (
                            <div className="flex-1 flex flex-col gap-3 items-center justify-center text-slate-500 text-sm">
                                <div>This part has no images.</div>
                                <button onClick={() => updatePart({ image: imageFor(seriesList[0]) })} className={headerButton}>Add images</button>
                            </div>
                        ) : (
                            <>
                                <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800">
                                    <select value={part.image.seriesId} onChange={(e) => changeSeries(e.target.value)} className={inputClass + ' !w-auto'}>
                                        {seriesList.map(s => <option key={s.id} value={s.id}>{s.label} ({s.modality}, {s.frames.length})</option>)}
                                    </select>
                                    <div className="flex rounded border border-slate-300 dark:border-slate-600 overflow-hidden">
                                        {TOOLS.map(t => (
                                            <button
                                                key={t.label}
                                                onClick={() => setTool(t.id)}
                                                title={t.hint}
                                                className={`px-2.5 py-1 text-xs ${tool === t.id ? 'bg-teal-700 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-700'}`}
                                            >
                                                {t.label}
                                            </button>
                                        ))}
                                    </div>
                                    <button onClick={saveZoom} title="This part opens zoomed to what you see now" className={smallButton}>Save zoom</button>
                                    {part.image.view && (
                                        <button onClick={() => updateImage({ view: null })} className={smallButton}>Clear zoom</button>
                                    )}
                                    <button onClick={() => updatePart({ image: null })} className={smallButton + ' ml-auto'}>Remove images</button>
                                </div>
                                <div className="flex-1 min-h-0 p-3">
                                    <div className="w-full h-full rounded overflow-hidden">
                                        {series && (
                                            <StackViewer
                                                key={part.id + series.id}
                                                frames={frameUrls}
                                                width={series.width}
                                                height={series.height}
                                                frame={part.image.frame}
                                                onFrameChange={(f) => { updateImage({ frame: f }, 'frame:' + part.id); setSelectedMarkId(null); }}
                                                viewBox={part.image.view}
                                                onViewChange={(v) => { liveView.current = v; }}
                                                drawing={!!tool}
                                                onImagePointer={handleImagePointer}
                                            >
                                                <Annotations
                                                    annotations={draft ? [...shownMarks, { id: 'draft', layerId: activeLayerId, ...draft }] : shownMarks}
                                                    layers={teaching.layers}
                                                    width={series.width}
                                                    height={series.height}
                                                    highlightId={selectedMarkId}
                                                />
                                            </StackViewer>
                                        )}
                                    </div>
                                </div>
                                {/* Layers */}
                                <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs">
                                    <span className="font-bold uppercase text-slate-500 mr-1">Layers</span>
                                    {teaching.layers.map(l => (
                                        <span key={l.id} className={`flex items-center gap-1.5 px-2 py-1 rounded border ${l.id === activeLayerId ? 'border-teal-600' : 'border-slate-200 dark:border-slate-700'}`}>
                                            <input
                                                type="checkbox"
                                                checked={part.image.layers.includes(l.id)}
                                                onChange={() => toggleLayerInPart(l.id)}
                                                title="Show this layer in this part"
                                            />
                                            <span className="w-3 h-3 rounded-full" style={{ background: l.color }} />
                                            <input
                                                value={l.name}
                                                onFocus={() => setActiveLayerId(l.id)}
                                                onChange={(e) => update(t => ({ ...t, layers: t.layers.map(x => (x.id === l.id ? { ...x, name: e.target.value } : x)) }), 'layer:' + l.id)}
                                                className="bg-transparent w-24 outline-none"
                                                title="Layer name"
                                            />
                                            <button
                                                onClick={() => setActiveLayerId(l.id)}
                                                className={l.id === activeLayerId ? 'text-teal-700 dark:text-teal-400 font-semibold' : 'text-slate-400 hover:text-slate-600'}
                                                title="New marks go on this layer"
                                            >
                                                {l.id === activeLayerId ? 'drawing' : 'draw here'}
                                            </button>
                                            {!usedLayerIds.has(l.id) && (
                                                <button onClick={() => deleteLayer(l.id)} className="text-slate-400 hover:text-red-600" title="Delete this empty layer">✕</button>
                                            )}
                                        </span>
                                    ))}
                                    <button onClick={addLayer} className={smallButton}>+ Layer</button>
                                    <span className="text-slate-400 ml-auto">Ticked layers show in this part: tick more in later parts to reveal step by step.</span>
                                </div>
                            </>
                        )}
                    </main>

                    {/* ── Part details ───────────────────────────────────────── */}
                    {part && (
                        <aside className="w-80 shrink-0 overflow-y-auto border-l border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3 space-y-3 text-sm">
                            <div className="text-xs font-bold uppercase text-slate-500">{PART_TYPES[part.type]?.label} part</div>
                            <label className="block">
                                <span className="text-xs text-slate-500">Title</span>
                                <input value={part.title} onChange={(e) => updatePart({ title: e.target.value }, 'title:' + part.id)} className={inputClass} />
                            </label>
                            <label className="block">
                                <span className="text-xs text-slate-500">Text shown with this part</span>
                                <textarea
                                    rows={part.type === 'text' || part.type === 'history' ? 8 : 4}
                                    value={part.text}
                                    onChange={(e) => updatePart({ text: e.target.value }, 'text:' + part.id)}
                                    className={inputClass}
                                />
                            </label>

                            {part.type === 'quiz' && (
                                <div className="space-y-2">
                                    <label className="block">
                                        <span className="text-xs text-slate-500">Question</span>
                                        <textarea rows={2} value={part.question} onChange={(e) => updatePart({ question: e.target.value }, 'q:' + part.id)} className={inputClass} />
                                    </label>
                                    <div className="text-xs text-slate-500">Options (tick the correct ones)</div>
                                    {part.options.map((o, i) => (
                                        <div key={o.id} className="flex items-center gap-2">
                                            <input
                                                type="checkbox"
                                                checked={part.correct.includes(o.id)}
                                                onChange={() => updatePart({ correct: part.correct.includes(o.id) ? part.correct.filter(id => id !== o.id) : [...part.correct, o.id] })}
                                                title="Correct answer"
                                            />
                                            <span className="text-slate-400 w-4">{String.fromCharCode(65 + i)}</span>
                                            <input
                                                value={o.text}
                                                onChange={(e) => updatePart({ options: part.options.map(x => (x.id === o.id ? { ...x, text: e.target.value } : x)) }, 'opt:' + o.id)}
                                                className={inputClass}
                                            />
                                            <button
                                                onClick={() => updatePart({ options: part.options.filter(x => x.id !== o.id), correct: part.correct.filter(id => id !== o.id) })}
                                                disabled={part.options.length <= 2}
                                                className="text-slate-400 hover:text-red-600 disabled:opacity-30"
                                                title="Remove option"
                                            >
                                                ✕
                                            </button>
                                        </div>
                                    ))}
                                    {part.options.length < 8 && (
                                        <button onClick={() => updatePart({ options: [...part.options, { id: newId('opt'), text: '' }] })} className={smallButton}>+ Option</button>
                                    )}
                                    <label className="block">
                                        <span className="text-xs text-slate-500">Explanation (shown when the answer is revealed)</span>
                                        <textarea rows={3} value={part.explanation} onChange={(e) => updatePart({ explanation: e.target.value }, 'ex:' + part.id)} className={inputClass} />
                                    </label>
                                </div>
                            )}

                            {part.image && (
                                <div className="space-y-1 pt-2 border-t border-slate-200 dark:border-slate-700">
                                    <div className="text-xs text-slate-500 mb-1">
                                        Opens on frame {part.image.frame + 1}{part.image.view ? ', zoomed' : ''}. Marks on this frame:
                                    </div>
                                    {marksHere.length === 0 && <div className="text-xs text-slate-400">None. Pick Arrow, Circle or Label above the image.</div>}
                                    {marksHere.map(m => {
                                        const layer = teaching.layers.find(l => l.id === m.layerId);
                                        const hidden = !part.image.layers.includes(m.layerId);
                                        return (
                                            <div
                                                key={m.id}
                                                onClick={() => setSelectedMarkId(m.id)}
                                                className={`flex items-center gap-2 px-2 py-1 rounded cursor-pointer ${m.id === selectedMarkId ? 'bg-teal-50 dark:bg-slate-700' : 'hover:bg-slate-50 dark:hover:bg-slate-700/50'}`}
                                            >
                                                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: layer?.color }} />
                                                {m.kind === 'text' && m.id === selectedMarkId ? (
                                                    <input
                                                        id={'mark-text-' + m.id}
                                                        value={m.text}
                                                        onChange={(e) => updateMark(m.id, { text: e.target.value }, 'mark:' + m.id)}
                                                        className={inputClass + ' !py-0.5'}
                                                    />
                                                ) : (
                                                    <span className={`flex-1 truncate ${hidden ? 'text-slate-400' : ''}`} title={hidden ? 'Its layer is not shown in this part' : undefined}>
                                                        {m.kind === 'text' ? `“${m.text}”` : m.kind === 'arrow' ? 'Arrow' : 'Circle'}
                                                        <span className="text-xs text-slate-400"> · {layer?.name}{hidden ? ' (hidden here)' : ''}</span>
                                                    </span>
                                                )}
                                                <button onClick={(e) => { e.stopPropagation(); deleteMark(m.id); }} className="text-slate-400 hover:text-red-600" title="Delete">✕</button>
                                            </div>
                                        );
                                    })}
                                    {selectedMark && (
                                        <label className="flex items-center gap-2 text-xs text-slate-500 pt-1">
                                            Selected mark&apos;s layer
                                            <select
                                                value={selectedMark.layerId}
                                                onChange={(e) => updateMark(selectedMark.id, { layerId: e.target.value })}
                                                className={inputClass + ' !w-auto !py-0.5'}
                                            >
                                                {teaching.layers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                                            </select>
                                        </label>
                                    )}
                                </div>
                            )}
                            <div className="text-xs text-slate-400 pt-2 border-t border-slate-200 dark:border-slate-700">
                                Ctrl+Z undo · Delete removes the selected mark · Esc back to scrolling
                            </div>
                        </aside>
                    )}
                </div>
            )}

            {previewAt !== null && teaching?.parts[previewAt] && (
                <PhonePreview
                    teaching={teaching}
                    index={previewAt}
                    onIndex={setPreviewAt}
                    seriesById={seriesById}
                    frameUrl={bundle.frameUrl}
                    onClose={() => setPreviewAt(null)}
                />
            )}
        </div>
    );
};

/** Steps through the parts in a phone-sized frame, the way a student would see them. */
const PhonePreview = ({ teaching, index, onIndex, seriesById, frameUrl, onClose }) => {
    const part = teaching.parts[index];
    const [revealed, setRevealed] = useState(false);
    const go = useCallback((i) => {
        if (i < 0 || i >= teaching.parts.length) return;
        setRevealed(false);
        onIndex(i);
    }, [teaching.parts.length, onIndex]);

    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'Escape') onClose();
            if (e.key === 'PageDown') go(index + 1);
            if (e.key === 'PageUp') go(index - 1);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [index, go, onClose]);

    return (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center" onClick={onClose}>
            <div onClick={(e) => e.stopPropagation()} className="flex flex-col items-center gap-3">
                <div
                    className="rounded-[2.5rem] border-[10px] border-slate-800 bg-slate-950 overflow-hidden shadow-2xl"
                    style={{ width: 'min(390px, 44vh)', height: 'min(800px, 86vh)' }}
                >
                    <PartPlayer
                        key={part.id}
                        part={part}
                        teaching={teaching}
                        series={part.image ? seriesById.get(part.image.seriesId) ?? null : null}
                        frameUrl={frameUrl}
                        revealed={revealed}
                    />
                </div>
                <div className="flex items-center gap-2 text-white text-sm">
                    <button onClick={() => go(index - 1)} disabled={index === 0} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30">← Back</button>
                    <span className="px-2 tabular-nums">{index + 1} / {teaching.parts.length}</span>
                    {part.type === 'quiz' && (
                        <button onClick={() => setRevealed(r => !r)} className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700">
                            {revealed ? 'Hide answer' : 'Reveal answer'}
                        </button>
                    )}
                    <button onClick={() => go(index + 1)} disabled={index >= teaching.parts.length - 1} className="px-3 py-1.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30">Next →</button>
                    <button onClick={onClose} className="ml-4 px-3 py-1.5 rounded bg-white/10 hover:bg-white/20">Close</button>
                </div>
            </div>
        </div>
    );
};

export default TeachPage;
