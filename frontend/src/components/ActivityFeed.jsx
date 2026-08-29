import { Card, CardHeader, CardTitle } from "./ui/Card";

function formatTime(value) {
    if (!value) return "Just now";
    const date = new Date(value);
    if (Number.isNaN(date.valueOf())) return "Just now";
    return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(
        Math.round((date - Date.now()) / 86400000),
        "day"
    );
}

export function ActivityFeed({ activities }) {
    return (
        <Card className="min-h-72 overflow-hidden">
            <CardHeader className="border-b border-line">
                <CardTitle>Recent Activity</CardTitle>
                <p className="text-xs text-secondary">Live updates from your project stream</p>
            </CardHeader>
            <div className="px-5 py-2">
                {activities.length === 0 && (
                    <p className="py-8 text-sm text-secondary">
                        Activity will appear here as your team works.
                    </p>
                )}
                {activities.map((item, index) => (
                    <div
                        key={item.id}
                        className="relative flex items-start gap-3 py-3 before:absolute before:left-[15px] before:top-10 before:h-[calc(100%-20px)] before:w-px before:bg-line last:before:hidden"
                    >
                        <span className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary">
                            <span
                                className="material-symbols-outlined text-[17px]"
                                aria-hidden="true"
                            >
                                {item.icon || "timeline"}
                            </span>
                        </span>
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-ink">{item.title}</p>
                            <p className="mt-0.5 text-xs leading-5 text-secondary">
                                {item.description}
                            </p>
                        </div>
                        <time className="shrink-0 font-mono text-[10px] text-quiet">
                            {formatTime(item.at)}
                        </time>
                        <span className="sr-only">Activity {index + 1}</span>
                    </div>
                ))}
            </div>
        </Card>
    );
}
