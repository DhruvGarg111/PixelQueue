import * as React from "react";
import { cn } from "../../lib/utils";

const Input = React.forwardRef(({ className, type, ...props }, ref) => (
    <input
        type={type}
        className={cn(
            "flex h-10 w-full rounded-lg border border-line-hover bg-surface px-3 py-2 text-sm text-ink shadow-xs outline-none transition-[border-color,box-shadow] placeholder:text-quiet focus:border-primary focus:shadow-focus disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-70",
            className
        )}
        ref={ref}
        {...props}
    />
));
Input.displayName = "Input";

export { Input };
