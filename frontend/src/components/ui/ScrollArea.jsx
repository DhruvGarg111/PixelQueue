import * as ScrollAreaPrimitive from "@radix-ui/react-scroll-area";
import { cn } from "../../lib/utils";

export function ScrollArea({ className, children, orientation = "vertical", ...props }) {
    return (
        <ScrollAreaPrimitive.Root className={cn("relative overflow-hidden", className)} {...props}>
            <ScrollAreaPrimitive.Viewport className="h-full w-full rounded-[inherit]">
                {children}
            </ScrollAreaPrimitive.Viewport>
            <ScrollAreaPrimitive.Scrollbar
                orientation={orientation}
                className={cn(
                    "flex touch-none select-none p-px transition-colors",
                    orientation === "vertical" ? "h-full w-2.5" : "h-2.5 flex-col"
                )}
            >
                <ScrollAreaPrimitive.Thumb className="relative flex-1 rounded-full bg-line-hover" />
            </ScrollAreaPrimitive.Scrollbar>
            <ScrollAreaPrimitive.Corner />
        </ScrollAreaPrimitive.Root>
    );
}
