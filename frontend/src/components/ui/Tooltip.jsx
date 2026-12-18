import * as TooltipPrimitive from "@radix-ui/react-tooltip";

export function Tooltip({ label, children, side = "right" }) {
    return (
        <TooltipPrimitive.Provider delayDuration={450}>
            <TooltipPrimitive.Root>
                <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
                <TooltipPrimitive.Portal>
                    <TooltipPrimitive.Content
                        side={side}
                        sideOffset={8}
                        className="z-[90] max-w-56 rounded-md bg-slate-900 px-2.5 py-1.5 font-mono text-[10px] font-medium text-white shadow-lg"
                        collisionPadding={8}
                    >
                        {label}
                        <TooltipPrimitive.Arrow className="fill-slate-900" />
                    </TooltipPrimitive.Content>
                </TooltipPrimitive.Portal>
            </TooltipPrimitive.Root>
        </TooltipPrimitive.Provider>
    );
}
