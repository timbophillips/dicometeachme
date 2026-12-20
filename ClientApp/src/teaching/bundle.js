// Case bundles: a zip holding frames, case.json (images and case text, written by the export)
// and teaching.json (reveal steps, quizzes, annotations, written by the teaching editor).
// Everything here runs in the browser, so bundles can be opened and edited offline.
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';

export const CASE_SCHEMA_VERSION = 1;
export const TEACHING_SCHEMA_VERSION = 1;

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', png: 'image/png' };

export const emptyTeaching = () => ({ schemaVersion: TEACHING_SCHEMA_VERSION, parts: [] });

/**
 * Opens a bundle from a File/Blob. Returns { name, caseData, teaching, files, frameUrl, close }.
 * Frame URLs are object URLs; call close() when done to free them.
 */
export async function openBundle(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let files;
    try {
        files = unzipSync(bytes);
    } catch {
        throw new Error('This file is not a zip.');
    }

    // Accept bundles zipped with or without a top-level folder
    const caseKey = Object.keys(files).find(k => k === 'case.json' || k.endsWith('/case.json'));
    if (!caseKey) throw new Error('No case.json in this zip, so it is not a case bundle.');
    const root = caseKey.slice(0, caseKey.length - 'case.json'.length);

    const readJson = (name) => {
        const entry = files[root + name];
        return entry ? JSON.parse(strFromU8(entry)) : null;
    };

    const caseData = readJson('case.json');
    if (!caseData || typeof caseData.schemaVersion !== 'number') throw new Error('case.json is not valid.');
    if (caseData.schemaVersion > CASE_SCHEMA_VERSION) {
        throw new Error(`This bundle uses case format ${caseData.schemaVersion}; this version of the editor reads up to ${CASE_SCHEMA_VERSION}.`);
    }

    const teaching = readJson('teaching.json') ?? emptyTeaching();
    if (teaching.schemaVersion > TEACHING_SCHEMA_VERSION) {
        throw new Error(`This bundle's teaching file uses format ${teaching.schemaVersion}; this editor reads up to ${TEACHING_SCHEMA_VERSION}.`);
    }

    const urls = new Map();
    const frameUrl = (path) => {
        if (urls.has(path)) return urls.get(path);
        const entry = files[root + path];
        if (!entry) return null;
        const ext = path.split('.').pop().toLowerCase();
        const url = URL.createObjectURL(new Blob([entry], { type: MIME[ext] ?? 'application/octet-stream' }));
        urls.set(path, url);
        return url;
    };

    return {
        name: file.name ?? 'case.zip',
        root,
        caseData,
        teaching,
        files,
        frameUrl,
        close: () => { urls.forEach(u => URL.revokeObjectURL(u)); urls.clear(); },
    };
}

/** All series in a bundle, in study then series order, with their study attached. */
export function listSeries(caseData) {
    return [...(caseData.studies ?? [])]
        .sort((a, b) => a.order - b.order)
        .flatMap(study => [...(study.series ?? [])]
            .sort((a, b) => a.order - b.order)
            .map(series => ({ ...series, study })));
}

/**
 * Builds the bundle zip again with a new teaching.json. Frames and case.json are written back
 * unchanged. Images are stored, not re-compressed: they are already compressed.
 */
export function saveBundle(bundle, teaching) {
    const out = {};
    for (const [key, value] of Object.entries(bundle.files)) {
        if (key.endsWith('/')) continue;
        const rel = key.startsWith(bundle.root) ? key.slice(bundle.root.length) : key;
        if (rel === 'teaching.json') continue;
        out[rel] = [value, { level: 0 }];
    }
    out['teaching.json'] = [strToU8(JSON.stringify({ ...teaching, schemaVersion: TEACHING_SCHEMA_VERSION }, null, 2)), { level: 6 }];
    return new Blob([zipSync(out)], { type: 'application/zip' });
}
