import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Search, Download, Plus, Pencil, Trash2, Eye, ImagePlus, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { SearchableSelect, SearchableMultiSelect, type SelectOption } from "@/components/admin/SearchableSelect";
import { ListFilters } from "@/components/admin/OrgListFilters";
import { StatusMenu } from "@/components/admin/OrgStatusMenu";
import { api, takeMutationToast } from "@/lib/api/client";

export type Column<T> = {
  key: keyof T | string;
  label: string;
  render?: (row: T) => ReactNode;
  className?: string;
};

export function RequiredMark() {
  return <span className="text-destructive ml-0.5 font-semibold" aria-hidden>*</span>;
}

export function FieldLabel({
  htmlFor,
  children,
  required,
  className,
}: {
  htmlFor?: string;
  children: ReactNode;
  required?: boolean;
  className?: string;
}) {
  return (
    <Label htmlFor={htmlFor} className={cn("text-xs", className)}>
      {children}
      {required ? <RequiredMark /> : null}
    </Label>
  );
}

export type Kpi = { label: string; value: string; hint?: string; tone?: "default" | "success" | "warning" | "destructive" | "info" };

export type FormField = {
  key: string;
  label: string;
  type?: "text" | "number" | "textarea" | "variants" | "select" | "searchable" | "multiselect" | "image" | "readonly";
  /** phone and digits reject letters. time is 24-hour HH:mm. */
  format?: "phone" | "digits" | "time";
  /** Plain select options (string values). */
  options?: string[];
  /** Searchable dropdown options (value/label). */
  selectOptions?: SelectOption[];
  placeholder?: string;
  /** Short note under the field label. */
  hint?: string;
  allowClear?: boolean;
  /** Show red * and block submit when empty. */
  required?: boolean;
  /** Shown, but not editable, when updating an existing record. */
  lockedOnEdit?: boolean;
  /** Minimum value for number inputs (HTML min + clamp on change). */
  min?: number;
  /** Maximum value for number inputs. */
  max?: number;
  /** Upload purpose. Banner photos are reduced to a wide JPEG before save. */
  purpose?: string;
};

/** Relation-like column keys that should prefer searchable dropdowns. */
const SEARCHABLE_KEYS = new Set([
  "category", "categories", "parent", "parentId", "categoryId",
  "supplier", "supplierId", "supplierOrgId", "restaurant", "restaurantId",
  "buyer", "buyerOrgId", "party", "organization", "organizationId",
  "unit", "unitId", "brand", "brandId", "rfq", "rfqId", "po", "purchaseOrderId",
  "invoice", "invoiceId", "driver", "visibility", "method", "scope", "role",
]);

const ENUM_KEYS = new Set(["status", "type", "tone", "priority"]);

/** Keep a leading + and the digits. Letters and symbols are dropped. */
function digitsOnly(value: string): string {
  const plus = value.trim().startsWith("+");
  const digits = value.replace(/\D/g, "").slice(0, 15);
  return plus && digits ? `+${digits}` : digits;
}

/** Build HH:mm from up to four digits. Letters are dropped. */
function timeDigits(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

function isValidTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function normalizeFieldValue(field: FormField, value: unknown): unknown {
  if (value == null || value === "") return value ?? "";
  const text = String(value);
  if (field.format === "digits" || field.format === "phone") return digitsOnly(text);
  if (field.format === "time") return timeDigits(text);
  return value;
}

function uniqueFromRows(rows: Record<string, any>[], key: string): string[] {
  const seen = new Set<string>();
  for (const r of rows) {
    const v = r?.[key];
    if (v == null || v === "" || v === "—") continue;
    if (Array.isArray(v)) {
      v.forEach((x) => {
        const s = String(x).trim();
        if (s && s !== "—") seen.add(s);
      });
    } else {
      const s = String(v).trim();
      if (s) seen.add(s);
    }
  }
  return Array.from(seen).sort((a, b) => a.localeCompare(b));
}

function toSelectOptions(values: string[]): SelectOption[] {
  return values.map((v) => ({ value: v, label: v }));
}

function ViewExtra<T>({
  renderView,
  detail,
  row,
}: {
  renderView: (detail: Record<string, any>, row: T) => ReactNode;
  detail: Record<string, any>;
  row: T;
}) {
  try {
    return <>{renderView(detail, row)}</>;
  } catch (err) {
    console.error(err);
    return (
      <p className="text-sm text-muted-foreground">Could not render extra details for this record.</p>
    );
  }
}

/** Catches render errors inside View extras (try/catch cannot catch child render throws). */
class ExtraViewBoundary extends Component<
  { resetKey: string; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err: unknown) {
    console.error(err);
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.failed) {
      this.setState({ failed: false });
    }
  }
  render() {
    if (this.state.failed) {
      return (
        <p className="text-sm text-muted-foreground">Could not render extra details for this record.</p>
      );
    }
    return this.props.children;
  }
}

