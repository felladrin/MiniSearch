import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("./searchTokenHash", () => ({
  getSearchTokenHashOnce: vi.fn(),
}));

import { getFaviconSrc } from "./faviconUrls";
import { getSearchTokenHashOnce } from "./searchTokenHash";

describe("getFaviconSrc", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getSearchTokenHashOnce).mockResolvedValue("token-hash");
  });

  it("asks the endpoint for the result's origin, not its URL", async () => {
    const src = await getFaviconSrc("https://example.com/a/page?q=secret");

    const url = new URL(src as string);
    expect(url.pathname).toBe("/favicon");
    expect(url.searchParams.get("u")).toBe("https://example.com");
    expect(url.searchParams.get("token")).toBe("token-hash");
    expect(src).not.toContain("secret");
    expect(src).not.toContain("page");
  });

  it("keeps a port the site serves on", async () => {
    const src = await getFaviconSrc("http://localhost:8080/wiki/Entry");

    expect(new URL(src as string).searchParams.get("u")).toBe(
      "http://localhost:8080",
    );
  });

  it("returns null for a URL that has no origin to ask", async () => {
    expect(await getFaviconSrc("data:text/html,hello")).toBeNull();
    expect(await getFaviconSrc("not a url")).toBeNull();
    expect(getSearchTokenHashOnce).not.toHaveBeenCalled();
  });
});
