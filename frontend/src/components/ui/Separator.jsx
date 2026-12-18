export function Separator({ orientation = "horizontal", className = "" }) {
    return (
        <div
            className={`${orientation === "vertical" ? "h-full w-px" : "h-px w-full"} bg-line ${className}`}
            role="separator"
        />
    );
}
