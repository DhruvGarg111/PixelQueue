import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "../../lib/utils";

export function Tabs({ className, ...props }) {
    return <TabsPrimitive.Root className={cn("w-full", className)} {...props} />;
}

export function TabsList({ className, ...props }) {
    return (
        <TabsPrimitive.List
            className={cn("relative grid grid-cols-2 border-b border-line", className)}
            {...props}
        />
    );
}

export function TabsTrigger({ className, ...props }) {
    return (
        <TabsPrimitive.Trigger
            className={cn(
                "relative h-11 px-3 text-sm font-medium text-secondary outline-none transition-colors hover:text-ink data-[state=active]:text-primary after:absolute after:inset-x-0 after:bottom-[-1px] after:h-0.5 after:origin-center after:scale-x-0 after:bg-primary after:transition-transform after:duration-200 data-[state=active]:after:scale-x-100",
                className
            )}
            {...props}
        />
    );
}

export function TabsContent({ className, ...props }) {
    return <TabsPrimitive.Content className={cn("outline-none", className)} {...props} />;
}
