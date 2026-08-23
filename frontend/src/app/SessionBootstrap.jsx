import { useEffect } from "react";
import { getMe } from "../api";
import { useAuthStore } from "../store/authStore";

/**
 * Restores the session once on first render (and after a reset).
 * When the API reports no active session, the auth store is cleared,
 * which lets route guards redirect to the sign-in page.
 */
export function useSessionBootstrap() {
    const bootstrapped = useAuthStore((s) => s.bootstrapped);
    const setMe = useAuthStore((s) => s.setMe);
    const clear = useAuthStore((s) => s.clear);

    useEffect(() => {
        if (bootstrapped) {
            return;
        }

        let active = true;
        getMe()
            .then((nextMe) => {
                if (active) {
                    setMe(nextMe);
                }
            })
            .catch(() => {
                if (active) {
                    clear();
                }
            });

        return () => {
            active = false;
        };
    }, [bootstrapped, clear, setMe]);
}
