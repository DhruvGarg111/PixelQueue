import { Navigate, Route, Routes } from "react-router-dom";
import { AuthGuard, PublicOnlyRoute } from "./app/AuthGuard";
import { AppShell } from "./app/AppShell";
import { useSessionBootstrap } from "./app/SessionBootstrap";
import { AnnotatePage } from "./pages/AnnotatePage";
import { ExportsPage } from "./pages/ExportsPage";
import { LoginPage } from "./pages/LoginPage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { ReviewPage } from "./pages/ReviewPage";

export default function App() {
    useSessionBootstrap();

    return (
        <Routes>
            <Route element={<PublicOnlyRoute />}>
                <Route path="/login" element={<LoginPage mode="login" />} />
                <Route path="/register" element={<LoginPage mode="register" />} />
            </Route>

            <Route element={<AuthGuard />}>
                <Route element={<AppShell />}>
                    <Route path="/projects" element={<ProjectsPage />} />
                    <Route path="/projects/:projectId/annotate" element={<AnnotatePage />} />
                    <Route path="/projects/:projectId/review" element={<ReviewPage />} />
                    <Route path="/projects/:projectId/exports" element={<ExportsPage />} />
                </Route>
            </Route>

            <Route path="*" element={<Navigate to="/projects" replace />} />
        </Routes>
    );
}
