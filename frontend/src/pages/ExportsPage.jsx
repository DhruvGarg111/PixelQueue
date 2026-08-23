import { useParams } from "react-router-dom";
import { useExportsList } from "../hooks/useExportsList";
import { ExportCard } from "../components/ExportCard";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { cn } from "../lib/utils";

const FORMATS = [
    {
        format: "coco",
        name: "COCO JSON",
        description: "Bounding boxes and polygon segmentations in COCO format, with a categories file.",
        icon: "view_in_ar",
    },
    {
        format: "yolo",
        name: "YOLO TXT",
        description: "Per-image label files with normalized coordinates and a dataset.yaml class list.",
        icon: "polyline",
    },
];

export function ExportsPage() {
    const { projectId = "" } = useParams();
    const { jobs, status, busy, completedCount, failedCount, activeCount, load, trigger } = useExportsList(projectId);

    return (
        <div className="flex flex-col gap-6 p-6 overflow-y-auto custom-scrollbar">
            <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight text-slate-100 font-display mb-2">Exports</h1>
                    <p className="text-sm text-slate-400">
                        Package the approved annotations of each image&apos;s current revision into a dataset.
                    </p>
                </div>
                <div className="flex items-center gap-4">
                    {status && (
                        <Badge variant="secondary" className="px-3 py-1 font-mono uppercase tracking-wider">
                            {status}
                        </Badge>
                    )}
                    <Button variant="outline" onClick={load} disabled={busy} size="sm" className="gap-2">
                        <span className={`material-symbols-outlined text-[16px] ${busy ? "animate-spin" : ""}`} aria-hidden="true">sync</span>
                        Refresh
                    </Button>
                </div>
            </header>

            {/* Format choices */}
            <div className="grid gap-4 md:grid-cols-2">
                {FORMATS.map(({ format, name, description, icon }) => (
                    <div key={format} className="flex flex-col gap-3 rounded-lg border border-primary/20 bg-background-dark/80 p-5">
                        <div className="flex items-center gap-3">
                            <span className="material-symbols-outlined text-primary text-[24px]" aria-hidden="true">{icon}</span>
                            <h2 className="font-display text-lg font-bold text-slate-100">{name}</h2>
                        </div>
                        <p className="text-sm leading-6 text-slate-400">{description}</p>
                        <Button
                            disabled={busy}
                            onClick={() => trigger(format)}
                            variant="outline"
                            className="w-full justify-start gap-3 text-primary border-primary/30 hover:bg-primary/10"
                        >
                            {busy ? "Creating export..." : "Create export"}
                        </Button>
                    </div>
                ))}
            </div>

            <p className="text-xs text-slate-500">
                Exports include only approved annotations from the current revision of each image.
            </p>

            {/* Export history */}
            <div>
                <div className="mb-3 flex flex-wrap items-center gap-4">
                    <h2 className="font-display text-lg font-bold text-slate-100">Export history</h2>
                    <div className="flex gap-4 text-sm text-slate-400">
                        <span><strong className={cn("font-bold", activeCount > 0 ? "text-amber-400" : "text-slate-200")}>{activeCount}</strong> active</span>
                        <span><strong className="font-bold text-[#10B981]">{completedCount}</strong> completed</span>
                        <span><strong className="font-bold text-red-400">{failedCount}</strong> failed</span>
                    </div>
                </div>

                {jobs.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-primary/20 bg-primary/5 p-12 text-center">
                        <span className="material-symbols-outlined text-[32px] text-primary/40 mb-3" aria-hidden="true">download</span>
                        <p className="text-sm text-slate-400">No exports yet. Create a COCO or YOLO export to get started.</p>
                    </div>
                ) : (
                    <div className="flex flex-col gap-3">
                        {jobs.map((job) => (
                            <ExportCard key={job.id} job={job} />
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
