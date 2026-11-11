import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { pagedListProps, usePagedList } from "@/hooks/usePagedList";
import { DataPage, StatusBadge, AED } from "@/components/admin/DataPage";
import { ProductDetailView } from "@/components/admin/DetailViews";
import { Boxes } from "lucide-react";
import { fetchList, fetchProductDetail, walkPages } from "@/lib/api/resources";
import { api, num, str } from "@/lib/api/client";
import { useAdminLookups } from "@/hooks/useAdminLookups";
import type { SelectOption } from "@/components/admin/SearchableSelect";
import { ProductReviewDialog, type ProductReviewRow } from "@/components/admin/ProductReviewDialog";

export const Route = createFileRoute("/_admin/catalog")({
  head: () => ({ meta: [{ title: "Products — ScopsK" }] }),
  component: CatalogPage,
});

type ProductRow = {
  id: string;
  sku: string;
  name: string;
  category: string;
  categoryId: string;
  brand: string;
  unit: string;
  unitId: string;
  /** Guide / average from suppliers — not an admin list price. */
  price: number;
  priceMin: number;
  priceMax: number;
  priceLabel: string;
  supplier: string;
  organizationId: string;
  stock: number;
  description: string;
  status: string;
  reviewReasons: string[];
  halal: boolean;
  imageUrl: string;
  imageFileId: string;
  exciseApplicable: string;
  exciseRate: string;
  vatRate: string;
};

function mapProductRow(r: any): ProductRow {
  const attrs = (r.attributes && typeof r.attributes === "object" ? r.attributes : {}) as Record<
    string,
    unknown
  >;
  const inventoryTotal = Array.isArray(r.inventoryItems)
    ? r.inventoryItems.reduce((s: number, i: any) => s + num(i.stock ?? i.quantity), 0)
    : null;
  const primaryImage =
    Array.isArray(r.images) && r.images[0]
      ? str(r.images[0]?.file?.cdnUrl ?? r.images[0]?.cdnUrl ?? r.images[0]?.url, "")
      : "";
  const primaryFileId =
    Array.isArray(r.images) && r.images[0]
      ? str(r.images[0]?.fileId ?? r.images[0]?.file?.id, "")
      : "";
  const priceMin = num(r.priceMin ?? attrs.priceMin);
  const priceMax = num(r.priceMax ?? attrs.priceMax);
  const priceAvg = num(r.priceAvg ?? attrs.priceAvg ?? r.price ?? attrs.price);
  const review = (attrs.review && typeof attrs.review === "object" ? attrs.review : {}) as {
    state?: string;
    reasons?: unknown;
  };
  const waiting = String(review.state || "") === "pending" || String(r.status || "") === "pending";
  const hasMin = Number.isFinite(priceMin) && priceMin > 0;
  const hasMax = Number.isFinite(priceMax) && priceMax > 0;
  let priceLabel = "—";
  if (hasMin && hasMax && Math.abs(priceMax - priceMin) >= 0.005) {
    priceLabel = `${AED(priceMin)} – ${AED(priceMax)}`;
  } else if (hasMin) {
    priceLabel = AED(priceMin);
  } else if (hasMax) {
    priceLabel = AED(priceMax);
  } else if (Number.isFinite(priceAvg) && priceAvg > 0) {
    priceLabel = AED(priceAvg);
  }
  return {
    id: str(r.id),
    sku: str(r.sku ?? r.productCode ?? r.id),
    name: str(r.name, "—"),
    category: str(r.category?.name ?? "", "—"),
    categoryId: str(r.categoryId ?? r.category?.id, ""),
    brand: str(r.brand?.name ?? attrs.brand, "—"),
    unit: str(r.unit?.name ?? r.unit?.symbol ?? "", "—"),
    unitId: str(r.unitId ?? r.unit?.id, ""),
    price: Number.isFinite(priceAvg) && priceAvg > 0 ? priceAvg : hasMin ? priceMin : 0,
    priceMin: hasMin ? priceMin : 0,
    priceMax: hasMax ? priceMax : 0,
    priceLabel,
    supplier: str(r.organization?.name ?? r.brand?.name ?? attrs.supplier, "—"),
    organizationId: str(r.organizationId ?? r.organization?.id, ""),
    stock: num(r.stock ?? inventoryTotal ?? attrs.stock),
    description: str(r.description ?? attrs.description, ""),
    status: waiting ? "pending" : str(r.status, "active"),
    reviewReasons: Array.isArray(review.reasons) ? review.reasons.map((line) => String(line)) : [],
    halal: attrs.halal === true,
    // Preview only — API resolves from product_images (never products.image_url)
    imageUrl: str(primaryImage || r.imageUrl, ""),
    imageFileId: primaryFileId,
    exciseApplicable:
      r.exciseApplicable === true || r.exciseApplicable === "true" || r.exciseApplicable === 1
        ? "true"
        : "false",
    exciseRate: r.exciseRate != null && r.exciseRate !== "" ? String(r.exciseRate) : "",
    vatRate: r.vatRate != null && r.vatRate !== "" ? String(r.vatRate) : "",
  };
}

