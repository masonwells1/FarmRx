import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useLocation, useNavigate } from "react-router";
import { profitabilityRepository, programsRepository } from "./data";
import { targetBid } from "./data/cropTargets";
import { CropTargets } from "./components/CropTargets";
import { RentDeals } from "./components/RentDeals";
import { confirmDialog } from "./components/ConfirmDialog";
import { BudgetRecords } from "./components/BudgetRecords";
import { BankerReport, calculateReportFieldRows, LandlordReport } from "./ProfitabilityReport";
import { SectionTabs } from "./SectionTabs";
import type { Field } from "./data/fields";
import type {
  BudgetCostLine,
  BudgetFieldAllocation,
  CostCategory,
  CropBudget,
  EquipmentCostSnapshotPreview,
  EquipmentCostSnapshotRequest,
  ProfitabilityEquipment,
  ProfitabilityMatrixStep,
  ProfitabilityRepository,
  ProfitabilityWorkspace,
} from "./data/profitability";
import { farmerError } from "./lib/farmerErrors";
import { useOptionalFarmAccess } from "./auth/FarmAccessContext";
import { canEditFarmModule } from "./auth/farmContext";
import { createSubmitLock, createSubmitLockMap } from "./lib/submitLock";
import { SaveReceipt } from "./components/SaveReceipt";
import { NeedsAttentionList } from "./components/NeedsAttentionList";
import { insurancePendingDraftKey, restoreInsurancePendingDraft, settleInsurancePendingDraft, writeInsurancePendingDraft } from './data/insurancePendingDraft';
import { setSaveReceipt, useSaveReceipt } from "./lib/saveReceipt";
import {
  budgetAnalysis,
  nonLandCostPerAcre,
  settlementArrangementForCropYear,
  totalCostPerAcre,
} from "./data/profitabilityCalculations";
import { revenueProtectionMath } from "./data/insuranceMath";
import {
  extraBushelsToJustify,
  missingCoachCategories,
  planCushions,
  planGroup,
  planProfitAsBudgeted,
  roiPriceLadder,
  roiThresholdsForCommodity,
  roiVerdict,
  roiWhatIfPerAcre,
} from "./data/planningTools";
import {
  FARMDOC_2026,
  FARMDOC_SOURCE_NOTE,
  ILLINOIS_2027,
  ILLINOIS_2027_SOURCE_NOTE,
  ILLINOIS_2027_SOURCE_URL,
  PURDUE_2027,
  PURDUE_2027_SOURCE_NOTE,
  PURDUE_2027_SOURCE_URL,
  farmdocCropKind,
  farmdocTypicalLine,
  type FarmdocCropKind,
  type FarmdocLine,
} from "./data/farmdocDefaults";
import {
  chemicalProgramCostPerAcreCents,
  dollarsFromCents,
  fertilizerCostPerAcreCents,
  isIncompleteBudget,
  hasBundledNonLandCosts,
  isNonLandBundle,
  missingPresetCostLines,
  pendingPresetLines,
  seedCostPerAcreCents,
} from "./data/budgetInputCosts";
import type { Commodity } from "./data/fields";
import type { ProgramsData } from "./data/programs";
import { SAVE_DURABILITY_UPDATE_MESSAGE } from "./data/saveDurability";
import { forgetLegacyDefaults, readLegacyDefaults, retainSeededDefaults } from "./data/universityDefaultProvenance";
import { supabaseConfig } from "./lib/supabaseConfig";

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const categories: Array<{ value: CostCategory; label: string }> = [
  { value: "seed", label: "Seed" },
  { value: "chemical", label: "Chemical" },
  { value: "fertilizer", label: "Fertilizer" },
  { value: "fuel", label: "Fuel" },
  { value: "repairs", label: "Repairs" },
  { value: "labor", label: "Labor" },
  { value: "land", label: "Land" },
  { value: "crop_insurance", label: "Crop insurance" },
  { value: "equipment_depreciation", label: "Equipment" },
  { value: "interest", label: "Interest" },
  { value: "custom", label: "Custom" },
];
const arrangementLabels = {
  owned: "Owned",
  cash_rent: "Cash rent",
  flex_cash_rent: "Flex cash rent",
  crop_share: "Crop share",
} as const;
const PROFITABILITY_TABS = [
  { slug: "", label: "Overview" },
  { slug: "budgets", label: "Budgets" },
  { slug: "plans", label: "Compare plans" },
  { slug: "rent", label: "Compare rent deals" },
  { slug: "reports", label: "Reports" },
];
// Reject edits that would silently round to a different value when the offline queue syncs.
function budgetDecimal(text: string, precision: number, scale: number) {
  const value = text.trim();
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(value)) return NaN;
  const [, fraction = ""] = value.split(".");
  const amount = Number(value);
  return amount < 10 ** (precision - scale) && !/[1-9]/.test(fraction.slice(scale)) ? amount : NaN;
}

const sortedSteps = (
  workspace: ProfitabilityWorkspace,
  budgetId: string,
  axis: "price" | "yield",
) =>
  workspace.matrix_steps
    .filter((step) => step.budget_id === budgetId && step.axis === axis)
    .sort((a, b) => a.sort_order - b.sort_order);

/** Lines seeded from the U of I budget keep a "university default" badge until the farmer
 * overwrites the amount. The seeded amount travels with the line (university_default_amount)
 * so the badge follows the farm, not one browser. */
const COACH_KEY = "farm-rx.profitability.coach-dismissed";
function readCoachDismissed(): string[] {
  try {
    return JSON.parse(
      window.localStorage.getItem(COACH_KEY) ?? "[]",
    ) as string[];
  } catch {
    return [];
  }
}

function universityLines(budgetId: string, lines: readonly FarmdocLine[], at: string, sourceLabel = ""): BudgetCostLine[] {
  return lines.map((line) => ({
    id: crypto.randomUUID(),
    budget_id: budgetId,
    category: line.category,
    name: sourceLabel ? `[${sourceLabel}] ${line.name}` : line.name,
    amount_per_acre: line.amount_per_acre,
    university_default_amount: line.amount_per_acre,
    created_at: at,
    updated_at: at,
  }));
}

function budgetYearToPlan(now = new Date()) {
  return now.getFullYear() + (now.getMonth() >= 8 ? 1 : 0);
}

type BudgetPreset = {
  expected_yield_per_acre: number;
  expected_price_per_bushel: number;
  lines: readonly FarmdocLine[];
};

function presetBudget(
  farmId: string,
  commodity: Commodity,
  cropYear: number,
  budgetName: string,
  preset: BudgetPreset,
  sourceLabel = "",
) {
  const at = new Date().toISOString();
  const budget: CropBudget = {
    id: crypto.randomUUID(),
    farm_id: farmId,
    crop_year: cropYear,
    commodity_id: commodity.id,
    operating_entity_id: null,
    enterprise_label: null,
    name: budgetName,
    notes: "farmrx:setup:" + sourceLabel,
    expected_yield_per_acre: preset.expected_yield_per_acre,
    expected_price_per_bushel: preset.expected_price_per_bushel,
    rp_coverage_pct: null,
    rp_aph_yield: null,
    rp_projected_price: null,
    rp_premium_per_acre: null,
    copied_from_budget_id: null,
    created_at: at,
    updated_at: at,
  };
  const lines = universityLines(budget.id, preset.lines, at, sourceLabel);
  return { budget, lines };
}

function stepsFromRange(
  budgetId: string,
  axis: "price" | "yield",
  min: number,
  max: number,
  step: number,
): ProfitabilityMatrixStep[] {
  if (
    ![min, max, step].every(Number.isFinite) ||
    min <= 0 ||
    max <= min ||
    step <= 0
  )
    throw new Error("Enter a sensible low, high, and step for the matrix.");
  const values: number[] = [];
  for (
    let value = min;
    value <= max + step / 1000 && values.length < 10;
    value += step
  )
    values.push(Number(value.toFixed(4)));
  if (values.length < 2)
    throw new Error("Use at least two steps on each matrix axis.");
  return values.map((value, sort_order) => ({
    id: crypto.randomUUID(),
    budget_id: budgetId,
    axis,
    value,
    sort_order,
  }));
}

/** Before the column existed, the "U of I default" badge was remembered per line in this browser only. Once the column is live,
 * each remembered amount is written into its line once (for a member who may edit) and dropped from the browser when the row
 * confirms it, so existing badges survive the release instead of vanishing. Entries for lines this farm does not show stay for the
 * farm that owns them. */

