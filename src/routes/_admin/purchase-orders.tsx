import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { pagedListProps, usePagedList } from "@/hooks/usePagedList";
import { DataPage, StatusBadge, AED } from "@/components/admin/DataPage";
import { PurchaseOrderDetailView } from "@/components/admin/DetailViews";
import { Button } from "@/components/ui/button";
import { ClipboardList, Loader2, Printer } from "lucide-react";
import { toast } from "sonner";
import {
  fetchPurchaseOrderDetail,
  updatePurchaseOrderStatus,
} from "@/lib/api/resources";
import { api, num, str } from "@/lib/api/client";
import { useAdminLookups } from "@/hooks/useAdminLookups";
import {
  PopupBlockedError,
  buildStaffReceiptPayload,
  printOrderReceipt,
} from "@/lib/receipt/orderReceipt";

export const Route = createFileRoute("/_admin/purchase-orders")({
  head: () => ({ meta: [{ title: "Orders — ScopsK" }] }),
  component: PurchaseOrdersPage,
});

/** Stages an admin can set. These match the supplier order steps and save successfully. */
const PO_STATUS_OPTIONS = [
  { value: "confirmed", label: "Confirmed" },
  { value: "in_progress", label: "Packed" },
  { value: "delivered", label: "Delivered" },
] as const;

const PO_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  pending_approval: "Waiting",
  confirmed: "Confirmed",
  in_progress: "Packed",
  delivered: "Delivered",
  completed: "Completed",
  cancelled: "Cancelled",
};

function mapPo(r: any) {
  const items = Array.isArray(r.items) ? r.items : [];
  const meta = (r.metadata || {}) as Record<string, unknown>;
  const commissions = (meta.commissions || {}) as Record<string, unknown>;
  const subtotal = num(r.subtotal);
  const tax = num(r.tax);
  const total = num(r.total ?? r.subtotal);
  const commission = num(r.commissionAmount ?? commissions.totalAmount);
  const vatRate =
    num(meta.vatRate) || (subtotal > 0 && tax > 0 ? Math.round((tax / subtotal) * 1000) / 10 : 0);
  return {
    id: str(r.id),
    number: str(r.number ?? r.id),
    orderNumber: str(r.executionOrder?.number ?? r.orderNumber, "—"),
    restaurant: str(r.buyerOrg?.name ?? r.buyerOrgId, "—"),
    supplier: str(r.supplierOrg?.name ?? r.supplierOrgId, "—"),
    buyerOrgId: str(r.buyerOrgId ?? r.buyerOrg?.id, ""),
    rfq: str(r.rfq?.number ?? r.rfqId, "—"),
    quotation: str(r.quotation?.number ?? r.quotationId, "—"),
    itemCount: items.length || num(r.itemCount),
    subtotal,
    vat: tax,
    vatRate,
    commission,
    amount: total,
    currency: str(r.currency, "AED"),
    createdAt: r.createdAt ? String(r.createdAt) : "",
    created: r.createdAt ? String(r.createdAt).slice(0, 10) : "—",
    acceptedAt: r.acceptedAt ? String(r.acceptedAt).replace("T", " ").slice(0, 19) : "—",
    status: str(r.status, "processing"),
  };
}

