"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/components/toast-provider";
import { apiFetch } from "@/lib/api/client";
import { useFlock, useUpdateFlock, useApiQuery, useApiMutation } from "@/lib/api/hooks";
import { BroilerFlock, GrowthRecord, FeedRecord, FeedPurchase, FeedProjectionResult, WaterRecord, MortalityEvent, VaccinationEvent, FinancialRecord, Supplier, ChickAddition, ChickAdditionReason, Disease, DiseaseInsights } from "@/lib/types";
import { FeedProjectionTable } from "@/components/feed-projection-table";
import { FlockVaccinationSchedule } from "@/components/flock-vaccination-schedule";
import { useHatchDayConvention, displayDay } from "@/lib/day-convention";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { ArrowLeft, TrendingUp, Droplets, Syringe, Skull, DollarSign, Activity, Scale, Pencil, Trash2, Wheat, Package, Sprout, ClipboardList, Thermometer, Pill, CalendarDays, Printer, Paperclip, ChevronDown, ChevronRight, X, CheckCircle, Lock } from "lucide-react";
import { FlockTabChart } from "@/components/flock-tab-chart";
import { AttachmentPanel } from "@/components/attachments/AttachmentPanel";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import { AdSlot } from "@/components/ads/AdSlot";
import { CollectFlockToggle } from "@/components/free-cycle/CollectFlockToggle";
import { PendingFlockNotice } from "@/components/free-cycle/PendingFlockNotice";
import { MinimalWriteBadge } from "@/components/free-cycle/MinimalWriteBadge";
import { PickFlockButton } from "@/components/free-cycle/PickFlockDialog";

const CHICK_ADDITION_LABELS: Record<ChickAdditionReason, string> = {
  hatchery_extra: "Hatchery extras (free)",
  purchase: "Purchased top-up",
  correction: "Count correction",
};

function fmtCollectionDate(date: string | Date | undefined): string {
  if (!date) return "";
  const d = new Date(date);
  const weekday = d.toLocaleDateString("en-GB", { weekday: "short" });
  const day = d.toLocaleDateString("en-GB", { day: "2-digit" });
  const month = d.toLocaleDateString("en-GB", { month: "short" });
  const year = d.toLocaleDateString("en-GB", { year: "numeric" });
  return `${weekday}-${day}-${month}-${year}`;
}

