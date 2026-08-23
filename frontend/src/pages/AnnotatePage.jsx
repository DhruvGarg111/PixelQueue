import { useParams } from "react-router-dom";
import { useAnnotationStore } from "../store/annotationStore";
import { useAnnotationTask } from "../hooks/useAnnotationTask";
import { useImageUpload } from "../hooks/useImageUpload";
import { AnnotationSidebar } from "../components/AnnotationSidebar";
import { CanvasStage } from "../components/CanvasStage";
import { ToolPalette } from "../components/ToolPalette";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";

export function AnnotatePage() {
    const { projectId = "" } = useParams();
    const annotations = useAnnotationStore((s) => s.annotations);

    const manualCount = annotations.filter((item) => item.source === "manual").length;
    const autoCount = annotations.filter((item) => item.source !== "manual").length;

    const {
        task, revision, status, saving,
        handleLoadNext, loadNext, onAutoLabel, setStatus,
    } = useAnnotationTask(projectId);

    const { uploading, onUpload } = useImageUpload(projectId, {
        onComplete: () => loadNext(),
        onStatusChange: setStatus,
    });

    return (
        <div className="flex flex-1 min-h-0 flex-col overflow-hidden bg-background-dark font-display text-slate-100">
            <div className="z-10 flex h-14 w-full flex-shrink-0 items-center justify-between gap-3 border-b border-primary/20 bg-background-dark/95 px-4">
                <div className="flex min-w-0 items-center gap-3">
                    <ToolPalette />
                    <div className="hidden h-6 w-px bg-primary/20 sm:block" aria-hidden="true" />
                    <div className="flex items-center gap-2 overflow-x-auto custom-scrollbar">
                        <Button variant="secondary" size="sm" onClick={handleLoadNext} className="h-8 text-xs font-mono font-bold bg-primary/10 text-primary hover:bg-primary/20 border border-primary/20">
                            <span className="material-symbols-outlined text-[14px] mr-2" aria-hidden="true">fast_forward</span> Next image
                        </Button>
                        <Button variant="outline" size="sm" onClick={onAutoLabel} disabled={!task} className="h-8 text-xs font-mono border-purple-500/30 text-purple-400 hover:bg-purple-500/10 font-bold">
                            <span className="material-symbols-outlined text-[14px] mr-2" aria-hidden="true">memory</span> Auto-label
                        </Button>
                        <label className="inline-flex items-center justify-center rounded text-xs font-bold transition-colors duration-150 border border-primary/20 bg-background-dark text-slate-100 hover:bg-primary/5 hover:text-primary h-8 px-3 cursor-pointer font-mono uppercase tracking-wider">
                            <span className="material-symbols-outlined text-[14px] mr-2" aria-hidden="true">upload</span>
                            {uploading ? "Uploading..." : "Upload images"}
                            <input type="file" accept="image/*" multiple onChange={onUpload} hidden disabled={uploading} />
                        </label>
                    </div>
                </div>

                <div className="flex shrink-0 items-center gap-3">
                    <div className="flex items-center gap-3 bg-primary/5 rounded border border-primary/20 px-3 py-1">
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-primary animate-pulse"></span>
                        <span className="text-xs text-primary font-mono font-bold">{status}</span>
                        {saving && <span className="text-xs text-[#F59E0B] font-mono ml-2 font-bold">Autosaving...</span>}
                    </div>
                    <div className="hidden md:flex items-center gap-4 mr-4 text-xs font-mono text-primary/70 font-bold">
                        <span className="flex gap-1.5 items-center">TOT: <strong className="text-slate-100">{annotations.length}</strong></span>
                        <span className="flex gap-1.5 items-center">MAN: <strong className="text-slate-100">{manualCount}</strong></span>
                        <span className="flex gap-1.5 items-center text-primary">
                            <span className="material-symbols-outlined text-[14px]" aria-hidden="true">memory</span> AUTO: <strong className="text-primary">{autoCount}</strong>
                        </span>
                        <Badge variant="outline" className="border-primary/30 text-primary">REV {revision}</Badge>
                    </div>
                </div>
            </div>

            <div className="flex flex-1 min-h-0 bg-background-dark/50 p-4">
                <div className="flex-1 relative flex overflow-hidden rounded bg-[#0A1112] shadow-none min-h-[400px]">
                    {!task?.image ? (
                        <div className="absolute inset-0 flex flex-col items-center justify-center m-8 border border-primary/20 rounded-lg bg-primary/5">
                            <span className="material-symbols-outlined text-[48px] text-primary/30 mb-4" aria-hidden="true">desktop_windows</span>
                            <h3 className="text-base font-bold text-slate-100 mb-1 font-mono uppercase tracking-widest">No image selected</h3>
                            <p className="text-slate-400 text-center max-w-sm text-sm">Upload images or load the next image to start annotating.</p>
                        </div>
                    ) : (
                        <div className="w-full h-full flex items-center justify-center overflow-hidden" style={{ cursor: "crosshair" }}>
                            <CanvasStage imageUrl={task.image.download_url || ""} imageWidth={task.image.width} imageHeight={task.image.height} />
                        </div>
                    )}
                </div>

                <div className="w-80 flex-shrink-0 flex flex-col z-20 ml-4 rounded border border-primary/20 bg-background-dark/80 overflow-hidden">
                    {task?.image ? (
                        <div className="h-full overflow-y-auto w-full custom-scrollbar">
                            <AnnotationSidebar />
                        </div>
                    ) : (
                        <div className="h-full flex items-center justify-center">
                            <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-primary/50 animate-pulse">Awaiting Data stream...</span>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