export function DataPage<T extends Record<string, any>>({
  title,
  description,
  icon,
  kpis = [],
  columns,
  rows: initialRows,
  searchKeys = [],
  filters,
  afterHeader,
  emptyHint,
  formFields,
  viewFields,
  loadDetail,
  loadEdit,
  renderView,
  extraRowActions,
  lookups,
  idKey = "id",
  entityName: entityNameProp,
  rowLabel,
  viewDescription,
  disableCrud = false,
  hideEdit = false,
  hideView = false,
  hideExport = false,
  headerActions,
  onCreate,
  onUpdate,
  onDelete,
  onRowClick,
  autoOpenId,
  onAutoOpened,
  onStatusChange,
  rowClassName,
  pageSize = 20,
  exportExcludeKeys = [],
  serverPagination,
}: {
  title: string;
  description: string;
  icon?: ReactNode;
  kpis?: Kpi[];
  columns: Column<T>[];
  rows: T[];
  searchKeys?: (keyof T | string)[];
  filters?: ReactNode;
  afterHeader?: ReactNode;
  emptyHint?: string;
  formFields?: FormField[];
  /** Fields shown in View dialog (defaults to formFields → columns). */
  viewFields?: FormField[];
  /** Fetch full record when opening View (GET /:id). */
  loadDetail?: (row: T) => Promise<Record<string, any>>;
  /** Fetch extra fields when opening Edit (e.g. selected cuisine IDs). */
  loadEdit?: (row: T) => Promise<Partial<T> | Record<string, any>>;
  /** Extra nested sections under the field grid (items, docs, timeline). */
  renderView?: (detail: Record<string, any>, row: T) => ReactNode;
  /** Extra buttons in the row action cell. Does not run on refresh. */
  extraRowActions?: (row: T) => ReactNode;
  /** Prefetched dropdown options keyed by form field name (e.g. category, parent, supplier). */
  lookups?: Record<string, SelectOption[]>;
  idKey?: string;
  entityName?: string;
  /** Friendly name in the delete confirmation. Falls back to the record id. */
  rowLabel?: (row: T) => string;
  /** Replaces the generic view-dialog subtitle. */
  viewDescription?: string;
  disableCrud?: boolean;
  /** Hide the Edit dialog. Status can still change from the row when onUpdate or onStatusChange is set. */
  hideEdit?: boolean;
  /** Hide the Eye/View action (rare). */
  hideView?: boolean;
  /** Hide the header Export button (e.g. reports page uses per-row export). */
  hideExport?: boolean;
  /** Buttons placed beside Export. */
  headerActions?: ReactNode;
  onCreate?: (data: Record<string, any>) => Promise<T | void> | T | void;
  onUpdate?: (id: string, data: Record<string, any>, row: T) => Promise<T | void> | T | void;
  onDelete?: (id: string, row: T) => Promise<void> | void;
  /**
   * Row click handler. Return false to fall through to the detail dialog.
   * Any other return value handles the click.
   */
  onRowClick?: (row: T) => boolean | void;
  /** Open the View dialog for this id once rows are available (notification deep link). */
  autoOpenId?: string;
  onAutoOpened?: () => void;
  /** Save a new status from the row menu. Falls back to onUpdate when omitted. */
  onStatusChange?: (id: string, status: string, row: T) => Promise<void> | void;
  /** Extra classes for a body row, such as a nested subcategory. */
  rowClassName?: (row: T) => string | undefined;
  /** Rows per page in the table footer (client-side). */
  pageSize?: number;
  /** Keys omitted from detailed CSV export. */
  exportExcludeKeys?: string[];
  /** When set, Previous/Next and search call the API instead of slicing the loaded rows. */
  serverPagination?: {
    page: number;
    total: number;
    pageSize?: number;
    onPageChange: (page: number) => void;
    search: string;
    onSearchChange: (value: string) => void;
    sort?: string;
    onSortChange?: (value: string) => void;
    status?: string;
    onStatusChange?: (value: string) => void;
    /** Every row matching the current search, sort, and status. */
    loadAll?: () => Promise<T[]>;
  };
}) {
  // Prefer an explicit singular name so View titles stay "View Purchase Order", not "View ords (purchase orders)".
  const entity =
    entityNameProp
    ?? (title.replace(/\s*\([^)]*\)\s*/g, " ").replace(/s\s*$/i, "").trim() || "Item");
  const [rows, setRows] = useState<T[]>(initialRows);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [localSort, setLocalSort] = useState("newest");
  const [localStatus, setLocalStatus] = useState("all");
  const [statusBusy, setStatusBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<T | null>(null);
  const [viewing, setViewing] = useState<T | null>(null);
  const [viewDetail, setViewDetail] = useState<Record<string, any> | null>(null);
  const [viewLoading, setViewLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<T | null>(null);

  // Sync when parent rows change (react-query). Include values so edits refetch into the table.
  const rowsSyncKey = useMemo(
    () =>
      initialRows
        .map((r) => {
          const id = String(r?.[idKey as keyof T] ?? "");
          const name = String((r as any)?.name ?? "");
          const status = String((r as any)?.status ?? "");
          const cats = Array.isArray((r as any)?.categories)
            ? (r as any).categories.join("|")
            : String((r as any)?.categories ?? "");
          const cuisines = Array.isArray((r as any)?.cuisineIds)
            ? (r as any).cuisineIds.join("|")
            : String((r as any)?.cuisines ?? "");
          return `${id}:${name}:${status}:${cats}:${cuisines}`;
        })
        .join(";"),
    [initialRows, idKey],
  );
  const isServerPaged = Boolean(serverPagination);
  useEffect(() => {
    setRows(initialRows);
    if (!isServerPaged) setPage(1);
    // rowsSyncKey encodes identity of the incoming rows
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowsSyncKey, isServerPaged]);

  useEffect(() => {
    if (!isServerPaged) setPage(1);
  }, [q, isServerPaged]);

  // Auto-derive form fields from columns when not provided — relation fields become searchable.
  const fields: FormField[] = useMemo(() => {
    const enrich = (f: FormField): FormField => {
      if (f.type === "image" || f.type === "readonly") return f;
      if (f.selectOptions && f.selectOptions.length > 0) return f;
      if (f.options?.length && f.type === "select") return f;
      const fromLookup = lookups?.[f.key];
      if (fromLookup?.length) {
        return {
          ...f,
          type: f.type === "multiselect" ? "multiselect" : "searchable",
          selectOptions: fromLookup,
          allowClear: f.allowClear ?? true,
        };
      }
      // Never invent options from *Id columns — unique values are UUIDs and show as labels.
      if (/Id$/i.test(f.key) || f.key === "id") return f;
      if (SEARCHABLE_KEYS.has(f.key) || ENUM_KEYS.has(f.key)) {
        const values = uniqueFromRows(initialRows as Record<string, any>[], f.key);
        if (values.length) {
          if (ENUM_KEYS.has(f.key) && values.length <= 12) {
            return { ...f, type: "select", options: values };
          }
          return { ...f, type: "searchable", selectOptions: toSelectOptions(values), allowClear: f.allowClear ?? true };
        }
      }
      return f;
    };

    if (formFields) return formFields.map(enrich);

    const sample = initialRows[0] ?? {};
    return columns
      .filter((c) => typeof c.key === "string" && c.key !== "actions" && c.key in sample)
      .map((c) => {
        const key = c.key as string;
        const v = sample[key as keyof typeof sample];
        const base: FormField = {
          key,
          label: c.label,
          type: typeof v === "number" ? "number" : "text",
        };
        return enrich(base);
      });
  }, [columns, formFields, initialRows, lookups]);

  const displayViewFields: FormField[] = useMemo(() => {
    if (viewFields?.length) return viewFields;
    if (formFields?.length) return formFields;
    return fields;
  }, [viewFields, formFields, fields]);

  const openView = async (row: T) => {
    setViewing(row);
    setViewDetail(null);
    if (!loadDetail) {
      setViewDetail(row as Record<string, any>);
      return;
    }
    setViewLoading(true);
    try {
      const detail = await loadDetail(row);
      setViewDetail({ ...(row as Record<string, any>), ...(detail || {}) });
    } catch (err) {
      setViewDetail(row as Record<string, any>);
      toast.error(err instanceof Error ? err.message : "Failed to load details");
    } finally {
      setViewLoading(false);
    }
  };

  const closeView = () => {
    setViewing(null);
    setViewDetail(null);
    setViewLoading(false);
  };

  const openRow = (row: T) => {
    if (onRowClick && onRowClick(row) !== false) return;
    if (canView) void openView(row);
  };

  const openedIdRef = useRef<string>("");
  useEffect(() => {
    const id = String(autoOpenId || "").trim();
    if (!id || openedIdRef.current === id) return;
    const match = initialRows.find((row) => String(row?.[idKey as keyof T] ?? "") === id);
    openedIdRef.current = id;
    void openView((match || ({ [idKey]: id } as T)));
    onAutoOpened?.();
    // openView is stable enough for one-shot deep links
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenId, rowsSyncKey]);

  const openEdit = async (row: T) => {
    setEditing(row);
    if (!loadEdit) return;
    try {
      const extra = await loadEdit(row);
      if (!extra) return;
      setEditing((prev) => {
        if (!prev) return prev;
        if (String(prev[idKey as keyof T] ?? "") !== String(row[idKey as keyof T] ?? "")) return prev;
        return { ...prev, ...extra } as T;
      });
    } catch {
      // Keep list-row values if detail fetch fails
    }
  };

  const statusChoices =
    fields.find((field) => field.key === "status" && field.options?.length)?.options ?? [];
  const sortValue = serverPagination?.sort ?? localSort;
  const statusValue = serverPagination?.status ?? localStatus;
  const setSortValue = (value: string) => {
    if (serverPagination?.onSortChange) serverPagination.onSortChange(value);
    else {
      setLocalSort(value);
      setPage(1);
    }
  };
  const setStatusValue = (value: string) => {
    if (serverPagination?.onStatusChange) serverPagination.onStatusChange(value);
    else {
      setLocalStatus(value);
      setPage(1);
    }
  };
  const showSortFilter = Boolean(serverPagination?.onSortChange) || !serverPagination;
  const showStatusFilter = statusChoices.length > 0 && !filters;

  const changeStatus = async (row: T, next: string) => {
    const id = String(row[idKey as keyof T] ?? "");
    if (!id) return;
    setStatusBusy(id);
    try {
      if (onStatusChange) {
        await onStatusChange(id, next, row);
      } else if (onUpdate) {
        const data: Record<string, any> = { status: next };
        for (const field of formFields ?? []) {
          if (field.key === "status") continue;
          const value = row[field.key as keyof T];
          if (value !== undefined) data[field.key] = value;
        }
        await onUpdate(id, data, row);
      }
      toast.success("Status updated");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update status");
    } finally {
      setStatusBusy(null);
    }
  };

  const filtered = useMemo(() => {
    if (serverPagination) return rows;
    let next = rows;
    if (q.trim()) {
      const needle = q.toLowerCase();
      next = next.filter((r) =>
        (searchKeys.length ? searchKeys : Object.keys(r)).some((k) => {
          const v = r[k as keyof T];
          return v != null && String(v).toLowerCase().includes(needle);
        }),
      );
    }
    if (statusValue !== "all") {
      next = next.filter(
        (r) => String((r as { status?: unknown }).status ?? "").toLowerCase() === statusValue.toLowerCase(),
      );
    }
    const timed = [...next].sort((a, b) => {
      const at = Date.parse(String((a as { createdAt?: unknown; created?: unknown }).createdAt ?? (a as { created?: unknown }).created ?? ""));
      const bt = Date.parse(String((b as { createdAt?: unknown; created?: unknown }).createdAt ?? (b as { created?: unknown }).created ?? ""));
      const av = Number.isFinite(at) ? at : 0;
      const bv = Number.isFinite(bt) ? bt : 0;
      if (!av && !bv) return 0;
      return sortValue === "oldest" ? av - bv : bv - av;
    });
    return timed;
  }, [q, rows, searchKeys, serverPagination, statusValue, sortValue]);

  const size = Math.max(1, Number(serverPagination?.pageSize ?? pageSize) || 20);
  const totalFiltered = serverPagination ? serverPagination.total : filtered.length;
  const totalPages = Math.max(1, Math.ceil(Math.max(totalFiltered, 0) / size));
  const requestedPage = Math.max(1, serverPagination?.page ?? page);
  // Do not clamp the server page down to 1 while a fetch briefly reports total=0 —
  // that disables Next and can snap the user back to page 1.
  const currentPage = serverPagination ? requestedPage : Math.min(requestedPage, totalPages);
  const pageRows = useMemo(() => {
    if (serverPagination) return rows;
    const start = (currentPage - 1) * size;
    return filtered.slice(start, start + size);
  }, [filtered, currentPage, size, rows, serverPagination]);
  const rangeFrom = totalFiltered === 0 ? 0 : (currentPage - 1) * size + 1;
  const rangeTo = Math.min(currentPage * size, totalFiltered);
  const canGoPrev = currentPage > 1;
  const canGoNext = currentPage < totalPages || (Boolean(serverPagination) && rows.length >= size && totalFiltered > currentPage * size);

  const canCreate = Boolean(onCreate) && !disableCrud;
  const canUpdate = Boolean(onUpdate) && !disableCrud && !hideEdit;
  const canDelete = Boolean(onDelete) && !disableCrud;
  const canView = !hideView;
  const showRowActions = canUpdate || canDelete || canView || Boolean(extraRowActions);

  const handleSave = async (data: Record<string, any>, isNew: boolean) => {
    try {
      if (isNew) {
        if (!onCreate) {
          toast.error(`Create is not available for ${entity.toLowerCase()}s`);
          return;
        }
        const created = await onCreate(data);
        const id = (created as T | undefined)?.[idKey as keyof T]
          ?? data[idKey]
          ?? `${entity.slice(0, 3).toUpperCase()}-${Math.floor(Math.random() * 9000 + 1000)}`;
        const newRow = { ...(created ?? data), [idKey]: id } as T;
        setRows((prev) => [newRow, ...prev]);
        if (!takeMutationToast()) {
          toast.success(`${entity} created`, { description: String(id) });
        }
        setCreating(false);
      } else {
        if (!onUpdate) {
          toast.error(`Save is not available for ${entity.toLowerCase()}s — wire an API handler`);
          return;
        }
        const rowId = String(editing?.[idKey as keyof T] ?? "");
        const updated = await onUpdate(rowId, data, editing as T);
        setRows((prev) => prev.map((r) => (
          r[idKey as keyof T] === editing?.[idKey as keyof T]
            ? ({ ...r, ...(updated ?? data) } as T)
            : r
        )));
        if (!takeMutationToast()) {
          toast.success(`${entity} updated`);
        }
        setEditing(null);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to save ${entity.toLowerCase()}`);
      throw err;
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    if (!onDelete) {
      toast.error(`Delete is not available for ${entity.toLowerCase()}s`);
      setDeleting(null);
      return;
    }
    try {
      const rowId = String(deleting[idKey as keyof T] ?? "");
      await onDelete(rowId, deleting);
      setRows((prev) => prev.filter((r) => r[idKey as keyof T] !== deleting[idKey as keyof T]));
      toast.success(`${entity} deleted`, { description: rowId });
      setDeleting(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to delete ${entity.toLowerCase()}`);
    }
  };

  const handleExport = async () => {
    const skip = new Set(["actions", "payload", "detail", "addSub", ...exportExcludeKeys.map(String)]);
    const exportColumns = columns
      .map((column) => ({ key: String(column.key), label: column.label.trim() }))
      .filter((column) => column.key && column.label && !skip.has(column.key));
    if (!exportColumns.length) {
      toast.error("Nothing to export");
      return;
    }
    let source = filtered;
    if (serverPagination?.loadAll) {
      toast.message("Preparing the full list…");
      try {
        source = await serverPagination.loadAll();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not load every row");
        return;
      }
    }
    const searchText = (serverPagination ? serverPagination.search : q).trim();
    const meta = [
      `${source.length} row${source.length === 1 ? "" : "s"}`,
      `Sort: ${sortValue === "oldest" ? "Oldest" : "Newest"}`,
      statusChoices.length ? (statusValue === "all" ? "All statuses" : `Status: ${formatStatusLabel(statusValue)}`) : null,
      searchText ? `Search: ${searchText}` : null,
    ].filter((line): line is string => Boolean(line));
    const filename = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "export"}.pdf`;
    try {
      const { downloadTablePdf } = await import("@/lib/pdf-export");
      downloadTablePdf({
        title,
        description,
        filename,
        columns: exportColumns,
        rows: source.map((row) => {
          const record: Record<string, unknown> = {};
          for (const column of exportColumns) {
            const value = (row as Record<string, unknown>)[column.key];
            record[column.key] = column.key === "status" && value != null ? formatStatusLabel(String(value)) : value;
          }
          return record;
        }),
        meta,
        kpis: kpis.map((kpi) => ({ label: kpi.label, value: String(kpi.value) })),
      });
      toast.success("PDF exported", { description: `${source.length} rows · ${title}` });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed");
    }
  };

  return (
    <div className="p-6 lg:p-8 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          {icon && (
            <div className="h-11 w-11 rounded-xl border border-border bg-card shadow-soft grid place-items-center shrink-0">
              {icon}
            </div>
          )}
          <div>
            <h1 className="text-2xl font-display font-semibold tracking-tight">{title}</h1>
            <p className="text-sm text-muted-foreground mt-1 max-w-2xl">{description}</p>
          </div>
        </div>
        <div className="flex gap-2">
          {headerActions}
          {!hideExport && (
            <Button variant="outline" size="sm" onClick={() => void handleExport()}><Download className="h-4 w-4 mr-1.5" />Export</Button>
          )}
          {canCreate && (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4 mr-1.5" />New {entity}
            </Button>
          )}
        </div>
      </div>

      {afterHeader}

      {kpis.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {kpis.map((k) => (
            <div key={k.label} className="rounded-xl border border-border bg-card p-4 shadow-soft">
              <div className="label-caps">{k.label}</div>
              <div className={cn(
                "mt-1 text-2xl font-display font-semibold tabular-nums",
                k.tone === "success" && "text-success",
                k.tone === "warning" && "text-warning",
                k.tone === "destructive" && "text-destructive",
                k.tone === "info" && "text-info",
              )}>{k.value}</div>
              {k.hint && <div className="text-xs text-muted-foreground mt-0.5">{k.hint}</div>}
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl border border-border bg-card shadow-soft overflow-hidden">
        <div className="p-4 flex flex-wrap items-center gap-2 border-b border-border bg-muted/20">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={serverPagination ? serverPagination.search : q}
              onChange={(e) => {
                if (serverPagination) serverPagination.onSearchChange(e.target.value);
                else setQ(e.target.value);
              }}
              placeholder="Search..."
              className="pl-9 h-9 bg-card"
            />
          </div>
          {showSortFilter ? (
            <ListFilters
              sort={sortValue}
              status={statusValue}
              statusOptions={
                showStatusFilter
                  ? statusChoices.map((value) => ({ value, label: formatStatusLabel(value) }))
                  : undefined
              }
              onSortChange={setSortValue}
              onStatusChange={setStatusValue}
            />
          ) : null}
          {filters}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-left">
                {columns.map((c) => (
                  <th key={String(c.key)} className={cn("px-4 py-2.5 text-xs font-semibold text-muted-foreground", c.className)}>
                    {c.label}
                  </th>
                ))}
                {showRowActions && <th className="px-4 py-3 w-[1%]"></th>}
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length + (showRowActions ? 1 : 0)} className="px-4 py-14 text-center">
                    {/^loading\b/i.test((emptyHint ?? "").trim()) ? (
                      <div className="text-sm text-muted-foreground">{emptyHint}</div>
                    ) : (
                      <>
                        <div className="text-sm font-medium text-foreground">No results</div>
                        <div className="text-xs text-muted-foreground mt-1">{emptyHint ?? "Try adjusting search or filters."}</div>
                      </>
                    )}
                  </td>
                </tr>
              ) : (
                pageRows.map((row, i) => (
                  <tr
                    key={String(row[idKey as keyof T] ?? i)}
                    className={cn(
                      "border-b border-border last:border-0 hover:bg-primary/[0.04] transition-colors",
                      (canView || onRowClick) && "cursor-pointer",
                      rowClassName?.(row),
                    )}
                    onClick={() => openRow(row)}
                  >
                    {columns.map((c) => {
                      const isStatus = String(c.key) === "status";
                      const canEditStatus = isStatus && statusChoices.length > 0 && Boolean(onStatusChange || onUpdate);
                      const rowId = String(row[idKey as keyof T] ?? "");
                      return (
                        <td
                          key={String(c.key)}
                          className={cn("px-4 py-3 align-middle", c.className)}
                          onClick={canEditStatus ? (event) => event.stopPropagation() : undefined}
                        >
                          {canEditStatus ? (
                            <StatusMenu
                              status={String((row as { status?: unknown }).status ?? "")}
                              options={statusChoices}
                              disabled={statusBusy === rowId}
                              onChange={(next) => void changeStatus(row, next)}
                            />
                          ) : c.render ? (
                            c.render(row)
                          ) : (
                            String(row[c.key as keyof T] ?? "—")
                          )}
                        </td>
                      );
                    })}
                    {showRowActions && (
                      <td className="px-4 py-3 whitespace-nowrap" onClick={(event) => event.stopPropagation()}>
                        <div className="flex gap-1 justify-end">
                          {canUpdate && (
                            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => void openEdit(row)} aria-label="Edit">
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canDelete && (
                            <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive hover:text-destructive" onClick={() => setDeleting(row)} aria-label="Delete">
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {canView && (
                            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => void openView(row)} aria-label="View">
                              <Eye className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {extraRowActions?.(row)}
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-border flex items-center justify-between text-xs text-muted-foreground gap-3 flex-wrap">
          <span>
            {totalFiltered === 0
              ? "Showing 0 of 0"
              : `Showing ${rangeFrom}–${rangeTo} of ${totalFiltered}`}
            {totalPages > 1 ? ` · Page ${currentPage} / ${totalPages}` : null}
          </span>
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="sm"
              disabled={!canGoPrev}
              onClick={() => {
                const next = Math.max(1, currentPage - 1);
                if (serverPagination) serverPagination.onPageChange(next);
                else setPage(next);
              }}
            >
              Previous
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!canGoNext}
              onClick={() => {
                const next = currentPage + 1;
                if (serverPagination) serverPagination.onPageChange(next);
                else setPage(Math.min(totalPages, next));
              }}
            >
              Next
            </Button>
          </div>
        </div>
      </div>

      {/* Create / Edit dialog */}
      <RecordDialog
        open={creating || editing !== null}
        onOpenChange={(o) => { if (!o) { setCreating(false); setEditing(null); } }}
        entity={entity}
        fields={fields}
        initial={editing ?? undefined}
        onSubmit={(data) => handleSave(data, creating)}
      />

      {/* View dialog */}
      <Dialog open={viewing !== null} onOpenChange={(o) => { if (!o) closeView(); }}>
        <DialogContent className="max-w-3xl max-h-[90vh] !flex !flex-col overflow-hidden gap-4">
          <DialogHeader className="shrink-0 pr-8">
            <DialogTitle>View {entity}</DialogTitle>
            <DialogDescription>{viewDescription || "Read-only details for this record."}</DialogDescription>
          </DialogHeader>
          {viewLoading ? (
            <div className="py-10 text-center text-sm text-muted-foreground">Loading details…</div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain space-y-6 px-1 py-1 max-h-[calc(90vh-11.5rem)]">
              <div className="grid gap-2 sm:grid-cols-2">
                {displayViewFields.map((f) => {
                  // Use list-row primitives for the grid. GET /:id often replaces
                  // strings (e.g. organization name) with nested objects, which
                  // crashes React if a column renderer treats them as text.
                  const fromRow = viewing?.[f.key];
                  const fromDetail = viewDetail?.[f.key];
                  const detailIsObject =
                    fromDetail != null && typeof fromDetail === "object" && !Array.isArray(fromDetail);
                  const raw =
                    !detailIsObject && fromDetail != null && fromDetail !== ""
                      ? fromDetail
                      : fromRow;
                  const col = columns.find((c) => String(c.key) === f.key);
                  let display: ReactNode = "—";
                  if (raw != null && raw !== "") {
                    if (f.type === "image" && typeof raw === "string") {
                      display = (
                        <img src={raw} alt="" className="h-20 w-20 rounded-lg border border-border object-cover" />
                      );
                    } else if (col?.render && viewing && (typeof raw !== "object" || Array.isArray(raw))) {
                      try {
                        display = col.render({ ...viewing, [f.key]: raw } as T);
                      } catch {
                        display = formatViewValue(raw, f);
                      }
                    } else {
                      display = formatViewValue(raw, f);
                    }
                  }
                  const wide = displayViewFields.length === 1 || f.type === "image" || f.type === "textarea";
                  return (
                    <div key={f.key} className={cn("rounded-lg border border-border bg-muted/20 px-3 py-2.5", wide && "sm:col-span-2")}>
                      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{f.label}</div>
                      <div className="mt-1 text-sm font-medium break-words">{display}</div>
                    </div>
                  );
                })}
              </div>
              {viewDetail && renderView && viewing ? (
                <ExtraViewBoundary resetKey={String(viewing[idKey as keyof T] ?? "")}>
                  <ViewExtra renderView={renderView} detail={viewDetail} row={viewing} />
                </ExtraViewBoundary>
              ) : null}
            </div>
          )}
          <DialogFooter className="shrink-0 border-t border-border pt-4">
            <Button type="button" variant="outline" onClick={closeView}>Close</Button>
            {canUpdate && viewing && (
              <Button type="button" onClick={() => { void openEdit(viewing); closeView(); }}>
                <Pencil className="h-3.5 w-3.5 mr-1.5" />Edit
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {entity.toLowerCase()}?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove {deleting ? (rowLabel?.(deleting) || "this record") : "this record"}. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ImageUrlField({
  value,
  onChange,
  onFileIdChange,
  disabled,
  placeholder,
  purpose = "product",
}: {
  value: string;
  onChange: (url: string) => void;
  onFileIdChange?: (fileId: string) => void;
  disabled?: boolean;
  placeholder?: string;
  purpose?: string;
}) {
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const onPick = async (file: File | null) => {
    if (!file || disabled) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("purpose", purpose);
      const uploaded = await api.post<{ id?: string; cdnUrl?: string }>("/files/upload", form);
      const url = uploaded?.cdnUrl ? String(uploaded.cdnUrl) : "";
      if (!url) throw new Error("Upload succeeded but no CDN URL returned");
      onChange(url);
      if (uploaded?.id) onFileIdChange?.(String(uploaded.id));
      toast.success("Image uploaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Image upload failed");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="mt-1 space-y-2">
      <div className="flex items-start gap-3">
        <div className="h-20 w-20 shrink-0 overflow-hidden rounded-md border border-border bg-muted/40 flex items-center justify-center">
          {value ? (
            <img src={value} alt="" className="h-full w-full object-cover" />
          ) : (
            <ImagePlus className="h-5 w-5 text-muted-foreground" />
          )}
        </div>
        <div className="flex flex-1 flex-col gap-2 min-w-0">
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="hidden"
            disabled={disabled || uploading}
            onChange={(e) => onPick(e.target.files?.[0] ?? null)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || uploading}
              onClick={() => inputRef.current?.click()}
            >
              {uploading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Uploading…
                </>
              ) : (
                <>
                  <ImagePlus className="h-3.5 w-3.5" />
                  {value ? "Replace picture" : "Upload picture"}
                </>
              )}
            </Button>
            {value ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled || uploading}
                onClick={() => {
                  onChange("");
                  onFileIdChange?.("");
                }}
              >
                <X className="h-3.5 w-3.5" />
                Remove
              </Button>
            ) : null}
          </div>
          <p className="text-[11px] text-muted-foreground truncate">
            {value || placeholder || "Saved as DigitalOcean CDN URL on the product."}
          </p>
        </div>
      </div>
    </div>
  );
}

function isFieldEmpty(field: FormField, value: unknown): boolean {
  if (field.type === "readonly") return false;
  if (field.type === "multiselect") {
    return !Array.isArray(value) || value.length === 0;
  }
  if (field.type === "number") {
    if (value === "" || value == null) return true;
    return !Number.isFinite(Number(value));
  }
  if (typeof value === "string") return value.trim() === "";
  return value == null || value === "";
}

function VariantListField({
  rows,
  onChange,
  disabled,
}: {
  rows: Array<{ name: string; price: string }>;
  onChange: (rows: Array<{ name: string; price: string }>) => void;
  disabled?: boolean;
}) {
  const update = (index: number, patch: Partial<{ name: string; price: string }>) => {
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };
  return (
    <div className="mt-1 space-y-2">
      {rows.map((row, index) => (
        <div key={index} className="flex items-center gap-2">
          <Input
            value={row.name}
            disabled={disabled}
            placeholder="Variant name"
            onChange={(event) => update(index, { name: event.target.value })}
          />
          <Input
            value={row.price}
            disabled={disabled}
            type="number"
            min={0}
            placeholder="Price"
            onChange={(event) => update(index, { price: event.target.value })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={disabled}
            onClick={() => onChange(rows.filter((_, i) => i !== index))}
            aria-label="Remove variant"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => onChange([...rows, { name: "", price: "" }])}
      >
        <Plus className="h-3.5 w-3.5" />
        Add variant
      </Button>
    </div>
  );
}

function RecordDialog({
  open, onOpenChange, entity, fields, initial, onSubmit,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  entity: string;
  fields: FormField[];
  initial?: Record<string, any>;
  onSubmit: (data: Record<string, any>) => void | Promise<void>;
}) {
  const isEdit = !!initial;
  const [form, setForm] = useState<Record<string, any>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const wasOpenRef = useRef(false);

  // Fill the form when the dialog opens, then fill any still-empty fields
  // when the full record arrives. Do not wipe values the user already typed.
  useEffect(() => {
    const read = (raw: unknown, field: FormField) => {
      if (field.type === "variants") {
        if (!Array.isArray(raw)) return [] as Array<{ name: string; price: string }>;
        return raw.map((row) => ({
          name: String(row?.name || ""),
          price: row?.price != null ? String(row.price) : row?.unitPrice != null ? String(row.unitPrice) : "",
        }));
      }
      if (field.type === "multiselect") {
        if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
        if (raw == null || raw === "" || raw === "—") return [] as string[];
        return String(raw).split(/[,;|]/).map((s) => s.trim()).filter(Boolean);
      }
      if (Array.isArray(raw)) return raw[0] != null ? String(raw[0]) : "";
      if (raw == null || raw === "—") {
        return field.type === "number" ? (field.required ? "" : 0) : "";
      }
      return raw;
    };
    const blank = (value: unknown, field: FormField) => {
      if (field.type === "variants") return !Array.isArray(value) || value.length === 0;
      if (field.type === "multiselect") return !Array.isArray(value) || value.length === 0;
      if (field.type === "number") {
        return value === "" || value == null || Number(value) === 0;
      }
      return value == null || value === "";
    };
    if (open && !wasOpenRef.current) {
      const init: Record<string, any> = {};
      fields.forEach((f) => {
        init[f.key] = normalizeFieldValue(f, read(initial?.[f.key], f));
      });
      setForm(init);
      setErrors({});
      setSaving(false);
      savingRef.current = false;
    } else if (open && initial) {
      setForm((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const field of fields) {
          if (!blank(prev[field.key], field)) continue;
          const incoming = read(initial[field.key], field);
          if (blank(incoming, field)) continue;
          next[field.key] = normalizeFieldValue(field, incoming);
          changed = true;
        }
        return changed ? next : prev;
      });
    }
    wasOpenRef.current = open;
  }, [open, initial, fields]);

  const setField = (key: string, value: unknown) => {
    setForm((p) => ({ ...p, [key]: value }));
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const validate = (): boolean => {
    const next: Record<string, string> = {};
    for (const f of fields) {
      const value = form[f.key];
      const text = value == null ? "" : String(value).trim();
      if (f.required && f.type !== "readonly" && isFieldEmpty(f, value)) {
        next[f.key] = `${f.label} is required`;
        continue;
      }
      if (!text) continue;
      if (f.format === "phone" && !/^\+?\d{7,15}$/.test(text)) {
        next[f.key] = "Enter the mobile number with digits only";
      } else if (f.format === "digits" && !/^\d{1,30}$/.test(text)) {
        next[f.key] = "Use digits only";
      } else if (f.format === "time" && !isValidTime(text)) {
        next[f.key] = "Use 24-hour time, like 08:00";
      }
    }
    setErrors(next);
    if (Object.keys(next).length > 0) {
      const first = Object.values(next)[0];
      toast.error(first || "Please fill all required fields");
      return false;
    }
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    if (!validate()) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await onSubmit(form);
    } catch {
      // Parent toasts the error; re-enable so the user can retry.
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (savingRef.current && !o) return;
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-2xl max-h-[90vh] !flex !flex-col overflow-hidden gap-4">
        <DialogHeader className="shrink-0 pr-8">
          <DialogTitle>{isEdit ? `Edit ${entity.toLowerCase()}` : `New ${entity.toLowerCase()}`}</DialogTitle>
          <DialogDescription>
            {isEdit ? "Update fields and save changes." : `Add a new ${entity.toLowerCase()} to the system.`}
            {fields.some((f) => f.required) ? (
              <span className="block mt-1 text-xs">
                Fields marked <RequiredMark /> are required.
              </span>
            ) : null}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden" noValidate>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 py-1 max-h-[calc(90vh-11.5rem)]">
            <fieldset disabled={saving} className="min-w-0 border-0 p-0 m-0">
            <div className="grid gap-4 sm:grid-cols-2 pb-4">
              {fields.map((f) => (
                <div
                  key={f.key}
                  className={cn(
                    (fields.length === 1 || f.type === "image" || f.type === "multiselect" || f.type === "textarea" || f.type === "variants") && "sm:col-span-2",
                  )}
                >
                  <Label htmlFor={f.key} className="text-xs">
                    {f.label}
                    {f.required ? <RequiredMark /> : null}
                  </Label>
                  {f.hint ? <p className="mt-0.5 text-xs text-muted-foreground">{f.hint}</p> : null}
                  {f.type === "image" ? (
                    <ImageUrlField
                      value={String(form[f.key] ?? "")}
                      onChange={(v) => setField(f.key, v)}
                      onFileIdChange={(fileId) =>
                        setForm((p) => ({ ...p, imageFileId: fileId }))
                      }
                      disabled={saving}
                      placeholder={f.placeholder}
                      purpose={f.purpose}
                    />
                  ) : f.type === "readonly" || (isEdit && f.lockedOnEdit) ? (
                    <Input
                      id={f.key}
                      value={form[f.key] ? String(form[f.key]) : ""}
                      placeholder={f.placeholder ?? (f.lockedOnEdit ? "" : "Auto-generated")}
                      readOnly
                      disabled
                      className="mt-1 bg-muted/50 text-muted-foreground disabled:opacity-100"
                    />
                  ) : f.type === "multiselect" ? (
                    <SearchableMultiSelect
                      value={form[f.key] ?? []}
                      onChange={(v) => setField(f.key, v)}
                      options={f.selectOptions ?? []}
                      placeholder={f.placeholder ?? `Select ${f.label.toLowerCase()}…`}
                      disabled={saving}
                    />
                  ) : f.type === "searchable" || (f.selectOptions && f.selectOptions.length > 0) ? (
                    <SearchableSelect
                      value={String(form[f.key] ?? "")}
                      onChange={(v) => setField(f.key, v)}
                      options={f.selectOptions ?? []}
                      placeholder={f.placeholder ?? `Search ${f.label.toLowerCase()}…`}
                      allowClear={f.required ? false : f.allowClear !== false}
                      disabled={saving}
                    />
                  ) : f.type === "select" && f.options ? (
                    <Select
                      value={String(form[f.key] ?? "")}
                      onValueChange={(v) => setField(f.key, v)}
                      disabled={saving}
                    >
                      <SelectTrigger className={cn("mt-1", errors[f.key] && "border-destructive")}>
                        <SelectValue placeholder={`Select ${f.label.toLowerCase()}`} />
                      </SelectTrigger>
                      <SelectContent>
                        {f.options.map((o) => (
                          <SelectItem key={o} value={o}>
                            {f.key === "status" || f.key === "verificationStatus" || f.key === "decision"
                              ? formatStatusLabel(o)
                              : o}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : f.type === "variants" ? (
                    <VariantListField
                      rows={Array.isArray(form[f.key]) ? form[f.key] : []}
                      onChange={(rows) => setField(f.key, rows)}
                      disabled={saving}
                    />
                  ) : f.type === "textarea" ? (
                    <textarea
                      id={f.key}
                      placeholder={f.placeholder}
                      required={f.required}
                      value={form[f.key] ?? ""}
                      onChange={(e) => setField(f.key, e.target.value)}
                      rows={4}
                      className="mt-1 flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  ) : (
                    <Input
                      id={f.key}
                      type={f.type === "number" ? "number" : "text"}
                      inputMode={f.format === "phone" || f.format === "digits" || f.format === "time" || f.type === "number" ? "numeric" : undefined}
                      autoComplete={f.format === "phone" ? "tel" : undefined}
                      placeholder={f.placeholder}
                      required={f.required}
                      min={f.type === "number" ? f.min : undefined}
                      max={f.type === "number" ? f.max : undefined}
                      value={form[f.key] ?? ""}
                      onChange={(e) => {
                        if (f.format === "phone" || f.format === "digits") {
                          setField(f.key, digitsOnly(e.target.value));
                          return;
                        }
                        if (f.format === "time") {
                          setField(f.key, timeDigits(e.target.value));
                          return;
                        }
                        if (f.type !== "number") {
                          setField(f.key, e.target.value);
                          return;
                        }
                        const raw = e.target.value;
                        if (raw === "") {
                          setField(f.key, "");
                          return;
                        }
                        let n = Number(raw);
                        if (!Number.isFinite(n)) n = f.min ?? 0;
                        if (f.min != null && n < f.min) n = f.min;
                        if (f.max != null && n > f.max) n = f.max;
                        setField(f.key, n);
                      }}
                      className={cn("mt-1", errors[f.key] && "border-destructive")}
                    />
                  )}
                  {errors[f.key] ? (
                    <p className="mt-1 text-[11px] text-destructive">{errors[f.key]}</p>
                  ) : null}
                </div>
              ))}
            </div>
            </fieldset>
          </div>
          <DialogFooter className="shrink-0 border-t border-border pt-4 mt-0">
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving
                ? (isEdit ? "Saving…" : "Creating…")
                : (isEdit ? "Save changes" : `Create ${entity.toLowerCase()}`)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function labelFromObject(o: Record<string, unknown>): string {
  for (const key of ["name", "label", "title", "slug", "email", "number", "code"] as const) {
    const v = o[key];
    if (v != null && String(v).trim()) return String(v).trim();
  }
  return "";
}

function formatViewValue(raw: unknown, field: FormField): ReactNode {
  if (raw == null || raw === "") return "—";
  if (Array.isArray(raw)) {
    if (!raw.length) return "—";
    if (raw.every((x) => x == null || typeof x !== "object")) return raw.map(String).join(", ");
    const labels = raw
      .map((x) => {
        if (x == null) return "";
        if (typeof x !== "object") return String(x);
        return labelFromObject(x as Record<string, unknown>);
      })
      .filter(Boolean);
    if (labels.length) return labels.join(", ");
    return `${raw.length} item(s)`;
  }
  if (typeof raw === "object") {
    const labeled = labelFromObject(raw as Record<string, unknown>);
    if (labeled) return labeled;
    try {
      return JSON.stringify(raw);
    } catch {
      return "[object]";
    }
  }
  const asStr = String(raw);
  const looksDateKey = /date|at$|created|updated|deadline|delivery|expires/i.test(field.key);
  const isoMatch = asStr.match(
    /^(\d{4}-\d{2}-\d{2})(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/,
  );
  if (isoMatch && (looksDateKey || asStr.includes("T") || asStr.endsWith("Z"))) {
    return isoMatch[1];
  }
  const opt = field.selectOptions?.find((o) => o.value === asStr || o.label === asStr);
  return opt?.label ?? asStr;
}

/** Section heading + body for nested View content (line items, timeline, etc.). */
export function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-2 border-t border-border pt-4">
      <div className="text-xs font-semibold text-muted-foreground">{title}</div>
      {children}
    </div>
  );
}

/** Compact key/value list for nested objects. */
export function DetailKv({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {rows.map((r) => (
        <div key={r.label}>
          <div className="text-xs font-medium text-muted-foreground">{r.label}</div>
          <div className="mt-1 text-sm font-medium break-words">{r.value ?? "—"}</div>
        </div>
      ))}
    </div>
  );
}

/** Simple nested table for line items / documents. */
export function DetailTable({
  columns,
  rows,
  empty = "None",
}: {
  columns: { key: string; label: string; render?: (row: any) => ReactNode; className?: string }[];
  rows: any[];
  empty?: string;
}) {
  if (!rows?.length) {
    return <p className="text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border bg-muted/30 text-left">
            {columns.map((c) => (
              <th key={c.key} className={cn("px-3 py-2 text-xs font-semibold text-muted-foreground", c.className)}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={String(row.id ?? i)} className="border-b border-border last:border-0">
              {columns.map((c) => (
                <td key={c.key} className={cn("px-3 py-2", c.className)}>
                  {c.render ? c.render(row) : String(row[c.key] ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "picked_up" → "Picked Up". Keeps an em dash as-is. */
export function formatStatusLabel(status: string) {
  const raw = String(status ?? "").trim();
  if (!raw || raw === "—") return raw || "—";
  return raw
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

export function StatusBadge({ status, tone }: { status: string; tone?: "success" | "warning" | "destructive" | "info" | "default" | "brand" }) {
  const raw = String(status ?? "").trim();
  if (!raw || raw === "—") return <span className="text-muted-foreground">—</span>;
  const t = tone ?? inferTone(raw);
  return (
    <span className={cn(
      "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-semibold border whitespace-nowrap",
      t === "success" && "bg-success/10 text-success border-success/20",
      t === "warning" && "bg-warning/12 text-warning border-warning/25",
      t === "destructive" && "bg-destructive/10 text-destructive border-destructive/20",
      t === "info" && "bg-info/10 text-info border-info/20",
      t === "brand" && "bg-primary/12 text-primary border-primary/25",
      t === "default" && "bg-muted text-muted-foreground border-border",
    )}>
      <span className={cn(
        "h-1.5 w-1.5 rounded-full shrink-0",
        t === "success" && "bg-success",
        t === "warning" && "bg-warning",
        t === "destructive" && "bg-destructive",
        t === "info" && "bg-info",
        t === "brand" && "bg-primary",
        t === "default" && "bg-muted-foreground",
      )} />
      {formatStatusLabel(raw)}
    </span>
  );
}

/** Semantic tones mirror mobile Badge tones: sage/success, brand, warning, default. */
function inferTone(status: string): "success" | "warning" | "destructive" | "info" | "default" | "brand" {
  const s = status.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if ([
    "active", "verified", "approved", "delivered", "paid", "resolved", "sent",
    "published", "success", "completed", "online", "open", "awarded", "settled",
    "credited", "qualified", "rewarded", "live", "enabled", "available", "accepted",
  ].includes(s)) return "success";
  if ([
    "in progress", "processing", "dispatched", "ready", "confirmed", "preparing",
    "bid", "picked up", "in transit", "out for delivery", "shipped", "negotiation",
    "supplier invited", "investigating", "acknowledged", "submitted", "under review",
    "in review", "awaiting response", "partial",
  ].includes(s) || s.includes("progress") || s.includes("transit") || s.startsWith("picked")) return "brand";
  if ([
    "pending", "pending approval", "draft", "review", "queued", "scheduled",
    "awaiting approval", "unverified", "trialing", "past due", "hidden", "frozen",
    "unread", "flagged", "delayed", "warning", "at risk", "high", "medium",
  ].includes(s) || s.includes("pending") || s.includes("await")) return "warning";
  if ([
    "suspended", "rejected", "failed", "closed", "critical", "blocked", "banned",
    "cancelled", "canceled", "void", "overdue", "expired", "dismissed", "disputed",
    "damaged",
  ].includes(s) || s.startsWith("damaged") || s.startsWith("fail")) return "destructive";
  if (["new", "invited", "refunded", "info"].includes(s)) return "info";
  return "default";
}

const aedAmount = new Intl.NumberFormat("en-AE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const AED = (n: number | string | null | undefined) => {
  if (n == null || n === "") return "—";
  if (typeof n === "string") {
    const trimmed = n.trim();
    // Already formatted (e.g. "AED 1,250.00") — don't prefix again.
    if (/^AED\s/i.test(trimmed)) return trimmed;
    const parsed = Number(trimmed.replace(/,/g, "").replace(/[^\d.-]/g, ""));
    if (!Number.isFinite(parsed)) return trimmed || "—";
    return `AED ${aedAmount.format(parsed)}`;
  }
  if (!Number.isFinite(n)) return "—";
  return `AED ${aedAmount.format(n)}`;
};
