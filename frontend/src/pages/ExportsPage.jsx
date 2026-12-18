import { useParams } from "react-router-dom";
import { useExportsList } from "../hooks/useExportsList";
import { ExportCard } from "../components/ExportCard";
import { EmptyState } from "../components/EmptyState";
import { PageHeader } from "../components/PageHeader";
import { Card } from "../components/ui/Card";
import { Skeleton } from "../components/ui/Skeleton";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { useAuthStore } from "../store/authStore";
import { canCreateExport, resolveProjectRole } from "../utils/projectRole";

const FORMATS = [
    {
        format: "coco",
        name: "COCO JSON",
        description: "Bounding boxes and polygon segmentations for computer vision workflows.",
        icon: "data_object",
        tone: "bg-primary-subtle text-primary",
    },
    {
        format: "yolo",
        name: "YOLO TXT",
        description: "Normalized labels and a dataset.yaml file ready for YOLO training.",
        icon: "description",
        tone: "bg-success-light text-success",
    },
];

function ExportSkeleton() {
    return (
        <div className="space-y-6 px-5 py-8 sm:px-6 lg:px-8">
            <Skeleton className="h-16 w-2/3" />
            <div className="grid gap-4 md:grid-cols-2">
                <Skeleton className="h-48" />
                <Skeleton className="h-48" />
            </div>
            <Skeleton className="h-56" />
        </div>
    );
}

export function ExportsPage() {
    const { projectId = "" } = useParams();
    const me = useAuthStore((state) => state.me);
    const role = resolveProjectRole(me, projectId);
    const canExport = canCreateExport(role);
    const { jobs, status, busy, loading, completedCount, failedCount, activeCount, load, trigger } =
        useExportsList(projectId);
    if (loading && jobs.length === 0) return <ExportSkeleton />;

    return (
        <div className="h-full overflow-y-auto">
            <div className="mx-auto w-full max-w-[1000px] space-y-7 px-5 py-8 sm:px-6 lg:px-8 lg:py-10">
                <div className="relative overflow-hidden rounded-2xl border border-line/80 bg-gradient-to-br from-primary-subtle/70 via-surface to-accent-subtle/40 p-6 shadow-xs backdrop-blur-md sm:p-8">
                    <PageHeader
                        eyebrow="Dataset Packaging"
                        title="Exports"
                        description="Package approved annotations from the current image revisions into a training dataset."
                        actions={
                            <Button
                                variant="outline"
                                onClick={load}
                                loading={busy}
                                size="sm"
                                className="rounded-full"
                            >
                                <span
                                    className="material-symbols-outlined text-[18px]"
                                    aria-hidden="true"
                                >
                                    refresh
                                </span>
                                Refresh
                            </Button>
                        }
                    />
                </div>
                {!canExport && (
                    <div
                        role="status"
                        className="rounded-xl border border-line bg-muted/80 px-4 py-3 text-sm text-secondary shadow-xs backdrop-blur-xs"
                    >
                        You have annotator access. You can view and download completed exports, but
                        creating new exports requires a reviewer or admin role.
                    </div>
                )}
                {status && (
                    <div
                        role="status"
                        className="rounded-xl border border-primary/20 bg-primary-subtle px-4 py-3 text-sm text-secondary shadow-xs backdrop-blur-xs"
                    >
                        {status}
                    </div>
                )}
                <div className="grid gap-4 md:grid-cols-2">
                    {FORMATS.map(({ format, name, description, icon, tone }) => (
                        <Card
                            key={format}
                            className="group flex flex-col justify-between rounded-2xl p-5 transition-all duration-200 hover:-translate-y-1 hover:border-primary/40 hover:shadow-lg"
                        >
                            <div>
                                <div className="flex items-center justify-between gap-3">
                                    <span
                                        className={`flex h-11 w-11 items-center justify-center rounded-xl ${tone}`}
                                    >
                                        <span
                                            className="material-symbols-outlined text-[23px]"
                                            aria-hidden="true"
                                        >
                                            {icon}
                                        </span>
                                    </span>
                                    <Badge
                                        variant="outline"
                                        className="rounded-full font-mono uppercase text-[10px]"
                                    >
                                        {format}
                                    </Badge>
                                </div>
                                <h2 className="mt-5 font-display text-lg font-semibold text-ink">
                                    {name}
                                </h2>
                                <p className="mt-2 max-w-md text-sm leading-6 text-secondary">
                                    {description}
                                </p>
                            </div>
                            <Button
                                disabled={busy || !canExport}
                                onClick={() => trigger(format)}
                                variant="outline"
                                className="mt-6 w-full justify-between"
                                title={
                                    !canExport
                                        ? "Export creation requires reviewer or admin role"
                                        : undefined
                                }
                            >
                                {canExport ? "Create Export" : "Reviewer Role Required"}
                                <span
                                    className="material-symbols-outlined text-[18px]"
                                    aria-hidden="true"
                                >
                                    archive
                                </span>
                            </Button>
                        </Card>
                    ))}
                </div>
                <p className="flex items-center gap-2 text-xs text-secondary">
                    <span
                        className="material-symbols-outlined text-[16px] text-primary"
                        aria-hidden="true"
                    >
                        verified
                    </span>
                    Only approved annotations from the current revision of each image are included.
                </p>
                <section>
                    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                        <div>
                            <h2 className="font-display text-xl font-semibold text-ink">
                                Export History
                            </h2>
                            <p className="mt-1 text-xs text-secondary">
                                Your most recent dataset packages
                            </p>
                        </div>
                        <div className="flex items-center gap-3 text-xs text-secondary">
                            <span className="inline-flex items-center gap-1.5">
                                <span
                                    className={`h-2 w-2 rounded-full ${activeCount ? "bg-warning" : "bg-quiet"}`}
                                />
                                {activeCount} active
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                                <span className="h-2 w-2 rounded-full bg-success" />
                                {completedCount} completed
                            </span>
                            <span className="inline-flex items-center gap-1.5">
                                <span className="h-2 w-2 rounded-full bg-danger" />
                                {failedCount} failed
                            </span>
                        </div>
                    </div>
                    {jobs.length === 0 ? (
                        <EmptyState
                            icon="archive"
                            title="No exports yet"
                            description="Create a COCO or YOLO export when your approved annotations are ready."
                        />
                    ) : (
                        <div className="space-y-3">
                            {jobs.map((job) => (
                                <ExportCard key={job.id} job={job} />
                            ))}
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}