function PurchaseOrdersPage() {
  const { restaurants, suppliers } = useAdminLookups(["restaurants", "suppliers"]);
  const queryClient = useQueryClient();
  const [printingId, setPrintingId] = useState<string | null>(null);

  const printReceipt = async (id: string, detail?: Record<string, any>) => {
    if (printingId) return;
    setPrintingId(id);
    try {
      const full = detail ?? (await fetchPurchaseOrderDetail(id));
      const payload = buildStaffReceiptPayload(full || { id });
      const orgId = String(full?.buyerOrgId || full?.buyerOrg?.id || "");
      if (orgId) {
        try {
          const barcode = await api.get<{ publicId?: string }>(`/auth/customer-barcode/org/${orgId}`);
          payload.public_id = barcode?.publicId || null;
        } catch {
          payload.public_id = null;
        }
      } else {
        payload.public_id = null;
      }
      printOrderReceipt(payload);
      toast.success("Receipt is ready to print");
    } catch (err) {
      if (err instanceof PopupBlockedError) {
        toast.error("Allow popups to print the receipt");
      } else {
        toast.error(err instanceof Error ? err.message : "Could not print the receipt");
      }
    } finally {
      setPrintingId(null);
    }
  };

  const list = usePagedList({
    queryKey: ["purchase-orders"],
    path: "/purchase-orders",
    query: { sortBy: "createdAt", sortOrder: "DESC" },
    map: mapPo,
  });
  const rows = list.rows;
  const isLoading = list.isLoading;
  const isError = list.isError;

  const open = rows.filter(
    (r) => !["delivered", "cancelled", "closed", "completed"].includes(r.status),
  ).length;
  const delivered = rows.filter((r) => ["delivered", "completed"].includes(r.status)).length;
  const gmv = rows.reduce((s, r) => s + r.amount, 0);

  return (
    <DataPage
      title="Orders"
      description="Confirmed orders. Status updates when the supplier accepts or delivers."
      icon={<ClipboardList className="h-5 w-5 text-primary" />}
      entityName="Purchase Order"
      lookups={{
        restaurant: restaurants.map((r) => ({ value: r.label, label: r.label })),
        supplier: suppliers.map((s) => ({ value: s.label, label: s.label })),
      }}
      formFields={[
        { key: "number", label: "PO #", type: "text" },
        { key: "restaurant", label: "Buyer", type: "text" },
        { key: "supplier", label: "Supplier", type: "text" },
        { key: "amount", label: "Amount", type: "number" },
        {
          key: "status",
          label: "Status",
          required: true,
          type: "searchable",
          allowClear: false,
          selectOptions: [...PO_STATUS_OPTIONS],
        },
      ]}
      viewFields={[
        { key: "number", label: "PO #" },
        { key: "orderNumber", label: "Order" },
        { key: "restaurant", label: "Buyer" },
        { key: "supplier", label: "Supplier" },
        { key: "rfq", label: "Request" },
        { key: "itemCount", label: "Line items" },
        { key: "subtotal", label: "Actual value" },
        { key: "vatRate", label: "VAT %" },
        { key: "vat", label: "VAT amount" },
        { key: "commission", label: "Commission" },
        { key: "amount", label: "Total (incl. VAT)" },
        { key: "currency", label: "Currency" },
        { key: "created", label: "Created" },
        { key: "acceptedAt", label: "Supplier accepted" },
        { key: "status", label: "Status" },
      ]}
      loadDetail={async (row) => fetchPurchaseOrderDetail(row.id)}
      renderView={(detail) => (
        <PurchaseOrderDetailView
          detail={detail}
          printing={printingId === str(detail.id)}
          onPrint={() => void printReceipt(str(detail.id), detail)}
        />
      )}
      extraRowActions={(row) => (
        <Button
          size="sm"
          variant="outline"
          className="h-8 px-2"
          disabled={printingId === row.id}
          onClick={() => void printReceipt(row.id)}
        >
          {printingId === row.id ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Printer className="h-3.5 w-3.5" />
          )}
          Print Receipt
        </Button>
      )}
      kpis={[
        { label: "Open POs", value: String(open) },
        {
          label: "In transit",
          value: String(
            rows.filter((r) => ["dispatched", "in_transit", "in_progress"].includes(r.status))
              .length,
          ),
          tone: "info",
        },
        { label: "Delivered", value: String(delivered), tone: "success" },
        { label: "GMV", value: AED(gmv) },
      ]}
      rows={rows}
      serverPagination={pagedListProps(list)}
      searchKeys={["number", "orderNumber", "restaurant", "supplier", "rfq"]}
      emptyHint={
        isLoading
          ? "Loading…"
          : isError
            ? "Failed to load purchase orders."
            : "No purchase orders found."
      }
      columns={[
        { key: "number", label: "PO", className: "font-mono text-xs whitespace-nowrap w-[1%]" },
        {
          key: "orderNumber",
          label: "Order",
          className: "font-mono text-xs whitespace-nowrap w-[1%]",
        },
        {
          key: "restaurant",
          label: "Buyer",
          render: (r) => <span className="font-medium">{r.restaurant}</span>,
        },
        { key: "supplier", label: "Supplier" },
        { key: "rfq", label: "RFQ", className: "font-mono text-xs whitespace-nowrap w-[1%]" },
        { key: "itemCount", label: "Items", className: "whitespace-nowrap w-[1%]" },
        {
          key: "subtotal",
          label: "Value",
          className: "whitespace-nowrap w-[1%]",
          render: (r) => AED(r.subtotal),
        },
        {
          key: "vat",
          label: "VAT",
          className: "whitespace-nowrap w-[1%]",
          render: (r) => (r.vatRate ? `${r.vatRate}% · ${AED(r.vat)}` : AED(r.vat)),
        },
        {
          key: "commission",
          label: "Commission",
          className: "whitespace-nowrap w-[1%]",
          render: (r) => AED(r.commission),
        },
        {
          key: "amount",
          label: "Total",
          className: "whitespace-nowrap w-[1%]",
          render: (r) => AED(r.amount),
        },
        {
          key: "status",
          label: "Status",
          className: "whitespace-nowrap w-[1%]",
          render: (r) => (
            <StatusBadge status={PO_STATUS_LABEL[r.status] ?? r.status} />
          ),
        },
      ]}
      onUpdate={async (id, data, row) => {
        if (!data.status) throw new Error("Status is required");
        const orgId = String(row.buyerOrgId || "");
        if (!orgId) throw new Error("Missing buyer organization for this PO");
        const updated = await updatePurchaseOrderStatus(id, String(data.status), orgId);
        await queryClient.invalidateQueries({ queryKey: ["purchase-orders"] });
        return mapPo({
          ...(updated && typeof updated === "object" ? updated : {}),
          id,
          number: row.number,
          status: data.status,
          buyerOrg: { name: row.restaurant, id: row.buyerOrgId },
          supplierOrg: { name: row.supplier },
        });
      }}
    />
  );
}
