import * as ProgressPrimitive from "@radix-ui/react-progress";
import { cn } from "../../lib/utils";

export function Progress({ value = 0, className }) {
    const normalizedValue = Math.max(0, Math.min(100, value));
    return (
        <ProgressPrimitive.Root
            value={normalizedValue}
            className={cn("relative h-2 overflow-hidden rounded-full bg-muted", className)}
        >
            <ProgressPrimitive.Indicator
                className="h-full w-full rounded-full bg-primary transition-transform duration-500"
                style={{ transform: `translateX(-${100 - normalizedValue}%)` }}
            />
        </ProgressPrimitive.Root>
    );
}
