import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CustomersClient } from "@/components/customers/customers-client";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("@/contexts/settings-context", () => ({
  useFormatCurrency: () => (value: number) => String(value),
}));

const DUPLICATE_ERROR = "Phone or email already in use";

const existingCustomer = {
  id: "cust-1",
  name: "Jane Doe",
  phone: "",
  email: "jane@example.com",
  notes: "",
  loyaltyPoints: 0,
  totalSpend: 0,
  lastVisit: null,
  visitCount: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubFetch() {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST" || init?.method === "PUT") {
      return jsonResponse({ error: DUPLICATE_ERROR }, 409);
    }
    return jsonResponse({
      customers: [existingCustomer],
      pagination: { totalPages: 1 },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function submitDuplicateCustomer() {
  fireEvent.change(screen.getByPlaceholderText("John Doe"), {
    target: { value: "John Doe" },
  });
  fireEvent.change(screen.getByPlaceholderText("john@example.com"), {
    target: { value: "jane@example.com" },
  });
  fireEvent.submit(screen.getByPlaceholderText("John Doe").closest("form") as HTMLFormElement);
  expect(await screen.findByText(DUPLICATE_ERROR)).toBeInTheDocument();
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CustomersClient create/edit dialog", () => {
  it("clears the duplicate email error when Add Customer is reopened", async () => {
    stubFetch();
    render(<CustomersClient />);
    await screen.findByText("Jane Doe");

    fireEvent.click(screen.getByRole("button", { name: "add" }));
    await submitDuplicateCustomer();

    fireEvent.click(screen.getByRole("button", { name: "cancel" }));
    expect(screen.queryByPlaceholderText("John Doe")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "add" }));
    expect(screen.getByPlaceholderText("John Doe")).toHaveValue("");
    expect(screen.getByPlaceholderText("john@example.com")).toHaveValue("");
    expect(screen.queryByText(DUPLICATE_ERROR)).not.toBeInTheDocument();
  });

  it("does not carry the error over into the Edit Customer dialog", async () => {
    stubFetch();
    render(<CustomersClient />);
    await screen.findByText("Jane Doe");

    fireEvent.click(screen.getByRole("button", { name: "add" }));
    await submitDuplicateCustomer();

    fireEvent.click(screen.getByRole("button", { name: "cancel" }));
    fireEvent.click(screen.getByTitle("Edit"));

    expect(screen.getByPlaceholderText("john@example.com")).toHaveValue("jane@example.com");
    expect(screen.queryByText(DUPLICATE_ERROR)).not.toBeInTheDocument();
  });

  it("keeps the error visible while the dialog stays open", async () => {
    stubFetch();
    render(<CustomersClient />);
    await screen.findByText("Jane Doe");

    fireEvent.click(screen.getByRole("button", { name: "add" }));
    await submitDuplicateCustomer();

    fireEvent.change(screen.getByPlaceholderText("Customer preferences..."), {
      target: { value: "Prefers email" },
    });
    expect(screen.getByText(DUPLICATE_ERROR)).toBeInTheDocument();
  });
});
