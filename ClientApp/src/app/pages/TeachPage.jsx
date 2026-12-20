// Teaching editor: open a case bundle (zip from "Export for teaching"), build the teaching
// sequence, save the zip back. Runs entirely in the browser: no PACS, no patient data, no
// server work, so it can be used offline on any laptop.
import { useEffect, useMemo, useRef, useState } from 'react';
import { listSeries, openBundle } from '../../teaching/bundle';
import StackViewer from '../../teaching/StackViewer';

const TeachPage = () => {
    const [bundle, setBundle] = useState(null);
    const [error, setError] = useState(null);
    const [activeSeriesId, setActiveSeriesId] = useState(null);
    const fileInput = useRef(null);

    // Free the frame URLs when a bundle is replaced or the page closes
    useEffect(() => () => bundle?.close(), [bundle]);

    const seriesList = useMemo(() => (bundle ? listSeries(bundle.caseData) : []), [bundle]);
    const activeSeries = seriesList.find(s => s.id === activeSeriesId) ?? seriesList[0] ?? null;
    const frameUrls = useMemo(
        () => (activeSeries && bundle ? activeSeries.frames.map(p => bundle.frameUrl(p)) : []),
        [activeSeries, bundle]
    );

    const handleOpen = async (file) => {
        if (!file) return;
        setError(null);
        try {
            const opened = await openBundle(file);
            setBundle(opened);
            setActiveSeriesId(null);
        } catch (e) {
            setError(e.message);
        }
    };

    return (
        <div className="min-h-screen bg-slate-100 dark:bg-slate-900 text-slate-800 dark:text-slate-100 flex flex-col">
            <header className="flex items-center gap-4 px-4 py-3 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                <h1 className="font-bold">Teaching editor</h1>
                {bundle && (
                    <span className="text-sm text-slate-500 truncate">
                        {bundle.caseData.case?.title || 'Untitled case'} <span className="opacity-60">({bundle.name})</span>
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
                    <button
                        onClick={() => fileInput.current?.click()}
                        className="px-3 py-1.5 text-sm rounded bg-indigo-600 text-white hover:bg-indigo-700"
                    >
                        Open case zip…
                    </button>
                </div>
            </header>

            {error && (
                <div className="m-4 p-3 rounded bg-red-50 text-red-700 border border-red-200 text-sm">{error}</div>
            )}

            {!bundle ? (
                <div
                    className="flex-1 m-4 border-2 border-dashed border-slate-300 dark:border-slate-600 rounded-lg flex items-center justify-center text-slate-500"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => { e.preventDefault(); handleOpen(e.dataTransfer.files?.[0]); }}
                >
                    Drop a case zip here, or use “Open case zip…”.
                </div>
            ) : (
                <div className="flex-1 flex min-h-0">
                    <aside className="w-64 shrink-0 border-r border-slate-200 dark:border-slate-700 overflow-y-auto bg-white dark:bg-slate-800">
                        <div className="px-3 py-2 text-xs font-bold uppercase text-slate-500">Series</div>
                        <ul>
                            {seriesList.map(s => (
                                <li key={s.id}>
                                    <button
                                        onClick={() => setActiveSeriesId(s.id)}
                                        className={`w-full text-left px-3 py-2 text-sm border-l-4 ${s.id === activeSeries?.id
                                            ? 'border-indigo-500 bg-indigo-50 dark:bg-slate-700'
                                            : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-700/50'}`}
                                    >
                                        <div className="font-medium truncate">{s.label || 'Series'}</div>
                                        <div className="text-xs text-slate-500">{s.modality} · {s.frames.length} frames</div>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </aside>
                    <main className="flex-1 min-w-0 p-4">
                        {activeSeries && (
                            <div className="w-full h-full min-h-[400px] rounded overflow-hidden">
                                <StackViewer
                                    key={activeSeries.id}
                                    frames={frameUrls}
                                    width={activeSeries.width}
                                    height={activeSeries.height}
                                />
                            </div>
                        )}
                    </main>
                </div>
            )}
        </div>
    );
};

export default TeachPage;
