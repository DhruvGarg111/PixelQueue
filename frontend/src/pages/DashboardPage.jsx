import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useAuthStore } from "../store/authStore";
import { useProjectDashboard } from "../hooks/useProjectDashboard";
import { resolveProjectRole } from "../utils/projectRole";
import { PageHeader } from "../components/PageHeader";
import { EmptyState } from "../components/EmptyState";
import { Card } from "../components/ui/Card";
import { Skeleton } from "../components/ui/Skeleton";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { Dialog } from "../components/ui/Dialog";
import { StatCard } from "../components/StatCard";
import { ProgressRing } from "../components/ProgressRing";
import { ActivityFeed } from "../components/ActivityFeed";
import { ImageGrid } from "../components/ImageGrid";
import { ProjectTeamPanel } from "../components/ProjectTeamPanel";

function DashboardSkeleton() {
    return (
        <div className="mx-auto w-full max-w-[1200px] space-y-6 px-5 py-8 sm:px-6 lg:px-8 lg:py-12">
            <div className="space-y-3">
                <Skeleton className="h-9 w-72" />
                <Skeleton className="h-4 w-96 max-w-full" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {[1, 2, 3, 4].map((item) => (
                    <Skeleton key={item} className="h-28" />
                ))}
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
                <Skeleton className="h-72" />
                <Skeleton className="h-72" />
            </div>
            <Skeleton className="h-56" />
        </div>
    );
}

export function DashboardPage() {
    const { projectId = "" } = useParams();
    const me = useAuthStore((state) => state.me);
    const { project, stats, images, activities, nextAction, loading, status, refresh } =
        useProjectDashboard(projectId);
    const [teamOpen, setTeamOpen] = useState(false);
    const role = resolveProjectRole(me, projectId);

    if (loading && !project) return <DashboardSkeleton />;
    if (!loading && !project && status)
        return (
            <div className="p-6 lg:p-8">
                <EmptyState
                    icon="dashboard"
                    title="Dashboard unavailable"
                    description={status}
                    action={
                        <Button onClick={refresh} variant="outline">
                            <span
                                className="material-symbols-outlined text-[18px]"
                                aria-hidden="true"
                            >
                                refresh
                            </span>
                            Try again
                        </Button>
                    }
                />
            </div>
        );

    const projectName = project?.name || "Project dashboard";
    return (
        <div className="h-full overflow-y-auto">
            <div className="mx-auto w-full max-w-[1200px] space-y-6 px-5 py-8 sm:px-6 lg:px-8 lg:py-10">
                <div className="relative overflow-hidden rounded-2xl border border-line/80 bg-gradient-to-br from-primary-subtle/70 via-surface to-accent-subtle/40 p-6 shadow-xs backdrop-blur-md sm:p-8">
                    <PageHeader
                        eyebrow="Project Operations"
                        title={projectName}
                        description={
                            project?.description ||
                            "Monitor annotation progress, review throughput, and dataset exports."
                        }
                        actions={
                            <>
                                <Badge
                                    variant="outline"
                                    className="rounded-full bg-surface/90 px-3 py-1 font-mono capitalize backdrop-blur-xs"
                                >
                                    {role || "member"}
                                </Badge>
                                <Button
                                    variant="outline"
                                    onClick={() => setTeamOpen(true)}
                                    className="rounded-full"
                                >
                                    <span
                                        className="material-symbols-outlined text-[18px]"
                                        aria-hidden="true"
                                    >
                                        group
                                    </span>
                                    Team
                                </Button>
                                <Button
                                    onClick={refresh}
                                    variant="ghost"
                                    size="icon"
                                    className="rounded-full"
                                    aria-label="Refresh dashboard"
                                >
                                    <span
                                        className="material-symbols-outlined text-[19px]"
                                        aria-hidden="true"
                                    >
                                        refresh
                                    </span>
                                </Button>
                            </>
                        }
                    />
                </div>
                {status && (
                    <div
                        role="status"
                        className="rounded-xl border border-warning/20 bg-warning-light px-4 py-3 text-sm text-warning shadow-xs backdrop-blur-xs"
                    >
                        {status}
                    </div>
                )}
                {nextAction && (
                    <Card className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border-primary/25 bg-gradient-to-r from-primary-subtle/90 via-surface to-accent-subtle/40 p-5 shadow-xs transition-all hover:border-primary/45 hover:shadow-md">
                        <div>
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-primary">
                                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                                Recommended next action
                            </span>
                            <p className="mt-1 text-base font-semibold text-ink">
                                {nextAction.reason}
                            </p>
                        </div>
                        <Button
                            asChild
                            className="group rounded-full shadow-xs shadow-primary/20 active:scale-[0.98]"
                        >
                            <Link to={nextAction.href} className="inline-flex items-center gap-1.5">
                                {nextAction.label}
                                <span
                                    className="material-symbols-outlined text-[17px] transition-transform duration-150 group-hover:translate-x-0.5"
                                    aria-hidden="true"
                                >
                                    arrow_forward
                                </span>
                            </Link>
                        </Button>
                    </Card>
                )}
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <StatCard
                        label="Total Images"
                        value={stats.totalImages}
                        detail="in this project"
                        icon="image"
                        tone="primary"
                    />
                    <StatCard
                        label="Pending Review"
                        value={stats.pendingReview}
                        detail="awaiting a decision"
                        icon="schedule"
                        tone="warning"
                    />
                    <StatCard
                        label="Approved"
                        value={stats.approved}
                        detail={`${stats.completion}% of image tasks`}
                        icon="check_circle"
                        tone="success"
                    />
                    <StatCard
                        label="Exports"
                        value={stats.exports}
                        detail="dataset packages"
                        icon="download"
                        tone="info"
                    />
                </div>
                <div className="grid gap-4 lg:grid-cols-2">
                    <Card className="flex min-h-72 items-center justify-center p-6">
                        <div className="flex flex-col items-center gap-5 sm:flex-row sm:gap-10">
                            <ProgressRing value={stats.completion} />
                            <div className="max-w-48">
                                <h2 className="font-display text-lg font-semibold text-ink">
                                    Annotation completion
                                </h2>
                                <p className="mt-2 text-sm leading-6 text-secondary">
                                    {stats.approved} approved image{stats.approved === 1 ? "" : "s"}
                                    .{" "}
                                    {stats.totalImages
                                        ? `${Math.max(stats.totalImages - stats.approved, 0)} remaining.`
                                        : "Upload images to begin."}
                                </p>
                                <div className="mt-4 flex items-center gap-2 text-xs font-medium text-secondary">
                                    <span className="h-2 w-2 rounded-full bg-primary" />
                                    Project progress
                                </div>
                            </div>
                        </div>
                    </Card>
                    <ActivityFeed activities={activities} />
                </div>
                <ImageGrid items={images} projectId={projectId} />
                <Dialog open={teamOpen} onClose={() => setTeamOpen(false)} title="Project team">
                    <ProjectTeamPanel
                        projectId={projectId}
                        canManage={role === "admin" || me?.global_role === "admin"}
                    />
                </Dialog>
            </div>
        </div>
    );
}
