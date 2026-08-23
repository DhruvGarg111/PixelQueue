/** @type {import('tailwindcss').Config} */
export default {
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    darkMode: "class",
    theme: {
        extend: {
            fontFamily: {
                sans: ['"Inter"', 'sans-serif'],
                display: ['"Space Grotesk"', '"Inter"', 'sans-serif'],
                mono: ['"JetBrains Mono"', 'monospace'],
            },
            colors: {
                // Dark theme token set
                "primary": "#0ddff2",
                "background-light": "#f5f8f8",
                "background-dark": "#102122",
            },
            borderRadius: {
                // Two principal radii: controls (8px) and panels (16px)
                "sm": "4px",
                "DEFAULT": "8px",
                "md": "8px",
                "lg": "8px",
                "xl": "16px",
                "2xl": "16px",
                "3xl": "16px",
                "full": "9999px"
            }
        },
    },
    plugins: [],
}
