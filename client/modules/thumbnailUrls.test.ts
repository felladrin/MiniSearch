import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("./searchTokenHash", () => ({
  getSearchTokenHashOnce: vi.fn(),
}));

import { getSearchTokenHashOnce } from "./searchTokenHash";
import { getThumbnailSrc } from "./thumbnailUrls";

describe("getThumbnailSrc", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getSearchTokenHashOnce).mockResolvedValue("token-hash");
  });

  it("returns null for a result without a thumbnail", async () => {
    expect(await getThumbnailSrc("")).toBeNull();
    expect(getSearchTokenHashOnce).not.toHaveBeenCalled();
  });

  it("uses a cached data URL as is", async () => {
    const dataUrl = "data:image/jpeg;base64,ASDTQW";

    expect(await getThumbnailSrc(dataUrl)).toBe(dataUrl);
    expect(getSearchTokenHashOnce).not.toHaveBeenCalled();
  });

  it("wraps a thumbnail URL in the /thumbnail endpoint with the search token", async () => {
    const src = await getThumbnailSrc("https://thumbs.example.com/a.jpg");

    const url = new URL(src as string);
    expect(url.pathname).toBe("/thumbnail");
    expect(url.searchParams.get("u")).toBe("https://thumbs.example.com/a.jpg");
    expect(url.searchParams.get("token")).toBe("token-hash");
  });
});
