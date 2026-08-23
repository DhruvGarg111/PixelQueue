import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { getMe, login, register } from "../api";
import { API_URL } from "../api/client";
import { useAuthStore } from "../store/authStore";
import { getErrorMessage } from "../utils/error";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";

const PASSWORD_RULES = [
    "At least 8 characters",
    "One uppercase letter",
    "One lowercase letter",
    "One number",
];

function validateAuthForm(mode, fields) {
    if (mode === "register" && !fields.fullName.trim()) {
        return "Full name is required";
    }
    if (!fields.email.trim()) {
        return "Email address is required";
    }
    if (!fields.password) {
        return "Password is required";
    }
    if (mode === "register") {
        if (fields.password.length < 8) {
            return "Password must be at least 8 characters";
        }
        if (!/[A-Z]/.test(fields.password)) {
            return "Password must include an uppercase letter";
        }
        if (!/[a-z]/.test(fields.password)) {
            return "Password must include a lowercase letter";
        }
        if (!/\d/.test(fields.password)) {
            return "Password must include a number";
        }
    }
    return null;
}

export function LoginPage({ mode = "login" }) {
    const navigate = useNavigate();
    const location = useLocation();
    const me = useAuthStore((s) => s.me);
    const bootstrapped = useAuthStore((s) => s.bootstrapped);
    const setMe = useAuthStore((s) => s.setMe);
    const [form, setForm] = useState({
        fullName: "",
        email: "",
        password: "",
    });
    const [error, setError] = useState(null);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const oauthError = params.get("oauth_error");

        if (oauthError) {
            const errorMessages = {
                invalid_state: "Security validation failed. Please try again.",
                missing_code: "Authentication failed. Please retry.",
                token_exchange_failed: "Google authentication failed.",
                userinfo_failed: "Unable to fetch Google profile.",
                email_not_verified: "Your Google email is not verified.",
                google_auth_failed: "Something went wrong. Please try again.",
                google_not_configured: "Google sign-in is not configured. Please use email/password.",
            };

            setError(errorMessages[oauthError] || "Google login failed");

            // Clean URL
            window.history.replaceState({}, document.title, window.location.pathname);
        }
    }, []);

    if (bootstrapped && me) {
        return <Navigate to="/projects" replace />;
    }

    const isRegister = mode === "register";
    const switchHref = isRegister ? "/login" : "/register";
    const switchLabel = isRegister ? "Already have an account?" : "Need an account?";
    const switchCta = isRegister ? "Sign in" : "Register";

    function updateField(key, value) {
        setForm((current) => ({ ...current, [key]: value }));
    }

    async function onSubmit(event) {
        event.preventDefault();
        const validationError = validateAuthForm(mode, form);
        if (validationError) {
            setError(validationError);
            return;
        }

        setLoading(true);
        setError(null);
        try {
            if (isRegister) {
                await register(form.fullName.trim(), form.email.trim(), form.password);
            } else {
                await login(form.email.trim(), form.password);
            }
            const profile = await getMe();
            setMe(profile);
            const from = location.state?.from?.pathname;
            navigate(from || "/projects", { replace: true });
        } catch (err) {
            setError(getErrorMessage(err, isRegister ? "Registration failed" : "Login failed"));
        } finally {
            setLoading(false);
        }
    }

    function startGoogleOAuth() {
        setLoading(true);
        window.location.href = `${API_URL}/api/v1/auth/google/start`;
    }

    return (
        <main className="flex min-h-screen items-center justify-center bg-background-dark px-4 py-10 font-display text-slate-100 selection:bg-primary/25">
            <div className="w-full max-w-md">
                <div className="mb-8 flex flex-col items-center text-center">
                    <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
                        <span className="material-symbols-outlined text-[28px]" aria-hidden="true">view_quilt</span>
                    </div>
                    <p className="font-mono text-xs uppercase tracking-[0.35em] text-primary/70">PixelQueue</p>
                    <h1 className="mt-2 text-3xl font-bold text-slate-100">
                        {isRegister ? "Create your account" : "Sign in to PixelQueue"}
                    </h1>
                    <p className="mt-2 text-sm text-slate-400">
                        {isRegister
                            ? "Set up your account to annotate, review, and export datasets."
                            : "Annotate, review, and export datasets with your team."}
                    </p>
                </div>

                <section className="rounded-lg border border-primary/15 bg-[#061214]/90 p-6 sm:p-8">
                    <div className="mb-6 grid grid-cols-2 gap-2 rounded-lg border border-primary/10 bg-background-dark/70 p-2">
                        <Link
                            to="/login"
                            className={`rounded-md px-4 py-2.5 text-center text-sm font-bold transition-colors ${
                                !isRegister ? "bg-primary text-background-dark" : "text-slate-300 hover:bg-primary/10 hover:text-primary"
                            }`}
                        >
                            Sign in
                        </Link>
                        <Link
                            to="/register"
                            className={`rounded-md px-4 py-2.5 text-center text-sm font-bold transition-colors ${
                                isRegister ? "bg-primary text-background-dark" : "text-slate-300 hover:bg-primary/10 hover:text-primary"
                            }`}
                        >
                            Register
                        </Link>
                    </div>

                    {isRegister && (
                        <div className="mb-6 rounded-md border border-primary/10 bg-primary/5 p-4">
                            <p className="text-xs font-semibold uppercase tracking-wider text-primary/70">Password requirements</p>
                            <ul className="mt-3 grid gap-2 text-xs text-slate-400">
                                {PASSWORD_RULES.map((rule) => (
                                    <li key={rule} className="flex items-center gap-2">
                                        <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-300" aria-hidden="true" />
                                        {rule}
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    <form onSubmit={onSubmit} className="space-y-5">
                        {isRegister && (
                            <div className="space-y-1.5">
                                <label htmlFor="auth-full-name" className="text-xs font-semibold text-slate-300">
                                    Full name
                                </label>
                                <Input
                                    id="auth-full-name"
                                    value={form.fullName}
                                    onChange={(event) => updateField("fullName", event.target.value)}
                                    placeholder="Your full name"
                                    autoComplete="name"
                                    className="h-11"
                                />
                            </div>
                        )}
                        <div className="space-y-1.5">
                            <label htmlFor="auth-email" className="text-xs font-semibold text-slate-300">
                                Email address
                            </label>
                            <Input
                                id="auth-email"
                                type="email"
                                value={form.email}
                                onChange={(event) => updateField("email", event.target.value)}
                                placeholder="you@example.com"
                                autoComplete="email"
                                className="h-11"
                            />
                        </div>
                        <div className="space-y-1.5">
                            <label htmlFor="auth-password" className="text-xs font-semibold text-slate-300">
                                Password
                            </label>
                            <Input
                                id="auth-password"
                                type="password"
                                value={form.password}
                                onChange={(event) => updateField("password", event.target.value)}
                                placeholder="Enter your password"
                                autoComplete={isRegister ? "new-password" : "current-password"}
                                className="h-11"
                            />
                        </div>

                        {error && (
                            <div className="rounded-md border border-red-500/25 bg-red-500/10 px-4 py-3" role="alert">
                                <p className="text-sm font-medium text-red-300">{error}</p>
                            </div>
                        )}

                        <Button
                            disabled={loading}
                            variant="default"
                            type="submit"
                            className="h-11 w-full"
                        >
                            {loading
                                ? (isRegister ? "Creating account..." : "Signing in...")
                                : (isRegister ? "Create account" : "Sign in")}
                        </Button>
                        <Button
                            type="button"
                            disabled={loading}
                            variant="outline"
                            className="h-11 w-full"
                            onClick={startGoogleOAuth}
                        >
                            Continue with Google
                        </Button>
                    </form>

                    <div className="mt-6 border-t border-primary/10 pt-5 text-sm text-slate-400">
                        <span>{switchLabel} </span>
                        <Link to={switchHref} className="font-bold text-primary hover:text-primary/80">
                            {switchCta}
                        </Link>
                    </div>
                </section>

                <p className="mt-6 text-center text-xs leading-5 text-slate-500">
                    Your session stays in secure HTTP-only cookies. We never store your password in browser storage.
                </p>
            </div>
        </main>
    );
}
