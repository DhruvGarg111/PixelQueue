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
                    "border border-primary bg-primary text-white shadow-sm hover:border-primary-hover hover:bg-primary-hover",
                destructive: "border border-danger bg-danger text-white shadow-sm hover:bg-red-700",
                outline:
                    "border border-line-hover bg-surface text-ink shadow-xs hover:border-primary/45 hover:bg-primary-subtle hover:text-primary",
                secondary:
                    "border border-line bg-muted text-ink shadow-xs hover:border-line-hover hover:bg-hover",
                ghost: "border border-transparent bg-transparent text-secondary hover:bg-hover hover:text-ink",
                link: "border-transparent bg-transparent px-0 text-primary underline-offset-4 hover:underline",
                brand: "border border-primary bg-primary text-white shadow-sm hover:border-primary-hover hover:bg-primary-hover",
            },
            size: {
                default: "h-10 px-4 text-sm",
                sm: "h-8 px-3 text-xs",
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
