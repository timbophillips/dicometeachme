// What a student sees for one part of a teaching case. Used by the editor's phone preview and
// meant for the teaching player, so both show the same thing.
import { useMemo, useState } from 'react';
import StackViewer from './StackViewer';
import Annotations from './Annotations';
import { visibleAnnotations } from './model';

const optionLetter = (i) => String.fromCharCode(65 + i);

/**
 * part, teaching: what to show.  series: the part's series from case.json (or null).
 * frameUrl: path -> image URL.  revealed: for a quiz, show the answer.
 * chosen / onChoose: the student's quiz choice (optional; local state if omitted).
 */
const PartPlayer = ({ part, teaching, series, frameUrl, revealed = false, chosen: chosenProp, onChoose }) => {
    const [localChosen, setLocalChosen] = useState(null);
    const chosen = chosenProp !== undefined ? chosenProp : localChosen;
    const choose = (id) => { if (onChoose) onChoose(id); else setLocalChosen(id); };

    const image = part.image && series ? part.image : null;
    const [frame, setFrame] = useState(image?.frame ?? 0);
    const frames = useMemo(() => (series ? series.frames.map(frameUrl) : []), [series, frameUrl]);
    const marks = visibleAnnotations(teaching, image, frame);

    return (
        <div className="flex flex-col h-full bg-slate-950 text-slate-100">
            <div className="px-4 pt-4 pb-2">
                <div className="text-[11px] uppercase tracking-wider text-teal-400 font-semibold">{part.title}</div>
            </div>

            {image && (
                <div className="relative flex-1 min-h-[45%]">
                    <StackViewer
                        frames={frames}
                        width={series.width}
                        height={series.height}
                        frame={frame}
                        onFrameChange={setFrame}
                        viewBox={image.view}
                    >
                        <Annotations annotations={marks} layers={teaching.layers} width={series.width} height={series.height} />
                    </StackViewer>
                </div>
            )}

            <div className={`px-4 py-3 overflow-y-auto ${image ? 'max-h-[45%]' : 'flex-1'}`}>
                {part.text && <p className="text-sm leading-relaxed whitespace-pre-wrap text-slate-200 mb-3">{part.text}</p>}

                {part.type === 'quiz' && (
                    <div>
                        <p className="font-semibold mb-3 whitespace-pre-wrap">{part.question}</p>
                        <div className="space-y-2">
                            {(part.options ?? []).filter(o => o.text.trim()).map((o, i) => {
                                const isCorrect = part.correct?.includes(o.id);
                                const isChosen = chosen === o.id;
                                const tone = revealed
                                    ? isCorrect ? 'border-emerald-400 bg-emerald-500/20'
                                        : isChosen ? 'border-rose-400 bg-rose-500/20' : 'border-slate-700 opacity-60'
                                    : isChosen ? 'border-teal-400 bg-teal-500/20' : 'border-slate-700 hover:border-slate-500';
                                return (
                                    <button
                                        key={o.id}
                                        disabled={revealed}
                                        onClick={() => choose(o.id)}
                                        className={`w-full text-left flex gap-3 items-start px-3 py-2.5 rounded-lg border-2 transition-colors ${tone}`}
                                    >
                                        <span className="font-bold text-slate-400">{optionLetter(i)}</span>
                                        <span className="flex-1">{o.text}</span>
                                        {revealed && isCorrect && <span className="text-emerald-400 font-bold">✓</span>}
                                    </button>
                                );
                            })}
                        </div>
                        {revealed && part.explanation && (
                            <p className="mt-3 text-sm text-slate-300 whitespace-pre-wrap border-l-2 border-emerald-400 pl-3">
                                {part.explanation}
                            </p>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

export default PartPlayer;
