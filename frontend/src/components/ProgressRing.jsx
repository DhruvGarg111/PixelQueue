export function ProgressRing({ value = 0 }) {
    const radius = 48;
    const normalized = Math.max(0, Math.min(100, value));
    const circumference = 2 * Math.PI * radius;
    const offset = circumference - (normalized / 100) * circumference;
    return (
        <div
            className="relative flex h-40 w-40 shrink-0 items-center justify-center"
            role="img"
            aria-label={`${normalized}% complete`}
        >
            <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90" aria-hidden="true">
                <circle cx="60" cy="60" r={radius} fill="none" stroke="#EDE9FE" strokeWidth="9" />
                <circle
                    cx="60"
                    cy="60"
                    r={radius}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth="9"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={offset}
                    className="transition-[stroke-dashoffset] duration-700"
                />
            </svg>
            <div className="absolute text-center">
                <strong className="block font-display text-3xl font-bold text-primary-hover">
                    {normalized}%
                </strong>
                <span className="text-xs font-medium text-secondary">Complete</span>
            </div>
        </div>
    );
}
