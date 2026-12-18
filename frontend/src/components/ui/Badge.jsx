import * as React from "react";
import { cva } from "class-variance-authority";
import { cn } from "../../lib/utils";

const badgeVariants = cva(
    "inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none",
    {
        variants: {
            variant: {
                default: "border-primary/20 bg-primary-subtle text-primary",
                secondary: "border-line bg-muted/80 text-secondary",
                destructive: "border-danger/20 bg-danger-light text-danger",
                outline: "border-line bg-surface/80 text-secondary backdrop-blur-xs",
                success: "border-success/20 bg-success-light text-success",
                warning: "border-warning/20 bg-warning-light text-warning",
                accent: "border-accent/20 bg-accent-subtle text-accent-hover",
                brand: "border-primary/25 bg-gradient-to-r from-primary-subtle to-accent-subtle text-primary font-semibold",
            },
        },
        defaultVariants: { variant: "default" },
    }
);

function Badge({ className, variant, ...props }) {
    return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

// Shared variant exports intentionally live beside the component.
// eslint-disable-next-line react-refresh/only-export-components
export { Badge, badgeVariants };
