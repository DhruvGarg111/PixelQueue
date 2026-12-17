import React, { useState } from "react";
import { Link } from "react-router-dom";
import { canSeeAnnotate, canSeeReview } from "../utils/projectRole";
import { ProjectTeamPanel } from "./ProjectTeamPanel";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "./ui/DropdownMenu";
import { Avatar } from "./ui/Avatar";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Tooltip } from "./ui/Tooltip";

export const ProjectCard = React.memo(function ProjectCard({ project, me, onDeleteRequest }) {
    const effectiveRole = me?.global_role === "admin" ? "admin" : project.my_role;
    const canManageTeam = effectiveRole === "admin";
    const [teamOpen, setTeamOpen] = useState(false);

    return (
        <article className="project-card group relative flex min-h-[268px] flex-col overflow-hidden rounded-2xl border border-line bg-surface/90 backdrop-blur-md transition-all duration-200 hover:-translate-y-1 hover:border-primary/40 hover:shadow-lg">
            <div className="flex flex-1 flex-col p-5">
                <div className="project-card-meta" aria-hidden="true">
                    <span>Project</span>
                    <span>{String(project.id).slice(0, 8)}</span>
                </div>
                <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                        <Link
                            to={`/projects/${project.id}`}
                            className="project-card-title block truncate font-display text-lg font-semibold text-ink hover:text-primary"
                        >
                            {project.name}
                        </Link>
                        <p className="mt-2 line-clamp-2 text-sm leading-5 text-secondary">
                            {project.description || "No description yet."}
                        </p>
                    </div>
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button
                                type="button"
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-quiet hover:bg-muted hover:text-ink"
                                aria-label={`Project options for ${project.name}`}
                            >
                                <span
                                    className="material-symbols-outlined text-[20px]"
                                    aria-hidden="true"
                                >
                                    more_horiz
                                </span>
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                            <DropdownMenuItem asChild>
                                <Link to={`/projects/${project.id}/exports`}>
                                    <span
                                        className="material-symbols-outlined text-[18px]"
                                        aria-hidden="true"
                                    >
                                        download
                                    </span>
                                    Exports
                                </Link>
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setTeamOpen(true)}>
                                <span
                                    className="material-symbols-outlined text-[18px]"
                                    aria-hidden="true"
                                >
                                    group
                                </span>
                                Team
                            </DropdownMenuItem>
                            {canManageTeam && (
                                <DropdownMenuItem
                                    onSelect={() => onDeleteRequest(project)}
                                    className="text-danger data-[highlighted]:bg-danger-light data-[highlighted]:text-danger"
                                >
                                    <span
                                        className="material-symbols-outlined text-[18px]"
                                        aria-hidden="true"
                                    >
                                        delete
                                    </span>
                                    Delete project
                                </DropdownMenuItem>
                            )}
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>

                <div className="mt-auto flex items-end justify-between gap-3 pt-7">
                    <div>
                        <div className="flex -space-x-2">
                            <Avatar
                                name={me?.full_name || me?.email || "You"}
                                className="ring-2 ring-surface"
                            />
                        </div>
                        <Badge variant="secondary" className="mt-2 capitalize">
                            {effectiveRole || "member"}
                        </Badge>
                    </div>
                    <div className="flex items-center gap-1">
                        {canSeeAnnotate(effectiveRole) && (
                            <Tooltip label="Annotate" side="bottom">
                                <Link
                                    to={`/projects/${project.id}/annotate`}
                                    aria-label={`Annotate ${project.name}`}
                                    className="flex h-9 w-9 items-center justify-center rounded-lg text-secondary hover:bg-primary-subtle hover:text-primary"
                                >
                                    <span
                                        className="material-symbols-outlined text-[19px]"
                                        aria-hidden="true"
                                    >
                                        ink_selection
                                    </span>
                                </Link>
                            </Tooltip>
                        )}
                        {canSeeReview(effectiveRole) && (
                            <Tooltip label="Review" side="bottom">
                                <Link
                                    to={`/projects/${project.id}/review`}
                                    aria-label={`Review ${project.name}`}
                                    className="flex h-9 w-9 items-center justify-center rounded-lg text-secondary hover:bg-primary-subtle hover:text-primary"
                                >
                                    <span
                                        className="material-symbols-outlined text-[19px]"
                                        aria-hidden="true"
                                    >
                                        fact_check
                                    </span>
                                </Link>
                            </Tooltip>
                        )}
                        <Button asChild variant="outline" size="sm" className="ml-1">
                            <Link to={`/projects/${project.id}`}>Open</Link>
                        </Button>
                    </div>
                </div>
            </div>

            {teamOpen && (
                <div className="fixed inset-0 z-50 flex justify-end">
                    <button
                        type="button"
                        className="absolute inset-0 cursor-default bg-slate-900/40 backdrop-blur-sm"
                        onClick={() => setTeamOpen(false)}
                        aria-label="Close team panel"
                    />
                    <aside className="relative h-full w-full max-w-md overflow-y-auto border-l border-line bg-surface/95 shadow-2xl backdrop-blur-md">
                        <div className="flex items-center justify-between border-b border-line px-5 py-4">
                            <div>
                                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-primary">
                                    Project team
                                </p>
                                <h2 className="mt-1 font-display text-lg font-semibold text-ink">
                                    {project.name}
                                </h2>
                            </div>
                            <button
                                type="button"
                                onClick={() => setTeamOpen(false)}
                                className="flex h-9 w-9 items-center justify-center rounded-lg text-quiet hover:bg-muted hover:text-ink"
                                aria-label="Close team panel"
                            >
                                <span
                                    className="material-symbols-outlined text-[20px]"
                                    aria-hidden="true"
                                >
                                    close
                                </span>
                            </button>
                        </div>
                        <ProjectTeamPanel projectId={project.id} canManage={canManageTeam} />
                    </aside>
                </div>
            )}
        </article>
    );
});
