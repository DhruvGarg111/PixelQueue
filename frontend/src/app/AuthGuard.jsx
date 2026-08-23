import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuthStore } from "../store/authStore";
import { useSessionBootstrap } from "./SessionBootstrap";

function SessionLoader() {
    return (
        <main className="flex min-h-screen items-center justify-center bg-background-dark font-display text-slate-100">
            <div className="flex items-center gap-3 rounded-lg border border-primary/20 bg-primary/5 px-6 py-4">
                <span className="inline-block h-3 w-3 rounded-full bg-primary animate-pulse" />
                <span className="font-mono text-xs font-bold uppercase tracking-widest text-primary">
                    Loading session
                </span>
            </div>
        </main>
    );
}

/**
 * Restores the session, then renders authenticated routes.
 * Unauthenticated visitors are sent to /login and returned to the
 * originally requested URL after signing in.
 */
export function AuthGuard() {
    const bootstrapped = useAuthStore((s) => s.bootstrapped);
    const me = useAuthStore((s) => s.me);
    const location = useLocation();

    if (!bootstrapped) {
        return <SessionLoader />;
    }
    if (!me) {
        return <Navigate to="/login" replace state={{ from: location }} />;
    }
    return <Outlet />;
}

/** Renders public-only routes (sign in / register) once the session is known. */
export function PublicOnlyRoute() {
    const bootstrapped = useAuthStore((s) => s.bootstrapped);
    const me = useAuthStore((s) => s.me);

    if (!bootstrapped) {
        return <SessionLoader />;
    }
    if (me) {
        return <Navigate to="/projects" replace />;
    }
    return <Outlet />;
}
