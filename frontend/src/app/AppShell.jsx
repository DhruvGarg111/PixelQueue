import { useState } from "react";
import { Link, Outlet, useNavigate, useParams } from "react-router-dom";
import { logout as logoutRequest } from "../api";
import { useAuthStore } from "../store/authStore";
import { ErrorBoundary } from "../components/ui/ErrorBoundary";
import { Avatar } from "../components/ui/Avatar";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "../components/ui/DropdownMenu";
import { PageTransition } from "../components/PageTransition";
import { ProjectNavigation } from "./ProjectNavigation";
import { useProjectEvents } from "../hooks/useProjectEvents";

export function AppShell() {
    const me = useAuthStore((state) => state.me);
    const clearAuth = useAuthStore((state) => state.clear);
    const navigate = useNavigate();
    const { projectId } = useParams();
    const [loggingOut, setLoggingOut] = useState(false);

    useProjectEvents(projectId);

    async function handleLogout() {
        setLoggingOut(true);
        try {
            await logoutRequest();
        } catch {
            // Best-effort logout; the local session is cleared either way.
        } finally {
            clearAuth();
            navigate("/login", { replace: true });
            setLoggingOut(false);
        }
    }

    const displayName = me?.full_name || me?.email || "Account";

    return (
        <div className="app-shell flex h-screen flex-col overflow-hidden bg-page font-sans text-ink">
            <header className="app-shell-header flex h-13 shrink-0 items-center justify-between border-b border-line px-4 shadow-xs sm:px-6">
                <div className="flex min-w-0 items-center gap-5">
                    <Link
                        to="/projects"
                        className="group flex shrink-0 items-center gap-2.5 rounded-lg focus-visible:outline-none"
                        aria-label="PixelQueue projects"
                    >
                        <span className="shell-mark" aria-hidden="true">
                            <span className="shell-mark-core" />
                        </span>
                        <span className="hidden sm:block">
                            <span className="shell-wordmark font-display text-[15px] font-bold tracking-[-0.04em] transition-colors group-hover:text-primary">
                                PixelQueue
                            </span>
                            <span className="shell-caption xl:block">annotation operations</span>
                        </span>
                    </Link>
                    <ProjectNavigation />
                </div>

                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <button
                            type="button"
                            className="ml-3 flex shrink-0 items-center gap-2 rounded-full p-1 transition-all hover:bg-muted/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20"
                            aria-label="Account menu"
                        >
                            <Avatar name={displayName} />
                            <span
                                className="material-symbols-outlined hidden text-[18px] text-quiet sm:inline"
                                aria-hidden="true"
                            >
                                expand_more
                            </span>
                        </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                        <div className="mb-1 border-b border-line px-3 py-2">
                            <p className="truncate text-sm font-semibold text-ink">{displayName}</p>
                            <p className="mt-0.5 truncate text-xs text-secondary">{me?.email}</p>
                        </div>
                        <DropdownMenuItem
                            onSelect={handleLogout}
                            disabled={loggingOut}
                            className="text-danger data-[highlighted]:bg-danger-light data-[highlighted]:text-danger"
                        >
                            <span
                                className="material-symbols-outlined text-[18px]"
                                aria-hidden="true"
                            >
                                logout
                            </span>
                            {loggingOut ? "Signing out..." : "Sign out"}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </header>
            <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
                <ErrorBoundary>
                    <PageTransition>
                        <Outlet />
                    </PageTransition>
                </ErrorBoundary>
            </main>
        </div>
    );
}
