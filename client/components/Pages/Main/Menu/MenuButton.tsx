import { Button } from "@mantine/core";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useDrawerState } from "@/hooks/useDrawerState";
import { addLogEntry } from "@/modules/logEntries";

const MenuDrawer = lazy(() => import("./MenuDrawer"));

export default function MenuButton() {
  const { isDrawerOpen, openDrawer, closeDrawer } = useDrawerState(
    "User opened the menu",
    "User closed the menu",
  );
  const [isDrawerLoaded, setIsDrawerLoaded] = useState(false);

  const handleDrawerLoad = useCallback(() => {
    if (!isDrawerLoaded) {
      addLogEntry("Menu drawer loaded");
      setIsDrawerLoaded(true);
    }
  }, [isDrawerLoaded]);

  return (
    <>
      <Button
        size="xs"
        onClick={openDrawer}
        variant="default"
        loading={isDrawerOpen && !isDrawerLoaded}
      >
        Menu
      </Button>
      {(isDrawerOpen || isDrawerLoaded) && (
        <Suspense fallback={null}>
          <MenuDrawer onClose={closeDrawer} opened={isDrawerOpen} />
          <DrawerMountListener onMount={handleDrawerLoad} />
        </Suspense>
      )}
    </>
  );
}

/**
 * Mounts in the same Suspense boundary as the drawer, so it commits only once
 * the drawer can render. Watching the fallback unmount instead missed a button
 * mounted after the drawer's code had loaded: the home page and the results
 * page each have their own, and the second one never suspends, so it kept
 * showing as loading for as long as its drawer stayed open.
 */
function DrawerMountListener({ onMount }: { onMount: () => void }) {
  useEffect(() => {
    onMount();
  }, [onMount]);

  return null;
}
