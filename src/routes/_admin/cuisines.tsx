import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { pagedListProps, usePagedList } from "@/hooks/usePagedList";
import { DataPage, StatusBadge } from "@/components/admin/DataPage";
import { UtensilsCrossed } from "lucide-react";
import { api, num, str } from "@/lib/api/client";
import { walkPages } from "@/lib/api/resources";
import { useAdminLookups } from "@/hooks/useAdminLookups";
import type { SelectOption } from "@/components/admin/SearchableSelect";

export const Route = createFileRoute("/_admin/cuisines")({
  head: () => ({ meta: [{ title: "Cuisines — ScopsK" }] }),
  component: CuisinesPage,
});

type CuisineRow = {
  id: string;
  name: string;
  slug: string;
  description: string;
  sortOrder: number;
  status: string;
  categories: string;
  categoryIds: string;
  products: number;
};

function mapCuisineRow(r: any): CuisineRow {
  const cats = Array.isArray(r.categories) ? r.categories : [];
  return {
    id: str(r.id),
    name: str(r.name, "—"),
    slug: str(r.slug, ""),
    description: str(r.description, ""),
    sortOrder: num(r.sortOrder),
    status: str(r.status, "active"),
    categories:
      cats
        .map((c: any) => str(c.name ?? c, ""))
        .filter(Boolean)
        .join(", ") || "—",
    categoryIds: cats
      .map((c: any) => str(c.id ?? c))
      .filter(Boolean)
      .join(", "),
    products:
      r.productsCount != null && r.productsCount !== ""
        ? num(r.productsCount)
        : Array.isArray(r.products)
          ? r.products.length
          : 0,
  };
}

function resolveCategoryIds(raw: unknown, options: SelectOption[]): string[] {
  if (Array.isArray(raw)) {
    return raw.map(String).filter(Boolean);
  }
  return String(raw ?? "")
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((token) => {
      const byId = options.find((o) => o.value === token);
      if (byId) return byId.value;
      const byLabel = options.find((o) => o.label.toLowerCase() === token.toLowerCase());
      return byLabel?.value ?? token;
    })
    .filter((id) => options.some((o) => o.value === id));
}

