// Stack viewer for exported case bundles: every frame of a series is preloaded, then shown
// on a canvas. Used by the teaching editor's preview and meant to be shared with the
// teaching player, so the presenter sees exactly what students see.
//
// Coordinates: `viewBox` {x, y, w, h} is the part of the image (in image pixels) to fit in
// view. The SVG overlay uses the same viewBox, so anything passed as children is drawn in
// image pixel coordinates and stays aligned through zoom and pan.
//
// Controls:  wheel / one-finger or left drag up-down = scroll the stack
//            ctrl+wheel / pinch = zoom at the pointer;  right drag / two fingers = pan
//            double-click = reset the view;  arrow keys = previous / next frame
//            with `drawing` on, a left-button drag goes to onImagePointer instead of scrolling
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const ANIMATION_MS = 400;
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

const fullView = (width, height) => ({ x: 0, y: 0, w: width, h: height });

const StackViewer = ({
    frames,                 // array of image URLs, in stack order
    width,                  // image width in pixels (from case.json)
    height,                 // image height in pixels
    frame: frameProp,       // optional controlled frame index
    onFrameChange,
    viewBox: viewBoxProp,   // optional box to animate to (e.g. a zoom preset); null = whole image
    onViewChange,           // called with the current view after user zoom/pan
    interactive = true,     // false: show only (e.g. a student following the presenter)
    drawing = false,        // true: left drags are reported to onImagePointer (annotation tools)
    onImagePointer,         // (phase: 'down' | 'move' | 'up', point {x, y} in image pixels) => void
    children,               // SVG content in image coordinates
    className = '',
}) => {
    const containerRef = useRef(null);
    const canvasRef = useRef(null);
    const imagesRef = useRef([]);
    const [loaded, setLoaded] = useState(0);
    const [size, setSize] = useState({ w: 0, h: 0 });

    const [internalFrame, setInternalFrame] = useState(0);
    const frame = Math.min(Math.max(frameProp ?? internalFrame, 0), Math.max(frames.length - 1, 0));
    const [view, setView] = useState(() => viewBoxProp ?? fullView(width, height));

    const setFrame = useCallback((next) => {
        const clamped = Math.min(Math.max(next, 0), frames.length - 1);
        if (frameProp === undefined) setInternalFrame(clamped);
        if (onFrameChange) onFrameChange(clamped);
    }, [frames.length, frameProp, onFrameChange]);

    // ── Preload every frame ──────────────────────────────────────────────────────────
    useEffect(() => {
        let cancelled = false;
        setLoaded(0);
        imagesRef.current = frames.map((src) => {
            const img = new Image();
            img.decoding = 'async';
            img.onload = img.onerror = () => { if (!cancelled) setLoaded(n => n + 1); };
            img.src = src;
            return img;
        });
        return () => { cancelled = true; };
    }, [frames]);

    // ── Track the container size (canvas is drawn at device resolution) ───────────────
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;
        const ro = new ResizeObserver(([entry]) => {
            const { width: w, height: h } = entry.contentRect;
            setSize({ w, h });
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    // Fit maths shared by drawing and pointer handling (same as SVG preserveAspectRatio meet)
    const fit = (v, sz) => {
        const scale = Math.min(sz.w / v.w, sz.h / v.h) || 1;
        return { scale, offX: (sz.w - v.w * scale) / 2, offY: (sz.h - v.h * scale) / 2 };
    };
    const layout = useMemo(() => fit(view, size), [size, view]);
    const sizeRef = useRef(size);
    useEffect(() => { sizeRef.current = size; }, [size]);

    // ── Draw ─────────────────────────────────────────────────────────────────────────
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !size.w || !size.h) return;
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.round(size.w * dpr);
        canvas.height = Math.round(size.h * dpr);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, size.w, size.h);

        const img = imagesRef.current[frame];
        if (!img || !img.complete || !img.naturalWidth) return;
        const { scale, offX, offY } = layout;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, offX - view.x * scale, offY - view.y * scale, width * scale, height * scale);
    }, [frame, loaded, size, view, layout, width, height]);

    // ── Animate to a requested view box (zoom presets) ─────────────────────────────────
    const viewRef = useRef(view);
    useEffect(() => { viewRef.current = view; }, [view]);
    useEffect(() => {
        const target = viewBoxProp ?? fullView(width, height);
        const start = viewRef.current;
        const t0 = performance.now();
        let raf;
        const step = (now) => {
            const t = easeInOut(Math.min(1, (now - t0) / ANIMATION_MS));
            setView({
                x: start.x + (target.x - start.x) * t,
                y: start.y + (target.y - start.y) * t,
                w: start.w + (target.w - start.w) * t,
                h: start.h + (target.h - start.h) * t,
            });
            if (t < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        return () => cancelAnimationFrame(raf);
        // Only react to a new requested box, not to every user pan
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [viewBoxProp?.x, viewBoxProp?.y, viewBoxProp?.w, viewBoxProp?.h, width, height]);

    // Keep the view sensible: not smaller than 2% of the image, not larger than 1.5x it,
    // and its centre inside the image
    const clampView = useCallback((v) => {
        const maxW = width * 1.5, maxH = height * 1.5;
        const minW = width * 0.02;
        let k = 1;
        if (v.w > maxW) k = maxW / v.w;
        if (v.w * k < minW) k = minW / v.w;
        const w = v.w * k, h = v.h * k;
        const cx = Math.min(Math.max(v.x + v.w / 2, 0), width);
        const cy = Math.min(Math.max(v.y + v.h / 2, 0), height);
        return { x: cx - w / 2, y: cy - h / 2, w: Math.min(w, maxW), h: Math.min(h, maxH) };
    }, [width, height]);

    const applyView = useCallback((next) => {
        const v = clampView(next);
        // Updated now, not after the re-render: a pinch pans and zooms in the same event
        viewRef.current = v;
        setView(v);
        if (onViewChange) onViewChange(v);
    }, [clampView, onViewChange]);

    // Zoom by `factor` (<1 = in) keeping the image point under (sx, sy) in place
    // Pointer maths reads the latest view from the ref, not the last render: several wheel
    // or pinch events can arrive before React re-renders
    const zoomAt = useCallback((sx, sy, factor) => {
        const v = viewRef.current;
        const { scale, offX, offY } = fit(v, sizeRef.current);
        const ix = v.x + (sx - offX) / scale;
        const iy = v.y + (sy - offY) / scale;
        applyView({
            x: ix - (sx - offX) * factor / scale,
            y: iy - (sy - offY) * factor / scale,
            w: v.w * factor,
            h: v.h * factor,
        });
    }, [applyView]);

    const panBy = useCallback((dx, dy) => {
        const v = viewRef.current;
        const { scale } = fit(v, sizeRef.current);
        applyView({ ...v, x: v.x - dx / scale, y: v.y - dy / scale });
    }, [applyView]);

    // ── Wheel: scroll the stack, or zoom with ctrl (trackpad pinch also sets ctrlKey) ────
    const wheelAccum = useRef(0);
    useEffect(() => {
        const el = containerRef.current;
        if (!el || !interactive) return;
        const onWheel = (e) => {
            e.preventDefault();
            const rect = el.getBoundingClientRect();
            if (e.ctrlKey) {
                zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(e.deltaY * 0.01));
                return;
            }
            wheelAccum.current += e.deltaY;
            const steps = Math.trunc(wheelAccum.current / 40);
            if (steps !== 0) {
                wheelAccum.current -= steps * 40;
                setFrame(frame + steps);
            }
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [interactive, zoomAt, setFrame, frame]);

    // ── Pointers: one = scroll (or pan with right button / shift), two = pinch and pan ────
    const pointers = useRef(new Map());
    const gesture = useRef(null);

    const toImage = (e) => {
        const rect = containerRef.current.getBoundingClientRect();
        const v = viewRef.current;
        const { scale, offX, offY } = fit(v, sizeRef.current);
        return { x: v.x + (e.clientX - rect.left - offX) / scale, y: v.y + (e.clientY - rect.top - offY) / scale };
    };

    const onPointerDown = (e) => {
        if (!interactive) return;
        containerRef.current.focus({ preventScroll: true });
        containerRef.current.setPointerCapture(e.pointerId);
        if (drawing && onImagePointer && e.button === 0 && !e.shiftKey && pointers.current.size === 0) {
            gesture.current = { mode: 'draw', pointerId: e.pointerId };
            onImagePointer('down', toImage(e));
            return;
        }
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const panMode = e.button === 2 || e.button === 1 || e.shiftKey;
        gesture.current = pointers.current.size >= 2
            ? { mode: 'pinch' }
            : { mode: panMode ? 'pan' : 'scroll', startY: e.clientY, startFrame: frame };
    };

    const onPointerMove = (e) => {
        if (gesture.current?.mode === 'draw' && gesture.current.pointerId === e.pointerId) {
            onImagePointer('move', toImage(e));
            return;
        }
        if (!interactive || !pointers.current.has(e.pointerId)) return;
        const prev = pointers.current.get(e.pointerId);
        const cur = { x: e.clientX, y: e.clientY };

        if (pointers.current.size >= 2) {
            const [aId, bId] = [...pointers.current.keys()];
            const a = aId === e.pointerId ? prev : pointers.current.get(aId);
            const b = bId === e.pointerId ? prev : pointers.current.get(bId);
            const a2 = aId === e.pointerId ? cur : a;
            const b2 = bId === e.pointerId ? cur : b;
            const d1 = Math.hypot(a.x - b.x, a.y - b.y);
            const d2 = Math.hypot(a2.x - b2.x, a2.y - b2.y);
            const rect = containerRef.current.getBoundingClientRect();
            const mid = { x: (a2.x + b2.x) / 2 - rect.left, y: (a2.y + b2.y) / 2 - rect.top };
            panBy(((a2.x + b2.x) - (a.x + b.x)) / 2, ((a2.y + b2.y) - (a.y + b.y)) / 2);
            if (d1 > 0 && d2 > 0) zoomAt(mid.x, mid.y, d1 / d2);
        } else if (gesture.current?.mode === 'pan') {
            panBy(cur.x - prev.x, cur.y - prev.y);
        } else if (gesture.current?.mode === 'scroll') {
            // Dragging the full height of the viewer moves through the whole stack once
            const pxPerFrame = Math.max(4, size.h / Math.max(frames.length, 1));
            setFrame(gesture.current.startFrame + Math.round((cur.y - gesture.current.startY) / pxPerFrame));
        }
        pointers.current.set(e.pointerId, cur);
    };

    const onPointerUp = (e) => {
        if (gesture.current?.mode === 'draw' && gesture.current.pointerId === e.pointerId) {
            gesture.current = null;
            onImagePointer('up', toImage(e));
            return;
        }
        pointers.current.delete(e.pointerId);
        if (pointers.current.size === 0) gesture.current = null;
        else if (pointers.current.size === 1) {
            const [p] = pointers.current.values();
            gesture.current = { mode: 'scroll', startY: p.y, startFrame: frame };
        }
    };

    const onKeyDown = (e) => {
        if (!interactive) return;
        if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); setFrame(frame - 1); }
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); setFrame(frame + 1); }
    };

    const loading = loaded < frames.length;

    return (
        <div
            ref={containerRef}
            className={`relative w-full h-full bg-black overflow-hidden select-none outline-none ${className}`}
            style={{ touchAction: 'none', cursor: drawing ? 'crosshair' : undefined }}
            tabIndex={0}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={() => interactive && !drawing && applyView(fullView(width, height))}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={onKeyDown}
        >
            <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
            <svg
                className="absolute inset-0 w-full h-full pointer-events-none"
                viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
                preserveAspectRatio="xMidYMid meet"
            >
                {children}
            </svg>
            <div className="absolute top-2 right-2 bg-black/60 text-white text-xs font-mono px-2 py-0.5 rounded pointer-events-none">
                {frame + 1} / {frames.length}
            </div>
            {loading && (
                <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/10 pointer-events-none">
                    <div className="h-full bg-indigo-500 transition-all" style={{ width: `${(loaded / Math.max(frames.length, 1)) * 100}%` }} />
                </div>
            )}
        </div>
    );
};

export default StackViewer;
