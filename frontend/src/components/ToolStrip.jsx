import { useAnnotationStore } from "../store/annotationStore";
import { ToolButton } from "./ToolButton";

const TOOLS = [
    { id: "select", label: "Select", shortcut: "V", icon: "arrow_selector_tool" },
    { id: "bbox", label: "Bounding box", shortcut: "B", icon: "select_all" },
    { id: "polygon", label: "Polygon", shortcut: "P", icon: "polyline" },
];

export function ToolStrip() {
    const tool = useAnnotationStore((state) => state.tool);
    const setTool = useAnnotationStore((state) => state.setTool);
    return (
        <aside
            className="flex w-14 shrink-0 flex-col items-center gap-2.5 border-r border-line bg-surface/85 py-4 shadow-xs backdrop-blur-md"
            aria-label="Annotation tools"
        >
            <div className="flex flex-col items-center gap-2">
                {TOOLS.map((item) => (
                    <ToolButton
                        key={item.id}
                        {...item}
                        active={tool === item.id}
                        onClick={() => setTool(item.id)}
                    />
                ))}
            </div>
        </aside>
    );
}
