import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SuppliersClient } from "@/components/suppliers/suppliers-client";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SuppliersClient", () => {
  it("shows readable validation errors instead of [object Object]", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return jsonResponse(
          {
            error: {
              formErrors: [],
              fieldErrors: { email: ["Invalid email address"] },
            },
          },
          400
        );
      }
      return jsonResponse({ suppliers: [] });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<SuppliersClient />);
    fireEvent.click(await screen.findByRole("button", { name: /add/ }));
    fireEvent.change(screen.getByPlaceholderText("Supplier name"), {
      target: { value: "Temp Bakery" },
    });
    fireEvent.submit(
      screen.getByPlaceholderText("Supplier name").closest("form") as HTMLFormElement
    );

    expect(await screen.findByText(/Invalid email address/)).toBeInTheDocument();
    expect(screen.queryByText("[object Object]")).not.toBeInTheDocument();
  });
});