export default function FlockDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { user, isLoading } = useAuth();
  const { addToast } = useToast();
  const flockId = params.id as string;

  const { data: flockData, isLoading: flockLoading, error: flockError, refetch: refetchFlock } = useFlock(flockId);
  const flock = flockData as BroilerFlock | undefined;
  const { data: growthRecords = [], refetch: refetchGrowth } = useApiQuery<GrowthRecord[]>(
    `/api/v1/growth-records?flockId=${flockId}`,
    { enabled: !!flockId }
  );
  const { data: feedRecords = [], refetch: refetchFeed } = useApiQuery<FeedRecord[]>(
    `/api/v1/feed-records?flockId=${flockId}`,
    { enabled: !!flockId }
  );
  const { data: feedPurchases = [], refetch: refetchFeedPurchases } = useApiQuery<FeedPurchase[]>(
    `/api/v1/feed-purchases?flockId=${flockId}`,
    { enabled: !!flockId }
  );
  const { data: feedProjection, refetch: refetchFeedProjection } = useApiQuery<FeedProjectionResult>(
    `/api/v1/broiler-flocks/${flockId}/feed-projection`,
    { enabled: !!flockId }
  );
  const { data: waterRecords = [], refetch: refetchWater } = useApiQuery<WaterRecord[]>(
    `/api/v1/water-records?flockId=${flockId}`,
    { enabled: !!flockId }
  );
  const { data: mortalityEvents = [], refetch: refetchMortality } = useApiQuery<MortalityEvent[]>(
    `/api/v1/mortality-events?flockId=${flockId}`,
    { enabled: !!flockId }
  );
  const { data: vaccinationEvents = [], refetch: refetchVaccination } = useApiQuery<VaccinationEvent[]>(
    `/api/v1/vaccination-events?flockId=${flockId}`,
    { enabled: !!flockId }
  );
  const { data: financialRecords = [], refetch: refetchFinancial } = useApiQuery<FinancialRecord[]>(
    `/api/v1/financial-records?flockId=${flockId}`,
    { enabled: !!flockId }
  );
  const { data: suppliers = [], refetch: refetchSuppliers } = useApiQuery<Supplier[]>("/api/v1/suppliers");
  const { data: chickAdditionsData, refetch: refetchChickAdditions } = useApiQuery<{ items: ChickAddition[] }>(
    `/api/v1/broiler-flocks/${flockId}/chick-additions`,
    { enabled: !!flockId }
  );
  const chickAdditions = chickAdditionsData?.items ?? [];

  const updateFlock = useUpdateFlock();
  const completeFlockMutation = useApiMutation("POST", {
    invalidatePaths: ["/api/v1/broiler-flocks", "/api/v1/dashboard/summary"],
  });

  const [localError, setLocalError] = useState("");
  const error = flockError?.message || localError;
  const [activeTab, setActiveTab] = useState("overview");

  const [editCollectionOpen, setEditCollectionOpen] = useState(false);
  const [collectionForm, setCollectionForm] = useState({ chicksCollected: false, collectionDate: "" });
  const [editNotesOpen, setEditNotesOpen] = useState(false);
  const [notesForm, setNotesForm] = useState("");
  const [projectedSalePrice, setProjectedSalePrice] = useState<string>("");
  const [completeOpen, setCompleteOpen] = useState(false);
  const [completeWarning, setCompleteWarning] = useState<string | null>(null);
  const [addChicksOpen, setAddChicksOpen] = useState(false);
  const [addChicksForm, setAddChicksForm] = useState<{
    count: string;
    reason: ChickAdditionReason;
    additionDate: string;
    unitPriceZmw: string;
    notes: string;
  }>({ count: "", reason: "hatchery_extra", additionDate: new Date().toISOString().split("T")[0], unitPriceZmw: "", notes: "" });
  const addChicksMutation = useApiMutation("POST");
  const deleteAdditionMutation = useApiMutation("DELETE");

  const canCreateEdit = user?.role === "owner" || user?.role === "manager";

  const saving = updateFlock.isPending;
  const savingSalePrice = updateFlock.isPending;
  const completing = completeFlockMutation.isPending;

  const ageDays = flock?.startDate
    ? Math.floor((new Date().getTime() - new Date(flock.startDate).getTime()) / 86400000)
    : -1;
  const dayConvention = useHatchDayConvention();

  useEffect(() => {
    if (flock) {
      setProjectedSalePrice(flock.salePriceZmw != null ? String(flock.salePriceZmw) : "");
    }
  }, [flock]);

  function refetchAll() {
    refetchFlock();
    refetchGrowth();
    refetchFeed();
    refetchFeedPurchases();
    refetchFeedProjection();
    refetchWater();
    refetchMortality();
    refetchVaccination();
    refetchFinancial();
    refetchSuppliers();
    refetchChickAdditions();
  }

  async function submitChickAddition() {
    const count = parseInt(addChicksForm.count, 10);
    if (!count) {
      addToast("Enter a non-zero bird count.", "error");
      return;
    }
    const body: any = {
      count,
      reason: addChicksForm.reason,
      additionDate: addChicksForm.additionDate,
      notes: addChicksForm.notes || undefined,
    };
    if (addChicksForm.reason === "purchase") {
      const price = parseFloat(addChicksForm.unitPriceZmw);
      if (!price || price <= 0) {
        addToast("Purchased chicks require a unit price.", "error");
        return;
      }
      body.unitPriceZmw = price;
    }
    try {
      await addChicksMutation.mutateAsync({ path: `/api/v1/broiler-flocks/${flockId}/chick-additions`, body });
      addToast("Chick addition recorded.", "success");
      setAddChicksOpen(false);
      refetchAll();
    } catch (err: any) {
      addToast(err.message || "Failed to record chick addition.", "error");
    }
  }

  async function deleteChickAddition(addition: ChickAddition) {
    try {
      await deleteAdditionMutation.mutateAsync({ path: `/api/v1/broiler-flocks/${flockId}/chick-additions/${addition.id}` });
      addToast("Chick addition removed.", "success");
      refetchAll();
    } catch (err: any) {
      addToast(err.message || "Failed to remove chick addition.", "error");
    }
  }

  function openAddChicks() {
    setAddChicksForm({
      count: "",
      reason: "hatchery_extra",
      additionDate: new Date().toISOString().split("T")[0],
      unitPriceZmw: flock?.chickPriceZmw ? String(Number(flock.chickPriceZmw)) : "",
      notes: "",
    });
    setAddChicksOpen(true);
  }

  async function saveCollectionStatus() {
    try {
      await updateFlock.mutateAsync({
        path: `/api/v1/broiler-flocks/${flockId}`,
        body: {
          chicksCollected: collectionForm.chicksCollected,
          collectionDate: collectionForm.chicksCollected ? collectionForm.collectionDate : null,
        },
      });
      addToast("Collection status updated.", "success");
      setEditCollectionOpen(false);
    } catch (e: any) {
      addToast(e.message || "Failed to update collection status.", "error");
    }
  }

  async function saveQualityNotes() {
    try {
      await updateFlock.mutateAsync({
        path: `/api/v1/broiler-flocks/${flockId}`,
        body: { chickQualityNotes: notesForm || null },
      });
      addToast("Quality notes saved.", "success");
      setEditNotesOpen(false);
    } catch (e: any) {
      addToast(e.message || "Failed to save notes.", "error");
    }
  }

  async function saveProjectedSalePrice() {
    const parsed = parseFloat(projectedSalePrice);
    if (projectedSalePrice !== "" && (isNaN(parsed) || parsed < 0)) {
      addToast("Please enter a valid projected sales amount per bird.", "error");
      return;
    }
    try {
      await updateFlock.mutateAsync({
        path: `/api/v1/broiler-flocks/${flockId}`,
        body: { salePriceZmw: projectedSalePrice === "" ? null : parsed },
      });
      addToast("Sale price updated.", "success");
    } catch (e: any) {
      addToast(e.message || "Failed to update sale price.", "error");
    }
  }

  async function handleCompleteFlock() {
    try {
      const result = await completeFlockMutation.mutateAsync({
        path: `/api/v1/broiler-flocks/${flockId}/complete`,
      }) as any;
      setCompleteOpen(false);
      setCompleteWarning(null);
      if (result?.warnings?.message) {
        setLocalError(result.warnings.message);
      } else {
        setLocalError("");
      }
    } catch (e: any) {
      setLocalError(e.message || "Failed to complete flock.");
    }
  }

  async function handleStatusChange(status: string) {
    if (!flock || status === flock.status) return;
    const body: any = { status };
    if (status === "sold") {
      body.soldDate = flock.soldDate ?? new Date().toISOString().split("T")[0];
    }
    try {
      await updateFlock.mutateAsync({
        path: `/api/v1/broiler-flocks/${flockId}`,
        body,
      });
      addToast(`Flock status updated to ${status}.`, "success");
      refetchFlock();
    } catch (e: any) {
      addToast(e.message || "Failed to update status.", "error");
    }
  }

  function openCompleteDialog() {
    const outstanding = flock?.totalOutstandingPayments ?? 0;
    if (outstanding > 0) {
      setCompleteWarning(
        `This flock has outstanding payments totaling ZMW ${outstanding.toFixed(2)}. ` +
        `Payment records can still be updated after completion, but other records ` +
        `(growth, feed, mortality, etc.) will be locked for non-owners.`
      );
    } else {
      setCompleteWarning(null);
    }
    setCompleteOpen(true);
  }

  useEffect(() => {
    if (!isLoading && !user) { router.push("/login"); return; }
  }, [isLoading, user, router]);

  function getStatusBadge(status: string, chicksCollected?: boolean) {
    if (status === "active" && !chicksCollected) {
      return <Badge className="bg-amber-100 text-amber-800">Pending</Badge>;
    }
    switch (status) {
      case "active": return <Badge className="bg-green-100 text-green-800">Active</Badge>;
      case "completed": return <Badge variant="secondary">Completed</Badge>;
      case "sold": return <Badge className="bg-blue-100 text-blue-800">Sold</Badge>;
      case "cancelled": return <Badge variant="destructive">Cancelled</Badge>;
      default: return <Badge variant="outline">{status}</Badge>;
    }
  }

  const detailSkeleton = (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="flex items-center gap-4 mb-6">
        <Skeleton className="h-9 w-24" />
        <div className="space-y-2 flex-1">
          <Skeleton className="h-7 w-64" />
          <Skeleton className="h-4 w-48" />
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4 mb-6">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
      <Skeleton className="h-10 w-full mb-6" />
      <Skeleton className="h-96 w-full" />
    </div>
  );

  if (isLoading || flockLoading) return detailSkeleton;
  if (!user) return null;
  if (!flock) return detailSkeleton;

  const latestGrowth = growthRecords[growthRecords.length - 1];
  const totalFeed = feedRecords.reduce((sum, r) => sum + Number(r.quantityKg), 0);
  const totalWater = waterRecords.reduce((sum, r) => sum + Number(r.quantityLiters), 0);
  const totalMortality = mortalityEvents.reduce((sum, e) => sum + e.count, 0);
  const financialCost = financialRecords.filter((r) => !r.isIncome).reduce((sum, r) => sum + Number(r.amountZmw), 0);
  const hasChickFinancialRecord = financialRecords.some((r) => r.category === "chick_purchase" && !r.isIncome);
  // Fallback estimate when no chick financial record exists yet: paid birds are
  // the received count minus free hatchery extras and corrections.
  const unpaidAdditions = chickAdditions.filter((a) => a.reason !== "purchase").reduce((s, a) => s + a.count, 0);
  const chickPurchaseCost = !hasChickFinancialRecord && flock.chickPriceZmw
    ? Number(flock.chickPriceZmw) * Math.max(0, flock.initialCount - unpaidAdditions)
    : 0;
  const totalCost = financialCost + chickPurchaseCost;
  const totalRevenue = financialRecords.filter((r) => r.isIncome).reduce((sum, r) => sum + Number(r.amountZmw), 0);
  const actualProfit = totalRevenue - totalCost;
  const projectedSalePerBird = parseFloat(projectedSalePrice);
  const survivors = flock.initialCount - totalMortality;
  const projectedRevenue = !isNaN(projectedSalePerBird) && projectedSalePerBird > 0 ? projectedSalePerBird * survivors : 0;
  const projectedProfit = projectedRevenue - totalCost;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="flex items-center gap-4 mb-6">
        <Button variant="outline" size="sm" onClick={() => router.push("/broiler-flocks")}>
          <ArrowLeft className="h-4 w-4 mr-1" /> Back
        </Button>
        <div className="flex-1">
          <h1 className="text-3xl font-bold">{flock.name}</h1>
          <div className="text-muted-foreground">
            {flock.breed?.name} | {ageDays < 0 ? "Pending collection" : `Day ${displayDay(ageDays, dayConvention)}`} | {getStatusBadge(flock.status, flock.chicksCollected)}
            {flock.startDate && (() => {
              const target = flock.targetAge ?? 42;
              const harvest = new Date(flock.startDate);
              harvest.setDate(harvest.getDate() + target);
              const remaining = target - ageDays;
              return (
                <span className="ml-2">
                  | Harvest: {harvest.toLocaleDateString()} ({remaining <= 0 ? "due now" : `${remaining} day${remaining === 1 ? "" : "s"} left`})
                </span>
              );
            })()}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <MinimalWriteBadge />
          <PickFlockButton />
          <CollectFlockToggle flockId={flock.id} chicksCollected={flock.chicksCollected} status={flock.status} />
        </div>
        {canCreateEdit && flock.status === "active" && (
          <Button variant="default" onClick={openCompleteDialog} className="bg-green-600 hover:bg-green-700">
            <CheckCircle className="h-4 w-4 mr-2" />
            Complete Flock
          </Button>
        )}
        {user?.role === "owner" && (
          <Select value={flock.status} onValueChange={handleStatusChange}>
            <SelectTrigger className="w-[140px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="sold">Sold</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="cancelled">Cancelled</SelectItem>
            </SelectContent>
          </Select>
        )}
      </div>

      {error && <div className="mb-4 p-4 rounded-lg bg-destructive/10 text-destructive text-sm">{error}</div>}

      <PendingFlockNotice flockId={flock.id} chicksCollected={flock.chicksCollected} />

      <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
        <Card><CardContent className="pt-6">
          <div className="flex items-center gap-2"><Scale className="h-4 w-4 text-muted-foreground" /><span className="text-sm text-muted-foreground">Birds</span></div>
          <p className="text-2xl font-bold mt-1">{flock.currentCount}</p><p className="text-xs text-muted-foreground">of {flock.initialCount}</p>
        </CardContent></Card>
        <Card><CardContent className="pt-6">
          <div className="flex items-center gap-2"><Activity className="h-4 w-4 text-muted-foreground" /><span className="text-sm text-muted-foreground">Latest Weight</span></div>
          <p className="text-2xl font-bold mt-1">{latestGrowth ? `${latestGrowth.avgWeight}g` : "-"}</p>
        </CardContent></Card>
        <Card><CardContent className="pt-6">
          <div className="flex items-center gap-2"><Skull className="h-4 w-4 text-muted-foreground" /><span className="text-sm text-muted-foreground">Mortality</span></div>
          <p className="text-2xl font-bold mt-1">{flock.initialCount > 0 ? (totalMortality / flock.initialCount * 100).toFixed(1) : "0"}%</p><p className="text-xs text-muted-foreground">{totalMortality} birds</p>
        </CardContent></Card>
        <Card><CardContent className="pt-6">
          <div className="flex items-center gap-2"><DollarSign className="h-4 w-4 text-muted-foreground" /><span className="text-sm text-muted-foreground">Projected Revenue (ZMW)</span></div>
          <p className="text-2xl font-bold mt-1">{projectedRevenue.toFixed(2)}</p>
          <p className="text-xs text-muted-foreground">{survivors} birds × {projectedSalePrice || "0"}/bird</p>
          <p className="text-xs mt-1">Profit: <span className={`font-medium ${projectedProfit > 0 ? "text-green-600" : projectedProfit < 0 ? "text-red-600" : ""}`}>ZMW {projectedProfit.toFixed(2)}</span></p>
          <div className="flex items-center gap-1 mt-2">
            <Input
              type="number"
              min="0"
              step="0.01"
              placeholder="Sale price/bird"
              value={projectedSalePrice}
              onChange={(e) => setProjectedSalePrice(e.target.value)}
              disabled={!canCreateEdit}
              className="h-7 text-xs"
            />
            {canCreateEdit && (
              <Button size="sm" variant="outline" onClick={saveProjectedSalePrice} disabled={savingSalePrice} className="h-7 px-2 text-xs">
                {savingSalePrice ? "Saving..." : "Save"}
              </Button>
            )}
          </div>
        </CardContent></Card>
        <Card><CardContent className="pt-6">
          <div className="flex items-center gap-2"><DollarSign className="h-4 w-4 text-muted-foreground" /><span className="text-sm text-muted-foreground">Actual Revenue (ZMW)</span></div>
          <p className="text-2xl font-bold mt-1">{totalRevenue.toFixed(2)}</p>
          <p className="text-xs mt-1">Profit: <span className={`font-medium ${actualProfit > 0 ? "text-green-600" : actualProfit < 0 ? "text-red-600" : ""}`}>ZMW {actualProfit.toFixed(2)}</span></p>
          <p className="text-xs text-muted-foreground">Cost: ZMW {totalCost.toFixed(2)}</p>
        </CardContent></Card>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="mb-4 flex-wrap h-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="growth" className={flock.status === "completed" && user?.role !== "owner" ? "opacity-60" : ""}>
            Growth ({growthRecords.length})
            {flock.status === "completed" && <Lock className="h-3 w-3 ml-1 text-muted-foreground" />}
          </TabsTrigger>
          <TabsTrigger value="chicks">Chicks</TabsTrigger>
          <TabsTrigger value="feed" className={flock.status === "completed" && user?.role !== "owner" ? "opacity-60" : ""}>
            Feed ({feedRecords.length + feedPurchases.length})
            {flock.status === "completed" && <Lock className="h-3 w-3 ml-1 text-muted-foreground" />}
          </TabsTrigger>
          <TabsTrigger value="water" className={flock.status === "completed" && user?.role !== "owner" ? "opacity-60" : ""}>
            Water ({waterRecords.length})
            {flock.status === "completed" && <Lock className="h-3 w-3 ml-1 text-muted-foreground" />}
          </TabsTrigger>
          <TabsTrigger value="mortality" className={flock.status === "completed" && user?.role !== "owner" ? "opacity-60" : ""}>
            Mortality ({mortalityEvents.length})
            {flock.status === "completed" && <Lock className="h-3 w-3 ml-1 text-muted-foreground" />}
          </TabsTrigger>
          <TabsTrigger value="vaccination" className={flock.status === "completed" && user?.role !== "owner" ? "opacity-60" : ""}>
            Vaccines ({vaccinationEvents.length})
            {flock.status === "completed" && <Lock className="h-3 w-3 ml-1 text-muted-foreground" />}
          </TabsTrigger>
          <TabsTrigger value="financial" className={flock.status === "completed" && user?.role !== "owner" ? "opacity-60" : ""}>
            Financial ({financialRecords.length})
            {flock.status === "completed" && <Lock className="h-3 w-3 ml-1 text-muted-foreground" />}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <div className="grid gap-4 md:grid-cols-2">
            <Card><CardHeader><CardTitle className="text-base">Recent Activity</CardTitle></CardHeader>
            <CardContent>
              <div className="space-y-2 text-sm">
                {growthRecords.slice(-3).map((r) => (
                  <div key={r.id} className="flex justify-between"><span>Weight: {r.avgWeight}g (n={r.sampleSize})</span><span className="text-muted-foreground">{new Date(r.recordDate).toLocaleDateString()}</span></div>
                ))}
                {feedRecords.slice(-3).map((r) => (
                  <div key={r.id} className="flex justify-between"><span>Feed: {r.feedType} {r.quantityKg}kg</span><span className="text-muted-foreground">{new Date(r.recordDate).toLocaleDateString()}</span></div>
                ))}
                {mortalityEvents.slice(-3).map((e) => (
                  <div key={e.id} className="flex justify-between text-red-600"><span>Deaths: {e.count} {e.cause || ""}</span><span className="text-muted-foreground">{new Date(e.eventDate).toLocaleDateString()}</span></div>
                ))}
                {growthRecords.length === 0 && feedRecords.length === 0 && mortalityEvents.length === 0 && (
                  <p className="text-muted-foreground">No activity recorded yet. Use the tabs above to add records.</p>
                )}
              </div>
            </CardContent></Card>
            <Card><CardHeader><CardTitle className="text-base">Flock Summary</CardTitle></CardHeader>
            <CardContent>
              <div className="space-y-2 text-sm">
                {flock.orderDate && (
                  <div className="flex justify-between"><span>Order Date</span><span className="font-medium">{new Date(flock.orderDate).toLocaleDateString()}</span></div>
                )}
                {!flock.chicksCollected && flock.expectedCollectionStart && flock.expectedCollectionEnd && (
                  <div className="flex justify-between"><span>Est. Collection</span><span className="font-medium text-blue-600">{new Date(flock.expectedCollectionStart).toLocaleDateString()} – {new Date(flock.expectedCollectionEnd).toLocaleDateString()}</span></div>
                )}
                <div className="flex justify-between"><span>Start Date</span><span className="font-medium">{flock.startDate ? new Date(flock.startDate).toLocaleDateString() : "Pending collection"}</span></div>
                <div className="flex justify-between"><span>Harvest Date</span><span className="font-medium">{flock.startDate ? (() => { const h = new Date(flock.startDate); h.setDate(h.getDate() + (flock.targetAge ?? 42)); return h.toLocaleDateString(); })() : "Pending collection"}</span></div>
                <div className="flex justify-between"><span>Days to Harvest</span><span className={`font-medium ${
                  !flock.startDate ? "text-amber-600"
                  : (flock.targetAge ?? 42) - ageDays <= 0 ? "text-red-600"
                  : (flock.targetAge ?? 42) - ageDays <= 7 ? "text-orange-600"
                  : ""
                }`}>{!flock.startDate ? "Pending collection" : (() => { const r = (flock.targetAge ?? 42) - ageDays; return r <= 0 ? "Due now" : `${r} day${r === 1 ? "" : "s"}`; })()}</span></div>
                <div className="flex justify-between"><span>Total Feed</span><span className="font-medium">{totalFeed.toFixed(1)} kg</span></div>
                <div className="flex justify-between"><span>Total Water</span><span className="font-medium">{totalWater.toFixed(1)} liters</span></div>
                <Link href={`/broiler-flocks/${flockId}/financial`} className="flex justify-between rounded px-1 -mx-1 hover:bg-muted/60 transition-colors"><span>Total Cost</span><span className="font-medium">ZMW {totalCost.toFixed(2)}</span></Link>
                <Link href={`/broiler-flocks/${flockId}/sales`} className="flex justify-between rounded px-1 -mx-1 hover:bg-muted/60 transition-colors"><span>Total Revenue</span><span className="font-medium">ZMW {totalRevenue.toFixed(2)}</span></Link>
                <div className="flex justify-between"><span>Feed Transition Day</span><span className="font-medium">Day {displayDay(flock.feedTransitionDay || 18, dayConvention)}</span></div>
                <div className="flex justify-between"><span>Finisher Start Day</span><span className="font-medium">Day {displayDay(flock.finisherDay || 29, dayConvention)}</span></div>
                <div className="flex justify-between"><span>Target Weight</span><span className="font-medium">{flock.targetWeight || "-"} kg @ Day {flock.targetAge ? displayDay(flock.targetAge, dayConvention) : "-"}</span></div>
              </div>
            </CardContent></Card>

            <Card>
              <CardHeader><CardTitle className="text-base">Sales & Outstanding</CardTitle></CardHeader>
              <CardContent>
                <div className="space-y-2 text-sm">
                  <Link href={`/broiler-flocks/${flockId}/sales`} className="flex justify-between rounded px-1 -mx-1 hover:bg-muted/60 transition-colors">
                    <span>Revenue Collected</span>
                    <span className={`font-medium ${(flock.actualRevenueCollected ?? 0) > 0 ? "text-green-600" : ""}`}>
                      ZMW {(flock.actualRevenueCollected ?? 0).toFixed(2)}
                    </span>
                  </Link>
                  <Link href={`/broiler-flocks/${flockId}/sales?paymentStatus=outstanding`} className="flex justify-between rounded px-1 -mx-1 hover:bg-muted/60 transition-colors">
                    <span>Outstanding Payments</span>
                    <span className={`font-medium ${(flock.totalOutstandingPayments ?? 0) > 0 ? "text-red-600" : "text-green-600"}`}>
                      ZMW {(flock.totalOutstandingPayments ?? 0).toFixed(2)}
                    </span>
                  </Link>
                  <Link href={`/broiler-flocks/${flockId}/financial`} className="flex justify-between rounded px-1 -mx-1 hover:bg-muted/60 transition-colors">
                    <span>Profit Less Outstanding</span>
                    <span className={`font-medium ${(flock.actualProfitLessOutstanding ?? 0) > 0 ? "text-green-600" : (flock.actualProfitLessOutstanding ?? 0) < 0 ? "text-red-600" : ""}`}>
                      ZMW {(flock.actualProfitLessOutstanding ?? 0).toFixed(2)}
                    </span>
                  </Link>
                  <div className="flex justify-between">
                    <span>Avg Sale Price/Bird</span>
                    <span className="font-medium">
                      {(flock.actualAverageSalesPrice ?? 0) > 0 ? `ZMW ${(flock.actualAverageSalesPrice ?? 0).toFixed(2)}` : "-"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Unrealised Profit</span>
                    <span className={`font-medium text-blue-600 ${(flock.unrealisedProfit ?? 0) < 0 ? "text-red-600" : ""}`}>
                      {(flock.unrealisedProfit ?? 0) !== 0 ? `ZMW ${(flock.unrealisedProfit ?? 0).toFixed(2)}` : "-"}
                    </span>
                  </div>
                </div>
              </CardContent></Card>

            <Card className="md:col-span-2">
              <CardHeader><CardTitle className="text-base">Management Tools</CardTitle></CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                <Link href={`/broiler-flocks/${flockId}/tasks`} className="block p-4 rounded-lg border hover:bg-accent transition-colors">
                  <ClipboardList className="h-5 w-5 mb-2 text-primary" />
                  <div className="font-medium">Daily Checklist</div>
                  <div className="text-sm text-muted-foreground">Tasks & vaccinations</div>
                </Link>
                <Link href={`/broiler-flocks/${flockId}/environment`} className="block p-4 rounded-lg border hover:bg-accent transition-colors">
                  <Thermometer className="h-5 w-5 mb-2 text-primary" />
                  <div className="font-medium">Environment</div>
                  <div className="text-sm text-muted-foreground">Temp, humidity, ammonia</div>
                </Link>
                <Link href={`/broiler-flocks/${flockId}/medication`} className="block p-4 rounded-lg border hover:bg-accent transition-colors">
                  <Pill className="h-5 w-5 mb-2 text-primary" />
                  <div className="font-medium">Medication</div>
                  <div className="text-sm text-muted-foreground">Treatments & withdrawal</div>
                </Link>
                <Link href={`/broiler-flocks/${flockId}/calendar`} className="block p-4 rounded-lg border hover:bg-accent transition-colors">
                  <CalendarDays className="h-5 w-5 mb-2 text-primary" />
                  <div className="font-medium">Calendar</div>
                  <div className="text-sm text-muted-foreground">Vaccines & feed phases</div>
                </Link>
                <Link href={`/broiler-flocks/${flockId}/calendar/print`} className="block p-4 rounded-lg border hover:bg-accent transition-colors">
                  <Printer className="h-5 w-5 mb-2 text-primary" />
                  <div className="font-medium">Print Calendar</div>
                  <div className="text-sm text-muted-foreground">Landscape printable</div>
                </Link>
              </CardContent>
            </Card>
          </div>
          <div className="mt-4">
            <AdSlot page="flock_detail" />
          </div>
        </TabsContent>

        <TabsContent value="chicks">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base flex items-center gap-2">
                  <Package className="h-4 w-4" /> Chick Purchase
                </CardTitle>
                {canCreateEdit && flock.status !== "completed" && (
                  <Button variant="outline" size="sm" onClick={openAddChicks}>Add Chicks</Button>
                )}
              </CardHeader>
              <CardContent>
                <div className="space-y-2 text-sm">
                  {flock.chickPriceZmw && (
                    <div className="flex justify-between"><span className="text-muted-foreground">Unit Price</span><span className="font-medium">ZMW {flock.chickPriceZmw}</span></div>
                  )}
                  <div className="flex justify-between"><span className="text-muted-foreground">Total Received</span><span className="font-medium">{flock.initialCount} birds</span></div>
                  {chickAdditions.length > 0 && (
                    <div className="border-t pt-2 mt-2 space-y-1">
                      {chickAdditions.map((a) => (
                        <div key={a.id} className="flex justify-between items-center gap-2">
                          <span className="text-muted-foreground">
                            {new Date(a.additionDate).toLocaleDateString()} — {CHICK_ADDITION_LABELS[a.reason]}
                            {a.notes ? ` (${a.notes})` : ""}
                          </span>
                          <span className="font-medium flex items-center gap-1">
                            {a.count > 0 ? "+" : ""}{a.count}
                            {a.reason === "purchase" && a.unitPriceZmw != null && (
                              <span className="text-muted-foreground">· ZMW {(a.count * Number(a.unitPriceZmw)).toFixed(2)}</span>
                            )}
                            {user?.role === "owner" && flock.status !== "completed" && (
                              <button
                                type="button"
                                className="text-muted-foreground hover:text-destructive ml-1"
                                onClick={() => deleteChickAddition(a)}
                                disabled={deleteAdditionMutation.isPending}
                                title="Remove addition"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {(() => {
                    const chickFinCost = financialRecords
                      .filter((r) => r.category === "chick_purchase" && !r.isIncome)
                      .reduce((s, r) => s + Number(r.amountZmw), 0);
                    if (chickFinCost > 0) {
                      return (
                        <div className="flex justify-between border-t pt-2 mt-2">
                          <span className="font-medium">Total Chick Cost</span>
                          <span className="font-bold">ZMW {chickFinCost.toFixed(2)}</span>
                        </div>
                      );
                    }
                    if (flock.chickPriceZmw) {
                      // No financial records yet — estimate paid birds as received minus free/correction additions
                      const unpaid = chickAdditions.filter((a) => a.reason !== "purchase").reduce((s, a) => s + a.count, 0);
                      const paidCount = Math.max(0, flock.initialCount - unpaid);
                      return (
                        <div className="flex justify-between border-t pt-2 mt-2">
                          <span className="font-medium">Total Cost (est.)</span>
                          <span className="font-bold">ZMW {(Number(flock.chickPriceZmw) * paidCount).toFixed(2)}</span>
                        </div>
                      );
                    }
                    return <p className="text-muted-foreground">No chick purchase data recorded.</p>;
                  })()}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Sprout className="h-4 w-4" /> Supplier
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2 text-sm">
                  {flock.supplier ? (
                    <>
                      <div className="flex justify-between"><span className="text-muted-foreground">Name</span><span className="font-medium">{flock.supplier.name}</span></div>
                      {flock.supplier.contact && (
                        <div className="flex justify-between"><span className="text-muted-foreground">Contact</span><span className="font-medium">{flock.supplier.contact}</span></div>
                      )}
                      {flock.supplier.chickenType && (
                        <div className="flex justify-between"><span className="text-muted-foreground">Type</span><span className="font-medium">{flock.supplier.chickenType}</span></div>
                      )}
                    </>
                  ) : (
                    <p className="text-muted-foreground">No supplier assigned.</p>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base flex items-center gap-2">
                  <TrendingUp className="h-4 w-4" /> Collection Status
                </CardTitle>
                {canCreateEdit && (
                  <Button variant="outline" size="sm" onClick={() => {
                    setCollectionForm({
                      chicksCollected: flock.chicksCollected,
                      collectionDate: flock.collectionDate ? new Date(flock.collectionDate).toISOString().split("T")[0] : new Date().toISOString().split("T")[0],
                    });
                    setEditCollectionOpen(true);
                  }}>
                    <Pencil className="h-3 w-3 mr-1" /> Edit
                  </Button>
                )}
              </CardHeader>
              <CardContent>
                <div className="space-y-2 text-sm">
                  {flock.chicksCollected ? (
                    <div className="inline-flex items-center gap-1 text-green-700 bg-green-100 px-2 py-1 rounded">
                      <span className="font-medium">Collected</span>
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-1 text-amber-700 bg-amber-100 px-2 py-1 rounded">
                      <span className="font-medium">Pending Collection</span>
                    </div>
                  )}
                  {flock.collectionDate && (
                    <div className="flex justify-between"><span className="text-muted-foreground">Collection Date</span><span className="font-medium">{fmtCollectionDate(flock.collectionDate)}</span></div>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base">Chick Quality Notes</CardTitle>
                {canCreateEdit && (
                  <Button variant="outline" size="sm" onClick={() => { setNotesForm(flock.chickQualityNotes || ""); setEditNotesOpen(true); }}>
                    <Pencil className="h-3 w-3 mr-1" /> Edit
                  </Button>
                )}
              </CardHeader>
              <CardContent>
                {flock.chickQualityNotes ? (
                  <p className="text-sm whitespace-pre-wrap">{flock.chickQualityNotes}</p>
                ) : (
                  <p className="text-sm text-muted-foreground">No quality notes recorded.</p>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Edit Collection Dialog */}
          <Dialog open={editCollectionOpen} onOpenChange={setEditCollectionOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Edit Collection Status</DialogTitle>
                <DialogDescription>Update whether chicks have been collected from the hatchery.</DialogDescription>
              </DialogHeader>
              <div className="space-y-4 py-4">
                <div className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="collection-status"
                    id="status-not-collected"
                    checked={!collectionForm.chicksCollected}
                    onChange={() => setCollectionForm({ ...collectionForm, chicksCollected: false, collectionDate: "" })}
                  />
                  <label htmlFor="status-not-collected" className="text-sm font-medium">NOT Collected</label>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="collection-status"
                    id="status-collected"
                    checked={collectionForm.chicksCollected}
                    onChange={() => setCollectionForm({ ...collectionForm, chicksCollected: true, collectionDate: collectionForm.collectionDate || new Date().toISOString().split("T")[0] })}
                  />
                  <label htmlFor="status-collected" className="text-sm font-medium">Collected on</label>
                </div>
                {collectionForm.chicksCollected && (
                  <div>
                    <label className="text-sm text-muted-foreground">Collection Date</label>
                    <input
                      type="date"
                      className="w-full border rounded-md p-2 mt-1 bg-background text-foreground"
                      value={collectionForm.collectionDate}
                      onChange={(e) => setCollectionForm({ ...collectionForm, collectionDate: e.target.value })}
                    />
                  </div>
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditCollectionOpen(false)}>Cancel</Button>
                <Button onClick={saveCollectionStatus} disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Edit Notes Dialog */}
          <Dialog open={editNotesOpen} onOpenChange={setEditNotesOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Edit Chick Quality Notes</DialogTitle>
                <DialogDescription>Record observations about chick quality on arrival.</DialogDescription>
              </DialogHeader>
              <div className="py-4">
                <textarea
                  className="w-full border rounded-md p-2 min-h-[120px] bg-background text-foreground"
                  placeholder="e.g. Uniform size, active, good feathering..."
                  value={notesForm}
                  onChange={(e) => setNotesForm(e.target.value)}
                  maxLength={500}
                />
                <p className="text-xs text-muted-foreground mt-1">{notesForm.length}/500 characters</p>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditNotesOpen(false)}>Cancel</Button>
                <Button onClick={saveQualityNotes} disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </TabsContent>

        <TabsContent value="growth"><SimpleRecordTab flockId={flockId} records={growthRecords} type="growth" onRefresh={refetchAll} canEdit={canCreateEdit} userRole={user?.role} breedId={flock?.breedId} startDate={flock?.startDate} /></TabsContent>
        <TabsContent value="feed">
          <div className="space-y-6">
            {feedProjection && (feedProjection.types?.length ?? 0) > 0 && (
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle className="text-base flex items-center gap-2"><Package className="h-4 w-4" />Feed Projection &amp; Procurement</CardTitle>
                    <p className="text-sm text-muted-foreground mt-1">
                      Bags required per stage (based on {feedProjection.initialCount} initial birds, adjusted for mortality) vs purchased{feedProjection.supplierName ? ` · ${feedProjection.supplierName}` : ""}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`/broiler-flocks/${flockId}/feed`}>Record purchase</Link>
                  </Button>
                </CardHeader>
                <CardContent>
                  <FeedProjectionTable projection={feedProjection} />
                </CardContent>
              </Card>
            )}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle className="text-base flex items-center gap-2"><Package className="h-4 w-4" />Feed Purchases ({feedPurchases.length})</CardTitle>
                <Button variant="outline" size="sm" asChild>
                  <Link href={`/broiler-flocks/${flockId}/feed`}>Manage purchases &amp; projection</Link>
                </Button>
              </CardHeader>
              <CardContent>
                {feedPurchases.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No feed purchases recorded yet.</p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-4 font-medium">Date</th>
                        <th className="py-2 pr-4 font-medium">Stage</th>
                        <th className="py-2 pr-4 font-medium">Supplier</th>
                        <th className="py-2 pr-4 font-medium text-right">Bags</th>
                        <th className="py-2 pr-4 font-medium text-right">Total Cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {feedPurchases.map((p) => (
                        <tr key={p.id} className="border-b last:border-0">
                          <td className="py-2 pr-4">{new Date(p.purchaseDate).toLocaleDateString()}</td>
                          <td className="py-2 pr-4 font-medium">{p.stageName}</td>
                          <td className="py-2 pr-4 text-muted-foreground">{p.supplier?.name || "-"}</td>
                          <td className="py-2 pr-4 text-right">{p.bagsPurchased} × {Number(p.bagSizeKg)}kg</td>
                          <td className="py-2 pr-4 text-right font-medium">ZMW {Number(p.totalCostZmw).toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>
            <SimpleRecordTab flockId={flockId} records={feedRecords} type="feed" onRefresh={refetchAll} canEdit={canCreateEdit} userRole={user?.role} suppliers={suppliers} />
          </div>
        </TabsContent>
        <TabsContent value="water"><SimpleRecordTab flockId={flockId} records={waterRecords} type="water" onRefresh={refetchAll} canEdit={canCreateEdit} userRole={user?.role} /></TabsContent>
        <TabsContent value="mortality">
          <div className="space-y-6">
            <DiseaseInsightsCard flockId={flockId} />
            <SimpleRecordTab flockId={flockId} records={mortalityEvents} type="mortality" onRefresh={refetchAll} canEdit={canCreateEdit} userRole={user?.role} />
          </div>
        </TabsContent>
        <TabsContent value="vaccination"><SimpleRecordTab flockId={flockId} records={vaccinationEvents} type="vaccination" onRefresh={refetchAll} canEdit={canCreateEdit} userRole={user?.role} /></TabsContent>
        <TabsContent value="financial"><SimpleRecordTab flockId={flockId} records={financialRecords} type="financial" onRefresh={refetchAll} canEdit={canCreateEdit} userRole={user?.role} /></TabsContent>
      </Tabs>

      {/* Complete Flock Confirmation Dialog */}
      <Dialog open={completeOpen} onOpenChange={setCompleteOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Complete Flock</DialogTitle>
            <DialogDescription>
              Mark <strong>{flock.name}</strong> as completed? This will set the flock status to "completed" and lock record modifications for non-owners.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="text-sm space-y-1">
              <div className="flex justify-between"><span className="text-muted-foreground">Birds</span><span className="font-medium">{flock.currentCount} / {flock.initialCount}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Revenue</span><span className="font-medium">ZMW {totalRevenue.toFixed(2)}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">Outstanding</span><span className={`font-medium ${(flock.totalOutstandingPayments ?? 0) > 0 ? "text-red-600" : ""}`}>ZMW {(flock.totalOutstandingPayments ?? 0).toFixed(2)}</span></div>
            </div>
            {completeWarning && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-sm">
                {completeWarning}
              </div>
            )}
            {user?.role === "owner" && (
              <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-800 text-xs">
                As owner, you can still add and modify records on completed flocks. All actions are audit-logged.
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCompleteOpen(false)}>Cancel</Button>
            <Button onClick={handleCompleteFlock} disabled={completing} className="bg-green-600 hover:bg-green-700">
              {completing ? "Completing..." : "Complete Flock"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={addChicksOpen} onOpenChange={setAddChicksOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Add Chicks</DialogTitle>
            <DialogDescription>
              Record extra chicks placed in <strong>{flock.name}</strong> after the initial order. Both the received and current counts are updated.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <Label>Reason</Label>
              <Select
                value={addChicksForm.reason}
                onValueChange={(v) => setAddChicksForm({ ...addChicksForm, reason: v as ChickAdditionReason })}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="hatchery_extra">Hatchery extras (free)</SelectItem>
                  <SelectItem value="purchase">Purchased top-up</SelectItem>
                  <SelectItem value="correction">Count correction</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1">
                {addChicksForm.reason === "hatchery_extra" && "Free bonus chicks from the hatchery — no cost is added."}
                {addChicksForm.reason === "purchase" && "Chicks bought after the initial order — adds to chick cost."}
                {addChicksForm.reason === "correction" && "Fix a miscount — use a negative number to reduce the count."}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Number of Chicks</Label>
                <Input
                  type="number"
                  value={addChicksForm.count}
                  placeholder={addChicksForm.reason === "correction" ? "e.g., 16 or -5" : "e.g., 16"}
                  onChange={(e) => setAddChicksForm({ ...addChicksForm, count: e.target.value })}
                />
              </div>
              <div>
                <Label>Date</Label>
                <Input
                  type="date"
                  value={addChicksForm.additionDate}
                  onChange={(e) => setAddChicksForm({ ...addChicksForm, additionDate: e.target.value })}
                />
              </div>
            </div>
            {addChicksForm.reason === "purchase" && (
              <div>
                <Label>Price per Chick (ZMW)</Label>
                <Input
                  type="number"
                  step="0.01"
                  value={addChicksForm.unitPriceZmw}
                  onChange={(e) => setAddChicksForm({ ...addChicksForm, unitPriceZmw: e.target.value })}
                />
                {addChicksForm.unitPriceZmw && addChicksForm.count && (
                  <p className="text-xs text-muted-foreground mt-1">
                    Total: ZMW {(parseFloat(addChicksForm.unitPriceZmw) * parseInt(addChicksForm.count || "0", 10)).toFixed(2)}
                  </p>
                )}
              </div>
            )}
            <div>
              <Label>Notes (optional)</Label>
              <Input
                value={addChicksForm.notes}
                maxLength={500}
                onChange={(e) => setAddChicksForm({ ...addChicksForm, notes: e.target.value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddChicksOpen(false)}>Cancel</Button>
            <Button onClick={submitChickAddition} disabled={addChicksMutation.isPending}>
              {addChicksMutation.isPending ? "Saving..." : "Add Chicks"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DiseaseInsightsCard({ flockId }: { flockId: string }) {
  const { data, isLoading, error } = useApiQuery<DiseaseInsights>(
    `/api/v1/broiler-flocks/${flockId}/disease-insights`,
    { enabled: !!flockId }
  );

  // Endpoint may not be deployed yet — degrade silently
  if (error) return null;

  const hasContent = data && (data.watchlist.length > 0 || data.matches.length > 0);
  if (!isLoading && !hasContent) return null;

  return (
    <Card>
      <CardHeader className="py-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Activity className="h-4 w-4 text-red-600" />
          Disease Insights
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Analysing mortality causes…</p>
        ) : (
          <div className="space-y-4">
            {data!.watchlist.length > 0 && (
              <div>
                <h4 className="text-sm font-medium mb-2">Watchlist — diseases to monitor</h4>
                <div className="space-y-2">
                  {data!.watchlist.map((w) => (
                    <div key={w.disease.id} className="rounded-md border p-3 text-sm">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Link href="/diseases" className="font-medium text-primary hover:underline">
                          {w.disease.name}
                        </Link>
                        <Badge variant="secondary" className="text-xs">{w.disease.category}</Badge>
                      </div>
                      <p className="text-muted-foreground mt-1">{w.reason}</p>
                      {w.regionalNote && (
                        <p className="text-xs text-muted-foreground mt-1 italic">Regional note: {w.regionalNote}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {data!.matches.length > 0 && (
              <div>
                <h4 className="text-sm font-medium mb-2">Possible causes for recorded mortality</h4>
                <div className="space-y-3">
                  {data!.matches.map((m) => (
                    <div key={m.mortalityEventId} className="rounded-md border p-3 text-sm">
                      <p className="font-medium mb-2">
                        Cause: <span className="text-muted-foreground">{m.cause || "Unknown"}</span>
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {m.suggestions.map((s) => (
                          <Link key={s.disease.id} href="/diseases">
                            <Badge variant="outline" className="text-xs cursor-pointer hover:bg-accent">
                              {s.disease.name}
                              <span className="ml-1 text-muted-foreground">
                                {s.score}
                              </span>
                            </Badge>
                          </Link>
                        ))}
                      </div>
                      {m.suggestions[0]?.regionalNote && (
                        <p className="text-xs text-muted-foreground mt-2 italic">
                          Regional note ({m.suggestions[0].disease.name}): {m.suggestions[0].regionalNote}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SimpleRecordTab({ flockId, records, type, onRefresh, canEdit, userRole, suppliers, breedId, startDate }: any) {
  const [formOpen, setFormOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<any>({});
  const [editingRecord, setEditingRecord] = useState<any | null>(null);
  const [deletingRecord, setDeletingRecord] = useState<any | null>(null);
  const [costOverride, setCostOverride] = useState(false);
  const [expandedRecordId, setExpandedRecordId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);
  const { data: diseases = [] } = useApiQuery<Disease[]>("/api/v1/diseases", {
    enabled: type === "mortality" || type === "vaccination",
  });

  const titles: any = {
    growth: { title: "Growth Records", icon: TrendingUp, endpoint: "/api/v1/growth-records", fields: [
      { key: "recordDate", label: "Date", type: "date" },
      { key: "sampleSize", label: "Sample Size", type: "number" },
      { key: "avgWeight", label: "Average Weight (grams)", type: "number" },
      { key: "notes", label: "Notes", type: "text" },
    ]},
    feed: { title: "Feed Records", icon: TrendingUp, endpoint: "/api/v1/feed-records", fields: [
      { key: "recordDate", label: "Date", type: "date" },
      { key: "supplierId", label: "Supplier", type: "supplier-select" },
      { key: "feedType", label: "Feed Type", type: "feed-type-select" },
    ]},
    water: { title: "Water Records", icon: Droplets, endpoint: "/api/v1/water-records", fields: [
      { key: "recordDate", label: "Date", type: "date" },
      { key: "quantityLiters", label: "Quantity (liters)", type: "number" },
      { key: "ph", label: "pH", type: "number" },
      { key: "temperature", label: "Temperature (C)", type: "number" },
      { key: "costZmw", label: "Cost (ZMW)", type: "number" },
    ]},
    mortality: { title: "Mortality Events", icon: Skull, endpoint: "/api/v1/mortality-events", fields: [
      { key: "eventDate", label: "Date", type: "date" },
      { key: "count", label: "Number of Birds", type: "number" },
      { key: "cause", label: "Cause", type: "text" },
      { key: "diseaseId", label: "Suspected Disease", type: "disease-select" },
      { key: "ageDays", label: "Age (days)", type: "number" },
      { key: "costZmw", label: "Disposal Cost (ZMW)", type: "number" },
    ]},
    vaccination: { title: "Vaccination Records", icon: Syringe, endpoint: "/api/v1/vaccination-events", fields: [
      { key: "vaccineName", label: "Vaccine Name", type: "text" },
      { key: "adminDate", label: "Date", type: "date" },
      { key: "adminMethod", label: "Method", type: "select", options: ["Drinking Water", "Spray", "Eye Drop", "Injection", "Wing Web"] },
      { key: "diseaseId", label: "Disease Prevented", type: "disease-select" },
      { key: "ageDays", label: "Age (days)", type: "number" },
      { key: "costZmw", label: "Cost (ZMW)", type: "number" },
    ]},
    financial: { title: "Financial Records", icon: DollarSign, endpoint: "/api/v1/financial-records", fields: [
      { key: "recordDate", label: "Date", type: "date" },
      { key: "category", label: "Category", type: "select", options: ["chick_purchase", "feed", "vaccines", "medication", "labor", "utilities", "equipment", "sales", "other"] },
      { key: "description", label: "Description", type: "text" },
      { key: "amountZmw", label: "Amount (ZMW)", type: "number" },
      { key: "isIncome", label: "Is Income", type: "checkbox" },
    ]},
  };

  const config = titles[type];
  const Icon = config.icon;
  const isEditing = !!editingRecord;

  async function handleSave() {
    setSaving(true);
    try {
      const body = { ...form, flockId };
      // Remove UI-only fields before sending
      delete body._bagSizeKg;
      delete body._bagPriceZmw;
      delete body.bagCount;
      if (body.supplierId === "custom") delete body.supplierId;
      // disease-select stores "" for "None" — send explicit null so the API clears the link
      if (body.diseaseId !== undefined) body.diseaseId = body.diseaseId || null;

      if (isEditing) {
        await apiFetch(`${config.endpoint}/${editingRecord.id}`, { method: "PATCH", body: JSON.stringify(body) });
      } else {
        await apiFetch(config.endpoint, { method: "POST", body: JSON.stringify(body) });
      }
      setFormOpen(false);
      setEditingRecord(null);
      setForm({});
      setCostOverride(false);
      onRefresh();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deletingRecord) return;
    setSaving(true);
    try {
      await apiFetch(`${config.endpoint}/${deletingRecord.id}`, { method: "DELETE" });
      setDeleteOpen(false);
      setDeletingRecord(null);
      onRefresh();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setSaving(false);
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds((prev) => {
      if (prev.size === records.length) return new Set();
      return new Set(records.map((r: any) => r.id));
    });
  }

  function clearSelection() {
    setSelectedIds(new Set());
  }

  async function handleBulkDelete() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkSaving(true);
    try {
      await apiFetch(`${config.endpoint}/bulk`, {
        method: "POST",
        body: JSON.stringify({ action: "delete", ids }),
      });
      setBulkDeleteOpen(false);
      clearSelection();
      onRefresh();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBulkSaving(false);
    }
  }

  function openAdd() {
    setEditingRecord(null);
    // Default date to today for all record types
    const today = new Date().toISOString().split("T")[0];
    const defaults: any = {};
    config.fields.forEach((f: any) => {
      if (f.type === "date") defaults[f.key] = today;
    });
    setForm(defaults);
    setCostOverride(false);
    setFormOpen(true);
  }

  function openEdit(record: any) {
    setEditingRecord(record);
    const prefill: any = {};
    config.fields.forEach((f: any) => {
      const val = record[f.key];
      if (val !== undefined && val !== null) {
        if (f.type === "date") {
          prefill[f.key] = new Date(val).toISOString().split("T")[0];
        } else if (f.type === "number") {
          prefill[f.key] = Number(val);
        } else if (f.type === "checkbox") {
          prefill[f.key] = !!val;
        } else {
          prefill[f.key] = String(val);
        }
      }
    });

    // For feed records with supplier, calculate bag count
    if (type === "feed" && record.supplierId && suppliers) {
      const supplier = suppliers.find((s: any) => s.id === record.supplierId);
      if (supplier) {
        const stage = supplier.feedStages.find(
          (s: any) => (s.stageType === "feed" || s.stageType === "chick") && s.stageName.toLowerCase() === record.feedType.toLowerCase()
        );
        if (stage) {
          prefill._bagSizeKg = Number(stage.unitSizeKg);
          prefill._bagPriceZmw = Number(stage.unitPriceZmw);
          prefill.bagCount = Math.round(Number(record.quantityKg) / Number(stage.unitSizeKg));
        }
        prefill.supplierId = record.supplierId;
      }
    }
    // Always prefill quantity and cost for feed records
    if (type === "feed") {
      if (record.quantityKg !== undefined && record.quantityKg !== null) {
        prefill.quantityKg = Number(record.quantityKg);
      }
      if (record.costZmw !== undefined && record.costZmw !== null) {
        prefill.costZmw = Number(record.costZmw);
      }
    }
    // If no supplier but has feedBrand, treat as custom
    if (type === "feed" && !record.supplierId && record.feedBrand) {
      prefill.supplierId = "custom";
      prefill.feedBrand = record.feedBrand;
    }

    setForm(prefill);
    setCostOverride(false);
    setFormOpen(true);
  }

  function openDelete(record: any) {
    setDeletingRecord(record);
    setDeleteOpen(true);
  }

  async function fetchSupplierPrice(supplierId: string, feedType: string) {
    try {
      return await apiFetch<any>(`/api/v1/suppliers/${supplierId}/feed-price?feedType=${feedType}`);
    } catch {
      return null;
    }
  }

  function recalcFromBags(newForm: any, bags: number) {
    const bagSize = newForm._bagSizeKg || 0;
    const bagPrice = newForm._bagPriceZmw || 0;
    if (bagSize > 0 && bagPrice > 0) {
      newForm.quantityKg = Number((bags * bagSize).toFixed(2));
      if (!costOverride) {
        newForm.costZmw = Number((bags * bagPrice).toFixed(2));
      }
    }
    return newForm;
  }

  function renderField(f: any) {
    const val = form[f.key] || (f.type === "checkbox" ? false : "");

    if (f.type === "supplier-select") {
      return (
        <select
          key={f.key}
          className="w-full border rounded-md p-2 bg-background text-foreground"
          value={val || ""}
          onChange={async (e) => {
            const supplierId = e.target.value;
            const newForm = { ...form, [f.key]: supplierId };

            if (supplierId && supplierId !== "custom") {
              const priceData = form.feedType ? await fetchSupplierPrice(supplierId, form.feedType) : null;
              if (priceData) {
                newForm._bagSizeKg = priceData.unitSizeKg;
                newForm._bagPriceZmw = priceData.unitPriceZmw;
                newForm.feedBrand = priceData.supplierName;
                const bags = Number(newForm.bagCount) || 0;
                if (bags > 0) {
                  recalcFromBags(newForm, bags);
                }
              } else {
                newForm._bagSizeKg = null;
                newForm._bagPriceZmw = null;
              }
            } else {
              newForm._bagSizeKg = null;
              newForm._bagPriceZmw = null;
            }
            setForm(newForm);
          }}
        >
          <option value="">Select supplier...</option>
          {suppliers && suppliers.map((s: any) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
          <option value="custom">Custom (Other)</option>
        </select>
      );
    }

    if (f.type === "feed-type-select") {
      const supplier = suppliers?.find((s: any) => s.id === form.supplierId);
      const stages = supplier
        ? supplier.feedStages
            .filter((s: any) => s.stageType === "feed" || s.stageType === "chick")
            .sort((a: any, b: any) => a.sortOrder - b.sortOrder)
        : [];
      return (
        <select key={f.key} className="w-full border rounded-md p-2 bg-background text-foreground" value={val} onChange={async (e) => {
          const newForm = { ...form, [f.key]: e.target.value };
          if (type === "feed" && form.supplierId && form.supplierId !== "custom") {
            const priceData = await fetchSupplierPrice(form.supplierId, e.target.value);
            if (priceData) {
              newForm._bagSizeKg = priceData.unitSizeKg;
              newForm._bagPriceZmw = priceData.unitPriceZmw;
              newForm.feedBrand = priceData.supplierName;
              const bags = Number(newForm.bagCount) || 0;
              if (bags > 0) {
                recalcFromBags(newForm, bags);
              }
            }
          }
          setForm(newForm);
        }}>
          <option value="">{supplier ? "Select feed type..." : "Select supplier first..."}</option>
          {stages.map((s: any) => (
            <option key={s.id} value={s.stageName}>{s.stageName}</option>
          ))}
        </select>
      );
    }

    if (f.type === "disease-select") {
      return (
        <select key={f.key} className="w-full border rounded-md p-2 bg-background text-foreground" value={val || ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}>
          <option value="">None</option>
          {diseases.map((d: Disease) => (
            <option key={d.id} value={d.id}>{d.name}</option>
          ))}
        </select>
      );
    }

    if (f.type === "select") {
      return (
        <select key={f.key} className="w-full border rounded-md p-2 bg-background text-foreground" value={val} onChange={async (e) => {
          const newForm = { ...form, [f.key]: e.target.value };
          setForm(newForm);
        }}>
          <option value="">Select...</option>
          {f.options.map((o: string) => <option key={o} value={o}>{o}</option>)}
        </select>
      );
    }

    if (f.type === "checkbox") {
      return <input key={f.key} type="checkbox" checked={!!val} onChange={(e) => setForm({ ...form, [f.key]: e.target.checked })} />;
    }

    return <input key={f.key} type={f.type} step={f.type === "number" ? "0.1" : undefined} className="w-full border rounded-md p-2 bg-background text-foreground" value={val} onChange={(e) => setForm({ ...form, [f.key]: f.type === "number" ? Number(e.target.value) : e.target.value })} />;
  }

  function getFeedTypeColor(name: string) {
    const lower = name.toLowerCase();
    if (lower.includes("starter")) return "bg-blue-100 text-blue-800";
    if (lower.includes("grower")) return "bg-amber-100 text-amber-800";
    if (lower.includes("finish")) return "bg-green-100 text-green-800";
    if (lower.includes("pre")) return "bg-cyan-100 text-cyan-800";
    if (lower.includes("withdraw")) return "bg-orange-100 text-orange-800";
    if (lower.includes("chick")) return "bg-pink-100 text-pink-800";
    return "bg-gray-100 text-gray-800";
  }
  function getFeedTypeIcon(name: string) {
    const lower = name.toLowerCase();
    if (lower.includes("starter")) return <Sprout className="h-3 w-3 mr-1" />;
    if (lower.includes("grower")) return <Wheat className="h-3 w-3 mr-1" />;
    if (lower.includes("finish")) return <Package className="h-3 w-3 mr-1" />;
    if (lower.includes("chick")) return <span className="text-xs mr-1">🐣</span>;
    return null;
  }

  function renderRecord(r: any) {
    if (type === "growth") return <span>Weight: {r.avgWeight}g (n={r.sampleSize})</span>;
    if (type === "feed") {
      // Look up bag size from supplier if available
      let bagInfo = "";
      if (r.supplierId && suppliers) {
        const supplier = suppliers.find((s: any) => s.id === r.supplierId);
        if (supplier) {
          const stage = supplier.feedStages.find(
            (s: any) => (s.stageType === "feed" || s.stageType === "chick") && s.stageName.toLowerCase() === r.feedType.toLowerCase()
          );
          if (stage && stage.unitSizeKg > 0) {
            const bags = Math.round(Number(r.quantityKg) / Number(stage.unitSizeKg));
            bagInfo = `${bags}×${stage.unitSizeKg}kg bags`;
          }
        }
      }
      return (
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            {r.feedType && (
              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${getFeedTypeColor(r.feedType)}`}>
                {getFeedTypeIcon(r.feedType)}
                {r.feedType}
              </span>
            )}
            <span className="font-medium">{r.quantityKg}kg</span>
            {r.feedBag && <span className="text-xs px-1.5 py-0.5 rounded bg-blue-100 text-blue-800">bag #{r.feedBag.bagIndex}</span>}
            {!r.feedBag && bagInfo && <span className="text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded">{bagInfo}</span>}
            {r.costZmw && <span className="text-muted-foreground text-sm">@ ZMW {r.costZmw}</span>}
            {r.feedBrand && <span className="text-muted-foreground text-sm">| {r.feedBrand}</span>}
          </div>
          {r.notes && <p className="text-xs text-muted-foreground">{r.notes}</p>}
        </div>
      );
    }
    if (type === "water") return <span>{r.quantityLiters} liters {r.ph && `| pH ${r.ph}`} {r.costZmw && `| ZMW ${r.costZmw}`}</span>;
    if (type === "mortality") return (
      <span className="text-red-700 flex items-center gap-2 flex-wrap">
        {r.count} deaths - {r.cause || "Unknown"}
        {r.disease && (
          <Link href="/diseases" className="inline-flex">
            <Badge variant="secondary" className="text-xs">{r.disease.name}</Badge>
          </Link>
        )}
        {r.costZmw && `| ZMW ${r.costZmw}`}
      </span>
    );
    if (type === "vaccination") return (
      <span className="text-green-700">
        {r.vaccineName} | {r.adminMethod}
        {r.disease && (
          <>
            {" | "}
            <Link href="/diseases" className="inline-flex">
              <Badge variant="secondary" className="text-xs">{r.disease.name}</Badge>
            </Link>
          </>
        )}
        {r.costZmw && ` | ZMW ${r.costZmw}`}
      </span>
    );
    if (type === "financial") return <span className={r.isIncome ? "text-green-700" : ""}>{r.category}: {r.description} | ZMW {r.amountZmw} {r.isIncome && "(Income)"}</span>;
    return null;
  }

  const hasSupplier = form.supplierId && form.supplierId !== "custom" && form._bagSizeKg;
  const isCustom = form.supplierId === "custom";
  const selectedCount = selectedIds.size;
  const allSelected = selectedCount === records.length && records.length > 0;

  return (
    <div>
      <div className="flex justify-between items-center mb-4">
        <h3 className="text-lg font-medium">{config.title}</h3>
        {canEdit && <Button size="sm" onClick={openAdd}><Icon className="h-4 w-4 mr-1" />Add</Button>}
      </div>
      {type === "vaccination" && <FlockVaccinationSchedule flockId={flockId} />}
      <FlockTabChart type={type} records={records} flockId={flockId} breedId={breedId} startDate={startDate} />

      {/* Bulk action bar */}
      {selectedCount > 0 && userRole === "owner" && (
        <div className="sticky top-0 z-10 mb-4 p-3 rounded-lg bg-primary text-primary-foreground flex items-center gap-3 shadow-lg">
          <span className="text-sm font-medium">{selectedCount} selected</span>
          <div className="flex-1" />
          <Button
            variant="destructive"
            size="sm"
            onClick={() => setBulkDeleteOpen(true)}
            disabled={bulkSaving}
          >
            <Trash2 className="h-4 w-4 mr-1" />
            Delete Selected
          </Button>
          <Button variant="ghost" size="sm" onClick={clearSelection} className="text-primary-foreground hover:bg-primary/80">
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {records.length === 0 ? <p className="text-muted-foreground">No records yet.</p> : (
        <div className="space-y-2">
          {userRole === "owner" && (
            <div className="flex items-center gap-2 pb-2">
              <Checkbox checked={allSelected} onCheckedChange={toggleSelectAll} />
              <span className="text-sm text-muted-foreground">{allSelected ? "Deselect all" : "Select all"}</span>
            </div>
          )}
          {records.map((r: any) => (
          <Card key={r.id}>
            <CardContent className="py-3 flex justify-between items-center">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                {userRole === "owner" && (
                  <Checkbox
                    checked={selectedIds.has(r.id)}
                    onCheckedChange={() => toggleSelect(r.id)}
                  />
                )}
                {type === "financial" && (
                  <Button variant="ghost" size="sm" className="h-6 w-6 p-0 shrink-0" onClick={() => setExpandedRecordId(expandedRecordId === r.id ? null : r.id)}>
                    {expandedRecordId === r.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </Button>
                )}
                <div className="min-w-0"><div className="font-medium">{renderRecord(r)}</div><p className="text-sm text-muted-foreground">{new Date(r.recordDate || r.eventDate || r.adminDate).toLocaleDateString()}</p></div>
              </div>
              {canEdit && (
                <div className="flex gap-1 shrink-0">
                  {type === "financial" && (
                    <Button variant="ghost" size="sm" onClick={() => setExpandedRecordId(expandedRecordId === r.id ? null : r.id)} title="Attachments">
                      <Paperclip className="h-4 w-4" />
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => openEdit(r)}><Pencil className="h-4 w-4" /></Button>
                  {userRole === "owner" && (
                    <Button variant="ghost" size="sm" className="text-destructive" onClick={() => openDelete(r)}><Trash2 className="h-4 w-4" /></Button>
                  )}
                </div>
              )}
            </CardContent>
            {type === "financial" && expandedRecordId === r.id && (
              <div className="px-3 pb-3">
                <AttachmentPanel
                  financialRecordId={r.id}
                  title="Receipts & Documents"
                  canManage={canEdit}
                  canDelete={userRole === "owner" || userRole === "manager"}
                />
              </div>
            )}
          </Card>
        ))}</div>
      )}

      {/* Add/Edit Dialog */}
      <Dialog open={formOpen} onOpenChange={(open) => { if (!open) { setFormOpen(false); setEditingRecord(null); setForm({}); setCostOverride(false); } }}>
        <DialogContent className="max-w-md max-h-[90vh] flex flex-col p-0">
          <DialogHeader className="p-6 pb-0">
            <DialogTitle>{isEditing ? "Edit" : "Add"} {config.title}</DialogTitle>
            <DialogDescription>{isEditing ? "Update the record details below." : "Enter the new record details."}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4 px-6 overflow-y-auto">
            {/* Feed records log consumption — purchases are a separate flow */}
            {type === "feed" && (
              <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 p-3 text-xs text-amber-900 dark:text-amber-200">
                This records feed <strong>given to the birds</strong> (consumption). To add bags you{" "}
                <strong>bought</strong> to stock, use{" "}
                <Link href={`/broiler-flocks/${flockId}/feed`} className="underline font-medium">Record purchase</Link>{" "}
                on the Feed page instead.
              </div>
            )}

            {/* Standard fields */}
            {config.fields.map((f: any) => (
              <div key={f.key}><label className="text-sm font-medium">{f.label}</label>{renderField(f)}</div>
            ))}

            {/* Bag count field (only for feed with supplier) */}
            {type === "feed" && hasSupplier && (
              <div>
                <label className="text-sm font-medium">Bags fed ({form._bagSizeKg}kg each @ ZMW {form._bagPriceZmw}/bag)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  className="w-full border rounded-md p-2 bg-background text-foreground"
                  value={form.bagCount || ""}
                  placeholder={`Enter number of ${form._bagSizeKg}kg bags fed`}
                  onChange={(e) => {
                    const bags = Number(e.target.value) || 0;
                    const newForm = { ...form, bagCount: bags };
                    recalcFromBags(newForm, bags);
                    setForm(newForm);
                  }}
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Auto: {form.quantityKg || 0}kg fed @ ZMW {form.costZmw || 0}
                </p>
              </div>
            )}

            {/* Custom supplier name input */}
            {type === "feed" && isCustom && (
              <div>
                <label className="text-sm font-medium">Custom Supplier Name</label>
                <input
                  className="w-full border rounded-md p-2 bg-background text-foreground"
                  value={form.feedBrand || ""}
                  placeholder="e.g., Local Market"
                  onChange={(e) => setForm({ ...form, feedBrand: e.target.value })}
                />
              </div>
            )}

            {/* Notes field for feed records */}
            {type === "feed" && (
              <div>
                <label className="text-sm font-medium">Notes</label>
                <textarea
                  className="w-full border rounded-md p-2 min-h-[60px] resize-y bg-background text-foreground"
                  value={form.notes || ""}
                  placeholder="Optional notes (e.g. opened bag 3, mixed batches)"
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </div>
            )}

            {/* Quantity and Cost (shown for all feed records) */}
            {type === "feed" && (
              <>
                <div>
                  <label className="text-sm font-medium">Total Quantity (kg)</label>
                  <input
                    type="number"
                    step="0.1"
                    className="w-full border rounded-md p-2 bg-background text-foreground"
                    value={form.quantityKg || ""}
                    onChange={(e) => setForm({ ...form, quantityKg: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <label className="text-sm font-medium">Total Cost (ZMW)</label>
                    {hasSupplier && (
                      <div className="flex items-center gap-1.5">
                        <input
                          id="cost-override"
                          type="checkbox"
                          checked={costOverride}
                          onChange={(e) => setCostOverride(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-gray-300"
                        />
                        <label htmlFor="cost-override" className="text-xs text-muted-foreground cursor-pointer select-none">
                          Override
                        </label>
                      </div>
                    )}
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    className={`w-full border rounded-md p-2 bg-background text-foreground ${hasSupplier && !costOverride ? "opacity-70" : ""}`}
                    value={form.costZmw || ""}
                    readOnly={hasSupplier && !costOverride}
                    onChange={(e) => setForm({ ...form, costZmw: Number(e.target.value) })}
                  />
                  {hasSupplier && !costOverride && (
                    <p className="text-xs text-muted-foreground mt-1">
                      Auto-calculated from supplier pricing. Check Override to edit.
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
          <DialogFooter className="p-6 pt-0">
            <Button variant="outline" onClick={() => { setFormOpen(false); setEditingRecord(null); setForm({}); setCostOverride(false); }}>Cancel</Button>
            <Button onClick={handleSave} disabled={saving}>{saving ? "Saving..." : (isEditing ? "Update" : "Save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteOpen} onOpenChange={(open) => { if (!open) { setDeleteOpen(false); setDeletingRecord(null); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete Record</DialogTitle>
            <DialogDescription>This action cannot be undone. Are you sure?</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setDeleteOpen(false); setDeletingRecord(null); }}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={saving}>{saving ? "Deleting..." : "Delete"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Delete Confirmation Dialog */}
      <Dialog open={bulkDeleteOpen} onOpenChange={setBulkDeleteOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete {selectedCount} Record{selectedCount === 1 ? "" : "s"}</DialogTitle>
            <DialogDescription>
              This will permanently delete {selectedCount} {config.title.toLowerCase()}. Linked financial records and flock counts will be updated. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkDeleteOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={handleBulkDelete} disabled={bulkSaving}>
              {bulkSaving ? "Deleting..." : `Delete ${selectedCount} Record${selectedCount === 1 ? "" : "s"}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
