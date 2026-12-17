import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
    plugins: [react()],
    server: {
        host: true,
        port: 5173,
        proxy: {
            "/api": {
                target: "http://localhost:8000",
                changeOrigin: true,
                // SSE needs unbuffered pass-through or EventSource stalls.
                configure: (proxy) => {
                    proxy.on("proxyRes", (proxyRes) => {
                        if (
                            (proxyRes.headers["content-type"] || "").includes("text/event-stream")
                        ) {
                            proxyRes.headers["cache-control"] = "no-cache";
                            proxyRes.headers["x-accel-buffering"] = "no";
                        }
                    });
                },
            },
        },
    },
    test: {
        environment: "jsdom",
        setupFiles: "./src/test/setup.js",
    },
    build: {
        rollupOptions: {
            maxParallelFileOps: 2,
            output: {
                manualChunks(id) {
                    if (
                        id.includes("node_modules/konva") ||
                        id.includes("node_modules/react-konva") ||
                        id.includes("node_modules/use-image")
                    ) {
                        return "canvas";
                    }
                    if (
                        id.includes("node_modules/react-router-dom") ||
                        id.includes("node_modules/@remix-run")
                    ) {
                        return "routing";
                    }
                    if (id.includes("node_modules/zustand")) {
                        return "state";
                    }
                },
            },
        },
    },
});
