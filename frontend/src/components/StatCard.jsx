import { Card } from "./ui/Card";

const TONES = {
    primary: "bg-primary-subtle text-primary border border-primary/20",
    warning: "bg-warning-light text-warning border border-warning/20",
    success: "bg-success-light text-success border border-success/20",
    accent: "bg-accent-subtle text-accent-hover border border-accent/20",
    info: "bg-violet-light/70 text-violet border border-violet/20",
};

export function StatCard({ label, value, detail, icon, tone = "primary" }) {
    return (
        <Card className="flex min-h-28 items-center gap-4 rounded-2xl p-5 transition-all duration-200 hover:-translate-y-1 hover:border-primary/40 hover:shadow-lg">
            <span
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl shadow-xs ${TONES[tone] || TONES.primary}`}
            >
                <span className="material-symbols-outlined text-[23px]" aria-hidden="true">
                    {icon}
                </span>
            </span>
            <div className="min-w-0">
                <p className="text-sm font-medium text-ink">{label}</p>
                <p className="mt-0.5 font-display text-3xl font-bold leading-none tracking-[-0.04em] text-ink">
                    {value}
                </p>
                <p className="mt-1 truncate text-[11px] text-secondary">{detail}</p>
            </div>
        </Card>
    );
}
