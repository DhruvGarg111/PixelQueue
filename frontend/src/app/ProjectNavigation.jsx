import { NavLink, useParams } from "react-router-dom";
import { useAuthStore } from "../store/authStore";
import { canSeeAnnotate, canSeeReview, resolveProjectRole } from "../utils/projectRole";

const navClass = ({ isActive }) =>
    `flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-all duration-150 sm:px-3.5 sm:text-sm ${
        isActive
            ? "bg-primary text-white shadow-xs shadow-primary/20"
            : "text-secondary hover:bg-muted/80 hover:text-ink"
    }`;

export function ProjectNavigation() {
    const { projectId } = useParams();
    const me = useAuthStore((state) => state.me);
    const projectRole = resolveProjectRole(me, projectId);
    const items = [
        { to: "/projects", label: "Projects", icon: "folder_open", end: true },
        ...(projectId
            ? [{ to: `/projects/${projectId}`, label: "Dashboard", icon: "dashboard", end: true }]
            : []),
        ...(projectId && canSeeAnnotate(projectRole)
            ? [{ to: `/projects/${projectId}/annotate`, label: "Annotate", icon: "ink_selection" }]
            : []),
        ...(projectId && canSeeReview(projectRole)
            ? [{ to: `/projects/${projectId}/review`, label: "Review", icon: "fact_check" }]
            : []),
        ...(projectId
            ? [{ to: `/projects/${projectId}/exports`, label: "Export", icon: "download" }]
            : []),
    ];

    return (
        <nav
            aria-label="Main navigation"
            className="thin-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto"
        >
            {items.map(({ to, label, icon, end }) => (
                <NavLink key={to} to={to} end={end} className={navClass}>
                    <span
                        className="material-symbols-outlined hidden text-[17px] md:inline"
                        aria-hidden="true"
                    >
                        {icon}
                    </span>
                    <span>{label}</span>
                </NavLink>
            ))}
        </nav>
    );
}
