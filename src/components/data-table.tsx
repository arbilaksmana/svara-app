"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnDefTemplate,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";
import { ArrowDown } from "runeicons-react/icons/ArrowDown";
import { ArrowUp } from "runeicons-react/icons/ArrowUp";
import { ArrowUpDown } from "runeicons-react/icons/ArrowUpDown";
import { ChevronLeft } from "runeicons-react/icons/ChevronLeft";
import { ChevronRight } from "runeicons-react/icons/ChevronRight";
import { Columns3 } from "runeicons-react/icons/Columns3";
import { withIconClass } from "./rune-icon";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./ui/table";
import { formatCount } from "../lib/summary";

/** `meta` kolom yang dibaca DataTable. */
export type DataTableColumnMeta = {
  className?: string;
  /** Pada kartu: `bare` tampil tanpa nama kolom (judul, status); `actions` menjadi baris tombol di bawah. */
  card?: "bare" | "actions";
};

/**
 * Kelas mode kartu. Kartu aktif ketika wadah tabel lebih sempit dari 42rem, bukan ketika layarnya sempit:
 * tabel di dalam dialog atau di samping sidebar ikut menyesuaikan.
 */
const CARD_CLASS = {
  frame: "border-0 @2xl/data-table:border",
  table: "@max-2xl/data-table:block",
  header: "@max-2xl/data-table:block @max-2xl/data-table:[&_tr]:border-0",
  headerRow: "@max-2xl/data-table:flex @max-2xl/data-table:flex-wrap @max-2xl/data-table:items-center @max-2xl/data-table:gap-x-4",
  sortHint: "@max-2xl/data-table:before:text-caption @max-2xl/data-table:before:text-muted-foreground @max-2xl/data-table:before:content-['Urutkan:']",
  sortHead: "@max-2xl/data-table:h-auto @max-2xl/data-table:px-0",
  plainHead: "@max-2xl/data-table:sr-only",
  body: "@max-2xl/data-table:flex @max-2xl/data-table:flex-col @max-2xl/data-table:gap-3 @max-2xl/data-table:[&_tr:last-child]:border",
  row: "@max-2xl/data-table:flex @max-2xl/data-table:flex-col @max-2xl/data-table:gap-2 @max-2xl/data-table:rounded-lg @max-2xl/data-table:border @max-2xl/data-table:border-border @max-2xl/data-table:p-3",
  cell: "@max-2xl/data-table:flex @max-2xl/data-table:flex-wrap @max-2xl/data-table:items-baseline @max-2xl/data-table:gap-x-2 @max-2xl/data-table:p-0 @max-2xl/data-table:whitespace-normal",
  actionsCell: "@max-2xl/data-table:border-t @max-2xl/data-table:border-border @max-2xl/data-table:pt-2",
  label: "hidden text-caption text-muted-foreground @max-2xl/data-table:inline",
  value: "contents @max-2xl/data-table:block @max-2xl/data-table:min-w-0 @max-2xl/data-table:max-w-full @max-2xl/data-table:wrap-anywhere",
};

const metaOf = (column: { columnDef: { meta?: unknown } }) => (column.columnDef.meta ?? {}) as DataTableColumnMeta;

const PAGE_SIZES = [5, 10, 20];
// Radix locks page scrolling until the select's exit animation ends.
const PAGE_SIZE_MENU_CLASS = "data-[state=closed]:animate-none!";

const ArrowDownIcon = withIconClass(ArrowDown);
const ArrowUpIcon = withIconClass(ArrowUp);
const ArrowUpDownIcon = withIconClass(ArrowUpDown);
const ChevronLeftIcon = withIconClass(ChevronLeft);
const ChevronRightIcon = withIconClass(ChevronRight);
const Columns3Icon = withIconClass(Columns3);

/**
 * Pages build their columns on every render. `flexRender` mounts a column function as a component, so a
 * new function replaces the whole cell and a dialog can no longer return focus to the button in it.
 * Calling the function keeps the cell mounted; column functions must therefore not use hooks.
 */
function renderColumnContent<TContext extends object>(
  content: ColumnDefTemplate<TContext> | undefined,
  context: TContext,
): ReactNode {
  return typeof content === "function" ? content(context) : content;
}

/**
 * Data table gaya shadcn (@tanstack/react-table): sorting per kolom, pagination, dan toggle
 * visibilitas kolom. Dipakai tabel metrik halaman Ringkasan admin.
 */