function toProductPayload(data: Record<string, any>) {
  const categoryId = data.categoryId ? String(data.categoryId) : undefined;
  const organizationId = data.organizationId ? String(data.organizationId) : undefined;
  const unitId = data.unitId ? String(data.unitId) : undefined;
  const fileId = data.imageFileId != null ? String(data.imageFileId).trim() : "";
  const preview = data.imageUrl != null ? String(data.imageUrl).trim() : "";
  // product_images only: send new file id, or clear when preview removed; omit if unchanged
  const imagePatch = fileId ? { imageFileId: fileId } : !preview ? { imageFileId: "" } : {};
  return {
    name: String(data.name || "").trim(),
    // SKU / item code is always system-generated on create
    ...(categoryId ? { categoryId } : {}),
    ...(organizationId ? { organizationId } : {}),
    ...(unitId ? { unitId } : data.unit && data.unit !== "—" ? { unit: String(data.unit) } : {}),
    status: data.status || "active",
    exciseApplicable:
      data.exciseApplicable === true ||
      data.exciseApplicable === "true" ||
      data.exciseApplicable === "yes" ||
      data.exciseApplicable === 1,
    exciseRate: data.exciseRate === "" || data.exciseRate == null ? null : Number(data.exciseRate),
    vatRate: data.vatRate === "" || data.vatRate == null ? null : Number(data.vatRate),
    ...imagePatch,
    ...parseVariantLines(data.variants),
  };
}

function parseVariantLines(raw: unknown) {
  if (!Array.isArray(raw) || raw.length === 0) return {};
  const variants = raw
    .map((row) => ({
      name: String(row?.name || "").trim(),
      unitPrice: Number(String(row?.price ?? row?.unitPrice ?? "").trim()),
    }))
    .filter((row) => row.name || Number.isFinite(row.unitPrice));
  if (!variants.length) return {};
  const bad = variants.find((row) => !row.name || !(row.unitPrice > 0));
  if (bad) throw new Error("Each variant needs a name and a price greater than 0.");
  return { variants };
}

