import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { server, refresh, updateProfileAction } = vi.hoisted(() => {
  const server = { name: "Old Name" };
  return {
    server,
    refresh: vi.fn(),
    updateProfileAction: vi.fn(async ({ name }: { name: string }) => {
      server.name = name;
      return { success: true, user: { name, email: "admin@example.com" } };
    }),
  };
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/app/actions/user-actions", () => ({
  updateProfileAction,
  changePasswordAction: vi.fn(),
}));
vi.mock("@/lib/auth-client", () => ({
  useSession: () => {
    const [name, setName] = useState(server.name);
    return {
      data: { user: { name, email: "admin@example.com", role: "ADMIN" } },
      refetch: async () => setName(server.name),
    };
  },
}));

import ProfilePage from "@/app/(app)/settings/profile/page";

afterEach(cleanup);

it("shows the saved name on the page and refreshes the sidebar", async () => {
  render(<ProfilePage />);
  expect(screen.getByText("Old Name")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "edit" }));
  fireEvent.change(screen.getByDisplayValue("Old Name"), { target: { value: "New Name" } });
  fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

  expect(await screen.findByText("New Name")).toBeInTheDocument();
  expect(screen.queryByText("Old Name")).not.toBeInTheDocument();
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
});
