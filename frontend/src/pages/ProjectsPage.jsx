import { useState } from "react";
import { useAuthStore } from "../store/authStore";
import { useProjectList } from "../hooks/useProjectList";
import { ProjectCard } from "../components/ProjectCard";
import { PageHeader } from "../components/PageHeader";
import { EmptyState } from "../components/EmptyState";
import { Skeleton } from "../components/ui/Skeleton";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Badge } from "../components/ui/Badge";
import { Dialog } from "../components/ui/Dialog";

function ProjectGridSkeleton() {
    return (
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((item) => (
                <div
                    key={item}
                    className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm"
                >
                    <Skeleton className="h-1 w-full rounded-none" />
                    <div className="p-5">
                        <Skeleton className="h-5 w-2/3" />
                        <Skeleton className="mt-3 h-4 w-full" />
                        <Skeleton className="mt-2 h-4 w-4/5" />
                        <div className="mt-7 flex justify-between">
                            <Skeleton className="h-8 w-24" />
                            <Skeleton className="h-8 w-20" />
                        </div>
                    </div>
                </div>
            ))}
        </div>
    );
}

export function ProjectsPage() {
    const me = useAuthStore((state) => state.me);
    const { projects, status, loading, initializing, isErrorStatus, onCreate, onDelete } =
        useProjectList();
    const [createOpen, setCreateOpen] = useState(false);
    const [name, setName] = useState("");
    const [description, setDescription] = useState("");
    const [deleteTarget, setDeleteTarget] = useState(null);

    async function handleCreate(event) {
        event.preventDefault();
        if (!name.trim()) return;
        if (await onCreate(name.trim(), description.trim())) {
            setName("");
            setDescription("");
            setCreateOpen(false);
        }
    }

    async function handleConfirmDelete() {
        if (deleteTarget && (await onDelete(deleteTarget.id))) setDeleteTarget(null);
    }

    return (
        <div className="h-full overflow-y-auto">
            <div className="mx-auto w-full max-w-[1200px] space-y-8 px-5 py-8 sm:px-6 lg:px-8 lg:py-12">
                <PageHeader
                    title="Your Projects"
                    description="Organize annotation work, coordinate reviews, and keep every export close at hand."
                    actions={
                        <>
                            <Badge variant="outline">
                                {projects.length} {projects.length === 1 ? "project" : "projects"}
                            </Badge>
                            <Button onClick={() => setCreateOpen(true)}>
                                <span
                                    className="material-symbols-outlined text-[18px]"
                                    aria-hidden="true"
                                >
                                    add
                                </span>
                                New Project
                            </Button>
                        </>
                    }
                />
                {status && (
                    <div
                        role="status"
                        className={`rounded-lg border px-4 py-3 text-sm ${isErrorStatus ? "border-danger-light bg-danger-light text-danger" : "border-success-light bg-success-light text-success"}`}
                    >
                        {status}
                    </div>
                )}
                {initializing ? (
                    <ProjectGridSkeleton />
                ) : projects.length === 0 ? (
                    <EmptyState
                        icon="folder_open"
                        title="Create your first project"
                        description={`${me?.full_name ? `${me.full_name}, ` : ""}start a project to upload images, annotate data, review work, and create exports.`}
                        action={
                            <Button onClick={() => setCreateOpen(true)}>
                                <span
                                    className="material-symbols-outlined text-[18px]"
                                    aria-hidden="true"
                                >
                                    add
                                </span>
                                Create your first project
                            </Button>
                        }
                    />
                ) : (
                    <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                        {projects.map((project) => (
                            <ProjectCard
                                key={project.id}
                                project={project}
                                me={me}
                                onDeleteRequest={setDeleteTarget}
                            />
                        ))}
                    </div>
                )}

                <Dialog
                    open={createOpen}
                    onClose={() => setCreateOpen(false)}
                    title="Create project"
                >
                    <form onSubmit={handleCreate} className="space-y-4">
                        <div className="space-y-2">
                            <label
                                htmlFor="new-project-name"
                                className="text-xs font-semibold text-ink"
                            >
                                Project name
                            </label>
                            <Input
                                id="new-project-name"
                                value={name}
                                onChange={(event) => setName(event.target.value)}
                                placeholder="e.g. Autonomous driving v2"
                                autoFocus
                            />
                        </div>
                        <div className="space-y-2">
                            <label
                                htmlFor="new-project-description"
                                className="text-xs font-semibold text-ink"
                            >
                                Description{" "}
                                <span className="font-normal text-quiet">(optional)</span>
                            </label>
                            <textarea
                                id="new-project-description"
                                value={description}
                                onChange={(event) => setDescription(event.target.value)}
                                placeholder="What is this project about?"
                                rows={3}
                                className="w-full resize-y rounded-lg border border-line-hover bg-surface px-3 py-2 text-sm text-ink shadow-xs outline-none placeholder:text-quiet focus:border-primary focus:shadow-focus"
                            />
                        </div>
                        <div className="flex justify-end gap-2 pt-2">
                            <Button
                                type="button"
                                variant="ghost"
                                onClick={() => setCreateOpen(false)}
                            >
                                Cancel
                            </Button>
                            <Button type="submit" loading={loading} disabled={!name.trim()}>
                                Create project
                            </Button>
                        </div>
                    </form>
                </Dialog>
                <Dialog
                    open={Boolean(deleteTarget)}
                    onClose={() => setDeleteTarget(null)}
                    title="Delete project"
                >
                    <p className="text-sm leading-6 text-secondary">
                        Delete <strong className="text-ink">{deleteTarget?.name}</strong>? Its
                        images, annotations, and export history will be removed. This cannot be
                        undone.
                    </p>
                    <div className="mt-6 flex justify-end gap-2">
                        <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
                            Cancel
                        </Button>
                        <Button
                            variant="destructive"
                            onClick={handleConfirmDelete}
                            loading={loading}
                        >
                            Delete project
                        </Button>
                    </div>
                </Dialog>
            </div>
        </div>
    );
}
