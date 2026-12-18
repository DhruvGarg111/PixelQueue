import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuthStore } from "../store/authStore";

function SessionLoader() {
    return (
        <main className="flex min-h-screen items-center justify-center bg-page font-display text-ink">
            <div className="flex items-center gap-3 rounded-lg border border-primary-light bg-primary-subtle px-6 py-4 shadow-sm">
                <span className="inline-block h-3 w-3 rounded-full bg-primary animate-pulse" />
                <span className="font-mono text-xs font-medium uppercase tracking-widest text-primary">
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
