import * as AvatarPrimitive from "@radix-ui/react-avatar";
import { cn } from "../../lib/utils";

export function Avatar({ name = "A", src, className }) {
    const initials =
        name
            .trim()
            .split(/\s+/)
            .slice(0, 2)
            .map((part) => part[0])
            .join("")
            .toUpperCase() || "A";
    return (
        <AvatarPrimitive.Root
            className={cn(
                "inline-flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-primary-light bg-primary-subtle",
                className
            )}
        >
            {src && (
                <AvatarPrimitive.Image
                    src={src}
                    alt={name}
                    className="h-full w-full object-cover"
                />
            )}
            <AvatarPrimitive.Fallback className="flex h-full w-full items-center justify-center font-display text-[11px] font-semibold text-primary">
                {initials}
            </AvatarPrimitive.Fallback>
        </AvatarPrimitive.Root>
    );
}
