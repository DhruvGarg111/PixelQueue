import { Toaster as SonnerToaster, toast as sonnerToast } from "sonner";

export function ToastProvider({ children }) {
    return (
        <>
            {children}
            <SonnerToaster
                position="bottom-right"
                closeButton
                richColors
                toastOptions={{
                    duration: 4200,
                    classNames: {
                        toast: "!rounded-xl !border-line !bg-surface !text-ink !shadow-lg",
                        description: "!text-secondary",
                    },
                }}
            />
        </>
    );
}

const toastApi = {
    toast: ({ title, description, tone = "info" }) => {
        if (tone === "success") return sonnerToast.success(title, { description });
        if (tone === "danger") return sonnerToast.error(title, { description });
        return sonnerToast(title, { description });
    },
};

// Hook and provider intentionally share the Sonner adapter module.
// eslint-disable-next-line react-refresh/only-export-components
export function useToast() {
    return toastApi;
}
