import { useEffect, useRef } from "react";
import { TabulatorFull } from "tabulator-tables";
import type { DriverRecord } from "@logistic-pdf/shared-types";
import type { OhhoFillSheetRow } from "../lib/ohho-format";
import {
  applyDriverPrefill,
  applySpreadsheetPaste,
  isSpreadsheetClipboard,
  type FillColumn,
} from "../lib/fill-rows";
import "tabulator-tables/dist/css/tabulator.min.css";

interface FillSheetTableProps {
  columns: FillColumn[];
  rows: OhhoFillSheetRow[];
  drivers: DriverRecord[];
  fillingId: string | null;
  onRowsChange: (rows: OhhoFillSheetRow[]) => void;
  onFillRow: (row: OhhoFillSheetRow) => void;
}

function toTableData(rows: OhhoFillSheetRow[], columns: FillColumn[]): Record<string, string>[] {
  return rows.map((row) => {
    const data: Record<string, string> = { id: row.id };
    for (const column of columns) {
      data[column.key] = row.values[column.key] ?? "";
    }
    return data;
  });
}

function fromTableData(data: Record<string, string>[], columns: FillColumn[]): OhhoFillSheetRow[] {
  return data.map((item) => {
    const values: Record<string, string> = {};
    for (const column of columns) {
      values[column.key] = item[column.key] ?? "";
    }
    return {
      id: item.id || crypto.randomUUID(),
      values,
    };
  });
}

function pasteOrigin(table: TabulatorFull, columns: FillColumn[]): { row: number; col: number } {
  const range = table.getRanges?.()?.[0];
  if (!range?.getTopEdge || !range.getLeftEdge) {
    return { row: 0, col: 0 };
  }
  return {
    row: Math.max(0, range.getTopEdge()),
    col: Math.max(0, Math.min(columns.length - 1, range.getLeftEdge() - 1)),
  };
}

function sameSheet(left: OhhoFillSheetRow[], right: OhhoFillSheetRow[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  return left.every((row, index) => {
    const other = right[index];
    if (!other || row.id !== other.id) {
      return false;
    }
    const keys = new Set([...Object.keys(row.values), ...Object.keys(other.values)]);
    for (const key of keys) {
      if ((row.values[key] ?? "") !== (other.values[key] ?? "")) {
        return false;
      }
    }
    return true;
  });
}

function withDriverPrefill(
  rows: OhhoFillSheetRow[],
  columns: FillColumn[],
  drivers: DriverRecord[],
): OhhoFillSheetRow[] {
  return rows.map((row) => ({
    ...row,
    values: applyDriverPrefill(columns, row.values, drivers),
  }));
}

function isEditingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

export function FillSheetTable({
  columns,
  rows,
  drivers,
  fillingId,
  onRowsChange,
  onFillRow,
}: FillSheetTableProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<TabulatorFull | null>(null);
  const rowsRef = useRef(rows);
  const columnsRef = useRef(columns);
  const driversRef = useRef(drivers);
  const fillingIdRef = useRef(fillingId);
  const onRowsChangeRef = useRef(onRowsChange);
  const onFillRowRef = useRef(onFillRow);

  rowsRef.current = rows;
  columnsRef.current = columns;
  driversRef.current = drivers;
  fillingIdRef.current = fillingId;
  onRowsChangeRef.current = onRowsChange;
  onFillRowRef.current = onFillRow;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }

    let disposed = false;
    let table: TabulatorFull | null = null;

    const onPaste = (event: ClipboardEvent): void => {
      const live = tableRef.current;
      if (!live) {
        return;
      }
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (!text) {
        return;
      }
      if (isEditingTarget(event.target) && !isSpreadsheetClipboard(text)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const origin = pasteOrigin(live, columnsRef.current);
      const next = applySpreadsheetPaste({
        columns: columnsRef.current,
        rows: rowsRef.current,
        text,
        startRow: origin.row,
        startCol: origin.col,
        drivers: driversRef.current,
      });
      onRowsChangeRef.current(next);
      void live.setData(toTableData(next, columnsRef.current)).catch(() => undefined);
    };

    const frame = window.requestAnimationFrame(() => {
      if (disposed || !hostRef.current) {
        return;
      }
      table = new TabulatorFull(host, {
        data: toTableData(rowsRef.current, columnsRef.current),
        layout: "fitDataStretch",
        height: "420px",
        placeholder: "Paste rows from Excel or Google Sheets",
        editTriggerEvent: "click",
        selectableRange: 1,
        selectableRangeColumns: true,
        selectableRangeRows: true,
        clipboard: "copy",
        clipboardCopyStyled: false,
        clipboardCopyConfig: { columnHeaders: true },
        columns: [
          {
            title: "#",
            formatter: "rownum",
            width: 44,
            hozAlign: "center",
            headerSort: false,
            frozen: true,
            clipboard: false,
          },
          ...columnsRef.current.map((column) => ({
            title: column.title,
            field: column.key,
            editor: "input",
            headerSort: false,
            minWidth: 140,
          })),
          {
            title: "",
            field: "_fill",
            width: 72,
            headerSort: false,
            clipboard: false,
            formatter: (cell) => {
              const id = cell.getRow().getData().id;
              const label = fillingIdRef.current === id ? "Filling" : "Fill";
              return `<button type="button" class="fill-sheet-row-btn">${label}</button>`;
            },
            cellClick: (_event, cell) => {
              const data = cell.getRow().getData();
              const row = fromTableData([data], columnsRef.current)[0];
              if (row) {
                onFillRowRef.current(row);
              }
            },
          },
        ],
      });
      if (disposed) {
        table.destroy();
        return;
      }
      tableRef.current = table;
      const commitEdits = (): void => {
        const live = tableRef.current;
        if (!live) {
          return;
        }
        const columnsNow = columnsRef.current;
        const current = fromTableData(live.getData(), columnsNow);
        const next = withDriverPrefill(current, columnsNow, driversRef.current);
        onRowsChangeRef.current(next);
        if (!sameSheet(current, next)) {
          void live.setData(toTableData(next, columnsNow)).catch(() => undefined);
        }
      };
      table.on?.("cellEdited", commitEdits);
    });

    host.addEventListener("paste", onPaste, true);
    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      host.removeEventListener("paste", onPaste, true);
      tableRef.current = null;
      table?.destroy();
    };
  }, [columns]);

  useEffect(() => {
    const table = tableRef.current;
    if (!table) {
      return;
    }
    try {
      const current = fromTableData(table.getData(), columns);
      if (sameSheet(current, rows)) {
        return;
      }
      void table.setData(toTableData(rows, columns)).catch(() => undefined);
    } catch {
      // Table was destroyed during a React Strict Mode remount.
    }
  }, [columns, rows]);

  useEffect(() => {
    const table = tableRef.current;
    if (!table) {
      return;
    }
    try {
      table.redraw();
    } catch {
      // Table was destroyed during a React Strict Mode remount.
    }
  }, [fillingId]);

  return (
    <div className="fill-sheet">
      <div ref={hostRef} />
    </div>
  );
}
