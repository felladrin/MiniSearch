import { MantineProvider } from "@mantine/core";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import AppDataDrawer from "./AppDataDrawer";

const collectStoredDataStats = vi.fn();

vi.mock("@/modules/storedDataStats", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/storedDataStats")>()),
  collectStoredDataStats: () => collectStoredDataStats(),
}));

vi.mock("./ClearDataButton", () => ({
  default: () => <button type="button">Clear all data</button>,
}));

function mockStats(stats: Record<string, unknown>) {
  collectStoredDataStats.mockResolvedValue({
    usageBytes: 5 * 1024 * 1024,
    quotaBytes: 1024 ** 3,
    localStorage: { keyCount: 3, bytes: 2048 },
    caches: [{ name: "wllama", entryCount: 2 }],
    databases: [
      {
        name: "History",
        tables: [
          { name: "searches", rowCount: 1 },
          { name: "chatHistory", rowCount: 0 },
        ],
      },
    ],
    ...stats,
  });
}

/** Renders the drawer and waits for the stats it read to be on screen. */
async function renderDrawer(expected: RegExp) {
  render(
    <MantineProvider env="test">
      <AppDataDrawer opened onClose={vi.fn()} />
    </MantineProvider>,
  );
  await screen.findByText(expected);
}

describe("AppDataDrawer", () => {
  beforeEach(() => {
    collectStoredDataStats.mockReset();
  });

  it("shows what the app holds, with the button that takes it away", async () => {
    mockStats({});
    await renderDrawer(
      /5\.0 MB used of 1\.0 GB allowed, downloaded models included\./,
    );

    expect(
      screen.getByText(
        /5\.0 MB used of 1\.0 GB allowed, downloaded models included/,
      ),
    ).toBeVisible();
    expect(screen.getByText(/^3 keys, 2\.0 KB/)).toBeVisible();
    expect(screen.getByText("wllama")).toBeVisible();
    expect(screen.getByText("2 files")).toBeVisible();
    expect(screen.getByText("History")).toBeVisible();
    expect(screen.getByText("searches")).toBeVisible();
    expect(screen.getByText("1 row")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Clear all data" }),
    ).toBeVisible();
  });

  it("says so when there is nothing stored", async () => {
    mockStats({
      caches: [],
      databases: [],
      localStorage: { keyCount: 0, bytes: 0 },
    });
    await renderDrawer(/A downloaded AI model is not kept/);

    expect(
      screen.getByText(
        /A downloaded AI model is not kept in the Cache Storage/,
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/No search, answer or chat is stored/),
    ).toBeVisible();
    expect(screen.getByText(/^0 keys, 0 B/)).toBeVisible();
  });

  it("says so when the browser will not report the storage used", async () => {
    mockStats({ usageBytes: null, quotaBytes: null });
    await renderDrawer(/The browser did not report/);

    expect(
      screen.getByText(/The browser did not report how much storage/),
    ).toBeVisible();
  });

  it("offers the button that clears the data even when the numbers cannot be read", async () => {
    collectStoredDataStats.mockRejectedValue(new Error("blocked"));
    render(
      <MantineProvider env="test">
        <AppDataDrawer opened onClose={vi.fn()} />
      </MantineProvider>,
    );

    expect(
      await screen.findByRole("button", { name: "Clear all data" }),
    ).toBeVisible();
  });

  it("refreshes the stats each time it opens", async () => {
    mockStats({});
    const onClose = vi.fn();
    const { rerender } = render(
      <MantineProvider env="test">
        <AppDataDrawer opened onClose={onClose} />
      </MantineProvider>,
    );
    await screen.findByText(/^3 keys, 2\.0 KB/);

    rerender(
      <MantineProvider env="test">
        <AppDataDrawer opened={false} onClose={onClose} />
      </MantineProvider>,
    );
    mockStats({ localStorage: { keyCount: 1, bytes: 1024 } });
    rerender(
      <MantineProvider env="test">
        <AppDataDrawer opened onClose={onClose} />
      </MantineProvider>,
    );

    expect(await screen.findByText(/^1 key, 1\.0 KB/)).toBeVisible();
    expect(collectStoredDataStats).toHaveBeenCalledTimes(2);
  });
});
