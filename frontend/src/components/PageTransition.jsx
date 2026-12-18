import { useLocation } from "react-router-dom";

export function PageTransition({ children }) {
    const location = useLocation();
    return (
        <div key={location.pathname} className="page-enter h-full min-h-0">
            {children}
        </div>
    );
}
