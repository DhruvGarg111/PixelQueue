import * as React from "react";
import { Slot, Slottable } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
import { cn } from "../../lib/utils";

const buttonVariants = cva(
    "inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-[background-color,border-color,color,box-shadow,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-0 disabled:pointer-events-none disabled:opacity-50",
    {
        variants: {
            variant: {
                default:
                    "border border-primary bg-primary text-white shadow-sm shadow-primary/20 hover:border-primary-hover hover:bg-primary-hover",
                destructive:
                    "border border-danger bg-danger text-white shadow-sm hover:border-red-600 hover:bg-red-600",
                outline:
                    "border border-line-hover bg-surface/90 text-ink shadow-xs backdrop-blur-xs hover:border-primary/45 hover:bg-primary-subtle hover:text-primary",
                secondary:
                    "border border-line bg-muted/80 text-ink shadow-xs hover:border-line-hover hover:bg-muted",
                ghost: "border border-transparent bg-transparent text-secondary hover:bg-muted hover:text-ink",
                link: "border-transparent bg-transparent px-0 text-primary underline-offset-4 hover:underline",
                brand: "border border-transparent bg-gradient-to-r from-primary via-indigo-600 to-accent text-white shadow-sm shadow-primary/25 hover:opacity-95",
            },
            size: {
                default: "h-10 px-4 text-sm",
                sm: "h-9 px-3 text-xs",
                lg: "h-11 px-5 text-sm",
                icon: "h-9 w-9 p-0",
            },
        },
        defaultVariants: { variant: "default", size: "default" },
    }
);

const Button = React.forwardRef(
    (
        {
            className,
            variant,
            size,
            asChild = false,
            loading = false,
            children,
            disabled,
            ...props
        },
        ref
    ) => {
        const Comp = asChild ? Slot : "button";
        return (
            <Comp
                className={cn(buttonVariants({ variant, size }), className)}
                ref={ref}
                disabled={asChild ? undefined : disabled || loading}
                aria-busy={loading || undefined}
                {...props}
            >
                {loading && (
                    <span
                        className="material-symbols-outlined animate-spin text-[17px]"
                        aria-hidden="true"
                    >
                        progress_activity
                    </span>
                )}
                <Slottable>{children}</Slottable>
            </Comp>
        );
    }
);
Button.displayName = "Button";

// Shared variant exports intentionally live beside the component.
// eslint-disable-next-line react-refresh/only-export-components
export { Button, buttonVariants };
