import * as React from "react";
import { cva } from "class-variance-authority";
import { cn } from "../../lib/utils";

const badgeVariants = cva(
    "inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none",
    {
        variants: {
            variant: {
                default: "border-primary-light bg-primary-light text-primary-hover",
                secondary: "border-line bg-muted text-secondary",
                destructive: "border-danger-light bg-danger-light text-danger",
                outline: "border-line-hover bg-surface text-secondary",
                success: "border-success-light bg-success-light text-success",
                warning: "border-warning-light bg-warning-light text-warning",
                brand: "border-primary-light bg-primary-light text-primary-hover",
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