function CatalogPage() {
  const qc = useQueryClient();
  const [review, setReview] = useState<ProductReviewRow | null>(null);
  const { categories, suppliers } = useAdminLookups(["categories", "suppliers"]);

  const list = usePagedList({
    queryKey: ["catalog", "products"],
    path: "/catalog/products",
    map: mapProductRow,
    pageSize: 10,
  });
  const rows = list.rows;
  const isLoading = list.isLoading;
  const isError = list.isError;

  const { data: unitOptions = [] } = useQuery({
    queryKey: ["catalog", "units"],
    queryFn: async () => {
      try {
        const list = await fetchList("/catalog/units");
        return list.map((u: any) => ({
          value: str(u.id),
          label: str(u.name || u.symbol || u.id),
        })) as SelectOption[];
      } catch {
        return [] as SelectOption[];
      }
    },
    staleTime: 60_000,
  });

  const fallbackUnitOptions: SelectOption[] = useMemo(() => {
    if (unitOptions.length) return unitOptions;
    const seen = new Set<string>();
    const out: SelectOption[] = [];
    for (const r of rows) {
      const label = String(r.unit ?? "").trim();
      const value = String(r.unitId || label).trim();
      if (!label || label === "—" || !value || seen.has(value)) continue;
      seen.add(value);
      out.push({ value, label });
    }
    return out.sort((a, b) => a.label.localeCompare(b.label));
  }, [rows, unitOptions]);

  const summary = useQuery({
    queryKey: ["catalog", "products", "summary"],
    queryFn: async () => {
      const [products, categoriesPage] = await Promise.all([
        walkPages("/catalog/products"),
        walkPages("/catalog/categories"),
      ]);
      let active = 0;
      let low = 0;
      for (const row of products.rows) {
        if (String(row.status || "active") === "active") active += 1;
        const stock = num(row.stock ?? row.inventoryTotal);
        if (stock > 0 && stock < 100) low += 1;
      }
      return { active, low, categories: categoriesPage.total };
    },
    staleTime: 30_000,
  });

  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: ["catalog", "products"] });
    await qc.invalidateQueries({ queryKey: ["catalog", "categories"] });
    await qc.invalidateQueries({ queryKey: ["catalog", "category-product-totals"] });
    await qc.invalidateQueries({ queryKey: ["cuisines"] });
    await qc.invalidateQueries({ queryKey: ["lookups", "categories"] });
  };

  return (
    <>
    <DataPage
      title="Products"
      description="The product list used by restaurants and suppliers."
      icon={<Boxes className="h-5 w-5 text-primary" />}
      idKey="id"
      entityName="Product"
      formFields={[
        {
          key: "sku",
          label: "Item code",
          type: "readonly",
          placeholder: "Auto: CATEGORY + product ID (on create)",
        },
        {
          key: "name",
          label: "Product",
          required: true,
          type: "text",
          placeholder: "Product name",
        },
        {
          key: "imageUrl",
          label: "Picture",
          type: "image",
          placeholder: "Upload → stored in product_images (DigitalOcean file)",
        },
        {
          key: "categoryId",
          label: "Category",
          required: true,
          type: "searchable",
          selectOptions: categories,
          placeholder: "Search categories…",
          allowClear: true,
        },
        {
          key: "unitId",
          label: "Unit",
          required: true,
          type: "searchable",
          selectOptions: fallbackUnitOptions,
          placeholder: "kg, carton, liter…",
          allowClear: true,
        },
        {
          key: "organizationId",
          label: "Supplier (optional owner)",
          type: "searchable",
          selectOptions: suppliers,
          placeholder: "Search suppliers…",
          allowClear: true,
        },
        {
          key: "exciseApplicable",
          label: "Excise applicable",
          type: "select",
          options: ["false", "true"],
        },
        { key: "exciseRate", label: "Excise % override", type: "number" },
        { key: "vatRate", label: "VAT % override", type: "number" },
        {
          key: "variants",
          label: "Variants",
          type: "variants",
          hint: "Optional. Add a name and a price for each variant, such as Small and 2.50.",
        },
        {
          key: "status",
          label: "Status",
          required: true,
          type: "select",
          options: ["active", "inactive", "draft", "archived"],
        },
      ]}
      viewDescription="The product, its price range, and who has it in stock."
      viewFields={[
        { key: "imageUrl", label: "Picture", type: "image" },
        { key: "productName", label: "Name" },
        { key: "sku", label: "Item code" },
        { key: "category", label: "Category" },
        { key: "brand", label: "Brand" },
        { key: "unit", label: "Unit" },
        { key: "priceLabel", label: "Price range" },
        { key: "stock", label: "Total stock" },
        { key: "exciseApplicable", label: "Excise" },
        { key: "vatRate", label: "VAT %" },
        { key: "description", label: "Description" },
        { key: "status", label: "Status" },
      ]}
      loadDetail={async (row) => {
        const detail = await fetchProductDetail(row.id).catch(() => ({} as Record<string, unknown>));
        const firstImage = Array.isArray(detail.images) ? detail.images[0] : undefined;
        const picture =
          row.imageUrl
          || (firstImage && typeof firstImage === "object"
            ? String((firstImage as { file?: { cdnUrl?: string }; cdnUrl?: string }).file?.cdnUrl
              || (firstImage as { cdnUrl?: string }).cdnUrl
              || "")
            : "")
          || String(detail.imageUrl || "");
        return {
          ...detail,
          imageUrl: picture,
          productName: row.name,
          sku: row.sku,
          category: row.category,
          brand: row.brand || "None",
          unit: row.unit,
          priceLabel: row.priceLabel,
          stock: row.stock ?? 0,
          exciseApplicable: row.exciseApplicable,
          vatRate: row.vatRate ?? detail.vatRate ?? "None",
          description: detail.description || row.description || "None",
          status: row.status,
        };
      }}
      renderView={(detail) => <ProductDetailView detail={detail} />}
      onRowClick={(row) => {
        if (row.status !== "pending") return false;
        setReview({
          id: row.id,
          name: row.name,
          sku: row.sku,
          category: row.category,
          halal: row.halal,
          reasons: row.reviewReasons,
        });
        return true;
      }}
      lookups={{
        categoryId: categories,
        organizationId: suppliers,
        unitId: fallbackUnitOptions,
      }}
      kpis={[
        { label: "SKUs", value: String(list.total) },
        { label: "Active", value: summary.isLoading ? "…" : String(summary.data?.active ?? 0), tone: "success" },
        { label: "Low stock", value: summary.isLoading ? "…" : String(summary.data?.low ?? 0), tone: "warning" },
        { label: "Categories", value: summary.isLoading ? "…" : String(summary.data?.categories ?? 0) },
      ]}
      rows={rows}
      serverPagination={pagedListProps(list)}
      searchKeys={["sku", "name", "category", "supplier"]}
      emptyHint={
        isLoading ? "Loading…" : isError ? "Failed to load catalog." : "No products found."
      }
      columns={[
        { key: "sku", label: "Item code", className: "font-mono text-xs" },
        {
          key: "name",
          label: "Product",
          render: (r) => (
            <span className="inline-flex items-center gap-2 min-w-0">
              <span className="h-7 w-7 shrink-0 overflow-hidden rounded border border-border bg-muted/50 flex items-center justify-center">
                {r.imageUrl ? (
                  <img src={r.imageUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="text-[9px] text-muted-foreground">—</span>
                )}
              </span>
              <span className="font-medium truncate">{r.name}</span>
            </span>
          ),
        },
        {
          key: "category",
          label: "Category",
          render: (r) => categories.find((c) => c.value === r.categoryId)?.label ?? r.category,
        },
        {
          key: "unit",
          label: "Unit",
          render: (r) => fallbackUnitOptions.find((u) => u.value === r.unitId)?.label ?? r.unit,
        },
        {
          key: "priceLabel",
          label: "Price range",
          render: (r) => (
            <span className="whitespace-nowrap text-sm">{r.priceLabel || "—"}</span>
          ),
        },
        {
          key: "supplier",
          label: "Supplier",
          render: (r) => suppliers.find((s) => s.value === r.organizationId)?.label ?? r.supplier,
        },
        { key: "stock", label: "Stock", className: "whitespace-nowrap w-[1%]" },
        {
          key: "exciseApplicable",
          label: "Excise",
          className: "whitespace-nowrap w-[1%]",
          render: (r) => (r.exciseApplicable === "true" ? "Yes" : "No"),
        },
        {
          key: "status",
          label: "Status",
          className: "whitespace-nowrap w-[1%]",
          render: (r) => <StatusBadge status={r.status} />,
        },
      ]}
      onCreate={async (data) => {
        const payload = toProductPayload(data);
        if (!payload.name) throw new Error("Product name is required");
        const created = await api.post<any>("/catalog/products", payload, { toastOnSuccess: true });
        await invalidate();
        return mapProductRow(created);
      }}
      onUpdate={async (id, data) => {
        const payload = toProductPayload(data);
        if (!payload.name) throw new Error("Product name is required");
        const updated = await api.patch<any>(`/catalog/products/${id}`, payload);
        await invalidate();
        return mapProductRow(updated);
      }}
      onDelete={async (id) => {
        await api.delete(`/catalog/products/${id}`);
        await invalidate();
      }}
    />
    <ProductReviewDialog
      row={review}
      open={review !== null}
      onOpenChange={(open) => {
        if (!open) setReview(null);
      }}
      onDone={invalidate}
    />
    </>
  );
}
