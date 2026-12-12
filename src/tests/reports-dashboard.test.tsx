import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ReportsDashboard } from "@/components/reports/reports-dashboard";

vi.mock("next-intl", () => ({
  useTranslations: (namespace: string) => (key: string) => `${namespace}.${key}`,
}));

vi.mock("@/contexts/settings-context", () => ({
  useFormatCurrency: () => (value: number) => `$${value}`,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function createDeferredResponse() {
  const state: { resolve?: (response: { json: () => Promise<unknown> }) => void } = {};
  const promise = new Promise<{ json: () => Promise<unknown> }>((resolve) => {
    state.resolve = resolve;
  });

  return {
    promise,
    resolve: (body: unknown) => state.resolve?.({ json: async () => body }),
  };
}

function reportResponse(revenue: number, grossProfit: number) {
  return {
    summary: {
      revenue,
      grossProfit,
      transactions: 1,
      tips: 0,
      avgTransaction: revenue,
      voidedCount: 0,
      refundCount: 0,
      refundTotal: 0,
      tax: 0,
      refundTax: 0,
      customerVisits: 0,
    },
    revenueByDay: [],
    pieData: [],
    topProducts: [],
    lowStock: [],
  };
}

describe("ReportsDashboard", () => {
  it("keeps the newest report when an older request resolves later", async () => {
    const first = createDeferredResponse();
    const second = createDeferredResponse();
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    vi.stubGlobal("fetch", fetchMock);

    render(<ReportsDashboard />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "reports.this_week" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    second.resolve(reportResponse(20, 222));
    await screen.findByText("$222");
    first.resolve(reportResponse(10, 111));
    await waitFor(() => expect(screen.getByText("$222")).toBeTruthy());

    expect(screen.queryByText("$111")).toBeNull();
  });
});
