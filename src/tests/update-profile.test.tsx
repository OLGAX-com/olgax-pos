import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const { mockGetSession, mockUpdateUser, mockFindUnique } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockUpdateUser: vi.fn(),
  mockFindUnique: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: mockGetSession,
      updateUser: mockUpdateUser,
    },
  },
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    user: {
      findUnique: mockFindUnique,
    },
  },
}));

vi.mock("@/lib/create-user", () => ({
  createInternalUser: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { updateProfileAction } from "@/app/actions/user-actions";
import { EditProfileForm } from "@/components/settings/edit-profile-form";

const currentUser = {
  id: "user-1",
  name: "Old Name",
  email: "admin@example.com",
  role: "ADMIN",
  emailVerified: true,
};

describe("updateProfileAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({ user: currentUser });
    // better-auth 1.5.1 rejects any `email` in the updateUser body
    mockUpdateUser.mockImplementation(async ({ body }: { body: Record<string, unknown> }) => {
      if (body.email) throw new Error("Email can not be updated");
      return { status: true };
    });
    mockFindUnique.mockResolvedValue({ ...currentUser, name: "New Name" });
  });

  it("updates the name when the email is unchanged", async () => {
    const result = await updateProfileAction({
      name: "New Name",
      email: currentUser.email,
    });

    expect(result).toEqual({
      success: true,
      user: { ...currentUser, name: "New Name" },
    });
    expect(mockUpdateUser).toHaveBeenCalledTimes(1);
    expect(mockUpdateUser.mock.calls[0][0].body).toEqual({ name: "New Name" });
  });

  it("returns a readable error and does not send a changed email to better-auth", async () => {
    const result = await updateProfileAction({
      name: "New Name",
      email: "someone-else@example.com",
    });

    expect(result).toEqual({
      error: "Email cannot be changed from your profile. Ask an admin to update it.",
    });
    for (const [args] of mockUpdateUser.mock.calls) {
      expect(args.body).not.toHaveProperty("email");
    }
  });
});

describe("EditProfileForm", () => {
  afterEach(cleanup);

  it("shows the email as read-only", () => {
    render(
      <EditProfileForm
        open
        onOpenChange={vi.fn()}
        user={{ name: currentUser.name, email: currentUser.email }}
      />
    );

    const emailInput = screen.getByDisplayValue(currentUser.email);
    expect(emailInput).toHaveAttribute("readonly");
    expect(screen.getByDisplayValue(currentUser.name)).not.toHaveAttribute("readonly");
  });
});
