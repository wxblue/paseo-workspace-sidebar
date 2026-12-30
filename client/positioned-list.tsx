import { FlatList } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { FlatList as NativeList, FlatListProps } from "react-native";
import type { HostHeader, TreeRow } from "./tree";

type Row = TreeRow | HostHeader;
export type Locate = { key: string; manual: boolean; path: string[] };

export function PositionedList({ data, compact, request, renderRow, empty }: {
  data: readonly Row[];
  compact: boolean;
  request: Locate | null;
  renderRow(row: Row, flash: boolean): ReactElement | null;
  empty: ReactElement;
}) {
  const list = useRef<NativeList<Row>>(null);
  const viewport = useRef({ y: 0, height: 0 });
  const [ready, setReady] = useState(false);
  const [flash, setFlash] = useState<string>();
  const handled = useRef<Locate | null>(null);
  const metrics = useMemo(() => {
    let offset = 0;
    return data.map((row, index) => {
      const length = "ref" in row ? (compact ? 44 : 32) : (compact ? 49 : 35);
      const entry = { length, offset, index };
      offset += length;
      return entry;
    });
  }, [data, compact]);
  const index = request && handled.current !== request
    ? data.findIndex(row => "ref" in row && row.ref.key === request.key) : -1;
  const { offset, length } = metrics[index] ?? {};
  useEffect(() => {
    if (!ready || !request || index < 0 || handled.current === request) return;
    const timer = setTimeout(() => {
      if (!list.current) return;
      const { y, height } = viewport.current;
      if (request.manual || offset < y || offset + length > y + height) {
        list.current.scrollToIndex({ index, animated: false, viewPosition: 0.5 });
      }
      handled.current = request;
      if (request.manual) setFlash(request.key);
    }, 25);
    return () => clearTimeout(timer);
  }, [index, offset, length, ready, request]);
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(undefined), 1100);
    return () => clearTimeout(timer);
  }, [flash, request]);
  const scroll: FlatListProps<Row>["onScroll"] = event => { viewport.current.y = event.nativeEvent.contentOffset.y; };
  return <FlatList<Row> ref={list} data={data} keyExtractor={row => "ref" in row ? row.ref.key : row.key}
    onLayout={event => { viewport.current.height = event.nativeEvent.layout.height; setReady(true); }}
    onScroll={scroll} scrollEventThrottle={32} getItemLayout={(_, index) => metrics[index]}
    contentContainerStyle={{ paddingHorizontal: 6, paddingBottom: 12 }} keyboardShouldPersistTaps="handled"
    ListEmptyComponent={empty} renderItem={({ item }) => renderRow(item, "ref" in item && flash === item.ref.key)} />;
}
