import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useNavigate, useParams } from "react-router-dom";
import { logout as logoutRequest } from "../api";
import { useAuthStore } from "../store/authStore";
import { ErrorBoundary } from "../components/ui/ErrorBoundary";
import { ProjectNavigation } from "./ProjectNavigation";
import { useProjectEvents } from "../hooks/useProjectEvents";

/**
 * One authenticated application shell: shared header with the single
 * navigation system and the single logout entry point (account menu).
 * Pages render through the Outlet below the header. The shell owns the
 * base project-scoped SSE connection while a project is open.
 */
export function AppShell() {
    const me = useAuthStore((s) => s.me);
    const clearAuth = useAuthStore((s) => s.clear);
    const navigate = useNavigate();
    const { projectId } = useParams();
    const [accountOpen, setAccountOpen] = useState(false);
    const [loggingOut, setLoggingOut] = useState(false);
    const menuRef = useRef(null);

    useProjectEvents(projectId);

    useEffect(() => {
        if (!accountOpen) {
            return undefined;
        }
        function handlePointerDown(event) {
            if (menuRef.current && !menuRef.current.contains(event.target)) {
                setAccountOpen(false);
            }
        }
        document.addEventListener("mousedown", handlePointerDown);
        return () => document.removeEventListener("mousedown", handlePointerDown);
    }, [accountOpen]);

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
    const initial = (displayName || "A").charAt(0).toUpperCase();

    return (
        <div className="flex h-screen flex-col bg-background-dark font-display text-slate-100">
            <header className="grid shrink-0 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 border-b border-primary/20 bg-background-dark/80 px-4 py-3 backdrop-blur md:grid-cols-[auto_1fr_auto] md:px-6 md:py-4">
                <Link
                    to="/projects"
                    className="flex min-w-0 items-center gap-3 transition-opacity hover:opacity-80"
                >
                    <div className="size-6 shrink-0 text-primary">
                        <svg fill="none" viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                            <path d="M42.1739 20.1739L27.8261 5.82609C29.1366 7.13663 28.3989 10.1876 26.2002 13.7654C24.8538 15.9564 22.9595 18.3449 20.6522 20.6522C18.3449 22.9595 15.9564 24.8538 13.7654 26.2002C10.1876 28.3989 7.13663 29.1366 5.82609 27.8261L20.1739 42.1739C21.4845 43.4845 24.5355 42.7467 28.1133 40.548C30.3042 39.2016 32.6927 37.3073 35 35C37.3073 32.6927 39.2016 30.3042 40.548 28.1133C42.7467 24.5355 43.4845 21.4845 42.1739 20.1739Z" fill="currentColor"></path>
                            <path fillRule="evenodd" clipRule="evenodd" d="M7.24189 26.4066C7.31369 26.4411 7.64204 26.5637 8.52504 26.3738C9.59462 26.1438 11.0343 25.5311 12.7183 24.4963C14.7583 23.2426 17.0256 21.4503 19.238 19.238C21.4503 17.0256 23.2426 14.7583 24.4963 12.7183C25.5311 11.0343 26.1438 9.59463 26.3738 8.52504C26.5637 7.64204 26.4411 7.31369 26.4066 7.24189C26.345 7.21246 26.143 7.14535 25.6664 7.1918C24.9745 7.25925 23.9954 7.5498 22.7699 8.14278C20.3369 9.32007 17.3369 11.4915 14.4142 14.4142C11.4915 17.3369 9.32007 20.3369 8.14278 22.7699C7.5498 23.9954 7.25925 24.9745 7.1918 25.6664C7.14534 26.143 7.21246 26.345 7.24189 26.4066ZM29.9001 10.7285C29.4519 12.0322 28.7617 13.4172 27.9042 14.8126C26.465 17.1544 24.4686 19.6641 22.0664 22.0664C19.6641 24.4686 17.1544 26.465 14.8126 27.9042C13.4172 28.7617 12.0322 29.4519 10.7285 29.9001L21.5754 40.747C21.6001 40.7606 21.8995 40.931 22.8729 40.7217C23.9424 40.4916 25.3821 39.879 27.0661 38.8441C29.1062 37.5904 31.3734 35.7982 33.5858 33.5858C35.7982 31.3734 37.5904 29.1062 38.8441 27.0661C39.879 25.3821 40.4916 23.9425 40.7216 22.8729C40.931 21.8995 40.7606 21.6001 40.747 21.5754L29.9001 10.7285ZM29.2403 4.41187L43.5881 18.7597C44.9757 20.1473 44.9743 22.1235 44.6322 23.7139C44.2714 25.3919 43.4158 27.2666 42.252 29.1604C40.8128 31.5022 38.8165 34.012 36.4142 36.4142C34.012 38.8165 31.5022 40.8128 29.1604 42.252C27.2666 43.4158 25.3919 44.2714 23.7139 44.6322C22.1235 44.9743 20.1473 44.9757 18.7597 43.5881L4.41187 29.2403C3.29027 28.1187 3.08209 26.5973 3.21067 25.2783C3.34099 23.9415 3.8369 22.4852 4.54214 21.0277C5.96129 18.0948 8.43335 14.7382 11.5858 11.5858C14.7382 8.43335 18.0948 5.9613 21.0277 4.54214C22.4852 3.8369 23.9415 3.34099 25.2783 3.21067C26.5973 3.08209 28.1187 3.29028 29.2403 4.41187Z" fill="currentColor"></path>
                        </svg>
                    </div>
                    <div className="min-w-0">
                        <span className="block truncate text-sm font-bold leading-tight tracking-tight text-slate-100">
                            PixelQueue
                        </span>
                        <span className="block truncate font-mono text-[10px] uppercase tracking-[0.3em] text-primary/60">
                            Annotation workspace
                        </span>
                    </div>
                </Link>

                <div className="order-3 col-span-2 min-w-0 md:order-none md:col-span-1 md:justify-self-center">
                    <ProjectNavigation />
                </div>

                <div className="relative justify-self-end" ref={menuRef}>
                    <button
                        type="button"
                        onClick={() => setAccountOpen((open) => !open)}
                        aria-expanded={accountOpen}
                        aria-haspopup="menu"
                        className="flex items-center gap-2 rounded-md border border-primary/20 bg-background-dark/70 px-2.5 py-1.5 text-sm font-semibold text-slate-100 transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
                    >
                        <span className="flex h-7 w-7 items-center justify-center rounded bg-background-dark font-mono text-xs font-bold uppercase text-primary ring-1 ring-primary/20">
                            {initial}
                        </span>
                        <span className="hidden min-w-0 text-left leading-tight sm:block">
                            <span className="block max-w-[160px] truncate">{displayName}</span>
                            <span className="block font-mono text-[10px] uppercase tracking-wider text-primary/70">
                                {me?.global_role || "guest"}
                            </span>
                        </span>
                        <span className="material-symbols-outlined text-[16px] text-primary/60" aria-hidden="true">
                            arrow_drop_down
                        </span>
                    </button>

                    {accountOpen && (
                        <div
                            role="menu"
                            className="absolute right-0 top-full z-30 mt-2 w-60 rounded-lg border border-primary/20 bg-background-dark p-2 shadow-2xl"
                        >
                            <div className="mb-1 border-b border-primary/20 px-3 py-2">
                                <p className="truncate text-sm font-semibold text-slate-100">{displayName}</p>
                                <p className="truncate font-mono text-[10px] uppercase tracking-wider text-primary/70">
                                    {me?.email}
                                </p>
                            </div>
                            <button
                                type="button"
                                role="menuitem"
                                onClick={handleLogout}
                                disabled={loggingOut}
                                className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-slate-300 transition-colors hover:bg-red-400/10 hover:text-red-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:opacity-50"
                            >
                                <span className={`material-symbols-outlined text-[18px] ${loggingOut ? "animate-pulse" : ""}`} aria-hidden="true">
                                    logout
                                </span>
                                {loggingOut ? "Signing out..." : "Log out"}
                            </button>
                        </div>
                    )}
                </div>
            </header>

            <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <ErrorBoundary>
                    <Outlet />
                </ErrorBoundary>
            </main>
        </div>
    );
}
