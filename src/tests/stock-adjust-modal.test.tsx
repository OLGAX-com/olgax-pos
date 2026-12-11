import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import { StockAdjustModal } from "@/components/products/stock-adjust-modal";
import { POST } from "@/app/api/stock-adjustments/route";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(),
    },
  },
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: vi.fn(),
    stockAdjustment: { create: vi.fn() },
    product: { updateMany: vi.fn(), findUnique: vi.fn() },
  },
}));

function renderModal() {
  const onClose = vi.fn();
  render(
    <StockAdjustModal
      productId="prod-1"
      productName="Espresso"
      currentStock={20}
      onClose={onClose}
    />
  );
  return { onClose };
}

function submit(reason: string, qty: string) {
  fireEvent.change(screen.getByRole("combobox"), { target: { value: reason } });
  fireEvent.change(screen.getByPlaceholderText("e.g. 10"), { target: { value: qty } });
  fireEvent.click(screen.getByRole("button", { name: "Apply" }));
}

function mockFetchJson(status: number, body: unknown) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

function sentBody(fetchSpy: ReturnType<typeof mockFetchJson>): string {
  return (fetchSpy.mock.calls[0][1] as RequestInit).body as string;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("StockAdjustModal", () => {
  it("sends a positive delta for received stock", async () => {
    const fetchSpy = mockFetchJson(200, { adjustment: {} });
    const { onClose } = renderModal();

    submit("RECEIVED", "5");

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(JSON.parse(sentBody(fetchSpy))).toEqual({
      productId: "prod-1",
      delta: 5,
      reason: "RECEIVED",
    });
  });

  it("sends a negative delta for damaged stock", async () => {
    const fetchSpy = mockFetchJson(200, { adjustment: {} });
    const { onClose } = renderModal();

    submit("DAMAGED", "3");

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(JSON.parse(sentBody(fetchSpy))).toMatchObject({ delta: -3, reason: "DAMAGED" });
  });

  it("sends a body the stock-adjustments API accepts", async () => {
    const fetchSpy = mockFetchJson(200, { adjustment: {} });
    const { onClose } = renderModal();
    submit("RECEIVED", "5");
    await waitFor(() => expect(onClose).toHaveBeenCalled());

    vi.mocked(auth.api.getSession).mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
    } as never);
    vi.mocked(prisma.$transaction).mockImplementation(((fn: (tx: typeof prisma) => unknown) =>
      fn(prisma)) as never);
    vi.mocked(prisma.product.updateMany).mockResolvedValue({ count: 1 });
    vi.mocked(prisma.stockAdjustment.create).mockResolvedValue({ id: "adj-1" } as never);

    const response = await POST(
      new NextRequest("http://localhost/api/stock-adjustments", {
        method: "POST",
        body: sentBody(fetchSpy),
      })
    );

    expect(response.status).toBe(200);
    expect(prisma.product.updateMany).toHaveBeenCalledWith({
      where: { id: "prod-1" },
      data: { stock: { increment: 5 } },
    });
  });

  it("shows validation errors from the API as text", async () => {
    mockFetchJson(400, {
      error: { formErrors: [], fieldErrors: { delta: ["Invalid input"] } },
    });
    const { onClose } = renderModal();

    submit("RECEIVED", "5");

    expect(await screen.findByText("Invalid input")).toBeInTheDocument();
    expect(screen.queryByText("[object Object]")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows string errors from the API as they are", async () => {
    mockFetchJson(403, { error: "Forbidden" });
    renderModal();

    submit("RECEIVED", "5");

    expect(await screen.findByText("Forbidden")).toBeInTheDocument();
  });

  it("shows the API's insufficient stock message", async () => {
    mockFetchJson(400, { error: "Insufficient stock: cannot remove 21, only 20 available" });
    const { onClose } = renderModal();

    submit("DAMAGED", "21");

    expect(
      await screen.findByText("Insufficient stock: cannot remove 21, only 20 available")
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("falls back to a generic message when the error body is not JSON", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<html>Bad Gateway</html>", { status: 502 })
    );
    renderModal();

    submit("RECEIVED", "5");

    expect(await screen.findByText("Failed to save adjustment")).toBeInTheDocument();
  });
});
