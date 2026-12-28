import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { ProductForm } from "@/components/products/product-form";
import { createProduct } from "@/app/actions/product-actions";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/app/actions/product-actions", () => ({
  createProduct: vi.fn(),
  updateProduct: vi.fn(),
}));

const localUrl = "/uploads/1733990000000-k3j9x2a1b.png";

function selectImage() {
  const input = screen.getByLabelText(/Upload image/) as HTMLInputElement;
  const file = new File(["png"], "photo.png", { type: "image/png" });
  fireEvent.change(input, { target: { files: [file] } });
}

function mockUploadResponse(status: number, body: unknown) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(JSON.stringify(body), { status }));
}

beforeEach(() => {
  vi.mocked(createProduct).mockResolvedValue(undefined as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("ProductForm image upload (#31)", () => {
  it("saves a product with the /uploads/... path returned by local storage", async () => {
    mockUploadResponse(201, { url: localUrl });
    render(<ProductForm />);

    fireEvent.change(screen.getByPlaceholderText("e.g. Espresso Coffee"), {
      target: { value: "Espresso" },
    });
    fireEvent.change(screen.getAllByPlaceholderText("0.00")[0], { target: { value: "3" } });
    selectImage();
    await waitFor(() =>
      expect(screen.getByAltText("Product preview")).toHaveAttribute("src", localUrl)
    );

    fireEvent.click(screen.getByRole("button", { name: "Add Product" }));

    await waitFor(() => expect(createProduct).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(createProduct).mock.calls[0][0] as FormData;
    expect(sent.get("imageUrl")).toBe(localUrl);
  });

  it("shows an error toast when the upload request fails", async () => {
    mockUploadResponse(500, { error: "Upload failed. Check your storage settings." });
    render(<ProductForm />);

    selectImage();

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("image_upload_failed"));
    expect(screen.queryByAltText("Product preview")).not.toBeInTheDocument();
  });

  it("shows an error toast when the upload request cannot be sent", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
    render(<ProductForm />);

    selectImage();

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("image_upload_failed"));
    expect(screen.getByText("Upload image")).toBeInTheDocument();
  });
});
