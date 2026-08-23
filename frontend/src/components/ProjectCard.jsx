import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { canSeeAnnotate, canSeeReview } from "../utils/projectRole";
import { ProjectTeamPanel } from "./ProjectTeamPanel";

// Memoized so list re-renders do not re-render every card on state changes.
export const ProjectCard = React.memo(function ProjectCard({ project, me, onDeleteRequest }) {
    const effectiveRole = me?.global_role === "admin" ? "admin" : project.my_role;
    const canManageTeam = effectiveRole === "admin";
    const [teamOpen, setTeamOpen] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const menuRef = useRef(null);

    useEffect(() => {
        if (!menuOpen) {
            return undefined;
        }
        function handlePointerDown(event) {
            if (menuRef.current && !menuRef.current.contains(event.target)) {
                setMenuOpen(false);
            }
        }
        document.addEventListener("mousedown", handlePointerDown);
        return () => document.removeEventListener("mousedown", handlePointerDown);
    }, [menuOpen]);

    const primaryTarget = canSeeAnnotate(effectiveRole)
        ? { to: `/projects/${project.id}/annotate`, label: "Open project", icon: "crop_free" }
        : canSeeReview(effectiveRole)
            ? { to: `/projects/${project.id}/review`, label: "Open project", icon: "checklist" }
            : { to: `/projects/${project.id}/exports`, label: "Open exports", icon: "download" };

    return (
        <div className="h-full flex flex-col transition-colors duration-150 rounded-lg bg-primary/5 border border-primary/10 hover:border-primary/40 overflow-hidden">
            <div className="p-4 border-b border-primary/10 flex justify-between items-start gap-3">
                <div className="flex gap-3 min-w-0">
                    <div className="w-8 h-8 rounded bg-background-dark border border-primary/20 flex items-center justify-center flex-shrink-0 text-primary">
                        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">folder_open</span>
                    </div>
                    <div className="min-w-0">
                        <h3 className="text-base font-bold text-slate-100 font-display truncate">
                            {project.name}
                        </h3>
                        <p className="text-xs text-slate-400 truncate">
                            {project.description || "No description"}
                        </p>
                    </div>
                </div>
                <span className="px-2 py-1 rounded bg-background-dark border border-primary/20 font-mono text-[10px] text-primary font-bold uppercase tracking-wider shrink-0">
                    {effectiveRole}
                </span>
            </div>

            <div className="p-4 pt-3 flex items-center gap-2 mt-auto">
                <Link
                    to={primaryTarget.to}
                    className="flex flex-1 items-center justify-center gap-2 rounded h-10 px-4 bg-primary text-background-dark text-xs font-bold uppercase tracking-wider transition-colors hover:bg-primary/80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
                >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">{primaryTarget.icon}</span>
                    {primaryTarget.label}
                </Link>

                <div className="relative" ref={menuRef}>
                    <button
                        type="button"
                        onClick={() => setMenuOpen((open) => !open)}
                        aria-expanded={menuOpen}
                        aria-haspopup="menu"
                        aria-label={`Project options for ${project.name}`}
                        className="inline-flex h-10 w-10 items-center justify-center rounded text-slate-400 transition-colors hover:bg-primary/10 hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
                    >
                        <span className="material-symbols-outlined text-[20px]" aria-hidden="true">more_vert</span>
                    </button>
                    {menuOpen && (
                        <div role="menu" className="absolute right-0 top-full z-30 mt-2 w-52 rounded-lg border border-primary/20 bg-background-dark p-1.5 shadow-2xl">
                            <Link
                                to={`/projects/${project.id}/exports`}
                                onClick={() => setMenuOpen(false)}
                                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-slate-300 hover:bg-primary/10 hover:text-primary"
                            >
                                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">download</span>
                                Exports
                            </Link>
                            <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                    setTeamOpen((open) => !open);
                                    setMenuOpen(false);
                                }}
                                className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-slate-300 hover:bg-primary/10 hover:text-primary"
                            >
                                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">group</span>
                                {teamOpen ? "Hide team" : "Team"}
                            </button>
                            {canManageTeam && (
                                <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                        setMenuOpen(false);
                                        onDeleteRequest(project);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-red-400 hover:bg-red-400/10"
                                >
                                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">delete</span>
                                    Delete project
                                </button>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {teamOpen && (
                <ProjectTeamPanel projectId={project.id} canManage={canManageTeam} />
            )}
        </div>
    );
});
