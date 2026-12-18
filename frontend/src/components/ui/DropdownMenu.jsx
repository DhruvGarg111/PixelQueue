import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { cn } from "../../lib/utils";

// Radix primitive aliases are component exports.
// eslint-disable-next-line react-refresh/only-export-components
export const DropdownMenu = DropdownMenuPrimitive.Root;
// eslint-disable-next-line react-refresh/only-export-components
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;

export function DropdownMenuContent({
    className,
    sideOffset = 8,
    align = "end",
    children,
    ...props
}) {
    return (
        <DropdownMenuPrimitive.Portal>
            <DropdownMenuPrimitive.Content
                align={align}
                sideOffset={sideOffset}
                className={cn(
                    "z-50 min-w-52 rounded-lg border border-line bg-surface p-1.5 text-ink shadow-lg",
                    className
                )}
                {...props}
            >
                {children}
            </DropdownMenuPrimitive.Content>
        </DropdownMenuPrimitive.Portal>
    );
}

export function DropdownMenuItem({ className, children, ...props }) {
    return (
        <DropdownMenuPrimitive.Item
            className={cn(
                "flex cursor-default select-none items-center gap-2 rounded-md px-3 py-2 text-sm text-secondary outline-none transition-colors data-[highlighted]:bg-muted data-[highlighted]:text-ink",
                className
            )}
            {...props}
        >
            {children}
        </DropdownMenuPrimitive.Item>
    );
}
