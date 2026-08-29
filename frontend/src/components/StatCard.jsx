import { Card } from "./ui/Card";

const TONES = {
    primary: "bg-primary-subtle text-primary",
    warning: "bg-warning-light text-warning",
    success: "bg-success-light text-success",
    info: "bg-blue-50 text-blue-600",
};

export function StatCard({ label, value, detail, icon, tone = "primary" }) {
    return (
        <Card className="flex min-h-28 items-center gap-4 p-5 transition-[border-color,box-shadow,transform] duration-150 hover:-translate-y-0.5 hover:border-line-hover hover:shadow-md">
            <span
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${TONES[tone] || TONES.primary}`}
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
