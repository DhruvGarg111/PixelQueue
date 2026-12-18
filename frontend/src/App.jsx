import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AuthGuard, PublicOnlyRoute } from "./app/AuthGuard";
import { AppShell } from "./app/AppShell";
import { useSessionBootstrap } from "./app/SessionBootstrap";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { ToastProvider } from "./components/ui/Toaster";

const AnnotatePage = lazy(() =>
    import("./pages/AnnotatePage").then((module) => ({ default: module.AnnotatePage }))
);
const DashboardPage = lazy(() =>
    import("./pages/DashboardPage").then((module) => ({ default: module.DashboardPage }))
);
const ExportsPage = lazy(() =>
    import("./pages/ExportsPage").then((module) => ({ default: module.ExportsPage }))
);
const LoginPage = lazy(() =>
    import("./pages/LoginPage").then((module) => ({ default: module.LoginPage }))
);
const ProjectsPage = lazy(() =>
    import("./pages/ProjectsPage").then((module) => ({ default: module.ProjectsPage }))
);
const ReviewPage = lazy(() =>
    import("./pages/ReviewPage").then((module) => ({ default: module.ReviewPage }))
);

function PageFallback() {
    return (
        <div
            className="flex min-h-[50vh] items-center justify-center text-sm text-secondary"
            role="status"
        >
            Loading workspace...
        </div>
    );
}

export default function App() {
    useSessionBootstrap();

    return (
        <ToastProvider>
            <ErrorBoundary>
                <Suspense fallback={<PageFallback />}>
                    <Routes>
                        <Route element={<PublicOnlyRoute />}>
                            <Route path="/login" element={<LoginPage mode="login" />} />
                            <Route path="/register" element={<LoginPage mode="register" />} />
                        </Route>

                        <Route element={<AuthGuard />}>
                            <Route element={<AppShell />}>
                                <Route path="/projects" element={<ProjectsPage />} />
                                <Route path="/projects/:projectId" element={<DashboardPage />} />
                                <Route
                                    path="/projects/:projectId/annotate"
                                    element={<AnnotatePage />}
                                />
                                <Route
                                    path="/projects/:projectId/review"
                                    element={<ReviewPage />}
                                />
                                <Route
                                    path="/projects/:projectId/exports"
                                    element={<ExportsPage />}
                                />
                            </Route>
                        </Route>

                        <Route path="*" element={<Navigate to="/projects" replace />} />
                    </Routes>
                </Suspense>
            </ErrorBoundary>
        </ToastProvider>
    );
}
