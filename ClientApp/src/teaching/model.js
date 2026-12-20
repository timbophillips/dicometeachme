// teaching.json, schema 1
//
// {
//   schemaVersion: 1,
//   layers:      [{ id, name, color }],                       annotation groups, shown per part
//   annotations: [{ id, layerId, seriesId, frame, kind, ... }] drawn on one frame, in image pixels
//                 kind "arrow":   from {x,y}, to {x,y}         (head at `to`)
//                 kind "ellipse": x, y, w, h                   (bounding box)
//                 kind "text":    x, y, text
//   parts: [{ id, type, title, text, image?, ...type fields }] the teaching sequence, in order
//                 image: { seriesId, frame, view: {x,y,w,h} | null, layers: [layerId] }
//                 type "quiz": question, options [{id, text}], correct [optionId], explanation
// }
//
// The player shows one part at a time. A quiz is answered first and its correct options and
// explanation are revealed afterwards. Nothing in here refers to patients or DICOM UIDs: series
// are named by the bundle's anonymous IDs from case.json.
import { TEACHING_SCHEMA_VERSION, listSeries } from './bundle';

export const PART_TYPES = {
    history: { label: 'History', hint: 'Clinical presentation' },
    images: { label: 'Images', hint: 'A series to scroll through' },
    quiz: { label: 'Quiz', hint: 'A question, answered on phones' },
    answer: { label: 'Answer', hint: 'Images with findings marked' },
    text: { label: 'Text', hint: 'Discussion or teaching points' },
};

export const LAYER_COLORS = ['#facc15', '#22d3ee', '#f472b6', '#4ade80', '#fb923c', '#a78bfa'];

export const newId = (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

/** Fills in anything missing, so older or hand-written files still open. */
export function normaliseTeaching(raw) {
    const t = raw ?? {};
    return {
        ...t,
        schemaVersion: TEACHING_SCHEMA_VERSION,
        layers: Array.isArray(t.layers) ? t.layers : [],
        annotations: Array.isArray(t.annotations) ? t.annotations : [],
        parts: Array.isArray(t.parts) ? t.parts : [],
    };
}

const middleFrame = (series) => Math.floor(((series?.frames?.length ?? 1) - 1) / 2);

export const imageFor = (series) =>
    series ? { seriesId: series.id, frame: middleFrame(series), view: null, layers: [] } : null;

/** A new part of the given type, prefilled from the case where that helps. */
export function makePart(type, caseData, afterPart) {
    const series = listSeries(caseData);
    const c = caseData.case ?? {};
    // New image parts follow on from the series the previous part showed
    const nearSeries = series.find(s => s.id === afterPart?.image?.seriesId) ?? series[0];
    const base = { id: newId('part'), type, title: PART_TYPES[type].label, text: '' };

    switch (type) {
        case 'history': {
            const who = [c.age, c.sex].filter(Boolean).join(' ');
            return { ...base, text: [who, c.presentation].filter(Boolean).join('. ') };
        }
        case 'images':
            return { ...base, title: nearSeries?.label ?? 'Images', image: imageFor(nearSeries) };
        case 'quiz':
            return {
                ...base,
                title: 'Question',
                question: '',
                options: [
                    { id: newId('opt'), text: '' },
                    { id: newId('opt'), text: '' },
                ],
                correct: [],
                explanation: '',
                image: afterPart?.image ? { ...afterPart.image, layers: [] } : null,
            };
        case 'answer': {
            const findings = nearSeries?.study?.findings ?? '';
            return { ...base, text: findings, image: afterPart?.image ? { ...afterPart.image } : imageFor(nearSeries) };
        }
        case 'text':
        default:
            return { ...base, title: 'Discussion', text: type === 'text' ? (c.discussion ?? '') : '' };
    }
}

/** Annotations to draw for a part's image on a given frame. */
export function visibleAnnotations(teaching, image, frame) {
    if (!image) return [];
    const shown = new Set(image.layers ?? []);
    return teaching.annotations.filter(a =>
        a.seriesId === image.seriesId && a.frame === frame && shown.has(a.layerId));
}

/** Problems worth fixing before teaching; empty when the case is ready. */
export function checkTeaching(teaching, caseData) {
    const seriesIds = new Set(listSeries(caseData).map(s => s.id));
    const problems = [];
    if (teaching.parts.length === 0) problems.push('There are no parts yet.');
    teaching.parts.forEach((p, i) => {
        const where = `Part ${i + 1} (${p.title || PART_TYPES[p.type]?.label})`;
        if (p.image && !seriesIds.has(p.image.seriesId)) problems.push(`${where}: its series is not in this bundle.`);
        if (p.type === 'quiz') {
            if (!p.question?.trim()) problems.push(`${where}: the question is empty.`);
            if ((p.options ?? []).filter(o => o.text.trim()).length < 2) problems.push(`${where}: needs at least two options.`);
            if (!(p.correct ?? []).length) problems.push(`${where}: no correct option is ticked.`);
        }
    });
    return problems;
}
