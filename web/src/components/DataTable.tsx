import { useEffect, useRef } from "react";
import {
  TabulatorFull as Tabulator,
  type ColumnDefinition,
  type EventCallBackMethods,
  type Options,
} from "tabulator-tables";
import "tabulator-tables/dist/css/tabulator_simple.min.css";

type TableEvents = {
  [K in keyof EventCallBackMethods]?: EventCallBackMethods[K];
};

export interface DataTableProps<T extends Record<string, unknown>> {
  data: T[];
  columns: ColumnDefinition[];
  options?: Omit<Options, "data" | "columns">;
  events?: TableEvents;
  onRowClick?: (row: T) => void;
  className?: string;
  emptyText?: string;
}

/**
 * Thin React wrapper around Tabulator for sortable/filterable data grids.
 */
export function DataTable<T extends Record<string, unknown>>({
  data,
  columns,
  options,
  events,
  onRowClick,
  className,
  emptyText = "No records",
}: DataTableProps<T>) {
  const hostRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<Tabulator | null>(null);
  const onRowClickRef = useRef(onRowClick);
  const eventsRef = useRef(events);
  const columnsRef = useRef(columns);
  const dataRef = useRef(data);
  const optionsRef = useRef(options);
  const emptyTextRef = useRef(emptyText);

  onRowClickRef.current = onRowClick;
  eventsRef.current = events;
  columnsRef.current = columns;
  dataRef.current = data;
  optionsRef.current = options;
  emptyTextRef.current = emptyText;

  useEffect(() => {
    if (!hostRef.current) {
      return;
    }

    const table = new Tabulator(hostRef.current, {
      data: dataRef.current,
      columns: columnsRef.current,
      layout: "fitColumns",
      reactiveData: false,
      pagination: true,
      paginationMode: "local",
      paginationSize: 10,
      paginationSizeSelector: [5, 10, 25, 50],
      movableColumns: true,
      placeholder: emptyTextRef.current,
      height: "420px",
      ...optionsRef.current,
    });

    table.on("rowClick", (_event, row) => {
      const handler = onRowClickRef.current;
      if (!handler) {
        return;
      }
      handler(row.getData() as T);
    });

    const initialEvents = eventsRef.current;
    if (initialEvents) {
      (Object.keys(initialEvents) as Array<keyof EventCallBackMethods>).forEach((eventName) => {
        table.on(eventName, ((...args: unknown[]) => {
          const latest = eventsRef.current?.[eventName] as
            | ((...callbackArgs: unknown[]) => void)
            | undefined;
          latest?.(...args);
        }) as EventCallBackMethods[typeof eventName]);
      });
    }

    tableRef.current = table;

    return () => {
      table.destroy();
      tableRef.current = null;
    };
  }, []);

  useEffect(() => {
    const table = tableRef.current;
    if (!table) {
      return;
    }
    void table.setColumns(columns);
  }, [columns]);

  useEffect(() => {
    const table = tableRef.current;
    if (!table) {
      return;
    }
    void table.replaceData(data);
  }, [data]);

  return <div ref={hostRef} className={className ?? "data-table"} />;
}
