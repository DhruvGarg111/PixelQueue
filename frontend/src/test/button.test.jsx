import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "../components/ui/Button";

afterEach(cleanup);

describe("Button", () => {
    it("supports asChild without loading", () => {
        render(
            <Button asChild>
                <a href="/exports/example.zip">Download export</a>
            </Button>
        );

        expect(screen.getByRole("link", { name: "Download export" })).toHaveAttribute(
            "href",
            "/exports/example.zip"
        );
    });

    it("keeps asChild valid while showing its loading indicator", () => {
        render(
            <Button asChild loading>
                <a href="/exports/example.zip">Download export</a>
            </Button>
        );

        expect(screen.getByRole("link", { name: "Download export" })).toHaveAttribute(
            "aria-busy",
            "true"
        );
    });
});
