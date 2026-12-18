import { ScrollArea } from "./ui/ScrollArea";
import { cn } from "../lib/utils";

export function ImageThumbnails({ items, currentImageId, onSelect, loading }) {
    if (loading)
        return (
            <div className="flex gap-2 overflow-hidden">
                {[1, 2, 3, 4].map((item) => (
                    <div key={item} className="skeleton-shimmer h-14 w-16 shrink-0 rounded-lg" />
                ))}
            </div>
        );
    if (!items.length) return <p className="text-xs text-quiet">No image queue yet.</p>;
    return (
        <ScrollArea orientation="horizontal" className="w-full">
            <div className="flex w-max gap-2 pb-2">
                {items.map((item, index) => (
                    <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelect(item)}
                        aria-label={`Open image ${index + 1}`}
                        className={cn(
                            "group relative h-14 w-16 shrink-0 overflow-hidden rounded-lg border border-line bg-muted transition-colors hover:border-primary/45",
                            item.image_id === currentImageId && "border-primary shadow-focus"
                        )}
                    >
                        {item.image?.download_url ? (
                            <img
                                src={item.image.download_url}
                                alt=""
                                className="h-full w-full object-cover"
                            />
                        ) : (
                            <span className="flex h-full items-center justify-center text-quiet">
                                <span
                                    className="material-symbols-outlined text-[19px]"
                                    aria-hidden="true"
                                >
                                    image
                                </span>
                            </span>
                        )}
                        <span
                            className={cn(
                                "absolute bottom-1 left-1 flex h-4 min-w-4 items-center justify-center rounded bg-slate-900/75 px-1 font-mono text-[9px] text-white backdrop-blur-xs",
                                item.image_id === currentImageId && "bg-primary"
                            )}
                        >
                            {index + 1}
                        </span>
                    </button>
                ))}
            </div>
        </ScrollArea>
    );
}