function CuisinesPage() {
  const qc = useQueryClient();
  const { categories } = useAdminLookups(["categories"]);
  const catalogTotals = useQuery({
    queryKey: ["catalog", "category-product-totals", "by-cuisine"],
    queryFn: async () => {
      const [products, categoryRows] = await Promise.all([
        walkPages("/catalog/products"),
        walkPages("/catalog/categories"),
      ]);
      const direct = new Map<string, number>();
      for (const product of products.rows) {
        const categoryId = str(product.categoryId ?? product.category?.id, "");
        if (!categoryId) continue;
        direct.set(categoryId, (direct.get(categoryId) ?? 0) + 1);
      }
      const childrenOf = new Map<string, string[]>();
      for (const category of categoryRows.rows) {
        const id = str(category.id, "");
        const parentId = str(category.parentId ?? category.parent?.id, "");
        if (!id || !parentId) continue;
        childrenOf.set(parentId, [...(childrenOf.get(parentId) ?? []), id]);
      }
      return { direct, childrenOf };
    },
    staleTime: 15_000,
  });

  const list = usePagedList({
    queryKey: ["cuisines"],
    path: "/cuisines",
    query: { all: "true" },
    map: mapCuisineRow,
  });
  const rows = list.rows;
  const isLoading = list.isLoading;
  const isError = list.isError;

  const summary = useQuery({
    queryKey: ["cuisines", "summary"],
    queryFn: async () => {
      const [all, productsPage, categoryRows] = await Promise.all([
        walkPages("/cuisines", { all: "true" }),
        walkPages("/catalog/products"),
        walkPages("/catalog/categories"),
      ]);
      let active = 0;
      let mapped = 0;
      for (const row of all.rows) {
        const mappedRow = mapCuisineRow(row);
        if (mappedRow.status === "active") active += 1;
        if (mappedRow.categoryIds) mapped += 1;
      }
      const childrenOf = new Map<string, string[]>();
      for (const category of categoryRows.rows) {
        const id = str(category.id, "");
        const parentId = str(category.parentId ?? category.parent?.id, "");
        if (!id || !parentId) continue;
        childrenOf.set(parentId, [...(childrenOf.get(parentId) ?? []), id]);
      }
      const productsByCategory = new Map<string, string[]>();
      for (const product of productsPage.rows) {
        const categoryId = str(product.categoryId ?? product.category?.id, "");
        const id = str(product.id, "");
        if (!categoryId || !id) continue;
        productsByCategory.set(categoryId, [...(productsByCategory.get(categoryId) ?? []), id]);
      }
      const linked = new Set<string>();
      for (const cuisine of all.rows) {
        const roots = (Array.isArray(cuisine.categories) ? cuisine.categories : [])
          .map((category: { id?: string }) => str(category.id, ""))
          .filter(Boolean);
        const seen = new Set<string>();
        const walk = (id: string) => {
          if (!id || seen.has(id)) return;
          seen.add(id);
          for (const productId of productsByCategory.get(id) ?? []) linked.add(productId);
          for (const childId of childrenOf.get(id) ?? []) walk(childId);
        };
        roots.forEach(walk);
      }
      return { active, mapped, products: linked.size, total: all.total };
    },
    staleTime: 30_000,
  });

  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: ["cuisines"] });
    await qc.invalidateQueries({ queryKey: ["catalog", "category-product-totals"] });
  };

  return (
    <DataPage
      title="Cuisines"
      description="Cuisine types restaurants can choose at signup."
      icon={<UtensilsCrossed className="h-5 w-5 text-primary" />}
      entityName="Cuisine"
      idKey="id"
      formFields={[
        { key: "name", label: "Name", required: true, type: "text", placeholder: "e.g. Italian" },
        { key: "slug", label: "Slug", type: "text", placeholder: "optional" },
        { key: "description", label: "Description", type: "text" },
        { key: "sortOrder", label: "Sort order", type: "number" },
        {
          key: "categoryIds",
          label: "Categories",
          type: "multiselect",
          placeholder: "Select one or more categories…",
        },
        {
          key: "status",
          label: "Status",
          required: true,
          type: "select",
          options: ["active", "inactive"],
        },
      ]}
      lookups={{ categoryIds: categories, categories }}
      viewDescription="The cuisine name, the categories it covers, and how many products use it."
      viewFields={[
        { key: "name", label: "Name" },
        { key: "description", label: "Description" },
        { key: "categories", label: "Categories" },
        { key: "products", label: "Products" },
        { key: "status", label: "Status" },
      ]}
      loadDetail={async (row) => ({
        name: row.name,
        description: row.description || "None",
        categories: row.categories || "None",
        products: row.products ?? 0,
        status: row.status,
      })}
      kpis={[
        { label: "Total", value: String(summary.data?.total ?? list.total) },
        { label: "Active", value: summary.isLoading ? "…" : String(summary.data?.active ?? 0), tone: "success" },
        { label: "With categories", value: summary.isLoading ? "…" : String(summary.data?.mapped ?? 0), tone: "info" },
        { label: "Products linked", value: summary.isLoading ? "…" : String(summary.data?.products ?? 0) },
      ]}
      rows={rows}
      serverPagination={pagedListProps(list)}
      searchKeys={["name", "slug", "categories", "id"]}
      emptyHint={
        isLoading ? "Loading…" : isError ? "Failed to load cuisines." : "No cuisines found."
      }
      columns={[
        {
          key: "id",
          label: "ID",
          className: "font-mono text-xs",
          render: (r) => String(r.id).slice(0, 8),
        },
        {
          key: "name",
          label: "Cuisine",
          render: (r) => <span className="font-medium">{r.name}</span>,
        },
        { key: "slug", label: "Slug", className: "font-mono text-xs" },
        { key: "categories", label: "Categories" },
        {
          key: "products",
          label: "Products",
          render: (r) => {
            const totals = catalogTotals.data;
            const direct = totals?.direct instanceof Map ? totals.direct : null;
            const childrenOf = totals?.childrenOf instanceof Map ? totals.childrenOf : null;
            if (!direct || !childrenOf) return String(r.products);
            const ids = String(r.categoryIds || "")
              .split(",")
              .map((id) => id.trim())
              .filter(Boolean);
            const seen = new Set<string>();
            let count = 0;
            const add = (id: string) => {
              if (!id || seen.has(id)) return;
              seen.add(id);
              count += direct.get(id) ?? 0;
              for (const childId of childrenOf.get(id) ?? []) add(childId);
            };
            ids.forEach(add);
            return String(Math.max(count, r.products));
          },
        },
        { key: "sortOrder", label: "Order" },
        { key: "status", label: "Status", render: (r) => <StatusBadge status={r.status} /> },
      ]}
      onCreate={async (data) => {
        const name = String(data.name || "").trim();
        if (!name) throw new Error("Cuisine name is required");
        const categoryIds = resolveCategoryIds(data.categoryIds ?? data.categories, categories);
        const created = await api.post<any>("/cuisines", {
          name,
          slug: data.slug ? String(data.slug).trim() : undefined,
          description: data.description ? String(data.description) : undefined,
          sortOrder: data.sortOrder != null ? Number(data.sortOrder) : 0,
          status: data.status || "active",
          categoryIds,
        }, { toastOnSuccess: true });
        await invalidate();
        return mapCuisineRow(created);
      }}
      onUpdate={async (id, data) => {
        const name = String(data.name || "").trim();
        if (!name) throw new Error("Cuisine name is required");
        const categoryIds = resolveCategoryIds(data.categoryIds ?? data.categories, categories);
        const updated = await api.patch<any>(`/cuisines/${id}`, {
          name,
          slug: data.slug ? String(data.slug).trim() : undefined,
          description: data.description != null ? String(data.description) : undefined,
          sortOrder: data.sortOrder != null ? Number(data.sortOrder) : undefined,
          status: data.status || "active",
          categoryIds,
        });
        await invalidate();
        return mapCuisineRow(updated);
      }}
      onDelete={async (id) => {
        await api.delete(`/cuisines/${id}`);
        await invalidate();
      }}
    />
  );
}
