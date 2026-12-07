import {
  Badge,
  Center,
  Divider,
  Drawer,
  type DrawerProps,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Text,
} from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { useEffect, useState } from "react";
import { formatBytes } from "@/modules/formatBytes";
import {
  collectStoredDataStats,
  type StoredDataStats,
} from "@/modules/storedDataStats";
import ClearDataButton from "./ClearDataButton";

/**
 * What the app holds in this browser, and the one button that takes all of it
 * away. Read when the drawer opens rather than kept up to date: the numbers are
 * a snapshot of the moment you looked.
 */
export default function AppDataDrawer(drawerProps: DrawerProps) {
  const [stats, setStats] = useState<StoredDataStats | null>(null);
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    let isCurrent = true;

    collectStoredDataStats().then((collected) => {
      if (isCurrent) setStats(collected);
    });

    return () => {
      isCurrent = false;
    };
  }, []);

  return (
    <Drawer
      {...drawerProps}
      position="right"
      size="md"
      title="App Data"
      transitionProps={{
        transition: "slide-left",
        duration: shouldReduceMotion ? 0 : 250,
        timingFunction: "ease-out",
      }}
    >
      <ScrollArea>
        <Stack gap="md">
          {stats === null ? (
            <Center py="xl">
              <Loader color="gray" type="bars" />
            </Center>
          ) : (
            <>
              <Stack gap="xs">
                <Text size="sm" fw={500}>
                  Storage used by this site
                </Text>
                <Text size="xs" c="dimmed">
                  {stats.usageBytes === null
                    ? "The browser did not report how much storage this site uses."
                    : `${formatBytes(stats.usageBytes)}${
                        stats.quotaBytes === null
                          ? ""
                          : ` of ${formatBytes(stats.quotaBytes)} available`
                      }.`}
                </Text>
              </Stack>

              <Divider />

              <Stack gap="xs">
                <Text size="sm" fw={500}>
                  localStorage
                </Text>
                <Text size="xs" c="dimmed">
                  {`${stats.localStorage.keyCount} ${
                    stats.localStorage.keyCount === 1 ? "key" : "keys"
                  }, ${formatBytes(
                    stats.localStorage.bytes,
                  )} — settings, access key and other small values.`}
                </Text>
              </Stack>

              <Stack gap="xs">
                <Text size="sm" fw={500}>
                  Cache Storage
                </Text>
                {stats.caches.length === 0 ? (
                  <Text size="xs" c="dimmed">
                    Empty. Nothing is cached, so no AI model is downloaded.
                  </Text>
                ) : (
                  stats.caches.map((cache) => (
                    <Group key={cache.name} gap="xs">
                      <Text size="xs" c="dimmed" style={{ flex: 1 }} truncate>
                        {cache.name}
                      </Text>
                      <Badge variant="outline" size="sm">
                        {`${cache.entryCount} ${
                          cache.entryCount === 1 ? "file" : "files"
                        }`}
                      </Badge>
                    </Group>
                  ))
                )}
              </Stack>

              <Stack gap="xs">
                <Text size="sm" fw={500}>
                  Databases
                </Text>
                {stats.databases.length === 0 ? (
                  <Text size="xs" c="dimmed">
                    Empty. No search, answer or chat is stored.
                  </Text>
                ) : (
                  stats.databases.map((database) => (
                    <Stack key={database.name} gap={2}>
                      <Text size="xs" fw={500}>
                        {database.name}
                      </Text>
                      {database.tables.map((table) => (
                        <Group key={table.name} gap="xs">
                          <Text size="xs" c="dimmed" style={{ flex: 1 }}>
                            {table.name}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {`${table.rowCount} ${
                              table.rowCount === 1 ? "row" : "rows"
                            }`}
                          </Text>
                        </Group>
                      ))}
                    </Stack>
                  ))
                )}
              </Stack>

              <Divider />

              <ClearDataButton />
            </>
          )}
        </Stack>
      </ScrollArea>
    </Drawer>
  );
}
