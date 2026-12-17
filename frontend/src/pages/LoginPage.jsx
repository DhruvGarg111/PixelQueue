import { useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { getMe, login, register } from "../api";
import { API_URL } from "../api/client";
import { useAuthStore } from "../store/authStore";
import { getErrorMessage } from "../utils/error";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/Tabs";

const PASSWORD_RULES = [
    "At least 8 characters",
    "One uppercase letter",
    "One lowercase letter",
    "One number",
];

function validateAuthForm(mode, fields) {
    if (mode === "register" && !fields.fullName.trim()) return "Full name is required";
    if (!fields.email.trim()) return "Email address is required";
    if (!fields.password) return "Password is required";
    if (mode === "register") {
        if (fields.password.length < 8) return "Password must be at least 8 characters";
        if (!/[A-Z]/.test(fields.password)) return "Password must include an uppercase letter";
        if (!/[a-z]/.test(fields.password)) return "Password must include a lowercase letter";
        if (!/\d/.test(fields.password)) return "Password must include a number";
    }
    return null;
}

function BrandMark() {
    return (
        <span className="login-brand-mark" aria-hidden="true">
            <span />
        </span>
    );
}

function WorkspaceIllustration() {
    return (
        <div className="login-illustration" aria-hidden="true">
            <div className="login-plot-grid" />
            <div className="login-plot-frame" />
            <div className="login-plot-chip">
                <span />
                polygon tool
            </div>
            <div className="login-plot-note">
                <span>vertex selection</span>
                <span>reviewable geometry</span>
            </div>
        </div>
    );
}

export function LoginPage({ mode = "login" }) {
    const navigate = useNavigate();
    const location = useLocation();
    const me = useAuthStore((state) => state.me);
    const bootstrapped = useAuthStore((state) => state.bootstrapped);
    const setMe = useAuthStore((state) => state.setMe);
    const [form, setForm] = useState({ fullName: "", email: "", password: "" });
    const [error, setError] = useState(null);
    const [loading, setLoading] = useState(false);
    const [showPassword, setShowPassword] = useState(false);

    useEffect(() => {
        const oauthError = new URLSearchParams(window.location.search).get("oauth_error");
        if (!oauthError) return;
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
        window.history.replaceState({}, document.title, window.location.pathname);
    }, []);

    if (bootstrapped && me) return <Navigate to="/projects" replace />;
    const isRegister = mode === "register";

    function updateField(key, value) {
        setForm((current) => ({ ...current, [key]: value }));
    }

    async function onSubmit(event) {
        event.preventDefault();
        const validationError = validateAuthForm(mode, form);
        if (validationError) return setError(validationError);
        setLoading(true);
        setError(null);
        try {
            if (isRegister) await register(form.fullName.trim(), form.email.trim(), form.password);
            else await login(form.email.trim(), form.password);
            setMe(await getMe());
            navigate(location.state?.from?.pathname || "/projects", { replace: true });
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
        <main className="login-shell min-h-screen font-sans text-ink selection:bg-primary-light">
            <div className="grid min-h-screen min-w-0 grid-cols-1 lg:grid-cols-2">
                <section className="flex min-w-0 items-center justify-center px-5 py-10 sm:px-10 lg:px-14">
                    <div className="login-form-card min-w-0 w-full max-w-full rounded-2xl border border-line/80 bg-surface/90 p-7 shadow-xl backdrop-blur-xl sm:max-w-md sm:p-10">
                        <div className="flex items-center gap-3">
                            <BrandMark />
                            <div>
                                <span className="block font-display text-lg font-bold tracking-[-0.04em]">
                                    PixelQueue
                                </span>
                                <span className="mt-1 block font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-quiet">
                                    Annotation operations
                                </span>
                            </div>
                        </div>
                        <h1 className="mt-8 font-display text-2xl font-bold leading-tight tracking-[-0.045em] text-ink sm:text-3xl">
                            {isRegister
                                ? "Create your PixelQueue account"
                                : "Sign in to PixelQueue"}
                        </h1>
                        <p className="mt-3 max-w-sm text-sm leading-6 text-secondary">
                            {isRegister
                                ? "Start building reliable vision datasets with your team."
                                : "Welcome back. Continue your annotation workflow."}
                        </p>

                        <Tabs
                            value={mode}
                            onValueChange={(value) =>
                                navigate(value === "login" ? "/login" : "/register")
                            }
                            className="mt-7"
                        >
                            <TabsList>
                                <TabsTrigger value="login">Sign in</TabsTrigger>
                                <TabsTrigger value="register">Register</TabsTrigger>
                            </TabsList>
                            <TabsContent value="login" forceMount className="sr-only">
                                Sign-in form
                            </TabsContent>
                            <TabsContent value="register" forceMount className="sr-only">
                                Registration form
                            </TabsContent>
                        </Tabs>

                        {isRegister && (
                            <div className="mt-5 rounded-lg border border-primary-light bg-primary-subtle px-4 py-3">
                                <p className="text-xs font-semibold text-ink">
                                    Password requirements
                                </p>
                                <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] text-secondary">
                                    {PASSWORD_RULES.map((rule) => (
                                        <span key={rule} className="flex items-center gap-1.5">
                                            <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                                            {rule}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        )}

                        <form onSubmit={onSubmit} className="mt-6 space-y-4">
                            {isRegister && (
                                <div className="space-y-1.5">
                                    <label
                                        htmlFor="auth-full-name"
                                        className="text-xs font-semibold text-ink"
                                    >
                                        Full name
                                    </label>
                                    <Input
                                        id="auth-full-name"
                                        value={form.fullName}
                                        onChange={(event) =>
                                            updateField("fullName", event.target.value)
                                        }
                                        placeholder="Your full name"
                                        autoComplete="name"
                                        className="h-11"
                                    />
                                </div>
                            )}
                            <div className="space-y-1.5">
                                <label
                                    htmlFor="auth-email"
                                    className="text-xs font-semibold text-ink"
                                >
                                    Email address
                                </label>
                                <Input
                                    id="auth-email"
                                    type="email"
                                    value={form.email}
                                    onChange={(event) => updateField("email", event.target.value)}
                                    placeholder="mail@example.com"
                                    autoComplete="email"
                                    className="h-11"
                                />
                            </div>
                            <div className="space-y-1.5">
                                <div className="flex items-center justify-between">
                                    <label
                                        htmlFor="auth-password"
                                        className="text-xs font-semibold text-ink"
                                    >
                                        Password
                                    </label>
                                    {!isRegister && (
                                        <span className="text-xs text-secondary">
                                            Forgot password?
                                        </span>
                                    )}
                                </div>
                                <div className="relative">
                                    <Input
                                        id="auth-password"
                                        type={showPassword ? "text" : "password"}
                                        value={form.password}
                                        onChange={(event) =>
                                            updateField("password", event.target.value)
                                        }
                                        placeholder="Password"
                                        autoComplete={
                                            isRegister ? "new-password" : "current-password"
                                        }
                                        className="h-11 pr-11"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowPassword((value) => !value)}
                                        className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-quiet hover:bg-muted hover:text-secondary"
                                        aria-label={
                                            showPassword ? "Hide password" : "Show password"
                                        }
                                    >
                                        <span
                                            className="material-symbols-outlined text-[19px]"
                                            aria-hidden="true"
                                        >
                                            {showPassword ? "visibility_off" : "visibility"}
                                        </span>
                                    </button>
                                </div>
                            </div>
                            {error && (
                                <div
                                    className="rounded-lg border border-danger-light bg-danger-light px-4 py-3 text-sm text-danger"
                                    role="alert"
                                >
                                    {error}
                                </div>
                            )}
                            <Button loading={loading} type="submit" className="h-11 w-full">
                                {isRegister ? "Create account" : "Sign in"}
                            </Button>
                        </form>

                        <div className="my-5 flex items-center gap-3 text-xs text-secondary before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
                            or
                        </div>
                        <Button
                            type="button"
                            disabled={loading}
                            variant="outline"
                            className="h-11 w-full"
                            onClick={startGoogleOAuth}
                        >
                            <span
                                className="font-display text-base font-bold text-[#4285F4]"
                                aria-hidden="true"
                            >
                                G
                            </span>
                            Continue with Google
                        </Button>
                        <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-xs text-secondary">
                            <span
                                className="material-symbols-outlined text-[15px]"
                                aria-hidden="true"
                            >
                                lock
                            </span>
                            Secure HTTP-only session cookies
                        </p>
                    </div>
                </section>
                <section className="login-brief hidden min-w-0 flex-col justify-between p-10 lg:flex xl:p-14">
                    <div className="login-brief-copy">
                        <div className="flex items-center justify-between font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-[#A78BFA]">
                            <span>PixelQueue / 01</span>
                            <span>Annotation desk</span>
                        </div>
                        <p className="mt-20 font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-[#C7D2FE]">
                            Built for close inspection
                        </p>
                        <h2 className="login-brief-title mt-5 max-w-xl font-display text-4xl font-semibold leading-[1.08] tracking-[-0.055em] text-white xl:text-5xl">
                            Turn visual detail into <span>reliable training data.</span>
                        </h2>
                        <p className="mt-6 max-w-lg text-base leading-7 text-white/70">
                            A focused workspace for drawing, reviewing, and exporting the geometry
                            your vision workflows depend on.
                        </p>
                    </div>
                    <div className="login-brief-steps relative z-10 grid grid-cols-3 text-white">
                        {["Draw", "Review", "Export"].map((step, index) => (
                            <div key={step} className="login-brief-step px-4 py-4 first:pl-0">
                                <span className="block font-mono text-[10px] tracking-[0.12em] text-[#A78BFA]">
                                    0{index + 1}
                                </span>
                                <span className="mt-2 block text-sm font-medium">{step}</span>
                            </div>
                        ))}
                    </div>
                    <WorkspaceIllustration />
                </section>
            </div>
        </main>
    );
}
