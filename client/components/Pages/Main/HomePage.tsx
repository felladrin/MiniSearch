import SearchForm from "@/components/Search/Form/SearchForm";
import { useHistoryRestore } from "@/hooks/useHistoryRestore";

import MenuButton from "./Menu/MenuButton";

export default function HomePage({
  query,
  updateQuery,
}: {
  query: string;
  updateQuery: (query: string) => void;
}) {
  // Picking a search in the menu's history leaves the home page for it.
  const { restoreSearch } = useHistoryRestore(updateQuery);

  return (
    <SearchForm
      query={query}
      updateQuery={updateQuery}
      additionalButtons={<MenuButton onSearchSelect={restoreSearch} />}
    />
  );
}
