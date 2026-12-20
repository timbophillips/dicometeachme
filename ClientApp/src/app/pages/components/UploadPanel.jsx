// Start a case from files instead of a PACS: DICOM files (or a folder or zip of them, e.g. from
// a CD) or standard images (JPEG, PNG, ...). The server stores them like retrieved series, and
// they are listed under the "Uploaded files" source.
import { useRef, useState } from 'react';

export const UPLOADS_SOURCE = 'uploads';

const IMAGE_MODALITIES = [
    ['OT', 'Other'], ['XR', 'X-ray'], ['CT', 'CT'], ['MR', 'MRI'], ['US', 'Ultrasound'], ['NM', 'Nuclear medicine'],
    ['PT', 'PET'], ['MG', 'Mammography'], ['XA', 'Angiography'], ['RF', 'Fluoroscopy'], ['DX', 'Digital radiography'],
    ['ES', 'Endoscopy'], ['XC', 'Photograph'],
];
const MAX_BYTES = 4 * 1024 * 1024 * 1024;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp|tiff?)$/i;

const inputClass = 'w-full rounded-md border-slate-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 dark:bg-slate-900 dark:border-slate-600 dark:text-white sm:text-sm py-2 px-3 border';

const UploadPanel = ({ onUploaded, onList, loading }) => {
    const [files, setFiles] = useState([]);
    const [title, setTitle] = useState('');
    const [modality, setModality] = useState('OT');
    const [progress, setProgress] = useState(null);
    const [result, setResult] = useState(null);
    const [error, setError] = useState(null);
    const [dragging, setDragging] = useState(false);
    const filesInput = useRef(null);
    const folderInput = useRef(null);

    const totalBytes = files.reduce((n, f) => n + f.size, 0);
    const imageCount = files.filter(f => IMAGE_EXT.test(f.name)).length;
    const uploading = progress !== null;

    const addFiles = (list) => {
        setResult(null);
        setError(null);
        setFiles(prev => [...prev, ...Array.from(list ?? [])]);
    };

    const upload = () => {
        if (!files.length) return;
        if (totalBytes > MAX_BYTES) { setError('That is more than 4 GB. Upload it in parts.'); return; }

        const form = new FormData();
        // Folder paths are kept in the names: the server uses them to order the files
        files.forEach(f => form.append('files', f, f.webkitRelativePath || f.name));
        if (title.trim()) form.append('title', title.trim());
        form.append('modality', modality);

        setProgress(0);
        setError(null);
        setResult(null);
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/uploads');
        xhr.upload.onprogress = (e) => { if (e.lengthComputable) setProgress(e.loaded / e.total); };
        xhr.onload = () => {
            setProgress(null);
            let data = null;
            try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
            if (xhr.status >= 200 && xhr.status < 300) {
                setResult(data);
                setFiles([]);
                onUploaded();
            } else {
                setError(data?.message || `Upload failed (${xhr.status}).`);
                if (data?.skipped) setResult({ skipped: data.skipped });
            }
        };
        xhr.onerror = () => { setProgress(null); setError('Upload failed: the server could not be reached.'); };
        xhr.send(form);
    };

    return (
        <div className="space-y-4">
            <div
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
                className={`rounded-md border-2 border-dashed p-4 text-center text-sm transition-colors ${dragging
                    ? 'border-indigo-500 bg-indigo-50 dark:bg-slate-700'
                    : 'border-slate-300 dark:border-slate-600 text-slate-500'}`}
            >
                <p className="mb-3">
                    Drop DICOM files, a zip of them, or images (JPEG, PNG, WebP) here.
                </p>
                <div className="flex justify-center gap-2">
                    <button type="button" onClick={() => filesInput.current?.click()} disabled={uploading}
                        className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200">
                        Choose files…
                    </button>
                    <button type="button" onClick={() => folderInput.current?.click()} disabled={uploading}
                        className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200">
                        Choose a folder…
                    </button>
                </div>
                <input ref={filesInput} type="file" multiple className="hidden"
                    onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
                <input ref={folderInput} type="file" multiple webkitdirectory="" className="hidden"
                    onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
            </div>

            {files.length > 0 && (
                <div className="text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2">
                    <span>{files.length} file{files.length === 1 ? '' : 's'} ({(totalBytes / (1024 * 1024)).toFixed(1)} MB)</span>
                    <button type="button" onClick={() => setFiles([])} disabled={uploading} className="text-xs text-slate-400 hover:text-red-600 underline">clear</button>
                </div>
            )}

            {imageCount > 0 && (
                <div className="space-y-3 rounded-md bg-slate-50 dark:bg-slate-900/50 p-3">
                    <p className="text-xs text-slate-500">
                        The {imageCount} image{imageCount === 1 ? '' : 's'} will become one series, in file name order.
                    </p>
                    <div>
                        <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Description</label>
                        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Chest X-ray"
                            className={inputClass} />
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Modality</label>
                        <select value={modality} onChange={(e) => setModality(e.target.value)} className={inputClass}>
                            {IMAGE_MODALITIES.map(([code, label]) => <option key={code} value={code}>{label} ({code})</option>)}
                        </select>
                    </div>
                </div>
            )}

            {error && <div className="bg-red-50 text-red-600 text-sm p-3 rounded-md border border-red-200">{error}</div>}

            {result && (
                <div className="text-sm rounded-md border border-emerald-200 bg-emerald-50 dark:bg-emerald-900/20 dark:border-emerald-800 p-3 space-y-1">
                    {result.studies > 0 && (
                        <p className="text-emerald-800 dark:text-emerald-300">
                            Added {result.studies} stud{result.studies === 1 ? 'y' : 'ies'} with {result.series} series
                            ({result.dicomFiles} DICOM file{result.dicomFiles === 1 ? '' : 's'}, {result.images} image{result.images === 1 ? '' : 's'}).
                            Pick one from the list to start a case.
                        </p>
                    )}
                    {result.skipped?.length > 0 && (
                        <details className="text-amber-700 dark:text-amber-400">
                            <summary className="cursor-pointer">{result.skipped.length} file{result.skipped.length === 1 ? '' : 's'} skipped</summary>
                            <ul className="mt-1 text-xs max-h-32 overflow-y-auto">
                                {result.skipped.map((s, i) => <li key={i}>{s}</li>)}
                            </ul>
                        </details>
                    )}
                </div>
            )}

            <div className="pt-2 space-y-2">
                <button
                    type="button"
                    onClick={upload}
                    disabled={!files.length || uploading}
                    className="w-full flex justify-center py-2 px-4 rounded-md shadow-sm text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 disabled:cursor-not-allowed"
                >
                    {uploading
                        ? (progress < 1 ? `Uploading… ${Math.round(progress * 100)}%` : 'Processing…')
                        : 'Upload'}
                </button>
                <button type="button" onClick={onList} disabled={loading || uploading}
                    className="w-full py-2 px-4 rounded-md text-sm border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700">
                    {loading ? 'Loading…' : 'Show my uploads'}
                </button>
                <p className="text-xs text-slate-400">
                    Uploads stay on this server and are deleted 24 hours after you last open them, like studies
                    retrieved from a PACS. Patient details are removed on upload to Radiopaedia or export, as usual.
                </p>
            </div>
        </div>
    );
};

export default UploadPanel;
