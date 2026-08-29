import { Link } from "react-router-dom";
import { Card, CardHeader, CardTitle } from "./ui/Card";
import { Badge } from "./ui/Badge";
import { ScrollArea } from "./ui/ScrollArea";

export function ImageGrid({ items, projectId }) {
    return (
        <Card className="overflow-hidden">
            <CardHeader className="flex-row items-center justify-between border-b border-line">
                <div>
                    <CardTitle>Recent Images</CardTitle>
                    <p className="mt-1 text-xs text-secondary">Status at a glance</p>
                </div>
                <Link
                    to={`/projects/${projectId}/annotate`}
                    className="text-xs font-semibold text-primary hover:text-primary-hover"
                >
                    Open annotator
                </Link>
            </CardHeader>
            {items.length === 0 ? (
                <div className="p-5 text-sm text-secondary">
                    Upload images to start building this project.
                </div>
            ) : (
                <ScrollArea orientation="horizontal" className="w-full">
                    <div className="flex w-max gap-3 p-4">
                        {items.map((item) => (
                            <Link
                                key={item.id}
                                to={`/projects/${projectId}/annotate`}
                                className="group w-44 shrink-0 overflow-hidden rounded-lg border border-line bg-surface transition-[border-color,box-shadow] hover:border-primary/40 hover:shadow-sm"
                            >
                                <div className="aspect-[4/3] overflow-hidden bg-muted">
                                    {item.image?.download_url ? (
                                        <img
                                            src={item.image.download_url}
                                            alt={item.image.original_filename || "Project image"}
                                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                                        />
                                    ) : (
                                        <div className="flex h-full items-center justify-center text-quiet">
                                            <span
                                                className="material-symbols-outlined text-[26px]"
                                                aria-hidden="true"
                                            >
                                                image
                                            </span>
                                        </div>
                                    )}
                                </div>
                                <div className="px-3 py-2.5">
                                    <div className="mb-2 flex items-center gap-1.5">
                                        <span
                                            className={`h-2 w-2 rounded-full ${item.status === "done" ? "bg-success" : "bg-warning"}`}
                                        />
                                        <Badge
                                            variant={
                                                item.status === "done"
                                                    ? "success"
                                                    : item.status === "in_review"
                                                      ? "warning"
                                                      : "secondary"
                                            }
                                            className="px-1.5 py-0.5 text-[9px]"
                                        >
                                            {item.status.replace("_", " ")}
                                        </Badge>
                                    </div>
                                    <p className="truncate font-mono text-[10px] text-secondary">
                                        {item.image?.original_filename ||
                                            `Image ${item.id.slice(0, 6)}`}
                                    </p>
                                </div>
                            </Link>
                        ))}
                    </div>
                </ScrollArea>
            )}
        </Card>
    );
}
