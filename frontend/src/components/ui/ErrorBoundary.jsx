import { Component } from "react";
import { Button } from "./Button";

/**
 * React error boundary that catches rendering errors in child components
 * and displays a styled fallback UI with retry capability.
 */
export class ErrorBoundary extends Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false, error: null };
    }

    static getDerivedStateFromError(error) {
        return { hasError: true, error };
    }

    componentDidCatch(error, info) {
        console.error("[ErrorBoundary]", error, info.componentStack);
    }

    handleRetry = () => {
        this.setState({ hasError: false, error: null });
    };

    render() {
        if (!this.state.hasError) return this.props.children;

        return (
            <div className="m-6 flex min-h-80 flex-col items-center justify-center rounded-xl border border-dashed border-danger-light bg-surface p-8 text-center shadow-sm">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-danger-light text-danger">
                    <span className="material-symbols-outlined text-[23px]" aria-hidden="true">
                        warning
                    </span>
                </div>
                <h3 className="mt-5 font-display text-lg font-semibold text-ink">
                    Something went wrong
                </h3>
                <p className="mt-2 max-w-md text-sm leading-6 text-secondary">
                    This workspace could not render. Try again, or return to the project list if the
                    problem continues.
                </p>
                {this.state.error && (
                    <pre className="mt-4 max-w-lg overflow-x-auto whitespace-pre-wrap break-all rounded-lg border border-danger-light bg-danger-light px-4 py-3 text-left font-mono text-[10px] text-danger">
                        {this.state.error.message || String(this.state.error)}
                    </pre>
                )}
                <Button onClick={this.handleRetry} className="mt-5">
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        refresh
                    </span>
                    Try again
                </Button>
            </div>
        );
    }
}
