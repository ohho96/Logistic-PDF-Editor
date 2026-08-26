declare module "tabulator-tables" {
  export interface ColumnDefinition {
    title: string;
    field?: string;
    editor?: string | boolean;
    formatter?: string | ((cell: TabulatorCell) => string);
    headerSort?: boolean;
    hozAlign?: string;
    width?: number;
    minWidth?: number;
    widthShrink?: number;
    frozen?: boolean;
    clipboard?: boolean;
    cssClass?: string;
    resizable?: boolean;
    cellClick?: (event: Event, cell: TabulatorCell) => void;
  }

  export interface TabulatorCell {
    getRow: () => TabulatorRow;
  }

  export interface TabulatorRow {
    getData: () => Record<string, string>;
  }

  export interface TabulatorRange {
    getTopEdge?: () => number;
    getLeftEdge?: () => number;
  }

  export interface TabulatorOptions {
    data?: Record<string, string>[];
    columns?: ColumnDefinition[];
    layout?: string;
    height?: string | number;
    placeholder?: string;
    editTriggerEvent?: string;
    selectableRange?: boolean | number;
    selectableRangeColumns?: boolean;
    selectableRangeRows?: boolean;
    clipboard?: boolean | "copy" | "paste";
    clipboardCopyStyled?: boolean;
    clipboardCopyConfig?: {
      columnHeaders?: boolean;
    };
    cellEdited?: () => void;
  }

  export class TabulatorFull {
    constructor(element: HTMLElement, options: TabulatorOptions);
    destroy(): void;
    setData(data: Record<string, string>[]): Promise<unknown>;
    getData(): Record<string, string>[];
    getRanges?: () => TabulatorRange[];
    redraw(force?: boolean): void;
    on?(event: string, callback: () => void): void;
  }
}