export function DataTable<TData, TValue>({
  columns,
  data,
  caption,
  emptyMessage,
  title,
  plain = false,
  filterPlaceholder,
  filterText,
  subtitle,
  compact = false,
  toolbarExtra,
  filter: filterProp,
  onFilterChange,
  cellClassName,
  fixedLayout = false,
  focusOnPageChange = false,
  cards = false,
}: {
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  /** Deskripsi tabel untuk screen reader (elemen <caption>). */
  caption: string;
  emptyMessage: string;
  /** Judul di baris kontrol, sejajar dengan "Baris per halaman" dan "Kolom". */
  title?: ReactNode;
  /** True: kontrol sorting, pagination, dan kolom disembunyikan; semua baris dirender. */
  plain?: boolean;
  /** Placeholder isian cari; mengisi ini menampilkan kontrol pencarian di baris kontrol. */
  filterPlaceholder?: string;
  /** Teks yang dicari per baris; bawaan: semua nilai aksesornya. */
  filterText?: (row: TData) => string;
  /** Keterangan singkat di bawah baris kontrol, sejajar kiri dengan judul. */
  subtitle?: string;
  /** Kontrol ringkas ala /admin/audit: tanpa label "Baris per halaman", opsi "{n} baris". */
  compact?: boolean;
  /** Kontrol tambahan sebelum isian cari, mis. filter jenis pada kolom tertentu. */
  toolbarExtra?: ReactNode;
  /** Nilai pencarian terkendali; kosongkan untuk state internal. */
  filter?: string;
  /** Perubahan pencarian saat nilai dikendalikan pemanggil. */
  onFilterChange?: (value: string) => void;
  /** Padding horizontal tambahan untuk sel dan tajuk, mis. "px-3" pada tabel padat 6 kolom. */
  cellClassName?: string;
  /** Pakai ukuran kolom yang terlihat sebagai lebar minimum; kolom pertama mengisi sisa ruang. */
  fixedLayout?: boolean;
  /** Kembalikan fokus ke awal tabel setelah navigasi halaman. */
  focusOnPageChange?: boolean;
  /** Tampilkan tiap baris sebagai kartu ketika wadahnya sempit; tabel lebar tidak berubah. */
  cards?: boolean;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnVisibility, setColumnVisibility] = useState<VisibilityState>({});
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 5 });
  const tableStartRef = useRef<HTMLDivElement>(null);
  const focusAfterPagination = useRef(false);
  const [innerFilter, setInnerFilter] = useState("");
  const filter = filterProp ?? innerFilter;
  const updateFilter = (value: string | ((old: string) => string)) => {
    const next = typeof value === "function" ? value(filter) : value;
    if (onFilterChange) onFilterChange(next);
    else setInnerFilter(next);
  };

  const table = useReactTable({
    data,
    columns,
    state: { sorting, columnVisibility, pagination, globalFilter: filter },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setColumnVisibility,
    onPaginationChange: setPagination,
    onGlobalFilterChange: updateFilter,
    globalFilterFn: (row, _columnId, value) => {
      const query = String(value).trim().toLowerCase();
      if (!query) return true;
      const haystack = filterText
        ? filterText(row.original)
        : Object.values(row.original as Record<string, unknown>).join(" ");
      return haystack.toLowerCase().includes(query);
    },
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const toggleable = table
    .getAllColumns()
    .filter((column) => column.getCanHide());
  // Ambang lebar minimum dihitung dari kolom yang terlihat: menyembunyikan kolom lewat menu
  // "Kolom" mengubah kebutuhan min-w.
  const visibleColumns = table.getVisibleLeafColumns();
  const visibleCount = visibleColumns.length;
  // 4 kolom (mis. antrean bukti) harus muat di 390px tanpa menggeser kolom aksi; mulai 5 kolom
  // tabel diberi lebar minimum dan digulir di dalam kontainernya.
  const wideMinWidth = visibleCount >= 6 ? "min-w-[44rem]" : visibleCount >= 5 ? "min-w-[36rem]" : "";
  // Mulai 42rem tabel lima kolom sudah muat; hanya enam kolom ke atas yang masih butuh lebar minimum.
  const cardMinWidth = visibleCount >= 6 ? "@2xl/data-table:min-w-[44rem]" : "";
  const minWidth = cards ? cardMinWidth : wideMinWidth;
  const fixedClass = cards ? "@2xl/data-table:table-fixed @2xl/data-table:min-w-(--table-min-width)" : "table-fixed";
  const fixedStyle = cards
    ? ({ "--table-min-width": `${table.getTotalSize()}px` } as CSSProperties)
    : { minWidth: table.getTotalSize() };
  const role = (name: string) => (cards ? name : undefined);
  const sortable = visibleColumns.some((column) => column.getCanSort());
  const { pageIndex, pageSize } = table.getState().pagination;
  const pageCount = table.getPageCount();
  useLayoutEffect(() => {
    if (!focusAfterPagination.current) return;
    focusAfterPagination.current = false;
    const start = tableStartRef.current;
    start?.focus({ preventScroll: true });
    start?.scrollIntoView({ block: "start", inline: "nearest" });
  }, [pageIndex]);

  function movePage(direction: "previous" | "next") {
    focusAfterPagination.current = focusOnPageChange;
    if (direction === "previous") table.previousPage();
    else table.nextPage();
  }
  // Pagination boleh terkunci ke halaman kosong setelah pemanggil mengganti `data` (mis. filter status
  // baru). Tarik halaman ke halaman terakhir yang ada agar baris dengan aksi tidak tersembunyi.
  useEffect(() => {
    if (pageCount > 0 && pageIndex >= pageCount) {
      setPagination((current) => ({ ...current, pageIndex: pageCount - 1 }));
    }
  }, [pageCount, pageIndex]);
  // `plain` memakai baris sebelum pagination: kontrol halaman disembunyikan, jadi semua baris harus terlihat.
  const rows = plain ? table.getPrePaginationRowModel().rows : table.getPaginationRowModel().rows;
  const filteredCount = table.getFilteredRowModel().rows.length;

  return (
    <div className={cn("flex flex-col gap-3", cards && "@container/data-table")}>
      <div
        className="relative z-10 flex flex-wrap items-center justify-between gap-x-3 gap-y-2"
        hidden={plain}
      >
        {title ? (
          <div className="flex min-h-11 items-center text-body font-bold text-foreground">
            {title}
          </div>
        ) : null}
        <div className="ms-auto flex flex-wrap items-center gap-2">
        {filterPlaceholder ? (
          <Input
            type="search"
            value={filter}
            onChange={(event) => updateFilter(event.target.value)}
            placeholder={filterPlaceholder}
            aria-label={filterPlaceholder}
            className="w-56"
          />
        ) : null}
        {toolbarExtra}
        {compact ? (
          <span className="w-32">
            <Select
              value={String(pageSize)}
              onValueChange={(value) => table.setPageSize(Number(value))}
            >
              <SelectTrigger aria-label="Baris per halaman" className="h-11 w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={PAGE_SIZE_MENU_CLASS}>
                {PAGE_SIZES.map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    {size} baris
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </span>
        ) : (
          <label className="flex items-center gap-2 whitespace-nowrap text-caption text-muted-foreground">
            Baris per halaman
            <Select
              value={String(pageSize)}
              onValueChange={(value) => table.setPageSize(Number(value))}
            >
              <SelectTrigger aria-label="Baris per halaman" className="h-11 w-20">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={PAGE_SIZE_MENU_CLASS}>
                {PAGE_SIZES.map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-border bg-card px-3 text-body-sm font-bold text-foreground transition-colors duration-fast hover:bg-muted">
              <Columns3Icon aria-hidden="true" className="size-4" />
            Kolom
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Tampilkan kolom</DropdownMenuLabel>
            {toggleable.map((column) => {
              const header = column.columnDef.header;
              return (
                <DropdownMenuCheckboxItem
                  key={column.id}
                  checked={column.getIsVisible()}
                    onCheckedChange={(checked) =>
                      column.toggleVisibility(checked === true)
                    }
                >
                    {typeof header === "string" ? header : column.id}
                </DropdownMenuCheckboxItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      </div>

      {!plain && subtitle ? (
        <p className="text-caption text-muted-foreground">{subtitle}</p>
      ) : null}

      <div
        ref={tableStartRef}
        tabIndex={focusOnPageChange ? -1 : undefined}
        role={focusOnPageChange ? "group" : undefined}
        aria-label={focusOnPageChange ? caption : undefined}
        className={cn("scroll-mt-4 rounded-md border border-border", cards && CARD_CLASS.frame)}
      >
        <Table
          role={role("table")}
          className={cn(fixedLayout ? fixedClass : minWidth, cards && CARD_CLASS.table)}
          style={fixedLayout ? fixedStyle : undefined}
          scrollRegionLabel={minWidth || fixedLayout ? caption : undefined}
        >
          <TableCaption className="sr-only">{caption}</TableCaption>
          {fixedLayout && (
            <colgroup className={cards ? "@max-2xl/data-table:hidden" : undefined}>
              {visibleColumns.map((column, index) => (
                <col key={column.id} style={index === 0 ? undefined : { width: column.getSize() }} />
              ))}
            </colgroup>
          )}
          <TableHeader role={role("rowgroup")} className={cards ? CARD_CLASS.header : undefined}>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow
                key={headerGroup.id}
                role={role("row")}
                className={cn("hover:bg-transparent", cards && CARD_CLASS.headerRow, cards && sortable && CARD_CLASS.sortHint)}
              >
                {headerGroup.headers.map((header) => {
                  const sorted = header.column.getIsSorted();
                  return (
                    <TableHead
                      key={header.id}
                      role={role("columnheader")}
                      className={cn(
                        cellClassName,
                        metaOf(header.column).className,
                        cards && (header.column.getCanSort() ? CARD_CLASS.sortHead : CARD_CLASS.plainHead),
                      )}
                      aria-sort={
                        sorted === "asc"
                          ? "ascending"
                          : sorted === "desc"
                            ? "descending"
                            : undefined
                      }
                    >
                      {header.isPlaceholder ? null : header.column.getCanSort() ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 text-start font-bold text-muted-foreground transition-colors duration-fast hover:text-foreground"
                        >
                          {renderColumnContent(
                            header.column.columnDef.header,
                            header.getContext(),
                          )}
                          {sorted === "asc" ? (
                            <ArrowUpIcon
                              aria-hidden="true"
                              className="size-3.5"
                            />
                          ) : sorted === "desc" ? (
                            <ArrowDownIcon
                              aria-hidden="true"
                              className="size-3.5"
                            />
                          ) : (
                            <ArrowUpDownIcon
                              aria-hidden="true"
                              className="size-3.5 text-muted-foreground"
                            />
                          )}
                        </button>
                      ) : (
                        renderColumnContent(
                          header.column.columnDef.header,
                          header.getContext(),
                        )
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody role={role("rowgroup")} className={cards ? CARD_CLASS.body : undefined}>
            {rows.length ? (
              rows.map((row) => (
                <TableRow
                  key={row.id}
                  role={role("row")}
                  className={cards ? CARD_CLASS.row : undefined}
                  data-state={row.getIsSelected() ? "selected" : undefined}
                >
                  {row.getVisibleCells().map((cell) => {
                    const meta = metaOf(cell.column);
                    const content = renderColumnContent(cell.column.columnDef.cell, cell.getContext());
                    const header = cell.column.columnDef.header;
                    return (
                      <TableCell
                        key={cell.id}
                        role={role("cell")}
                        className={cn(
                          cellClassName,
                          meta.className,
                          cards && CARD_CLASS.cell,
                          cards && meta.card === "actions" && CARD_CLASS.actionsCell,
                        )}
                      >
                        {cards && !meta.card && typeof header === "string" ? (
                          // Pembaca layar sudah mendapat nama kolom dari tajuk tabel.
                          <span aria-hidden="true" className={CARD_CLASS.label}>{header}</span>
                        ) : null}
                        {cards ? <div className={CARD_CLASS.value}>{content}</div> : content}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))
            ) : (
              <TableRow role={role("row")} className={cn("hover:bg-transparent", cards && CARD_CLASS.row)}>
                <TableCell
                  role={role("cell")}
                  colSpan={table.getVisibleLeafColumns().length}
                  className="py-8 text-center text-muted-foreground"
                >
                  {filter.trim() ? "Tidak ada entri yang cocok dengan pencarian." : emptyMessage}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <div
        className="flex flex-wrap items-center justify-between gap-2"
        hidden={plain}
      >
        <p className="text-caption text-muted-foreground">
          {formatCount(filteredCount)} baris
          {filteredCount !== data.length ? ` dari ${formatCount(data.length)}` : ""}
          {pageCount > 1 ? ` · halaman ${pageIndex + 1} dari ${pageCount}` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => movePage("previous")}
            disabled={!table.getCanPreviousPage()}
            aria-label="Halaman sebelumnya"
          >
            <ChevronLeftIcon aria-hidden="true" className="size-4" />
            Sebelumnya
          </Button>
          <Button
            variant="outline"
            onClick={() => movePage("next")}
            disabled={!table.getCanNextPage()}
            aria-label="Halaman berikutnya"
          >
            Berikutnya
            <ChevronRightIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
