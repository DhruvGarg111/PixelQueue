import { NavLink, useParams } from "react-router-dom";
import { useAuthStore } from "../store/authStore";
import { canSeeAnnotate, canSeeReview, resolveProjectRole } from "../utils/projectRole";

const tabClass = ({ isActive }) =>
    `inline-flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary ${
        isActive
            ? "bg-primary/15 text-primary"
            : "text-slate-300 hover:bg-primary/10 hover:text-primary"
    }`;

/**
 * Single navigation system for the authenticated shell.
 * Projects is always available; project tabs appear only when a project
 * is selected and are role-filtered for usability (the backend remains
 * the source of truth for authorization).
 */
export function ProjectNavigation() {
    const { projectId } = useParams();
    const me = useAuthStore((s) => s.me);
    const projectRole = resolveProjectRole(me, projectId);

    return (
        <nav
            aria-label="Main navigation"
            className="flex items-center gap-1 overflow-x-auto py-0.5 custom-scrollbar"
        >
            <NavLink to="/projects" end className={tabClass}>
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">dashboard</span>
                Projects
            </NavLink>
            {projectId && canSeeAnnotate(projectRole) && (
                <NavLink to={`/projects/${projectId}/annotate`} className={tabClass}>
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">crop_free</span>
                    Annotate
                </NavLink>
            )}
            {projectId && canSeeReview(projectRole) && (
                <NavLink to={`/projects/${projectId}/review`} className={tabClass}>
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">checklist</span>
                    Review
                </NavLink>
            )}
            {projectId && (
                <NavLink to={`/projects/${projectId}/exports`} className={tabClass}>
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">download</span>
                    Exports
                </NavLink>
            )}
        </nav>
    );
}