export function ProfitabilityPage() {
  const farmAccess = useOptionalFarmAccess();
  const canEditProfitability = farmAccess ? canEditFarmModule(farmAccess.profile, "profitability") : false;
  const [workspace, setWorkspace] = useState<ProfitabilityWorkspace | null>(
    null,
  );
  const [durabilityAvailable, setDurabilityAvailable] = useState(false);
  const [attentionQueueKey, setAttentionQueueKey] = useState<string | null>(null);
  const [insuranceDraftContext, setInsuranceDraftContext] = useState<{ projectRef: string; userId: string; farmId: string } | null>(null);
  const location = useLocation();
  const [selectedId, setSelectedId] = useState(() => new URLSearchParams(location.search).get("budget") ?? "");
  const [startCommodityId, setStartCommodityId] = useState("");
  const [startYield, setStartYield] = useState("");
  const [startPrice, setStartPrice] = useState("");
  const [error, setError] = useState("");
  const receipt = useSaveReceipt(selectedId || null);
  const [reportOpen, setReportOpen] = useState(false);
  const [landlordReportOpen, setLandlordReportOpen] = useState(false);
  const [landlordName, setLandlordName] = useState("all");
  const [programs, setPrograms] = useState<ProgramsData | null>(null);
  const [applicationRecordsAvailable, setApplicationRecordsAvailable] =
    useState(true);
  const [newCost, setNewCost] = useState({
    name: "",
    category: "seed" as CostCategory,
    amount: "",
  });
  const [invalidNewCost, setInvalidNewCost] = useState(false);
  const [savingAllocation, setSavingAllocation] = useState(false);
  const [overviewYear, setOverviewYear] = useState<number | null>(null);
  const [collapsedCategories, setCollapsedCategories] = useState<
    Set<CostCategory>
  >(() => new Set());
  const writeLocks = useRef(createSubmitLockMap());
  const pendingPresets = useRef(new Map<string, ReturnType<typeof presetBudget>>());
  const allocationLock = useRef(createSubmitLock());
  const navigate = useNavigate();
  const rawTab = location.pathname.split("/")[2] ?? "";
  const tabPath = ["budgets", "plans", "rent", "reports"].includes(rawTab)
    ? rawTab
    : "";
  const refresh = async () => {
    try {
      const [data, programResult, durable, queueKey, draftContext] = await Promise.all([
        profitabilityRepository.getWorkspace(),
        programsRepository
          .getData()
          .then((value) => ({ available: true as const, value }))
          .catch(() => ({ available: false as const, value: null })),
        profitabilityRepository.getSaveDurabilityCapability().catch(() => false),
        profitabilityRepository.getNeedsAttentionQueueKey?.().catch(() => null) ?? Promise.resolve(null),
        profitabilityRepository.getInsuranceDraftContext?.().catch(() => null) ?? Promise.resolve(null),
      ]);
      setWorkspace(data);
      setPrograms(programResult.value);
      setApplicationRecordsAvailable(programResult.available);
      setDurabilityAvailable(durable);
      setAttentionQueueKey(queueKey);
      setInsuranceDraftContext(draftContext);
      const latest = Math.max(...data.budgets.map(item => item.crop_year));
      const candidates = data.budgets.filter(b => b.crop_year === latest);
      setSelectedId((current) =>
        data.budgets.some((budget) => budget.id === current)
          ? current
          : (candidates.find(b => b.marketing_active)?.id ?? candidates[0]?.id ?? ""),
      );
      setError("");
    } catch (caught) {
      setError(
        caught instanceof Error &&
          caught.message.includes("private on this farm")
          ? caught.message
          : farmerError(caught, "open profitability"),
      );
    }
  };
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    const requested = new URLSearchParams(location.search).get("budget");
    if (requested && workspace?.budgets.some(b => b.id === requested)) setSelectedId(requested);
    if (location.hash === "#targets" && workspace) {
      const frame = requestAnimationFrame(() => document.getElementById("targets")?.scrollIntoView());
      return () => cancelAnimationFrame(frame);
    }
  }, [location.key, !!workspace]);
  useEffect(() => {
    const current = workspace?.budgets.find(b => b.id === selectedId);
    if (current) setOverviewYear(current.crop_year);
  }, [selectedId, workspace]);
  // Badge provenance kept in this browser (see src/data/universityDefaultProvenance.ts) for lines the live database could not
  // store it for yet: shown as the badge meanwhile, forgotten once the rows carry it, and written into their lines once.
  const legacyBadgeAttempts = useRef(new Set<string>());
  const [browserBadges, setBrowserBadges] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!workspace) return;
    // The entries are kept per account and farm; a screen rendered outside the farm-access provider (regression harnesses) has neither and reads none.
    if (!farmAccess) return;
    const scope = { projectRef: supabaseConfig.projectRef, userId: farmAccess.profile.userId, farmId: workspace.fields.farm.id };
    const legacy = readLegacyDefaults(scope);
    const ids = Object.keys(legacy);
    setBrowserBadges(Object.fromEntries(Object.entries(legacy).filter(([id]) => workspace.cost_lines.some((line) => line.id === id && line.university_default_amount == null))));
    if (ids.length === 0) return;
    const confirmed = workspace.cost_lines.filter((line) => legacy[line.id] !== undefined && line.university_default_amount === legacy[line.id]).map((line) => line.id);
    if (confirmed.length) forgetLegacyDefaults(scope, confirmed);
    if (!canEditProfitability) return;
    const pending = workspace.cost_lines.filter((line) => legacy[line.id] !== undefined && line.university_default_amount == null && !legacyBadgeAttempts.current.has(line.id));
    if (pending.length === 0) return;
    for (const line of pending) legacyBadgeAttempts.current.add(line.id);
    void (async () => {
      try { for (const line of pending) await profitabilityRepository.saveCostLine({ ...line, university_default_amount: legacy[line.id] }); } catch { /* the entries stay in the browser and are retried on the next visit */ }
      await refresh().catch(() => undefined);
    })();
  }, [workspace, canEditProfitability, farmAccess]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (key: string, work: () => Promise<void | "saved" | "queued offline">, lockKey = key): Promise<boolean> => {
    const writeLock = writeLocks.current.get(lockKey);
    if (!writeLock.acquire()) return false;
    try {
      setError("");
      setSaveReceipt(key, "saving");
      const disposition = await work();
      await refresh();
      setSaveReceipt(key, disposition === "queued offline" ? "queued offline" : "saved");
      return true;
    } catch (caught) {
      setSaveReceipt(key, "needs attention");
      setError(farmerError(caught, "save profitability"));
      return false;
    } finally {
      writeLock.release();
    }
  };
  const saveAllocation = async (allocation: BudgetFieldAllocation) => {
    if (!allocationLock.current.acquire()) return;
    setSavingAllocation(true);
    try {
      await save(allocation.budget_id, () => profitabilityRepository.saveAllocation(allocation));
    } finally {
      allocationLock.current.release();
      setSavingAllocation(false);
    }
  };
  if (!workspace)
    return (
      <section className="page profitability-page">
        <h1>Profitability</h1>
        <p role="status">{error || "Opening your budgets…"}</p>
      </section>
    );
  const budget = workspace.budgets.find((item) => item.id === selectedId);
  // Declared before the empty-state return below, which also seeds a budget. While the live database has no badge column (or an
  // older cached copy cannot say), every seeded line's badge amount is kept in this browser before any row is written, all or
  // nothing, so a browser that refuses leaves no budget shell or partial batch behind.
  const retainSeededBadges = (lines: BudgetCostLine[]) => {
    if (workspace.capabilities?.university_default_amount === true || !farmAccess) return;
    retainSeededDefaults({ projectRef: supabaseConfig.projectRef, userId: farmAccess.profile.userId, farmId: workspace.fields.farm.id }, lines);
  };
  const finishPreset = async (id: string, lines: BudgetCostLine[]) => {
    const current = await profitabilityRepository.getWorkspace();
    const record = current.budgets.find(item => item.id === id);
    if (!record || !isIncompleteBudget(record)) throw new Error("Reopen this budget before continuing setup.");
    const missing = missingPresetCostLines(lines, current.cost_lines.filter(line => line.budget_id === id));
    for (const line of missing) await profitabilityRepository.saveCostLine({ ...line, budget_id: id });
    const saved = await profitabilityRepository.getWorkspace();
    const costs = saved.cost_lines.filter(line => line.budget_id === id);
    if (missingPresetCostLines(lines, costs).length) throw new Error("Finish saving the missing costs before using this budget.");
    return profitabilityRepository.saveBudget({ ...record, notes: null });
  };
  const createPreset = (suggested: ReturnType<typeof presetBudget>) => {
    // A lost response may hide a successful create. Reuse its ID until we can check the farm.
    const keyFor = (b: CropBudget) => JSON.stringify([b.farm_id, b.crop_year, b.commodity_id, b.operating_entity_id, b.enterprise_label, b.notes]);
    const key = keyFor(suggested.budget);
    const unfinished = workspace.budgets.find(b => isIncompleteBudget(b) && keyFor(b) === key);
    if (unfinished) { setSelectedId(unfinished.id); return; }
    const retry = pendingPresets.current.get(key);
    const { budget: draft, lines } = retry ?? suggested;
    void save(draft.id, async () => {
      retainSeededBadges(lines);
      pendingPresets.current.set(key, { budget: draft, lines });
      try {
        const existing = retry && (await profitabilityRepository.getWorkspace()).budgets.find(b => b.id === draft.id);
        if (!existing) await profitabilityRepository.createBudget(draft);
        setSelectedId(draft.id);
        const result = existing && !isIncompleteBudget(existing) ? "saved" : await finishPreset(draft.id, lines);
        pendingPresets.current.delete(key);
        return result;
      } catch (caught) {
        setSelectedId(draft.id);
        await refresh();
        throw caught;
      }
    }, "new-budget");
  };
  const presetSetupIncomplete = budget ? isIncompleteBudget(budget) : false;
  if (!budget) {
    const commodity = workspace.fields.commodities.find((item) => item.id === startCommodityId) ?? workspace.fields.commodities[0];
    const kind = farmdocCropKind(commodity?.crop_family ?? commodity?.name ?? "");
    const cropYear = budgetYearToPlan();
    const enteredYield = budgetDecimal(startYield, 12, 4);
    const enteredPrice = budgetDecimal(startPrice, 12, 6);
    const validInputs = enteredYield > 0 && enteredPrice > 0;
    const createBlank = () => {
      if (!commodity) {
        setError("Add a crop in Fields before starting a budget.");
        return;
      }
      const at = new Date().toISOString();
      if (!validInputs) {
        setError("Enter your expected yield and price to start a blank budget.");
        return;
      }
      const next: CropBudget = {
        id: crypto.randomUUID(),
        farm_id: workspace.fields.farm.id,
        crop_year: cropYear,
        commodity_id: commodity.id,
        operating_entity_id: null,
        enterprise_label: null,
        name: `${cropYear} ${commodity.name} budget`,
        expected_yield_per_acre: enteredYield,
        expected_price_per_bushel: enteredPrice,
        rp_coverage_pct: null,
        rp_aph_yield: null,
        rp_projected_price: null,
        rp_premium_per_acre: null,
        copied_from_budget_id: null,
        created_at: at,
        updated_at: at,
      };
      void save(next.id, () => profitabilityRepository.createBudget(next), "new-budget").then(
        (saved) => saved && setSelectedId(next.id),
      );
    };
    return (
      <section className="page profitability-page">
        <h1>Profitability</h1>
        {error && (
          <p className="profitability-error" role="alert">
            {error}
          </p>
        )}
        <p>Build your {cropYear} crop budget. Start with your own numbers or edit a university estimate.</p>
        {workspace.fields.commodities.length > 0 && (
          <label>
            Crop
            <select
              aria-label="Crop for new budget"
              value={commodity?.id ?? ""}
              onChange={(event) => setStartCommodityId(event.target.value)}
            >
              {workspace.fields.commodities.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>
        )}
        <div className="budget-start-inputs">
          <label>
            Expected yield (bu/ac)
            <input aria-label="Expected yield (bu/ac)" inputMode="decimal" value={startYield} onChange={(event) => setStartYield(event.target.value)} />
          </label>
          <label>
            Expected net price ($/bu)
            <input aria-label="Expected net price ($/bu)" inputMode="decimal" value={startPrice} onChange={(event) => setStartPrice(event.target.value)} />
          </label>
        </div>
        <div className="budget-start-actions">
          <button className="primary-action" type="button" disabled={!commodity || !validInputs || !durabilityAvailable} onClick={createBlank}>Start with my numbers</button>
          {kind && <button className="secondary-action" type="button" disabled={!durabilityAvailable} onClick={() => createPreset(presetBudget(workspace.fields.farm.id, commodity!, 2027, `2027 ${commodity!.name} — U of I central high-productivity`, ILLINOIS_2027[kind], "U of I 2027"))}>Start from U of I's 2027 estimate</button>}
          {kind && <button className="secondary-action" type="button" disabled={!durabilityAvailable} onClick={() => createPreset(presetBudget(workspace.fields.farm.id, commodity!, 2027, `2027 ${commodity!.name} — Purdue average-soil`, PURDUE_2027[kind], "Purdue 2027"))}>Start from Purdue's 2027 estimate</button>}
        </div>
        {kind && <p className="university-note">{ILLINOIS_2027_SOURCE_NOTE} <a href={ILLINOIS_2027_SOURCE_URL} target="_blank" rel="noreferrer">Read U of I source</a><br />{PURDUE_2027_SOURCE_NOTE} <a href={PURDUE_2027_SOURCE_URL} target="_blank" rel="noreferrer">Read Purdue source</a></p>}
        {!durabilityAvailable && <p className="durability-update-message">{SAVE_DURABILITY_UPDATE_MESSAGE}</p>}
      </section>
    );
  }
  const costs = workspace.cost_lines.filter(
    (line) => line.budget_id === budget.id,
  ).map((line) => line.university_default_amount == null && browserBadges[line.id] !== undefined ? { ...line, university_default_amount: browserBadges[line.id] } : line);
  const bundled = hasBundledNonLandCosts(costs);
  const hasPurdueStartingLines = costs.some((line) => line.name.includes("[Purdue 2027]"));
  const hasIllinoisStartingLines = costs.some((line) => line.name.includes("[U of I 2027]"));
  const costsPerAcre = totalCostPerAcre(costs);
  const prices = sortedSteps(workspace, budget.id, "price");
  const yields = sortedSteps(workspace, budget.id, "yield");
  const selectedAcres = workspace.allocations
    .filter((item) => item.budget_id === budget.id)
    .reduce((sum, item) => sum + item.allocated_acres, 0);
  const plans = planGroup(workspace.budgets.filter(b => !isIncompleteBudget(b)), budget);
  const commodity = workspace.fields.commodities.find(
    (item) => item.id === budget.commodity_id,
  );
  const cropKind = farmdocCropKind(
    commodity?.crop_family ?? commodity?.name ?? "",
  );
  const overviewYears = [
    ...new Set(workspace.budgets.map((item) => item.crop_year)),
  ].sort((left, right) => right - left);
  const currentOverviewYear = overviewYear ?? overviewYears[0];
  const overviewBudgets = workspace.budgets.filter(
    (item) => item.crop_year === currentOverviewYear,
  );
  const wholeFarm = wholeFarmTotals(workspace, overviewBudgets.filter(b => !isIncompleteBudget(b)));
  const createUniversityBudget = (
    kind: FarmdocCropKind,
    forCommodity: Commodity,
    cropYear: number,
  ) => {
    const created = presetBudget(
      workspace.fields.farm.id,
      forCommodity,
      cropYear,
      `${cropYear} ${forCommodity.name} — U of I start`,
      FARMDOC_2026[kind],
      "U of I 2026",
    );
    createPreset(created);
  };
  const createPurdueBudget = (
    kind: FarmdocCropKind,
    forCommodity: Commodity,
  ) => {
    const created = presetBudget(
      workspace.fields.farm.id,
      forCommodity,
      2027,
      `2027 ${forCommodity.name} — Purdue average-soil`,
      PURDUE_2027[kind],
      "Purdue 2027",
    );
    createPreset(created);
  };
  const createIllinoisBudget = (
    kind: FarmdocCropKind,
    forCommodity: Commodity,
  ) => {
    const created = presetBudget(
      workspace.fields.farm.id,
      forCommodity,
      2027,
      `2027 ${forCommodity.name} — U of I central high-productivity`,
      ILLINOIS_2027[kind],
      "U of I 2027",
    );
    createPreset(created);
  };
  const resumePresetSetup = () => {
    if (!presetSetupIncomplete || !cropKind) return;
    const lines = universityLines(budget.id, pendingPresetLines(budget, cropKind), new Date().toISOString());
    void save(budget.id, async () => {
      const result = await finishPreset(budget.id, lines);
      for (const [key, entry] of pendingPresets.current) {
        if (entry.budget.id === budget.id) pendingPresets.current.delete(key);
      }
      return result;
    });
  };
  return (
    <section className="page profitability-page">
      <div className="page-heading profitability-heading">
        <div>
          <h1>Profitability</h1>
        </div>
        <div className="profitability-heading-actions">
          <SaveReceipt state={receipt} />
        </div>
      </div>
      <NeedsAttentionList module="profitability" queueKey={attentionQueueKey} onChanged={refresh} />
      <SectionTabs base="/profitability" tabs={PROFITABILITY_TABS} />
      {reportOpen && (
        <BankerReport
          workspace={workspace}
          budget={budget}
          onClose={() => setReportOpen(false)}
        />
      )}
      {landlordReportOpen && (
        <LandlordReport
          workspace={workspace}
          budget={budget}
          landlordName={landlordName}
          programs={programs}
          applicationRecordsAvailable={applicationRecordsAvailable}
          onClose={() => setLandlordReportOpen(false)}
        />
      )}
      {error && (
        <p className="profitability-error" role="alert">
          {error}
        </p>
      )}
      {presetSetupIncomplete && (
        <section className="profitability-card budget-controls">
          <p role="alert">This budget has missing costs. Finish setup before using its breakeven.</p>
          <label>Budget
            <select value={budget.id} onChange={event => setSelectedId(event.target.value)}>
              {workspace.budgets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          {canEditProfitability && <button className="primary-action" type="button" disabled={!durabilityAvailable || receipt === "saving"} onClick={resumePresetSetup}>Finish saving this preset</button>}
        </section>
      )}
      {!presetSetupIncomplete && tabPath === "budgets" && (
        <fieldset className="budget-edits" disabled={receipt === "saving"}>
          <BudgetControls
            workspace={workspace}
            budget={budget}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onSave={async (next) => {
              await save(next.id, () => profitabilityRepository.saveBudget(next));
            }}
            onCreate={(next) =>
              save(next.id, () => profitabilityRepository.createBudget(next), "new-budget").then((saved) =>
                saved && setSelectedId(next.id),
              )
            }
            onCopy={(sourceId, copy) =>
              save(copy.id, () =>
                profitabilityRepository.copyBudget(sourceId, copy),
              ).then((saved) => saved && setSelectedId(copy.id))
            }
            durabilityAvailable={durabilityAvailable}
            cropKind={cropKind}
            onCreateUniversity={(kind) =>
              commodity &&
              createUniversityBudget(kind, commodity, budget.crop_year)
            }
            onCreatePurdue={(kind) => commodity && createPurdueBudget(kind, commodity)}
            onCreateIllinois={(kind) => commodity && createIllinoisBudget(kind, commodity)}
            onPlanPrices={() => navigate(`/profitability?budget=${budget.id}#targets`)}
          />
          {farmAccess && <BudgetRecords key={budget.id} workspace={workspace} budget={budget} />}
          <InsuranceCalculator
            workspace={workspace}
            budget={budget}
            costs={costs}
            draftContext={insuranceDraftContext}
            onSave={(next) => save(budget.id, () => profitabilityRepository.saveBudgetInsurance(budget.id, next, budget.updated_at))}
          />
        </fieldset>
      )}
      {!presetSetupIncomplete && tabPath === "" && (
        <>
          {wholeFarm.budgetCount >= 2 && wholeFarm.overlap && (
            <p className="university-note">
              Two of this year's budgets allocate the same field, so whole-farm
              totals would count those acres twice. Keep each field in one plan
              to see farm totals.
            </p>
          )}
          {wholeFarm.blockedFields > 0 && <p className="university-note">{wholeFarm.blockedFields} field{wholeFarm.blockedFields === 1 ? '' : 's'} need attention before farm totals are complete.</p>}
          {wholeFarm.budgetCount >= 2 && !wholeFarm.overlap && (
            <section
              className="whole-farm-kpis"
              aria-label={`${currentOverviewYear} whole-farm results`}
            >
              <WholeFarmKpi
                label="Acres in budgets"
                value={`${decimal.format(wholeFarm.acres)} ac`}
              />
              <WholeFarmKpi
                label="Total expected income"
                value={money.format(wholeFarm.income)}
              />
              <WholeFarmKpi
                label="Total expected costs"
                value={money.format(wholeFarm.costs)}
              />
              <WholeFarmKpi
                label="Total expected profit"
                value={money.format(wholeFarm.profit)}
                alert={wholeFarm.profit < 0}
              />
            </section>
          )}
          <section
            className="overview-budgets"
            aria-labelledby="overview-budgets-title"
          >
            <div className="overview-budgets-heading">
              <div>
                <span className="eyebrow">Crop budgets</span>
                <h2 id="overview-budgets-title">Budgets by crop</h2>
              </div>
              <label>
                Crop year
                <select
                  value={currentOverviewYear ?? ""}
                  onChange={(event) => {
                    const year = Number(event.target.value);
                    setOverviewYear(year);
                    const inYear = workspace.budgets.filter(
                      (item) => item.crop_year === year,
                    );
                    if (
                      !inYear.some((item) => item.id === selectedId) &&
                      inYear[0]
                    )
                      setSelectedId(inYear[0].id);
                  }}
                >
                  {overviewYears.map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="overview-budget-grid">
              {overviewBudgets.map((item) => (
                <OverviewBudgetCard
                  key={item.id}
                  budget={item}
                  commodity={workspace.fields.commodities.find(
                    (entry) => entry.id === item.commodity_id,
                  )}
                  costs={workspace.cost_lines.filter(
                    (line) => line.budget_id === item.id,
                  )}
                  allocatedAcres={workspace.allocations
                    .filter((allocation) => allocation.budget_id === item.id)
                    .reduce(
                      (sum, allocation) => sum + allocation.allocated_acres,
                      0,
                    )}
                  selected={item.id === selectedId}
                  onSelect={() => setSelectedId(item.id)}
                  onView={() => {
                    setSelectedId(item.id);
                    navigate("/profitability/budgets?budget=" + item.id);
                  }}
                />
              ))}
            </div>
          </section>
        </>
      )}
      {!presetSetupIncomplete && tabPath === "plans" && (
        <>
          <PlanComparison
            workspace={workspace}
            plans={plans}
            selected={budget}
            onSelect={setSelectedId}
          />
          {plans.length > 1 && (
            <RoiAnalyzer
              workspace={workspace}
              plans={plans}
              cropKind={cropKind}
              commodityLabel={commodity?.name ?? "this crop"}
            />
          )}
        </>
      )}
      {!presetSetupIncomplete && tabPath === "rent" && (
        <RentDeals key={budget.id} workspace={workspace} budget={budget} />
      )}
      {!presetSetupIncomplete && tabPath === "reports" && (
        <ReportsLauncher
          workspace={workspace}
          budget={budget}
          landlordName={landlordName}
          onLandlordChange={setLandlordName}
          onOpenBanker={() => setReportOpen(true)}
          onOpenLandlord={() => setLandlordReportOpen(true)}
        />
      )}
      {!presetSetupIncomplete && tabPath === "" && (
        <CropTargets
          key={budget.id + budget.updated_at}
          workspace={workspace}
          budget={budget}
          lines={costs}
          acres={selectedAcres}
          prices={prices.map(step => step.value)}
          yields={yields.map(step => step.value)}
          guarantee={revenueProtectionMath(budget, costsPerAcre, selectedAcres || null)?.minimumRevenueGuaranteePerAcre ?? null}
          onSave={canEditProfitability && profitabilityRepository.saveMarketingBudget
            ? (goal, delivery, activeId) => save(budget.id, () =>
                profitabilityRepository.saveMarketingBudget!(budget, goal, delivery, activeId, budget.updated_at))
            : undefined}
        >
          <MatrixControls
            budget={budget}
            prices={prices}
            yields={yields}
            onSave={(priceSteps, yieldSteps) =>
              save(budget.id, () =>
                profitabilityRepository.replaceMatrixSteps(budget.id, [
                  ...priceSteps,
                  ...yieldSteps,
                ]),
              )
            }
            onError={setError}
            durabilityAvailable={durabilityAvailable}
          />
        </CropTargets>
      )}
      {!presetSetupIncomplete && tabPath === "budgets" && (
        <fieldset className="budget-edits" disabled={receipt === "saving"}>
          <section
            className="profitability-card costs-card"
            aria-labelledby="cost-title"
          >
            <div className="section-heading">
              <div>
                <h2 id="cost-title">Costs per acre</h2>
                <p>"Bushels to cover" is how many bushels per acre, at your expected price, pay for each cost.</p>
              </div>
            </div>
            <div className="table-scroll">
              <table className="phone-stack cost-table">
                <thead>
                  <tr>
                    <th>Cost</th>
                    <th>Category</th>
                    <th className="numeric">$/ac</th>
                    <th className="numeric">$/bu</th>
                    <th className="numeric">Total</th>
                    <th>
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                </thead>
                <CostLineGroups
                  costs={costs}
                  yieldPerAcre={budget.expected_yield_per_acre}
                  acres={selectedAcres}
                  collapsed={collapsedCategories}
                  onToggle={(category) =>
                    setCollapsedCategories((current) => {
                      const next = new Set(current);
                      if (next.has(category)) next.delete(category);
                      else next.add(category);
                      return next;
                    })
                  }
                  onSave={(next) =>
                    save(budget.id, () => profitabilityRepository.saveCostLine(next))
                  }
                  onRemove={(id) =>
                    save(budget.id, () => profitabilityRepository.deleteCostLine(id))
                  }
                />
              </table>
            </div>
            {bundled && <p className="university-note">The published non-land total already covers inputs and equipment. Keep it for a quick budget, or remove the published line above to enter your own costs. Keep rent separate.</p>}
            <div className="cost-add-row" onInput={() => setInvalidNewCost(false)}>
              <input
                aria-label="New cost name"
                value={newCost.name}
                placeholder="Add a cost"
                onChange={(event) =>
                  setNewCost({ ...newCost, name: event.target.value })
                }
              />
              <select
                aria-label="New cost category"
                value={newCost.category}
                onChange={(event) =>
                  setNewCost({
                    ...newCost,
                    category: event.target.value as CostCategory,
                  })
                }
              >
                {categories.map((category) => (
                  <option key={category.value} value={category.value}>
                    {category.label}
                  </option>
                ))}
              </select>
              <input
                aria-label="New cost dollars per acre"
                inputMode="decimal"
                value={newCost.amount}
                placeholder="$/ac"
                onChange={(event) =>
                  setNewCost({ ...newCost, amount: event.target.value })
                }
              />
              <button
                className="secondary-action"
                type="button"
                disabled={bundled && newCost.category !== "land"}
                onClick={() => {
                  const amount = budgetDecimal(newCost.amount, 14, 4);
                  if (!newCost.name.trim() || !Number.isFinite(amount)) {
                    setInvalidNewCost(true);
                    return;
                  }
                  const at = new Date().toISOString();
                  void save(budget.id, () =>
                    profitabilityRepository.saveCostLine({
                      id: crypto.randomUUID(),
                      budget_id: budget.id,
                      category: newCost.category,
                      name: newCost.name.trim(),
                      amount_per_acre: amount,
                      created_at: at,
                      updated_at: at,
                    }),
                  ).then((saved) =>
                    saved && setNewCost({ name: "", category: "seed", amount: "" }),
                  );
                }}
              >
                Add cost
              </button>
              {invalidNewCost && (
                <p role="alert" className="profitability-error">
                  Enter a cost name and dollars per acre with up to 4 decimal places.
                </p>
              )}
            </div>
            {!bundled && <><BudgetInputCostBuilder
              key={budget.id}
              budgetId={budget.id}
              onAdd={(line) => save(budget.id, () => profitabilityRepository.saveCostLine(line))}
            />
            <EquipmentCostImporter
              requestedMachine={new URLSearchParams(location.search).get("machine")}
              budget={budget}
              equipment={workspace.equipment ?? []}
              budgetAcres={selectedAcres}
              onSaved={refresh}
              onError={setError}
            /></>}
            <div className="total-bar">
              <span>Total cost / acre</span>
              <strong>{money.format(costsPerAcre)}</strong>
            </div>
            {selectedAcres > 0 && <div className="total-bar"><span>Total cost for {decimal.format(selectedAcres)} ac</span><strong>{money.format(costsPerAcre * selectedAcres)}</strong></div>}
            {costs.length === 0 && <p role="status">Add your seed, fertilizer, chemicals, field work and land costs to see a useful break-even.</p>}
            {costs.some((line) => line.university_default_amount != null) && (
              <p className="university-note">
                {hasPurdueStartingLines ? <>{PURDUE_2027_SOURCE_NOTE} <a href={PURDUE_2027_SOURCE_URL} target="_blank" rel="noreferrer">Read Purdue source</a></> : hasIllinoisStartingLines ? <>{ILLINOIS_2027_SOURCE_NOTE} <a href={ILLINOIS_2027_SOURCE_URL} target="_blank" rel="noreferrer">Read U of I source</a></> : FARMDOC_SOURCE_NOTE}
              </p>
            )}
            {!bundled && <CoachNudge
              budget={budget}
              costs={costs}
              cropKind={cropKind}
              onAdd={(lines) =>
                save(budget.id, async () => {
                  retainSeededBadges(lines);
                  for (const line of lines)
                    await profitabilityRepository.saveCostLine(line);
                })
              }
            />}
          </section>
          <FieldAllocation
            key={budget.id}
            workspace={workspace}
            budget={budget}
            costs={costs}
            saving={savingAllocation}
            onSave={saveAllocation}
            onRemove={(id) =>
              save(budget.id, () => profitabilityRepository.deleteAllocation(id))
            }
          />
        </fieldset>
      )}
    </section>
  );
}

export function EquipmentCostImporter({
  requestedMachine,
  budget,
  equipment,
  budgetAcres,
  onSaved,
  onError,
  repository = profitabilityRepository,
}: {
  budget: CropBudget;
  requestedMachine?: string | null;
  equipment: ProfitabilityEquipment[];
  budgetAcres: number;
  onSaved: () => Promise<void>;
  onError: (message: string) => void;
  repository?: Pick<ProfitabilityRepository, "previewEquipmentCostSnapshot" | "saveEquipmentCostSnapshot">;
}) {
  const defaultStart = `${budget.crop_year}-01-01`;
  const defaultEnd = `${budget.crop_year}-12-31`;
  const initialMachine = requestedMachine ? equipment.find((item) => item.id === requestedMachine) : undefined;
  const [open, setOpen] = useState(!!initialMachine);
  const [equipmentId, setEquipmentId] = useState(initialMachine?.id ?? equipment[0]?.id ?? "");
  useEffect(() => {
    if (initialMachine) document.getElementById("equipment-cost-import-title")?.scrollIntoView({ block: "center" });
  }, [initialMachine?.id]);
  const [periodStart, setPeriodStart] = useState(defaultStart);
  const [periodEnd, setPeriodEnd] = useState(defaultEnd);
  const [allocationAcres, setAllocationAcres] = useState(
    budgetAcres > 0 ? String(budgetAcres) : "",
  );
  const [lineId, setLineId] = useState(() => crypto.randomUUID());
  const [reviewed, setReviewed] = useState<{ preview: EquipmentCostSnapshotPreview; request: EquipmentCostSnapshotRequest } | null>(null);
  const [busy, setBusy] = useState<"review" | "save" | null>(null);
  const reviewRevision = useRef(0);

  useEffect(() => {
    setEquipmentId(initialMachine?.id ?? equipment[0]?.id ?? "");
    setPeriodStart(defaultStart);
    setPeriodEnd(defaultEnd);
    setAllocationAcres(budgetAcres > 0 ? String(budgetAcres) : "");
    setLineId(crypto.randomUUID());
    reviewRevision.current += 1;
    setReviewed(null);
    setBusy((current) => current === "review" ? null : current);
  }, [budget.id]);

  const request = (): EquipmentCostSnapshotRequest => ({
    budget_id: budget.id,
    equipment_id: equipmentId,
    period_start: periodStart,
    period_end: periodEnd,
    allocation_acres: Number(allocationAcres),
    line_id: lineId,
  });
  const clearPreview = () => {
    reviewRevision.current += 1;
    setReviewed(null);
    setBusy((current) => current === "review" ? null : current);
  };
  const review = async () => {
    const next = request();
    if (!next.equipment_id || !next.period_start || !next.period_end || next.period_start > next.period_end || !Number.isFinite(next.allocation_acres) || next.allocation_acres <= 0) {
      onError("Choose one machine, valid dates, and allocation acres greater than zero.");
      return;
    }
    const revision = reviewRevision.current + 1;
    reviewRevision.current = revision;
    setReviewed(null);
    setBusy("review");
    try {
      onError("");
      const preview = await repository.previewEquipmentCostSnapshot(next);
      if (reviewRevision.current === revision) setReviewed({ preview, request: structuredClone(next) });
    } catch (caught) {
      if (reviewRevision.current === revision) onError(farmerError(caught, "review equipment service costs"));
    } finally {
      if (reviewRevision.current === revision) setBusy((current) => current === "review" ? null : current);
    }
  };
  const confirm = async (action: "insert" | "replace") => {
    if (!reviewed) return;
    const { preview, request: reviewedRequest } = reviewed;
    const saveId = action === "replace" ? preview.existing?.id : preview.candidate.line_id;
    if (!saveId) return;
    const next: EquipmentCostSnapshotRequest = {
      ...structuredClone(reviewedRequest),
      line_id: saveId,
      expected: {
        total_source_amount: preview.candidate.total_source_amount,
        included_row_count: preview.candidate.included_row_count,
        excluded_null_cost_count: preview.candidate.excluded_null_cost_count,
      },
    };
    setBusy("save");
    setSaveReceipt(saveId, "saving");
    try {
      onError("");
      await repository.saveEquipmentCostSnapshot(next, action);
      setSaveReceipt(saveId, "saved");
      await onSaved();
      setReviewed(null);
      setLineId(crypto.randomUUID());
    } catch (caught) {
      setSaveReceipt(saveId, "needs attention");
      onError(farmerError(caught, "save equipment service costs"));
    } finally {
      setBusy(null);
    }
  };

  if (!open)
    return (
      <button className="secondary-action" type="button" onClick={() => setOpen(true)}>
        Import equipment service costs
      </button>
    );

  return (
    <section className="profitability-card" aria-labelledby="equipment-cost-import-title">
      <div className="section-heading">
        <div>
          <span className="eyebrow">Machine costs</span>
          <h3 id="equipment-cost-import-title">Bring service costs into {budget.name}</h3>
          <p>
            Adds up the repair and service costs logged for one machine between the dates you pick. The purchase price is not included. A total you save here stays the same even if the service log changes later.
          </p>
        </div>
        <button className="secondary-action" type="button" disabled={busy === "save"} onClick={() => { setOpen(false); clearPreview(); }}>
          Close
        </button>
      </div>
      {equipment.length === 0 ? (
        <p>Add a machine and service costs on Equipment before importing them here.</p>
      ) : (
        <div className="cost-add-row">
          <label>
            Machine
            <select value={equipmentId} disabled={busy === "save"} onChange={(event) => { setEquipmentId(event.target.value); clearPreview(); }}>
              {equipment.map((machine) => (
                <option key={machine.id} value={machine.id}>{machine.name}{machine.status === "active" ? "" : ` (${machine.status})`}</option>
              ))}
            </select>
          </label>
          <label>
            Period starts
            <input type="date" value={periodStart} disabled={busy === "save"} onChange={(event) => { setPeriodStart(event.target.value); clearPreview(); }} />
          </label>
          <label>
            Period ends
            <input type="date" value={periodEnd} disabled={busy === "save"} onChange={(event) => { setPeriodEnd(event.target.value); clearPreview(); }} />
          </label>
          <label>
            Acres to spread across
            <input inputMode="decimal" value={allocationAcres} disabled={busy === "save"} onChange={(event) => { setAllocationAcres(event.target.value); clearPreview(); }} />
          </label>
          <button className="primary-action" type="button" disabled={busy !== null} onClick={() => void review()}>
            {busy === "review" ? "Adding up…" : "Add up service costs"}
          </button>
        </div>
      )}
      {budgetAcres > 0 && Number(allocationAcres) > budgetAcres && (
        <p role="status" className="university-note">
          Heads up: {decimal.format(Number(allocationAcres))} acres is more than this budget&apos;s {decimal.format(budgetAcres)} allocated acres. You can continue if that is intentional.
        </p>
      )}
      {reviewed && (
        <div className="profitability-card" role="status">
          <h4>{reviewed.preview.existing ? "Saved total vs. current total" : "Check this total"}</h4>
          {reviewed.preview.existing?.equipment_snapshot && (
            <p>
              <strong>Saved total:</strong> {money.format(reviewed.preview.existing.equipment_snapshot.total_source_amount)} total across {decimal.format(reviewed.preview.existing.equipment_snapshot.allocation_acres)} acres = {money.format(reviewed.preview.existing.amount_per_acre)}/ac, saved {new Date(reviewed.preview.existing.equipment_snapshot.captured_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.
            </p>
          )}
          <p>
            <strong>Current total for these dates:</strong> {money.format(Number(reviewed.preview.candidate.total_source_amount))} from {reviewed.preview.candidate.included_row_count} costed service {reviewed.preview.candidate.included_row_count === 1 ? "entry" : "entries"}; {reviewed.preview.candidate.excluded_null_cost_count} {reviewed.preview.candidate.excluded_null_cost_count === 1 ? "entry has" : "entries have"} no cost and {reviewed.preview.candidate.excluded_null_cost_count === 1 ? "is" : "are"} excluded.
          </p>
          <p>
            Spread across {decimal.format(Number(reviewed.preview.candidate.allocation_acres))} acres: <strong>{money.format(Number(reviewed.preview.candidate.amount_per_acre))}/ac</strong>.
          </p>
          <div className="cost-add-row">
            {reviewed.preview.existing ? (
              <>
                <button className="primary-action" type="button" disabled={busy !== null} onClick={() => void confirm("replace")}>Use the current total</button>
                <button className="secondary-action" type="button" disabled={busy !== null} onClick={clearPreview}>Keep the saved total</button>
              </>
            ) : (
              <button className="primary-action" type="button" disabled={busy !== null} onClick={() => void confirm("insert")}>Add to budget</button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function WholeFarmKpi({
  label,
  value,
  alert = false,
}: {
  label: string;
  value: string;
  alert?: boolean;
}) {
  return (
    <div className={`whole-farm-kpi${alert ? " alert" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function ReportsLauncher({
  workspace,
  budget,
  landlordName,
  onLandlordChange,
  onOpenBanker,
  onOpenLandlord,
}: {
  workspace: ProfitabilityWorkspace;
  budget: CropBudget;
  landlordName: string;
  onLandlordChange: (name: string) => void;
  onOpenBanker: () => void;
  onOpenLandlord: () => void;
}) {
  const namesByKey = new Map<string, string>();
  for (const arrangement of workspace.fields.arrangements) {
    const name = arrangement.landlord_name?.trim() ?? "";
    const key = name.toLowerCase();
    if (
      name &&
      settlementArrangementForCropYear(
        workspace.fields.arrangements,
        arrangement.field_id,
        budget.crop_year,
      ).status === "resolved" &&
      !namesByKey.has(key)
    )
      namesByKey.set(key, name);
  }
  const landlords = [...namesByKey.values()].sort((left, right) =>
    left.localeCompare(right),
  );
  useEffect(() => {
    if (
      landlordName !== "all" &&
      !namesByKey.has(landlordName.trim().toLowerCase())
    )
      onLandlordChange("all");
  }, [landlordName, landlords, onLandlordChange]);
  return (
    <section className="profitability-card reports-card">
      <div className="section-heading">
        <div>
          <span className="eyebrow">Reports</span>
          <h2>Share your numbers</h2>
          <p>Print-ready pages built from the budget picked on Overview.</p>
        </div>
      </div>
      <div className="report-launcher">
        <div className="report-launcher-row">
          <button
            className="primary-action"
            type="button"
            onClick={onOpenBanker}
          >
            Open banker report — {budget.name}
          </button>
          <p>
            Projected cost, break-even, and per-field numbers formatted for a
            lender meeting.
          </p>
        </div>
        <div className="report-launcher-row">
          <label>
            Landlord
            <select
              value={landlordName}
              onChange={(event) => onLandlordChange(event.target.value)}
              disabled={!landlords.length}
            >
              <option value="all">All landlords</option>
              {landlords.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button
            className="primary-action"
            type="button"
            onClick={onOpenLandlord}
            disabled={!landlords.length}
          >
            Open landlord report
          </button>
          <p>
            {landlords.length
              ? "Planting, yield, applied inputs, and the crop-share settlement for each landlord field."
              : `Add a landlord name to a ${budget.crop_year} field arrangement to print a settlement report.`}
          </p>
        </div>
      </div>
    </section>
  );
}

function OverviewBudgetCard({
  budget,
  commodity,
  costs,
  allocatedAcres,
  selected,
  onSelect,
  onView,
}: {
  budget: CropBudget;
  commodity?: Commodity;
  costs: BudgetCostLine[];
  allocatedAcres: number;
  selected: boolean;
  onSelect: () => void;
  onView: () => void;
}) {
  const costPerAcre = isIncompleteBudget(budget) ? 0 : totalCostPerAcre(costs);
  const analysis = budgetAnalysis(budget, costPerAcre);
  const nonLandBreakeven =
    costPerAcre - nonLandCostPerAcre(costs) > 0 &&
    budget.expected_yield_per_acre > 0
      ? nonLandCostPerAcre(costs) / budget.expected_yield_per_acre
      : null;
  const topCategories = categories
    .map((category, order) => ({
      ...category,
      order,
      amount: costs
        .filter((line) => line.category === category.value)
        .reduce((sum, line) => sum + line.amount_per_acre, 0),
    }))
    .filter((category) => category.amount > 0)
    .sort(
      (left, right) => right.amount - left.amount || left.order - right.order,
    )
    .slice(0, 3);
  const largestCategory = topCategories[0]?.amount ?? 1;
  const selectFromKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect();
    }
  };
  return (
    <article className={`overview-budget-card${selected ? " selected" : ""}`}>
      <div
        className="overview-budget-main"
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        aria-label={`Show the ${budget.name} matrix`}
        onClick={onSelect}
        onKeyDown={selectFromKeyboard}
      >
        <header>
          <span>{commodity?.name ?? "Crop"}</span>
          <h3>{budget.name}</h3>
          {budget.marketing_active && <strong>Marketing budget</strong>}
        </header>
        <div
          className={`overview-profit${analysis.expectedProfitPerAcre < 0 ? " negative" : ""}`}
        >
          <span>Profit / ac</span>
          <strong>{costPerAcre > 0 ? money.format(analysis.expectedProfitPerAcre) : "Add costs"}</strong>
        </div>
        <dl className="overview-budget-metrics">
          <div>
            <dt>Cost / ac</dt>
            <dd>{money.format(costPerAcre)}</dd>
          </div>
          <div>
            <dt>Net break-even price</dt>
            <dd>
              {costPerAcre > 0 ? money.format(targetBid(costPerAcre, budget.expected_yield_per_acre, 0, 0)) + "/bu" : "—"}
              {costs.length > 0 && nonLandBreakeven !== null && (
                <em>{money.format(nonLandBreakeven)}/bu before land</em>
              )}
            </dd>
          </div>
          <div>
            <dt>Break-even yield</dt>
            <dd>{costs.length ? decimal.format(analysis.breakevenYieldPerAcre) + " bu/ac" : "—"}</dd>
          </div>
        </dl>
        <div className="overview-cost-bars" aria-label="Top cost categories">
          <span className="overview-cost-bars-title">Top costs</span>
          {topCategories.length > 0 ? (
            topCategories.map((category) => (
              <div key={category.value} className="overview-cost-bar">
                <span>{category.label}</span>
                <div aria-hidden="true">
                  <i
                    style={{
                      width: `${(category.amount / largestCategory) * 100}%`,
                    }}
                  />
                </div>
                <strong>{money.format(category.amount)}/ac</strong>
              </div>
            ))
          ) : (
            <p>No costs added yet.</p>
          )}
        </div>
      </div>
      <footer>
        <span>
          {decimal.format(allocatedAcres)} ac in this budget ·{" "}
          {decimal.format(budget.expected_yield_per_acre)} bu/ac ·{" "}
          {money.format(budget.expected_price_per_bushel)}/bu net
        </span>
        <button className="overview-view-budget" type="button" onClick={onView}>
          View budget →
        </button>
      </footer>
    </article>
  );
}

function CostLineGroups({
  costs,
  yieldPerAcre,
  acres,
  collapsed,
  onToggle,
  onSave,
  onRemove,
}: {
  costs: BudgetCostLine[];
  yieldPerAcre: number;
  acres: number;
  collapsed: Set<CostCategory>;
  onToggle: (category: CostCategory) => void;
  onSave: (line: BudgetCostLine) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <>
      {categories.map((category) => {
        const lines = costs.filter((line) => line.category === category.value);
        if (lines.length === 0) return null;
        const isCollapsed = collapsed.has(category.value);
        const subtotal = totalCostPerAcre(lines);
        return (
          <tbody key={category.value} className="cost-category-group">
            <tr className="cost-category-subtotal">
              <th scope="rowgroup" colSpan={2}>
                <span>{category.label}</span>
                <small>
                  {whole.format(lines.length)}{" "}
                  {lines.length === 1 ? "item" : "items"}
                </small>
              </th>
              <td className="numeric" data-label="Subtotal $ per acre">
                {money.format(subtotal)}
              </td>
              <td className="numeric" data-label="Subtotal $ per bushel">
                {money.format(subtotal / yieldPerAcre)}
              </td>
              <td className="numeric" data-label="Subtotal total">
                {acres > 0 ? money.format(subtotal * acres) : "—"}
              </td>
              <td>
                <button
                  className="cost-category-toggle"
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => onToggle(category.value)}
                >
                  <span className="sr-only">
                    {isCollapsed
                      ? `Show ${category.label} costs`
                      : `Hide ${category.label} costs`}
                  </span>
                  <span aria-hidden="true">{isCollapsed ? "⌄" : "⌃"}</span>
                </button>
              </td>
            </tr>
            {!isCollapsed &&
              lines.map((line) => (
                <CostLine
                  key={line.id}
                  line={line}
                  yieldPerAcre={yieldPerAcre}
                  acres={acres}
                  defaultAmount={line.university_default_amount ?? undefined}
                  bundled={hasBundledNonLandCosts(costs)}
                  onSave={onSave}
                  onRemove={() => onRemove(line.id)}
                />
              ))}
          </tbody>
        );
      })}
    </>
  );
}

function BudgetControls({
  workspace,
  budget,
  selectedId,
  onSelect,
  onSave,
  onCreate,
  onCopy,
  cropKind,
  onCreateUniversity,
  onCreateIllinois,
  onCreatePurdue,
  onPlanPrices,
  durabilityAvailable,
}: {
  workspace: ProfitabilityWorkspace;
  budget: CropBudget;
  selectedId: string;
  onSelect: (value: string) => void;
  onSave: (budget: CropBudget) => void;
  onCreate: (budget: CropBudget) => void;
  onCopy: (sourceId: string, copy: CropBudget) => void;
  cropKind: FarmdocCropKind | null;
  onCreateUniversity: (kind: FarmdocCropKind) => void;
  onCreateIllinois: (kind: FarmdocCropKind) => void;
  onCreatePurdue: (kind: FarmdocCropKind) => void;
  onPlanPrices: () => void;
  durabilityAvailable: boolean;
}) {
  const [copyFrom, setCopyFrom] = useState("");
  const [copyPreviousFrom, setCopyPreviousFrom] = useState("");
  const commodity = workspace.fields.commodities.find(
    (item) => item.id === budget.commodity_id,
  );
  const update = <K extends keyof CropBudget>(key: K, value: CropBudget[K]) => {
    if (value !== budget[key]) onSave({ ...budget, [key]: value });
  };
  return (
    <section className="budget-controls profitability-card">
      <label>
        Budget
        <select
          value={selectedId}
          onChange={(event) => onSelect(event.target.value)}
        >
          {workspace.budgets.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Budget name
        <input
          key={`${budget.id}-name`}
          defaultValue={budget.name}
          onBlur={(event) =>
            event.target.value.trim() &&
            update("name", event.target.value.trim())
          }
        />
      </label>
      <label>
        Crop year
        <input
          key={`${budget.id}-year`}
          defaultValue={budget.crop_year}
          inputMode="numeric"
          onBlur={(event) => {
            const value = Number(event.target.value);
            if (Number.isInteger(value)) update("crop_year", value);
          }}
        />
      </label>
      <label>
        Commodity
        <select
          value={budget.commodity_id}
          onChange={(event) => update("commodity_id", event.target.value)}
        >
          {workspace.fields.commodities.map((commodity) => (
            <option key={commodity.id} value={commodity.id}>
              {commodity.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Expected yield (bu/ac)
        <input
          key={`${budget.id}-yield`}
          defaultValue={budget.expected_yield_per_acre}
          inputMode="decimal"
          onBlur={(event) => {
            const value = Number(event.target.value);
            if (value > 0) update("expected_yield_per_acre", value);
          }}
        />
      </label>
      <label>
        Expected net price ($/bu)
        <input
          key={`${budget.id}-price`}
          defaultValue={budget.expected_price_per_bushel}
          inputMode="decimal"
          onBlur={(event) => {
            const value = Number(event.target.value);
            if (value > 0) update("expected_price_per_bushel", value);
          }}
        />
      </label>
      <button
        className="secondary-action"
        type="button"
        disabled={!durabilityAvailable}
        onClick={() => {
          const at = new Date().toISOString();
          onCreate({
            ...budget,
            id: crypto.randomUUID(),
            name: `New ${budget.name}`,
            copied_from_budget_id: null,
            created_at: at,
            updated_at: at,
          });
        }}
      >
        New blank budget
      </button>
      {cropKind && budget.crop_year === 2026 && (
        <button
          className="secondary-action"
          type="button"
          disabled={!durabilityAvailable}
          onClick={() => onCreateUniversity(cropKind)}
        >
          Start from 2026 U of I costs
        </button>
      )}
      {cropKind && budget.crop_year <= 2027 && (
        <button className="secondary-action" type="button" disabled={!durabilityAvailable} onClick={() => onCreateIllinois(cropKind)}>
          Start from U of I 2027
        </button>
      )}
      {cropKind && budget.crop_year <= 2027 && (
        <button className="secondary-action" type="button" disabled={!durabilityAvailable} onClick={() => onCreatePurdue(cropKind)}>
          Start from Purdue 2027
        </button>
      )}
      <label>
        Copy from another budget
        <select
          value={copyFrom}
          onChange={(event) => setCopyFrom(event.target.value)}
        >
          <option value="">Choose a budget</option>
          {workspace.budgets
            .filter((item) => !isIncompleteBudget(item) && item.id !== budget.id)
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
        </select>
      </label>
      <button
        className="secondary-action"
        type="button"
        disabled={!copyFrom || !durabilityAvailable}
        onClick={() => {
          const source = workspace.budgets.find((item) => item.id === copyFrom);
          if (!source) return;
          const at = new Date().toISOString();
          onCopy(source.id, {
            ...source,
            id: crypto.randomUUID(),
            name: `${source.name} copy`,
            copied_from_budget_id: source.id,
            created_at: at,
            updated_at: at,
          });
        }}
      >
        Copy budget
      </button>
      <label>
        Last year's budget for this crop
        <select
          aria-label="Last year's budget for this crop"
          value={copyPreviousFrom}
          onChange={(event) => setCopyPreviousFrom(event.target.value)}
        >
          <option value="">Choose a prior-year budget</option>
          {workspace.budgets
            .filter((item) => !isIncompleteBudget(item) && item.id !== budget.id
              && item.crop_year < budget.crop_year
              && item.commodity_id === budget.commodity_id
              && item.operating_entity_id === budget.operating_entity_id
              && item.enterprise_label === budget.enterprise_label)
            .sort((left, right) => right.crop_year - left.crop_year)
            .map((item) => <option key={item.id} value={item.id}>{item.crop_year} · {item.name}</option>)}
        </select>
      </label>
      <button
        className="secondary-action"
        type="button"
        disabled={!copyPreviousFrom || !durabilityAvailable}
        onClick={() => {
          const source = workspace.budgets.find((item) => item.id === copyPreviousFrom && item.commodity_id === budget.commodity_id && item.crop_year < budget.crop_year && item.operating_entity_id === budget.operating_entity_id && item.enterprise_label === budget.enterprise_label);
          if (!source) return;
          const at = new Date().toISOString();
          onCopy(source.id, {
            ...source,
            id: crypto.randomUUID(),
            crop_year: budget.crop_year,
            name: `${budget.crop_year} ${commodity?.name ?? "crop"} from ${source.crop_year}`,
            copied_from_budget_id: source.id,
            created_at: at,
            updated_at: at,
          });
        }}
      >
        Copy last year to this crop year
      </button>
      <button className="secondary-action" type="button" onClick={onPlanPrices}>Plan prices</button>
      {!durabilityAvailable && <p className="durability-update-message">{SAVE_DURABILITY_UPDATE_MESSAGE}</p>}
    </section>
  );
}

function InsuranceCalculator({
  workspace,
  budget,
  costs,
  draftContext,
  onSave,
}: {
  workspace: ProfitabilityWorkspace;
  budget: CropBudget;
  costs: BudgetCostLine[];
  draftContext: { projectRef: string; userId: string; farmId: string } | null;
  onSave: (patch: Pick<CropBudget, "rp_coverage_pct" | "rp_aph_yield" | "rp_projected_price" | "rp_premium_per_acre">) => Promise<boolean>;
}) {
  const commodity = workspace.fields.commodities.find(
    (item) => item.id === budget.commodity_id,
  );
  const pricePlaceholder =
    commodity?.id === "corn_yellow"
      ? "2026 RMA projected price $4.62/bu"
      : commodity?.id === "soybeans"
        ? "2026 RMA projected price $11.09/bu"
        : "Enter your projected price";
  const allocatedAcres = workspace.allocations
    .filter((allocation) => allocation.budget_id === budget.id)
    .reduce((total, allocation) => total + allocation.allocated_acres, 0);
  const insurance = revenueProtectionMath(
    budget,
    totalCostPerAcre(costs),
    allocatedAcres || null,
  );
  const insuranceFields = () => ({
    rp_coverage_pct: budget.rp_coverage_pct,
    rp_aph_yield: budget.rp_aph_yield,
    rp_projected_price: budget.rp_projected_price,
    rp_premium_per_acre: budget.rp_premium_per_acre,
  });
  const [draft, setDraft] = useState(insuranceFields);
  const draftRef = useRef(draft);
  const pendingKey = insurancePendingDraftKey(budget.id);
  const saveTimer = useRef<number | null>(null);
  const saveChain = useRef(Promise.resolve());
  const revision = useRef(0);
  const dirty = useRef(false);
  const pending = useRef<{ budgetId: string; revision: number; patch: typeof draft } | null>(null);
  const flush = () => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const payload = pending.current;
    if (!payload || payload.budgetId !== budget.id) return;
    saveChain.current = saveChain.current.catch(() => undefined).then(async () => {
      const saved = await onSave(payload.patch);
      const isCurrentRevision = pending.current?.budgetId === payload.budgetId && pending.current.revision === payload.revision;
      settleInsurancePendingDraft(window.localStorage, payload.budgetId, saved, isCurrentRevision);
      if (saved && isCurrentRevision) {
        dirty.current = false;
      }
    });
  };
  useEffect(() => {
    const next = insuranceFields();
    if (!dirty.current || pending.current?.budgetId !== budget.id) { dirty.current = false; draftRef.current = next; setDraft(next); }
  }, [
    budget.id,
    budget.rp_coverage_pct,
    budget.rp_aph_yield,
    budget.rp_projected_price,
    budget.rp_premium_per_acre,
  ]);
  useEffect(() => () => { if (saveTimer.current !== null) flush(); }, [budget.id]);
  useEffect(() => {
    try {
      const patch = restoreInsurancePendingDraft(window.localStorage, draftContext, budget.id);
      if (!patch) return;
      revision.current += 1; dirty.current = true; draftRef.current = patch; pending.current = { budgetId: budget.id, revision: revision.current, patch }; setDraft(patch); flush();
    } catch { try { window.localStorage.removeItem(pendingKey); } catch { /* unavailable storage leaves no usable draft */ } }
  }, [budget.id, draftContext?.projectRef, draftContext?.userId, draftContext?.farmId]);
  const update = (patch: Partial<typeof draft>) => {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    dirty.current = true;
    revision.current += 1;
    pending.current = { budgetId: budget.id, revision: revision.current, patch: next };
    setDraft(next);
    try { if (draftContext) writeInsurancePendingDraft(window.localStorage, draftContext, budget.id, next); } catch { /* save call still reports the real outcome */ }
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      flush();
    }, 350);
  };
  const nullableNumber = (value: string) => {
    if (value.trim() === "") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  return (
    <section
      className="profitability-card insurance-card"
      aria-labelledby="insurance-title"
    >
      <div className="section-heading">
        <div>
          <span className="eyebrow">Crop insurance</span>
          <h2 id="insurance-title">Revenue Protection minimum</h2>
          <p>
            Math on the numbers you enter. Not a coverage recommendation or a
            payment estimate.
          </p>
        </div>
      </div>
      <div className="insurance-inputs">
        <label>
          Coverage %
          <select
            value={draft.rp_coverage_pct ?? ""}
            onChange={(event) =>
              update({ rp_coverage_pct: nullableNumber(event.target.value) })
            }
          >
            <option value="">Choose coverage</option>
            {[50, 55, 60, 65, 70, 75, 80, 85].map((coverage) => (
              <option key={coverage} value={coverage}>
                {coverage}%
              </option>
            ))}
          </select>
        </label>
        <label>
          APH yield (bu/ac)
          <input
            value={draft.rp_aph_yield ?? ""}
            inputMode="decimal"
            placeholder="Enter your APH"
            onChange={(event) =>
              update({ rp_aph_yield: nullableNumber(event.target.value) })
            }
          />
        </label>
        <label>
          Projected price ($/bu)
          <input
            value={draft.rp_projected_price ?? ""}
            inputMode="decimal"
            placeholder={pricePlaceholder}
            onChange={(event) =>
              update({ rp_projected_price: nullableNumber(event.target.value) })
            }
          />
          <small>
            {pricePlaceholder.startsWith("2026")
              ? "Example only. It is not used until you enter a price."
              : "Enter the price you want this calculation to use."}
          </small>
        </label>
        <label>
          Premium ($/ac) <small>optional</small>
          <input
            value={draft.rp_premium_per_acre ?? ""}
            inputMode="decimal"
            min="0"
            placeholder="Optional"
            onChange={(event) =>
              update({
                rp_premium_per_acre: nullableNumber(event.target.value),
              })
            }
          />
        </label>
      </div>
      {draft.rp_coverage_pct !== null && draft.rp_coverage_pct > 85 && (
        <p className="insurance-area-warning" role="alert">
          Farm Rx works with 50–85% individual coverage only. Coverage above
          85% (SCO/ECO) is not supported.
        </p>
      )}
      {draft.rp_premium_per_acre !== null && (
        <p className="insurance-fact">
          Premium you entered: {money.format(draft.rp_premium_per_acre)}/ac. For
          your reference; the budget uses your Crop insurance cost line.
        </p>
      )}
      {insurance ? (
        <div className="insurance-results" aria-live="polite">
          <div>
            <span>Bushel equivalent of coverage per acre (APH × coverage, not bushels you are guaranteed to harvest)</span>
            <strong>
              {decimal.format(insurance.bushelGuaranteePerAcre)} bu
            </strong>
          </div>
          <div>
            <span>Minimum revenue guarantee per acre (at projected price)</span>
            <strong>
              {money.format(insurance.minimumRevenueGuaranteePerAcre)}
            </strong>
            <small>
              Your numbers:{" "}
              {decimal.format(insurance.bushelGuaranteePerAcre)} bu/ac ×{" "}
              {money.format(budget.rp_projected_price!)}.
            </small>
          </div>
          <div>
            <span>
              Estimated minimum for budget acres (not your policy's total)
              {insurance.incomeGuarantee === null
                ? ""
                : ` · ${decimal.format(allocatedAcres)} ac`}
            </span>
            <strong>
              {insurance.incomeGuarantee === null
                ? "Add fields to this budget"
                : money.format(insurance.incomeGuarantee)}
            </strong>
          </div>
          <div>
            <span>Costs above the minimum, per acre</span>
            <strong>{money.format(insurance.dollarsAtRiskPerAcre)}</strong>
            <small>
              The minimum revenue guarantee is{" "}
              {insurance.costsFullyCovered ? "at or above" : "below"} this
              budget’s cost per acre.
            </small>
          </div>
          <div>
            <span>Insurance floor estimate (bushels)</span>
            <strong>
              {insurance.insuranceBackedMarketingEstimateBushels === null
                ? "—"
                : `${whole.format(insurance.insuranceBackedMarketingEstimateBushels)} bu`}
            </strong>
            <small>
              {insurance.insuranceBackedMarketingEstimateBushels === null
                ? "Add fields to this budget first."
                : `From your entered coverage: ${decimal.format(insurance.bushelGuaranteePerAcre)} bu/ac × ${decimal.format(allocatedAcres)} ac.`}
            </small>
          </div>
        </div>
      ) : (
        <p className="insurance-empty">
          Enter coverage, APH yield, and projected price to see an estimate
          from those numbers. It is not your policy's guarantee.
        </p>
      )}
    </section>
  );
}

function MatrixControls({
  budget,
  prices,
  yields,
  onSave,
  onError,
  durabilityAvailable,
}: {
  budget: CropBudget;
  prices: ProfitabilityMatrixStep[];
  yields: ProfitabilityMatrixStep[];
  onSave: (
    priceSteps: ProfitabilityMatrixStep[],
    yieldSteps: ProfitabilityMatrixStep[],
  ) => void;
  onError: (message: string) => void;
  durabilityAvailable: boolean;
}) {
  const [values, setValues] = useState(() => ({
    pMin: prices[0]?.value ?? 3,
    pMax: prices.at(-1)?.value ?? 6,
    pStep: prices.length > 1 ? prices[1].value - prices[0].value : 0.25,
    yMin: yields[0]?.value ?? 150,
    yMax: yields.at(-1)?.value ?? 250,
    yStep: yields.length > 1 ? yields[1].value - yields[0].value : 10,
  }));
  useEffect(
    () =>
      setValues({
        pMin: prices[0]?.value ?? 3,
        pMax: prices.at(-1)?.value ?? 6,
        pStep: prices.length > 1 ? prices[1].value - prices[0].value : 0.25,
        yMin: yields[0]?.value ?? 150,
        yMax: yields.at(-1)?.value ?? 250,
        yStep: yields.length > 1 ? yields[1].value - yields[0].value : 10,
      }),
    [budget.id],
  );
  return (
    <div className="matrix-controls">
      <span>Net price range ($/bu)</span>
      <input
        aria-label="Lowest price"
        value={values.pMin}
        inputMode="decimal"
        onChange={(event) =>
          setValues({ ...values, pMin: Number(event.target.value) })
        }
      />
      <input
        aria-label="Highest price"
        value={values.pMax}
        inputMode="decimal"
        onChange={(event) =>
          setValues({ ...values, pMax: Number(event.target.value) })
        }
      />
      <input
        aria-label="Price step"
        value={values.pStep}
        inputMode="decimal"
        onChange={(event) =>
          setValues({ ...values, pStep: Number(event.target.value) })
        }
      />
      <span>Yield range (bu/ac)</span>
      <input
        aria-label="Lowest yield"
        value={values.yMin}
        inputMode="decimal"
        onChange={(event) =>
          setValues({ ...values, yMin: Number(event.target.value) })
        }
      />
      <input
        aria-label="Highest yield"
        value={values.yMax}
        inputMode="decimal"
        onChange={(event) =>
          setValues({ ...values, yMax: Number(event.target.value) })
        }
      />
      <input
        aria-label="Yield step"
        value={values.yStep}
        inputMode="decimal"
        onChange={(event) =>
          setValues({ ...values, yStep: Number(event.target.value) })
        }
      />
      <button
        className="secondary-action"
        type="button"
        disabled={!durabilityAvailable}
        onClick={() => {
          try {
            onError("");
            onSave(
              stepsFromRange(
                budget.id,
                "price",
                values.pMin,
                values.pMax,
                values.pStep,
              ),
              stepsFromRange(
                budget.id,
                "yield",
                values.yMin,
                values.yMax,
                values.yStep,
              ),
            );
          } catch (caught) {
            onError(
              caught instanceof Error
                ? caught.message
                : "Enter a sensible low, high, and step for the matrix.",
            );
          }
        }}
      >
        Update matrix
      </button>
      {!durabilityAvailable && <p className="durability-update-message">{SAVE_DURABILITY_UPDATE_MESSAGE}</p>}
    </div>
  );
}

export function BudgetInputCostBuilder({
  budgetId,
  onAdd,
}: {
  budgetId: string;
  onAdd: (line: BudgetCostLine) => Promise<boolean>;
}) {
  const [kind, setKind] = useState<"seed" | "fertilizer" | "chemical">("seed");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [bagSeeds, setBagSeeds] = useState("");
  const [population, setPopulation] = useState("");
  const [pounds, setPounds] = useState("");

  const calculation = () => {
    if (!price.trim() || (kind === "fertilizer" && !pounds.trim())) return null;
    try {
      if (kind === "seed") {
        const input = {
          pricePerBag: Number(price),
          seedsPerBag: Number(bagSeeds),
          plantingPopulationPerAcre: Number(population),
        };
        const cents = seedCostPerAcreCents(input);
        return {
          category: "seed" as const,
          cents,
          detail: `${decimal.format(input.plantingPopulationPerAcre)} seeds/ac ÷ ${decimal.format(input.seedsPerBag)} seeds/bag × ${money.format(input.pricePerBag)}/bag`,
        };
      }
      if (kind === "fertilizer") {
        const input = {
          pricePerTon: Number(price),
          poundsPerAcre: Number(pounds),
        };
        const cents = fertilizerCostPerAcreCents(input);
        return {
          category: "fertilizer" as const,
          cents,
          detail: `${decimal.format(input.poundsPerAcre)} lb/ac × ${money.format(input.pricePerTon)}/ton (2,000 lb/ton)`,
        };
      }
      const amount = Number(price);
      const cents = chemicalProgramCostPerAcreCents(amount);
      return {
        category: "chemical" as const,
        cents,
        detail: `${money.format(amount)}/ac chemical program`,
      };
    } catch {
      return null;
    }
  };

  const result = calculation();
  const clearInputs = () => {
    setName("");
    setPrice("");
    setBagSeeds("");
    setPopulation("");
    setPounds("");
  };

  return (
    <section className="budget-input-calculator" aria-label="Calculate common crop input costs">
      <h3>Calculate seed, fertilizer, or chemical cost</h3>
      <div className="cost-add-row">
        <label>
          Input type
          <select aria-label="Input type" value={kind} onChange={(event) => {
            setKind(event.target.value as typeof kind);
            setPrice("");
          }}>
            <option value="seed">Seed by bag</option>
            <option value="fertilizer">Fertilizer by ton</option>
            <option value="chemical">Whole chemical program per acre</option>
          </select>
        </label>
        <label>
          {kind === "seed" ? "Seed / variety" : kind === "fertilizer" ? "Fertilizer" : "Chemical program"}
          <input aria-label="Input line name" value={name} onChange={(event) => setName(event.target.value)} placeholder={kind === "seed" ? "Hybrid or variety" : kind === "fertilizer" ? "Product or blend" : "Program name"} />
        </label>
        {kind === "seed" ? (
          <>
            <label>Price per bag ($)<input aria-label="Price per bag ($)" inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} /></label>
            <label>Seeds per bag<input aria-label="Seeds per bag" inputMode="numeric" value={bagSeeds} onChange={(event) => setBagSeeds(event.target.value)} /></label>
            <label>Planting population (seeds/ac)<input aria-label="Planting population (seeds/ac)" inputMode="numeric" value={population} onChange={(event) => setPopulation(event.target.value)} /></label>
          </>
        ) : kind === "fertilizer" ? (
          <>
            <label>Price per ton ($)<input aria-label="Price per ton ($)" inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} /></label>
            <label>Applied pounds per acre<input aria-label="Applied pounds per acre" inputMode="decimal" value={pounds} onChange={(event) => setPounds(event.target.value)} /></label>
          </>
        ) : (
          <label>Whole program cost per acre ($)<input aria-label="Whole program cost per acre ($)" inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} /></label>
        )}
        <div role="status" className="budget-input-preview">
          {result ? `Calculated: ${money.format(dollarsFromCents(result.cents))}/ac · ${result.detail}` : "Enter the quantities and prices to calculate dollars per acre."}
        </div>
        <button
          className="secondary-action"
          type="button"
          disabled={!name.trim() || !result}
          onClick={() => {
            if (!result) return;
            const at = new Date().toISOString();
            const line: BudgetCostLine = {
              id: crypto.randomUUID(),
              budget_id: budgetId,
              category: result.category,
              name: `${name.trim()} — ${result.detail}`,
              amount_per_acre: dollarsFromCents(result.cents),
              created_at: at,
              updated_at: at,
            };
            void onAdd(line).then((saved) => saved && clearInputs());
          }}
        >
          Add calculated cost
        </button>
      </div>
      <p className="university-note">The saved row keeps this calculation in its name. Edit its $/ac amount in the budget list; to change the bag, rate, or price, remove that row and add the recalculated cost.</p>
    </section>
  );
}

function CostLine({
  line,
  bundled,
  yieldPerAcre,
  acres,
  defaultAmount,
  onSave,
  onRemove,
}: {
  line: BudgetCostLine;
  yieldPerAcre: number;
  acres: number;
  defaultAmount?: number;
  bundled: boolean;
  onSave: (line: BudgetCostLine) => void;
  onRemove: () => void;
}) {
  const [invalidAmount, setInvalidAmount] = useState(false);
  // Audit P2-14: a line sourced from Inventory/Equipment records loads and totals
  // normally but is not hand-editable — editing would sever its source link.
  if (line.source_kind !== undefined && line.source_kind !== "manual") {
    return (
      <tr>
        <td className="phone-full">
          {line.name}
          <span className="default-badge">
            From your {line.source_kind === "inventory" ? "Inventory" : "Equipment"} records
          </span>
          {line.source_kind === "equipment" && line.equipment_snapshot && (
            <small>
              Snapshot {line.equipment_snapshot.period_start} to {line.equipment_snapshot.period_end}: {money.format(line.equipment_snapshot.total_source_amount)} across {decimal.format(line.equipment_snapshot.allocation_acres)} acres. {line.equipment_snapshot.included_row_count} costed service {line.equipment_snapshot.included_row_count === 1 ? "entry" : "entries"}; {line.equipment_snapshot.excluded_null_cost_count} without cost excluded. Saved {new Date(line.equipment_snapshot.captured_at).toLocaleString()}.
            </small>
          )}
        </td>
        <td data-label="Category">
          {categories.find((category) => category.value === line.category)
            ?.label ?? line.category}
        </td>
        <td className="numeric" data-label="$ per acre">{money.format(line.amount_per_acre)}</td>
        <td className="numeric" data-label="$ per bushel">
          {yieldPerAcre > 0 ? money.format(line.amount_per_acre / yieldPerAcre) : "—"}
        </td>
        <td className="numeric" data-label="Total">
          {acres > 0 ? money.format(line.amount_per_acre * acres) : "—"}
        </td>
        <td>
          <button
            className="remove-cost"
            type="button"
            aria-label={`Remove ${line.name}`}
            onClick={onRemove}
          >
            Remove
          </button>
        </td>
      </tr>
    );
  }
  return (
    <tr>
      <td className="phone-full">
        <input
          aria-label={`${line.name} name`}
          readOnly={isNonLandBundle(line)}
          defaultValue={line.name}
          onBlur={(event) => {
            const name = event.target.value.trim();
            event.target.value = name || line.name;
            if (name && name !== line.name) onSave({ ...line, name });
          }}
        />
        {defaultAmount !== undefined &&
          defaultAmount === line.amount_per_acre && (
            <span className="default-badge">University starting estimate</span>
          )}
      </td>
      <td data-label="Category">
        <select
          aria-label={`${line.name} category`}
          disabled={bundled}
          defaultValue={line.category}
          onBlur={(event) => {
            const category = event.target.value as CostCategory;
            if (category !== line.category) onSave({ ...line, category });
          }}
        >
          {categories.map((category) => (
            <option key={category.value} value={category.value}>
              {category.label}
            </option>
          ))}
        </select>
      </td>
      <td className="numeric" data-label="$ per acre">
        <input
          aria-label={`${line.name} dollars per acre`}
          key={line.amount_per_acre}
          onInput={() => setInvalidAmount(false)}
          defaultValue={line.amount_per_acre}
          inputMode="decimal"
          onBlur={(event) => {
            const value = budgetDecimal(event.target.value, 14, 4);
            setInvalidAmount(!Number.isFinite(value));
            if (!Number.isFinite(value)) event.target.value = String(line.amount_per_acre);
            else if (value !== line.amount_per_acre) onSave({ ...line, amount_per_acre: value });
          }}
        />
        {invalidAmount && <span role="alert">Cost unchanged. Use up to 4 decimal places, or enter 0 for no cost.</span>}
      </td>
      <td className="numeric" data-label="$ per bushel">
        {yieldPerAcre > 0 ? money.format(line.amount_per_acre / yieldPerAcre) : "—"}
      </td>
      <td className="numeric" data-label="Total">
        {acres > 0 ? money.format(line.amount_per_acre * acres) : "—"}
      </td>
      <td>
        <button
          className="remove-cost"
          type="button"
          aria-label={`Remove ${line.name}`}
          onClick={onRemove}
        >
          Remove
        </button>
      </td>
    </tr>
  );
}

function FieldAllocation({
  workspace,
  budget,
  costs,
  saving,
  onSave,
  onRemove,
}: {
  workspace: ProfitabilityWorkspace;
  budget: CropBudget;
  costs: BudgetCostLine[];
  saving: boolean;
  onSave: (allocation: BudgetFieldAllocation) => void;
  onRemove: (id: string) => void;
}) {
  const assignments = workspace.fields.crop_assignments.filter(
    (item) =>
      item.crop_year === budget.crop_year &&
      item.commodity_id === budget.commodity_id,
  );
  const allocations = workspace.allocations.filter(
    (item) => item.budget_id === budget.id,
  );
  const allocatedAcres = allocations.reduce(
    (sum, item) => sum + item.allocated_acres,
    0,
  );
  const plantedAcres = assignments.reduce(
    (sum, item) => sum + item.planted_acres,
    0,
  );
  const financials = allocationFinancials(workspace, budget, costs);
  let allocatedTotalCost: number | null = 0;
  for (const allocation of allocations) {
    const figures = financials.get(allocation.id);
    if (!figures || figures.blockedReason !== null) {
      allocatedTotalCost = null;
      break;
    }
    allocatedTotalCost += figures.costTotal;
  }
  const [inputError, setInputError] = useState<{ id: string; message: string } | null>(null);
  const unmatched = allocations.filter((item) => !financials.has(item.id));
  return (
    <section
      className="profitability-card allocation-card"
      aria-labelledby="field-cost-title"
    >
      <div className="section-heading">
        <div>
          <h2 id="field-cost-title">Cost per acre by field</h2>
          <p>Each field's own land cost replaces the budget's land line: cash or flex rent, the landlord's crop-share value, or $0 for owned ground.</p>
        </div>
      </div>
      {plantedAcres > allocatedAcres + 0.01 && (
        <p className="allocation-nudge">
          {decimal.format(plantedAcres - allocatedAcres)} planted ac are not
          allocated yet. Pick a field below when you are ready.
        </p>
      )}
      <div className="allocation-list">
        {unmatched.map((item) => {
          const crop = workspace.fields.crop_assignments.find((row) => row.id === item.crop_assignment_id);
          const field = workspace.fields.fields.find((row) => row.id === crop?.field_id);
          const label = `${field?.name ?? "Unavailable field"} · ${item.allocated_acres} ac`;
          return (
            <div key={item.id} className="allocated-field">
              <strong>{label}</strong>
              <p className="report-note settlement-block">Check Fields. This crop or year no longer matches the budget.</p>
              <button className="remove-cost" type="button" disabled={saving}
                onClick={async () => {
                  if (await confirmDialog({
                    title: "Remove this allocation?",
                    body: `Remove ${label} from ${budget.name}? The field and its crop records will stay in Fields.`,
                    confirmLabel: "Remove allocation",
                    destructive: true,
                  })) onRemove(item.id);
                }}>
                Remove allocation
              </button>
            </div>
          );
        })}
        {assignments.map((assignment) => {
          const allocation = allocations.find(
            (item) => item.crop_assignment_id === assignment.id,
          );
          const field = workspace.fields.fields.find(
            (item) => item.id === assignment.field_id,
          );
          if (!field) return null;
          if (!allocation)
            return (
              <div className="allocation-row" key={assignment.id}>
                <div>
                  <strong>{field.name}</strong>
                  <span>
                    {decimal.format(assignment.planted_acres)} planted ac
                  </span>
                </div>
                <button
                  className="secondary-action"
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    const at = new Date().toISOString();
                    onSave({
                      id: crypto.randomUUID(),
                      budget_id: budget.id,
                      crop_assignment_id: assignment.id,
                      allocated_acres: assignment.planted_acres,
                      expected_yield_override: null,
                      expected_price_override: null,
                      created_at: at,
                      updated_at: at,
                    });
                  }}
                >
                  {saving ? "Saving…" : "Add field"}
                </button>
              </div>
            );
          const figures = financials.get(allocation.id);
          if (!figures) return null;
          const partial = allocation.allocated_acres < assignment.planted_acres;
          const overridden = allocation.expected_yield_override !== null || allocation.expected_price_override !== null;
          const showError = (message: string) => setInputError({ id: allocation.id, message });
          const edit = (input: HTMLInputElement, key: "allocated_acres" | "expected_yield_override" | "expected_price_override") => {
            const acres = key === "allocated_acres";
            const scale = acres ? 2 : key === "expected_yield_override" ? 4 : 6;
            const value = budgetDecimal(input.value, 12, scale);
            setInputError(null);
            if (value === Number(input.defaultValue)) return;
            if (!Number.isFinite(value) || value <= 0 || (acres && value > assignment.planted_acres)) {
              input.value = input.defaultValue;
              showError(acres ? `Enter more than 0 and up to ${assignment.planted_acres} acres with up to 2 decimal places.` : `Enter a positive ${key === "expected_yield_override" ? "yield" : "price"} with up to ${scale} decimal places.`);
              return;
            }
            if (acres && value < assignment.planted_acres && overridden) {
              input.value = input.defaultValue;
              showError("Use the budget yield and price before allocating only part of a crop.");
              return;
            }
            onSave({ ...allocation, [key]: value });
          };
          const yieldValue = allocation.expected_yield_override ?? budget.expected_yield_per_acre;
          const priceValue = allocation.expected_price_override ?? budget.expected_price_per_bushel;
          return (
            <div className="allocated-field" key={allocation.id}>
              <div className="field-edit">
                <div>
                  <strong>{field.name}</strong>
                  <span>{decimal.format(allocation.allocated_acres)} ac in this budget</span>
                </div>
                <label>
                  Acres
                  <input
                    key={allocation.allocated_acres}
                    defaultValue={allocation.allocated_acres}
                    inputMode="decimal"
                    disabled={saving}
                    onBlur={(event) => edit(event.currentTarget, "allocated_acres")}
                  />
                </label>
                <label>
                  Yield
                  <input
                    key={yieldValue}
                    defaultValue={yieldValue}
                    inputMode="decimal"
                    disabled={saving || partial}
                    onBlur={(event) => edit(event.currentTarget, "expected_yield_override")}
                  />
                </label>
                <label>
                  Price
                  <input
                    key={priceValue}
                    defaultValue={priceValue}
                    inputMode="decimal"
                    disabled={saving || partial}
                    onBlur={(event) => edit(event.currentTarget, "expected_price_override")}
                  />
                </label>
              </div>
              {inputError?.id === allocation.id && <p role="alert" className="profitability-error">{inputError.message}</p>}
              {partial && !overridden && <p>Partial acres use the budget yield and price.</p>}
              {overridden && (
                <button className="secondary-action" type="button" disabled={saving}
                  onClick={() => {
                    setInputError(null);
                    onSave({ ...allocation, expected_yield_override: null, expected_price_override: null });
                  }}>
                  Use budget yield and price
                </button>
              )}
              <div className="field-results">
                {figures.blockedReason !== null ? (
                  <p className="report-note settlement-block">{figures.blockedReason}</p>
                ) : <>
                  <span>
                    Cost/ac <strong>{money.format(figures.costPerAcre)}</strong>
                  </span>
                  <span>
                    Total cost <strong>{money.format(figures.costTotal)}</strong>
                  </span>
                  <span>
                    Net/ac{" "}
                    <strong
                      className={figures.profitPerAcre < 0 ? "negative" : ""}
                    >
                      {money.format(figures.profitPerAcre)}
                    </strong>
                  </span>
                  <span>
                    Total net{" "}
                    <strong className={figures.profitTotal < 0 ? "negative" : ""}>
                      {money.format(figures.profitTotal)}
                    </strong>
                  </span>
                </>}
                <button
                  className="remove-cost"
                  type="button"
                  disabled={saving}
                  onClick={() => onRemove(allocation.id)}
                >
                  Remove
                </button>
              </div>
              {figures.blockedReason === null && (
                <ArrangementComparison
                  workspace={workspace}
                  field={field}
                  budget={budget}
                  costs={costs}
                  costPerAcre={figures.costPerAcre}
                />
              )}
            </div>
          );
        })}
      </div>
      {allocations.length > 0 && (
        <div className="total-bar">
          <span>Total cost for these acres</span>
          <strong>{allocatedTotalCost === null
            ? "Unavailable until all fields are resolved"
            : money.format(allocatedTotalCost)}</strong>
        </div>
      )}
    </section>
  );
}

function allocationFinancials(
  workspace: ProfitabilityWorkspace,
  budget: CropBudget,
  costs: BudgetCostLine[],
) {
  const rows = calculateReportFieldRows(workspace, budget, costs);
  return new Map(rows.map((row) => [row.allocationId,
    row.costPerAcre === null || row.netPerAcre === null
      ? { blockedReason: row.blockedReason ?? "Check this field's land costs." }
      : {
          blockedReason: null,
          costPerAcre: row.costPerAcre,
          profitPerAcre: row.netPerAcre,
          incomeTotal: row.price * row.yieldPerAcre * row.acres,
          costTotal: row.costPerAcre * row.acres,
          profitTotal: row.netPerAcre * row.acres,
        },
  ] as const));
}

export function wholeFarmTotals(
  workspace: ProfitabilityWorkspace,
  budgets: CropBudget[],
) {
  const totals = {
    budgetCount: 0,
    acres: 0,
    income: 0,
    costs: 0,
    profit: 0,
    overlap: false,
    blockedFields: 0,
  };
  const assignmentBudget = new Map<string, string>();
  const blockedFieldIds = new Set<string>();
  for (const budget of budgets) {
    const costs = workspace.cost_lines.filter(
      (line) => line.budget_id === budget.id,
    );
    const allocations = workspace.allocations.filter(
      (allocation) => allocation.budget_id === budget.id,
    );
    const financials = allocationFinancials(workspace, budget, costs);
    let hasValidAllocation = false;
    for (const allocation of allocations) {
      const figures = financials.get(allocation.id);
      const claimedBy = assignmentBudget.get(allocation.crop_assignment_id);
      if (claimedBy !== undefined && claimedBy !== budget.id)
        totals.overlap = true;
      assignmentBudget.set(allocation.crop_assignment_id, budget.id);
      if (!figures || figures.blockedReason !== null) {
        const fieldId = workspace.fields.crop_assignments.find((assignment) => assignment.id === allocation.crop_assignment_id)?.field_id;
        blockedFieldIds.add(fieldId ?? allocation.crop_assignment_id);
        continue;
      }
      hasValidAllocation = true;
      totals.acres += allocation.allocated_acres;
      totals.income += figures.incomeTotal;
      totals.costs += figures.costTotal;
      totals.profit += figures.profitTotal;
    }
    if (hasValidAllocation) totals.budgetCount += 1;
  }
  totals.blockedFields = blockedFieldIds.size;
  return totals;
}


/** Mason's Excel "Breakeven Calculator" ported: sibling budgets (same crop year + commodity)
 * compared side by side, with a Best badge per land arrangement and margin-of-safety cushions. */
function PlanComparison({
  workspace,
  plans,
  selected,
  onSelect,
}: {
  workspace: ProfitabilityWorkspace;
  plans: CropBudget[];
  selected: CropBudget;
  onSelect: (id: string) => void;
}) {
  if (plans.length < 2)
    return (
      <section className="profitability-card plan-compare-card">
        <div className="section-heading">
          <div>
            <span className="eyebrow">Compare plans</span>
            <h2>Try a second plan side by side</h2>
            <p>
              Copy this budget into a "Cheap" or "Full program" version and
              change a few costs. The comparison shows up here with a winner for
              every land arrangement.
            </p>
          </div>
        </div>
      </section>
    );
  const linesFor = (planId: string) =>
    workspace.cost_lines.filter((line) => line.budget_id === planId);
  const seen = new Set<string>();
  const arrangementColumns = calculateReportFieldRows(workspace, selected, linesFor(selected.id)).flatMap((row) => {
    const field = row.field;
    if (!field) return [];
    const resolution = settlementArrangementForCropYear(
      workspace.fields.arrangements,
      field.id,
      selected.crop_year,
    );
    if (resolution.status !== 'resolved' || seen.has(field.id)) return [];
    seen.add(field.id);
    return [
      {
        field,
        label: `${arrangementLabels[resolution.arrangement.arrangement_type]} — ${field.name}`,
      },
    ];
  });
  const asBudgeted = plans.map((plan) =>
    planProfitAsBudgeted(plan, linesFor(plan.id)),
  );
  const bestBudgeted = Math.max(...asBudgeted);
  const arrangementProfits = plans.map((plan) => {
    const rows = calculateReportFieldRows(workspace, plan, linesFor(plan.id));
    return arrangementColumns.map((column) => rows.filter((row) => row.field.id === column.field.id && row.netPerAcre !== null).map((row) => row.netPerAcre!).at(0) ?? null);
  });
  const arrangementBest = arrangementColumns.map((_, columnIndex) => {
    const values = arrangementProfits
      .map((row) => row[columnIndex])
      .filter((value): value is number => value !== null);
    return values.length ? Math.max(...values) : null;
  });
  return (
    <section
      className="profitability-card plan-compare-card"
      aria-labelledby="plan-compare-title"
    >
      <div className="section-heading">
        <div>
          <span className="eyebrow">Compare plans</span>
          <h2 id="plan-compare-title">Which plan wins on your ground?</h2>
          <p>
            Same crop, different programs. The badge marks the best plan under
            each resolved field agreement.
          </p>
        </div>
      </div>
      <div className="table-scroll">
        <table className="plan-compare phone-stack">
          <thead>
            <tr>
              <th>Plan</th>
              <th className="numeric">Cost per acre</th>
              <th className="numeric">Break-even price</th>
              <th className="numeric">Break-even yield</th>
              <th className="numeric">Price cushion</th>
              <th className="numeric">Yield cushion</th>
              <th className="numeric">As budgeted</th>
              {arrangementColumns.map((column) => (
                <th key={column.field.id} className="numeric">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {plans.map((plan, planIndex) => {
              const lines = linesFor(plan.id);
              const cost = totalCostPerAcre(lines);
              const planNumbers = budgetAnalysis(plan, cost);
              const cushions = planCushions(plan, lines);
              return (
                <tr
                  key={plan.id}
                  className={plan.id === selected.id ? "active-plan" : ""}
                >
                  <th scope="row">
                    <button
                      type="button"
                      className="plan-name"
                      onClick={() => onSelect(plan.id)}
                    >
                      {plan.name}
                    </button>
                    <span className="plan-scenario">
                      {money.format(plan.expected_price_per_bushel)}/bu ·{" "}
                      {whole.format(plan.expected_yield_per_acre)} bu/ac
                    </span>
                  </th>
                  <td className="numeric" data-label="Cost per acre">{money.format(cost)}</td>
                  <td className="numeric" data-label="Break-even price">
                    {cost > 0 ? money.format(targetBid(cost, plan.expected_yield_per_acre, 0, 0)) : "—"}
                  </td>
                  <td className="numeric" data-label="Break-even yield">
                    {decimal.format(planNumbers.breakevenYieldPerAcre)} bu
                  </td>
                  <td
                    className={`numeric${cushions.priceCushion < 0 ? " negative" : ""}`}
                    data-label="Price cushion"
                  >
                    {money.format(cushions.priceCushion)}
                  </td>
                  <td
                    className={`numeric${cushions.yieldCushion < 0 ? " negative" : ""}`}
                    data-label="Yield cushion"
                  >
                    {decimal.format(cushions.yieldCushion)} bu
                  </td>
                  <td
                    className={`numeric${asBudgeted[planIndex] < 0 ? " negative" : ""}`}
                    data-label="As budgeted"
                  >
                    {money.format(asBudgeted[planIndex])}
                    {asBudgeted[planIndex] === bestBudgeted && (
                      <span className="winner-badge">Best</span>
                    )}
                  </td>
                  {arrangementColumns.map((column, columnIndex) => {
                    const value = arrangementProfits[planIndex][columnIndex];
                    return (
                      <td
                        key={column.field.id}
                        className={`numeric${value !== null && value < 0 ? " negative" : ""}`}
                        data-label={column.label}
                      >
                        {value === null
                          ? "Set up in Fields"
                          : money.format(value)}
                        {value !== null &&
                          value === arrangementBest[columnIndex] && (
                            <span className="winner-badge">Best</span>
                          )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="plan-compare-note">
        Cushion = how far price or yield can fall from your expectation before
        that plan loses money. Each land column uses that arrangement's cost per
        acre (crop share shown as an equivalent cash rent) in place of the
        plan's land cost.
      </p>
    </section>
  );
}

/** Mason's Excel "Input ROI Analyzer" ported: how many extra bushels the bigger program
 * needs to pay for itself, with the same verdict tiers, plus the personal what-if. */
function RoiAnalyzer({
  workspace,
  plans,
  cropKind,
  commodityLabel,
}: {
  workspace: ProfitabilityWorkspace;
  plans: CropBudget[];
  cropKind: FarmdocCropKind | null;
  commodityLabel: string;
}) {
  const linesFor = (planId: string) =>
    workspace.cost_lines.filter((line) => line.budget_id === planId);
  const inputCost = (plan: CropBudget) => nonLandCostPerAcre(linesFor(plan.id));
  const byCost = plans
    .slice()
    .sort((left, right) => inputCost(right) - inputCost(left));
  const [spendMoreId, setSpendMoreId] = useState(byCost[0].id);
  const [cheaperId, setCheaperId] = useState(byCost[1].id);
  const [extraYield, setExtraYield] = useState("");
  useEffect(() => {
    const ids = new Set(plans.map((plan) => plan.id));
    if (
      !ids.has(spendMoreId) ||
      !ids.has(cheaperId) ||
      spendMoreId === cheaperId
    ) {
      const sorted = plans
        .slice()
        .sort((left, right) => inputCost(right) - inputCost(left));
      setSpendMoreId(sorted[0].id);
      setCheaperId(sorted[1].id);
    }
  }, [plans.map((plan) => plan.id).join("|")]);
  const spendMore = plans.find((plan) => plan.id === spendMoreId) ?? byCost[0];
  const cheaper =
    plans.find((plan) => plan.id === cheaperId && plan.id !== spendMore.id) ??
    byCost.find((plan) => plan.id !== spendMore.id)!;
  const difference = inputCost(spendMore) - inputCost(cheaper);
  const thresholds = roiThresholdsForCommodity(cropKind ?? commodityLabel);
  const price = spendMore.expected_price_per_bushel;
  const extra = Number(extraYield);
  const whatIf =
    extraYield.trim() !== "" && Number.isFinite(extra) && extra >= 0
      ? roiWhatIfPerAcre(difference, extra, price)
      : null;
  const picker = (
    label: string,
    value: string,
    onChange: (next: string) => void,
  ) => (
    <label>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {plans.map((plan) => (
          <option key={plan.id} value={plan.id}>
            {plan.name} ({money.format(inputCost(plan))}/ac inputs)
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <section
      className="profitability-card roi-card"
      aria-labelledby="roi-title"
    >
      <div className="section-heading">
        <div>
          
          <h2 id="roi-title">Is the bigger program worth it?</h2>
          <p>
            How many extra bushels the spend-more plan needs before it beats the
            cheaper one.
          </p>
        </div>
      </div>
      <div className="roi-controls">
        {picker("Spend-more plan", spendMore.id, setSpendMoreId)}
        {picker("Cheaper plan", cheaper.id, setCheaperId)}
        <div className="roi-diff">
          <span>Extra spend</span>
          <strong>{money.format(difference)}/ac</strong>
        </div>
      </div>
      {difference <= 0 ? (
        <p className="roi-guide">
          Your spend-more plan does not actually cost more on non-land inputs —
          it wins at any yield. Swap the two plans to test the other direction.
        </p>
      ) : (
        <>
          <div className="table-scroll">
            <table className="plan-compare roi-table phone-stack">
              <thead>
                <tr>
                  <th className="numeric">At this price</th>
                  <th className="numeric">Extra bushels needed</th>
                  <th>Verdict</th>
                </tr>
              </thead>
              <tbody>
                {roiPriceLadder(price).map((ladderPrice) => {
                  const needed = extraBushelsToJustify(difference, ladderPrice);
                  return (
                    <tr key={ladderPrice}>
                      <td className="numeric" data-label="At this price">{money.format(ladderPrice)}</td>
                      <td className="numeric" data-label="Extra bushels needed">{decimal.format(needed)} bu</td>
                      <td className="phone-full" data-label="Verdict">{roiVerdict(needed, thresholds)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="roi-whatif">
            <label>
              Extra bushels you expect from {spendMore.name}
              <input
                inputMode="decimal"
                value={extraYield}
                placeholder="bu/ac"
                onChange={(event) => setExtraYield(event.target.value)}
              />
            </label>
            {whatIf !== null && (
              <span
                className={`roi-verdict${whatIf < 0 ? " negative" : ""}`}
                aria-live="polite"
              >
                {whatIf >= 0
                  ? `${spendMore.name} wins by ${money.format(whatIf)}/ac`
                  : `${cheaper.name} wins by ${money.format(Math.abs(whatIf))}/ac`}
              </span>
            )}
          </div>
          <p className="roi-guide">
            Verdict scale for {cropKind === "soybeans" ? "soybeans" : "corn"}: ≤
            {thresholds.easyYes} bu easy yes · ≤{thresholds.likely} bu likely
            worth it · ≤{thresholds.marginal} bu marginal. General guidance only
            —{" "}
            {cropKind === "soybeans"
              ? "fungicide alone is typically a 2–4 bu edge, premium seed treatment 1–3 bu, full vs basic 1–4 bu"
              : "fungicide alone is typically an 8–15 bu edge, premium seed treatment 3–8 bu, full vs stripped program 10–17 bu"}
            ; your results depend on weather, disease pressure, and soil.
          </p>
        </>
      )}
    </section>
  );
}

/** Gentle "what am I forgetting?" — flags gold-standard cost lines the budget is missing. */
function CoachNudge({
  budget,
  costs,
  cropKind,
  onAdd,
}: {
  budget: CropBudget;
  costs: BudgetCostLine[];
  cropKind: FarmdocCropKind | null;
  onAdd: (lines: BudgetCostLine[]) => void;
}) {
  const [dismissed, setDismissed] = useState<string[]>(() =>
    readCoachDismissed(),
  );
  const missing = missingCoachCategories(costs);
  if (missing.length === 0 || dismissed.includes(budget.id)) return null;
  const suggestions = cropKind
    ? missing
        .map((category) => farmdocTypicalLine(cropKind, category))
        .filter((line): line is NonNullable<typeof line> => line !== null)
    : [];
  const dismiss = () => {
    const next = [...dismissed, budget.id];
    setDismissed(next);
    try {
      window.localStorage.setItem(COACH_KEY, JSON.stringify(next));
    } catch {
      /* fine */
    }
  };
  return (
    <div className="allocation-nudge coach-nudge">
      <p>
        What am I forgetting? Full budgets usually also have:{" "}
        {suggestions.length > 0
          ? suggestions
              .map((line) => `${line.name} (~$${line.amount_per_acre}/ac)`)
              .join(", ")
          : missing
              .map(
                (category) =>
                  categories.find((item) => item.value === category)?.label ??
                  category,
              )
              .join(", ")}
        . Skipping them makes your break-even look better than it is.
      </p>
      <div className="coach-actions">
        {suggestions.length > 0 && (
          <button
            className="secondary-action"
            type="button"
            onClick={() => {
              onAdd(universityLines(budget.id, suggestions, new Date().toISOString()));
            }}
          >
            Add typical lines
          </button>
        )}
        <button className="remove-cost" type="button" onClick={dismiss}>
          Dismiss
        </button>
      </div>
    </div>
  );
}

function ArrangementComparison({
  workspace,
  field,
  budget,
  costs,
  costPerAcre,
}: {
  workspace: ProfitabilityWorkspace;
  field: Field;
  budget: CropBudget;
  costs: BudgetCostLine[];
  costPerAcre: number;
}) {
  const resolution = settlementArrangementForCropYear(workspace.fields.arrangements, field.id, budget.crop_year);
  const arrangement = resolution.status === "resolved" ? resolution.arrangement : null;
  const equivalentRent = costPerAcre - nonLandCostPerAcre(costs);
  const rows: Array<[keyof typeof arrangementLabels, number | null]> = [
    ["owned", 0],
    [
      "cash_rent",
      arrangement?.arrangement_type === "cash_rent"
        ? equivalentRent
        : null,
    ],
    [
      "flex_cash_rent",
      arrangement?.arrangement_type === "flex_cash_rent"
        ? equivalentRent
        : null,
    ],
    [
      "crop_share",
      arrangement?.arrangement_type === "crop_share"
        ? equivalentRent
        : null,
    ],
  ];
  return (
    <details className="arrangement-comparison">
      <summary>Compare owned, cash rent, flex rent, and crop share (as $/ac rent)</summary>
      <p>
        This field's own land cost replaces the budget's land line.
      </p>
      <div>
        {rows.map(([type, value]) => (
          <span
            key={type}
            className={
              arrangement?.arrangement_type === type ? "active-arrangement" : ""
            }
          >
            <strong>{arrangementLabels[type]}</strong>
            <b>
              {value === null
                ? "Set up in Fields"
                : `${money.format(value)}/ac`}
            </b>
          </span>
        ))}
      </div>
    </details>
  );
}
