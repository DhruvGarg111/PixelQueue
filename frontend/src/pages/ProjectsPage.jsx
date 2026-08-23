import { useState } from "react";
import { useAuthStore } from "../store/authStore";
import { useProjectList } from "../hooks/useProjectList";
import { ProjectCard } from "../components/ProjectCard";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Badge } from "../components/ui/Badge";
import { Dialog } from "../components/ui/Dialog";

export function ProjectsPage() {
    const me = useAuthStore((s) => s.me);
    const { projects, status, loading, isErrorStatus, onCreate, onDelete } = useProjectList();

    const [createOpen, setCreateOpen] = useState(false);
    const [name, setName] = useState("");
    const [description, setDescription] = useState("");
    const [deleteTarget, setDeleteTarget] = useState(null);

    async function handleCreate(event) {
        event.preventDefault();
        if (!name.trim()) {
            return;
        }
        const ok = await onCreate(name.trim(), description.trim());
        if (ok) {
            setName("");
            setDescription("");
            setCreateOpen(false);
        }
    }

    async function handleConfirmDelete() {
        if (!deleteTarget) {
            return;
        }
        const ok = await onDelete(deleteTarget.id);
        if (ok) {
            setDeleteTarget(null);
        }
    }

    return (
        <div className="flex flex-col gap-6 p-6 overflow-y-auto custom-scrollbar">
            <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight text-slate-100 font-display mb-2">Projects</h1>
                    <p className="text-sm text-slate-400">
                        {projects.length === 1 ? "1 project" : `${projects.length} projects`} you can access.
                    </p>
                </div>
                <div className="flex items-center gap-4">
                    {status && (
                        <Badge variant={isErrorStatus ? "destructive" : "success"} className="px-3 py-1">
                            {status}
                        </Badge>
                    )}
                    <Button onClick={() => setCreateOpen(true)}>
                        <span className="material-symbols-outlined text-[16px] mr-2" aria-hidden="true">add</span>
                        New project
                    </Button>
                </div>
            </header>

            {projects.length === 0 && !loading ? (
                <div className="flex flex-col items-center justify-center rounded-lg border border-primary/20 bg-primary/5 p-12 text-center">
                    <div className="mb-4 flex h-16 w-16 items-center justify-center text-primary/50">
                        <span className="material-symbols-outlined text-[32px]" aria-hidden="true">folder_open</span>
                    </div>
                    <h2 className="mb-2 text-lg font-bold text-slate-100">No projects yet</h2>
                    <p className="max-w-sm text-sm text-slate-400">
                        {me?.full_name ? `${me.full_name}, ` : ""}create your first project to start annotating, reviewing, and exporting images.
                    </p>
                    <Button className="mt-6" onClick={() => setCreateOpen(true)}>
                        New project
                    </Button>
                </div>
            ) : (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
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

            <Dialog open={createOpen} onClose={() => setCreateOpen(false)} title="Create project">
                <form onSubmit={handleCreate} className="space-y-4">
                    <div className="space-y-1.5">
                        <label htmlFor="new-project-name" className="text-xs font-semibold text-slate-300">
                            Project name
                        </label>
                        <Input
                            id="new-project-name"
                            value={name}
                            onChange={(event) => setName(event.target.value)}
                            placeholder="e.g. Autonomous Driving v2"
                            autoFocus
                        />
                    </div>
                    <div className="space-y-1.5">
                        <label htmlFor="new-project-description" className="text-xs font-semibold text-slate-300">
                            Description
                        </label>
                        <textarea
                            id="new-project-description"
                            value={description}
                            onChange={(event) => setDescription(event.target.value)}
                            placeholder="What is this project about?"
                            rows={3}
                            className="w-full rounded border border-primary/20 bg-background-dark/50 px-3 py-2 text-sm text-slate-100 outline-none transition-colors duration-150 placeholder:text-slate-500 focus:border-primary focus:ring-1 focus:ring-primary resize-y"
                        />
                    </div>
                    <div className="flex justify-end gap-3 pt-2">
                        <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
                            Cancel
                        </Button>
                        <Button type="submit" disabled={loading || !name.trim()}>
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
                <p className="text-sm leading-6 text-slate-300">
                    Delete <strong className="text-slate-100">{deleteTarget?.name}</strong>? Its images,
                    annotations, and export history will be removed. This cannot be undone.
                </p>
                <div className="mt-6 flex justify-end gap-3">
                    <Button type="button" variant="ghost" onClick={() => setDeleteTarget(null)}>
                        Cancel
                    </Button>
                    <Button type="button" variant="destructive" onClick={handleConfirmDelete} disabled={loading}>
                        Delete project
                    </Button>
                </div>
            </Dialog>
        </div>
    );
}
