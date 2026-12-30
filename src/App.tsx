import { type FormEvent, type ReactNode, Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Navigate,
  Link,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useNavigationType,
} from "react-router";
import type { User } from "@supabase/supabase-js";
import { useAuth } from "./auth/AuthProvider";
import { ConfirmDialogHost, cancelPendingDialogs, confirmDialog } from "./components/ConfirmDialog";
import { isPasswordRecoveryStorageError, minimumPasswordLength, passwordEmailDeliveryEnabled, passwordRecoveryCleanupAuthority, passwordRecoveryExitUrl, passwordRecoveryStorageErrorMessage, passwordResetPublicResponse, passwordStrength, passwordValidationMessage } from './auth/passwordRecovery';
import {
  bootstrapInitialOwnerFarm,
} from "./auth/bootstrapFarm";
import { FarmAccessProvider, useFarmAccess, type FarmAccessContextValue } from "./auth/FarmAccessContext";
import { settlePendingSettingsWork } from "./data/pendingSettingsWork";
import { beginFarmReplayAuthorization, canAccessFarmModule, canEditFarmModule, canReplayFarmModule, createFarmAccessValidationGate, FarmAccessStorageUnsafeError, hasPendingFarmWork, loadFarmAccess, loadFarmAccessProfile, publishFarmReadyAuthorization, selectFarm, type FarmAccess, type FarmAppModule, type LoadedFarmAccessProfile } from "./auth/farmContext";
import { RevokedFarmRecovery } from './components/RevokedFarmRecovery';
import { DraftSession, FormDraftsProvider, useSavingRecord } from "./components/FormDrafts";
import { FarmSearch } from "./components/FarmSearch";
import { LazyRouteErrorBoundary } from "./components/LazyRouteErrorBoundary";
import { GradeRxPage, isGradeRxPilot } from "./GradeRxPage";
import { createSubmitLock } from "./lib/submitLock";
import { replayProgramsThenGenerateDueItems } from "./data/programDueItems";
import { RequireSession } from "./auth/RequireSession";
import { NotificationsPage, NotificationBell } from "./NotificationsModule";
import {
  equipmentTasksRepository,
  farmSharingRepository,
  farmSettingsRepository,
  fieldLogRepository,
  fieldsRepository,
  generateDueEquipmentTasks,
  generateDueProgramItems,
  grainServices,
  harvestRepository,
  inventoryRepository,
  inspectEquipmentTasksQueue,
  notificationsRepository,
  programsRepository,
  replayFieldLocationQueue,
  replayFieldLogQueue,
  replayFieldsQueue,
  replayGrainQueue,
  replayHarvestQueue,
  replayInventoryQueue,
  replayNotificationsQueue,
  replayProfitabilityQueue,
  replayProgramsQueue,
  replayScoutingQueue,
  replaySoilRxQueue,
  scoutingRepository,
  soilRxRepository,
} from "./data";
import {
  getSyncStatus,
  getSyncNoticeState,
  retrySavedChanges,
  setModuleSyncStatus,
  setModuleSyncRetryAction,
  subscribeSyncStatus,
} from "./data/syncStatus";
import type { EntityType } from "./data/fields";
import { getWorkspaceCacheNotices, subscribeWorkspaceCacheNotices } from "./data/workspaceCache";
import { farmerError } from "./lib/farmerErrors";
import { recoverLazyRoute } from "./lib/lazyRouteRecovery";
import { todayRecordTiles } from "./data/todayTiles";

const TodayPage = lazy(() => recoverLazyRoute("today", () => import("./TodayModule")).then((module) => ({ default: module.TodayPage })));
const RecordSheet = lazy(() => recoverLazyRoute("today", () => import("./TodayModule")).then((module) => ({ default: module.RecordSheet })));
const FieldDetailPage = lazy(() => recoverLazyRoute("field-detail", () => import("./FieldsModule")).then((module) => ({ default: module.FieldDetailPage })));
const FieldFormPage = lazy(() => recoverLazyRoute("field-form", () => import("./FieldsModule")).then((module) => ({ default: module.FieldFormPage })));
const FieldsPage = lazy(() => recoverLazyRoute("fields", () => import("./FieldsModule")).then((module) => ({ default: module.FieldsPage })));
const GrainPage = lazy(() => recoverLazyRoute("grain", () => import("./GrainModule")).then((module) => ({ default: module.GrainPage })));
const ProfitabilityPage = lazy(() => recoverLazyRoute("profitability", () => import("./ProfitabilityModule")).then((module) => ({ default: module.ProfitabilityPage })));
const InventoryPage = lazy(() => recoverLazyRoute("inventory", () => import("./InventoryModule")).then((module) => ({ default: module.InventoryPage })));
const EquipmentPage = lazy(() => recoverLazyRoute("equipment", () => import("./EquipmentTasksModule")).then((module) => ({ default: module.EquipmentPage })));
const TasksPage = lazy(() => recoverLazyRoute("tasks", () => import("./EquipmentTasksModule")).then((module) => ({ default: module.TasksPage })));
const WeatherPage = lazy(() => recoverLazyRoute("weather", () => import("./WeatherModule")).then((module) => ({ default: module.WeatherPage })));
const FieldLogPage = lazy(() => recoverLazyRoute("field-log", () => import("./FieldLogModule")).then((module) => ({ default: module.FieldLogPage })));
const ScoutingPage = lazy(() => recoverLazyRoute("scouting", () => import("./ScoutingModule")).then((module) => ({ default: module.ScoutingPage })));
const HarvestPage = lazy(() => recoverLazyRoute("harvest", () => import("./HarvestModule")).then((module) => ({ default: module.HarvestPage })));
const ProgramsPage = lazy(() => recoverLazyRoute("programs", () => import("./ProgramsModule")).then((module) => ({ default: module.ProgramsPage })));
const FarmPrivacyPage = lazy(() => recoverLazyRoute("farm-privacy", () => import("./FarmPrivacyPage")).then((module) => ({ default: module.FarmPrivacyPage })));
const SoilRxPage = lazy(() => recoverLazyRoute("soil-rx", () => import("./SoilRxModule")).then((module) => ({ default: module.SoilRxPage })));

function NavGlyph({ d }: { d: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}

const groups = ["Daily work", "In the field", "Farm business", "Account"] as const;
type NavigationItem = { group: typeof groups[number]; label: string; path: string; icon: ReactNode; module: FarmAppModule };
// The pinned Grade Rx frame only opens under this exact parent path, so the page keeps its Fields address.
const gradeRxPath = "/fields/grade-rx";
const navigation: NavigationItem[] = [
  {
    group: "Daily work",
    label: "Today",
    path: "/today",
    module: "fields",
    icon: <NavGlyph d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0" />,
  },
  {
    group: "In the field",
    label: "Fields",
    path: "/fields",
    module: "fields",
    icon: <NavGlyph d="M4 4h16v16H4zM4 12h16M12 4v16" />,
  },
  {
    group: "Farm business",
    label: "Grain",
    path: "/grain",
    module: "grain",
    icon: <NavGlyph d="M3 20h18M6 20V8l6-4 6 4v12" />,
  },
  {
    group: "Daily work",
    label: "Weather",
    path: "/weather",
    module: "weather",
    icon: (
      <NavGlyph d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z" />
    ),
  },
  {
    group: "In the field",
    label: "Field Log",
    path: "/field-log",
    module: "field_log",
    icon: <NavGlyph d="M4 6h16M4 12h16M4 18h10" />,
  },
  {
    group: "In the field",
    label: "Scouting",
    path: "/scouting",
    module: "scouting",
    icon: (
      <NavGlyph d="M12 21s7-5.1 7-11a7 7 0 1 0-14 0c0 5.9 7 11 7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />
    ),
  },
  {
    group: "In the field",
    label: "Programs",
    path: "/programs",
    module: "programs",
    icon: <NavGlyph d="M8 4h12M8 12h12M8 20h12M4 4h.01M4 12h.01M4 20h.01" />,
  },
  {
    group: "Farm business",
    label: "Inventory",
    path: "/inventory",
    module: "inventory",
    icon: <NavGlyph d="M21 8v13H3V8M1 3h22v5H1zM10 12h4" />,
  },
  {
    group: "In the field",
    label: "Harvest",
    path: "/harvest",
    module: "harvest",
    icon: (
      <NavGlyph d="M12 3v6M12 9c-3 0-5 2-5 5v7h10v-7c0-3-2-5-5-5zM9 3c0 2 1 3 3 3s3-1 3-3" />
    ),
  },
  {
    group: "Daily work",
    label: "Tasks",
    path: "/tasks",
    module: "tasks",
    icon: (
      <NavGlyph d="M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9" />
    ),
  },
  {
    group: "Daily work",
    label: "Equipment",
    path: "/equipment",
    module: "equipment",
    icon: (
      <NavGlyph d="M7 17a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 17a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM10 16h4M4 13V7h9l3 5h4v4" />
    ),
  },
  {
    group: "Farm business",
    label: "Profitability",
    path: "/profitability",
    module: "profitability",
    icon: (
      <NavGlyph d="M12 2v20M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
    ),
  },
  {
    group: "In the field",
    label: "Soil Rx",
    path: "/soil-rx",
    module: "soil_rx",
    icon: <NavGlyph d="M4 19c4-8 12-8 16 0M7 14c2-4 8-4 10 0M12 3v8" />,
  },
  {
    group: "Account",
    label: "Alerts",
    path: "/notifications",
    module: "notifications",
    icon: (
      <NavGlyph d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" />
    ),
  },
  {
    group: "In the field",
    label: "Grade Rx",
    path: gradeRxPath,
    module: "fields",
    icon: <NavGlyph d="M12 3c-4 5-6 8-6 11a6 6 0 0 0 12 0c0-3-2-6-6-11zM9 15a3 3 0 0 0 3 3" />,
  },
  {
    group: "Account",
    label: "Farm settings",
    path: "/privacy",
    module: "fields",
    icon: <NavGlyph d="M12 3l8 4v5c0 5-3.4 8.2-8 9-4.6-.8-8-4-8-9V7l8-4zM9 12l2 2 4-4" />,
  },
];

// The phone bar holds three destinations, a Record button, and More (FD-2). Each member sees the destinations they may open, in
// this order, so a farm owner gets Today · Grain · Fields · Record · More and a named rep gets Today · Grain · Fields · More; a
// member with nothing to record (read-only) has no Record button. Every other allowed destination stays reachable from More.
const mobilePrimaryOrder = ["/today", "/grain", "/fields"];
const mobilePrimaryCount = 3;

function allowedNavigation(access: FarmAccessContextValue): NavigationItem[] {
  return navigation.filter((item) => canAccessFarmModule(access.profile, item.module) && (item.path !== gradeRxPath || isGradeRxPilot(access)));
}

// Grade Rx sits under /fields but has its own nav item, so Fields is not also marked current there.
// Matches NavLink: case-insensitive, trailing slash ignored.
function isNavActive(path: string, pathname: string): boolean {
  const current = pathname.toLowerCase().replace(/\/+$/, "");
  return current === path || (current.startsWith(`${path}/`) && current !== gradeRxPath);
}

function CapabilityRoute({ module, editOnly = false, lockWrites = false, children }: { module: FarmAppModule; editOnly?: boolean; lockWrites?: boolean; children: ReactNode }) {
  const { profile } = useFarmAccess();
  if (!canAccessFarmModule(profile, module) || editOnly && !canEditFarmModule(profile, module)) return <Navigate to="/today" replace />;
  if (lockWrites && !canEditFarmModule(profile, module)) return <fieldset disabled aria-label="Read-only farm data" style={{ border: 0, margin: 0, minInlineSize: 0, padding: 0 }}>{children}</fieldset>;
  return children;
}

export function FarmSwitcher({ farms, activeFarm, chooseFarm }: { farms: FarmAccess["farms"]; activeFarm: FarmAccess["farms"][number]; chooseFarm: (farmId: string) => Promise<void> }) {
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const switchLock = useRef(createSubmitLock());
  async function switchTo(farmId: string) {
    if (!switchLock.current.acquire()) return;
    setSwitching(true);
    setError(null);
    try {
      await chooseFarm(farmId);
    } catch (caught) {
      setError(farmerError(caught, "switch farms"));
    } finally {
      setSwitching(false);
      switchLock.current.release();
    }
  }
  return (
    <div className="farm-switcher-wrap">
      <label className="farm-switcher">Farm
        <select value={activeFarm.id} disabled={switching} onChange={(event) => { void switchTo(event.target.value) }} aria-label="Active farm">
          {farms.map((farm) => <option key={farm.id} value={farm.id}>{farm.name}</option>)}
        </select>
      </label>
      {error && <p className="auth-error" role="alert">{error}</p>}
    </div>
  );
}

function CropRxCredit() {
  return (
    <div className="powered-by">
      Powered by <img src="/crop-rx-solutions.png" alt="Crop RX Solutions" width="96" height="30" />
    </div>
  );
}

function AppLayout() {
  const { signOut, user } = useAuth();
  const farmAccess = useFarmAccess();
  const { farms, activeFarm, profile, source, chooseFarm } = farmAccess;
  const navigate = useNavigate();
  const location = useLocation();
  // LD-2: Harvest and Fields show a "from loads" figure derived from scale tickets, which are
  // private financial data. The reader is handed to them ONLY when this member can read those, so
  // a worker without financial access makes no load request from either screen. Memoised because
  // both pages use it as an effect dependency.
  const canReadPrivateFinancials = profile?.capabilities.canReadPrivateFinancials === true;
  const readHarvestLoads = useMemo(
    () => (canReadPrivateFinancials ? () => grainServices.grainRepository.listHarvestLoads() : undefined),
    [canReadPrivateFinancials],
  );
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const signOutLock = useRef(createSubmitLock());
  const farmName = activeFarm.name;
  const context = profile.operationContext;
  const scopeKey = JSON.stringify([context?.projectRef, profile.userId, profile.farmId, profile.kind,
    context?.serverEpoch, context?.generation, context?.token, profile.capabilities]);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    // Safari can leave the layout viewport behind the on-screen keyboard.
    const style = document.documentElement.style;
    const update = () => {
      const inset = viewport.scale === 1 ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0;
      style.setProperty("--keyboard-inset", inset + "px");
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      style.removeProperty("--keyboard-inset");
    };
  }, []);
  const navigationType = useNavigationType();
  const positions = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const area = content.current;
    if (!area) return;
    const focusedInside = () => document.activeElement !== area && area.contains(document.activeElement);
    const saved = positions.current;
    const top = saved.get(location.key);
    let pending: ResizeObserver | undefined;
    let timeout: number | undefined;
    if (navigationType === "POP" && top) {
      // On Back the list can still be loading when the browser tries to restore its scroll.
      pending = new ResizeObserver(() => {
        if (focusedInside()) return pending?.disconnect();
        if (document.documentElement.scrollHeight < window.innerHeight + top) return;
        pending?.disconnect();
        window.scrollTo(0, top);
      });
      pending.observe(area);
      timeout = window.setTimeout(() => pending?.disconnect(), 5000);
    } else if (navigationType !== "POP" && !focusedInside()) {
      window.scrollTo(0, 0);
      area.focus({ preventScroll: true });
    }
    const remember = () => {
      if (window.scrollY) {
        pending?.disconnect();
        saved.set(location.key, window.scrollY);
      } else saved.delete(location.key);
    };
    window.addEventListener("scroll", remember);
    return () => {
      window.removeEventListener("scroll", remember);
      pending?.disconnect();
      window.clearTimeout(timeout);
    };
  }, [location.key, navigationType]);
  async function handleSignOut() {
    if (!signOutLock.current.acquire()) return;
    setSigningOut(true);
    setSignOutError(null);
    try {
      await signOut();
      navigate("/login", { replace: true });
    } catch {
      setSignOutError(
        "Farm Rx could not sign you out right now. Please try again.",
      );
    } finally {
      setSigningOut(false);
      signOutLock.current.release();
    }
  }
  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Farm Rx navigation">
        <div className="farm-lockup">
          <div className="farm-name">{farmName}</div>
        </div>
        <Navigation className="sidebar-nav" items={allowedNavigation(farmAccess)} />
        <CropRxCredit />
      </aside>
      <main className="app-main">
        <header className="topbar">
          <div className="product-name">
            Farm <span>Rx</span>
          </div>
          <div className="farm-summary">
            {farms.length > 1 ? (
              <FarmSwitcher farms={farms} activeFarm={activeFarm} chooseFarm={chooseFarm} />
            ) : farmName}
            {source === "offline" && <span className="offline-context">Offline access</span>}
          </div>
          <div className="topbar-actions">
            <FarmSearch key={scopeKey} />
            {canAccessFarmModule(profile, "notifications") && <NotificationBell repository={notificationsRepository} />}
            <button
              className="sign-out"
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
            >
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </header>
        {signOutError && (
          <p className="auth-error" role="alert">
            {signOutError}
          </p>
        )}
        <FormDraftsProvider key={scopeKey} scope={scopeKey}>
        <SyncNotice />
        <OfflineDataNotice />
        <div className="content-area" ref={content} tabIndex={-1}>
          <RevokedFarmRecovery userId={user?.id ?? null} />
          <LazyRouteErrorBoundary key={location.pathname}>
            <Suspense fallback={<p className="loading-state" role="status">Opening this page…</p>}>
            <Routes>
            <Route path="/today" element={<CapabilityRoute module="fields"><TodayPage fieldsRepository={fieldsRepository} equipmentTasksRepository={equipmentTasksRepository} notificationsRepository={notificationsRepository} inventoryRepository={inventoryRepository} programsRepository={programsRepository} grainRepository={grainServices.grainRepository} profitabilityRepository={grainServices.profitabilityRepository} /></CapabilityRoute>} />
            <Route path="/fields" element={<CapabilityRoute module="fields" lockWrites><FieldsPage /></CapabilityRoute>} />
            <Route path="/fields/grade-rx" element={<CapabilityRoute module="fields"><GradeRxPage /></CapabilityRoute>} />
            <Route path="/fields/new" element={<CapabilityRoute module="fields" editOnly><FieldFormPage /></CapabilityRoute>} />
            <Route path="/fields/:id" element={<CapabilityRoute module="fields" lockWrites><FieldDetailPage readHarvestLoads={readHarvestLoads} /></CapabilityRoute>} />
            <Route path="/fields/:id/edit" element={<CapabilityRoute module="fields" editOnly><FieldFormPage /></CapabilityRoute>} />
            <Route
              path="/grain/*"
              element={<CapabilityRoute module="grain" lockWrites><GrainPage services={grainServices} canManageFarm={profile?.capabilities.canManageFarm === true} /></CapabilityRoute>}
            />
            <Route
              path="/inventory"
              element={<CapabilityRoute module="inventory" lockWrites><InventoryPage repository={inventoryRepository} /></CapabilityRoute>}
            />
            <Route path="/profitability/*" element={<CapabilityRoute module="profitability" lockWrites><ProfitabilityPage /></CapabilityRoute>} />
            <Route
              path="/equipment"
              element={<CapabilityRoute module="equipment" lockWrites><EquipmentPage repository={equipmentTasksRepository} /></CapabilityRoute>}
            />
            <Route
              path="/tasks"
              element={<CapabilityRoute module="tasks" lockWrites><TasksPage repository={equipmentTasksRepository} /></CapabilityRoute>}
            />
            <Route path="/weather" element={<CapabilityRoute module="weather"><WeatherPage /></CapabilityRoute>} />
            <Route
              path="/field-log"
              element={
                <CapabilityRoute module="field_log" lockWrites><FieldLogPage
                  fieldLogRepository={fieldLogRepository}
                  fieldsRepository={fieldsRepository}
                /></CapabilityRoute>
              }
            />
            <Route
              path="/scouting"
              element={
                <CapabilityRoute module="scouting" lockWrites><ScoutingPage
                  scoutingRepository={scoutingRepository}
                  fieldsRepository={fieldsRepository}
                /></CapabilityRoute>
              }
            />
            <Route
              path="/harvest"
              element={<CapabilityRoute module="harvest" lockWrites><HarvestPage harvestRepository={harvestRepository} readHarvestLoads={readHarvestLoads} /></CapabilityRoute>}
            />
            <Route
              path="/programs"
              element={
                <CapabilityRoute module="programs" lockWrites><ProgramsPage
                  repository={programsRepository}
                /></CapabilityRoute>
              }
            />
            <Route
              path="/notifications"
              element={
                <CapabilityRoute module="notifications"><NotificationsPage
                  repository={notificationsRepository}
                /></CapabilityRoute>
              }
            />
            <Route path="/soil-rx" element={<CapabilityRoute module="soil_rx"><SoilRxPage repository={soilRxRepository} fieldsRepository={fieldsRepository} /></CapabilityRoute>} />
            <Route path="/privacy" element={<FarmPrivacyPage repository={farmSharingRepository} settingsRepository={farmSettingsRepository} />} />
            <Route path="*" element={<Navigate to="/today" replace />} />
            </Routes>
            </Suspense>
          </LazyRouteErrorBoundary>
        </div>
        </FormDraftsProvider>
      </main>
      <MobileNavigation />
    </div>
  );
}

export function SyncNotice() {
  const saving = useSavingRecord();
  const { source, checkSignal } = useFarmAccess();
  const status = useSyncExternalStore(
    subscribeSyncStatus,
    getSyncStatus,
    getSyncStatus,
  );
  const retryLock = useRef(createSubmitLock());
  const [retryError, setRetryError] = useState<string | null>(null);
  const retry = async () => {
    if (!retryLock.current.acquire()) return;
    try {
      setRetryError(null);
      if (source === "offline") await checkSignal();
      else await retrySavedChanges();
    } catch (caught) {
      setRetryError(farmerError(caught, "retry saved changes"));
    } finally {
      retryLock.current.release();
    }
  };
  const notice = getSyncNoticeState(status, retryError);
  if (notice.kind === "retry_failed")
    return (
      <div className="sync-notice blocked" role="alert">
        <span>{notice.message}</span>
        <button type="button" onClick={() => void retry()}>
          Try again
        </button>
      </div>
    );
  if (saving && notice.kind === "synced") return <div className="sync-notice pending" role="status">Saving…</div>;
  // Online and fully saved is the normal state, so it is a slim line rather than a coloured bar.
  if (notice.kind === "synced")
    return (
      <div className={source === "offline" ? "sync-notice synced" : "sync-notice synced quiet"} role="status">
        {source === "offline" ? <><span>Offline. Most saves wait on this device until you have signal.</span><button type="button" onClick={() => void retry()}>Check signal</button></> : "✓ All changes saved"}
      </div>
    );
  if (notice.kind === "pending")
    return (
      <div className="sync-notice pending" role="status">
        <span>Waiting for signal. {notice.pending} change{notice.pending === 1 ? " is" : "s are"} kept on this device. Farm Rx checks your access before sending.</span>
        {source === "offline" && <button type="button" onClick={() => void retry()}>Check signal</button>}
      </div>
    );
  if (notice.kind === "syncing")
    return (
      <div className="sync-notice syncing" role="status">
        Sending your changes…
      </div>
    );
  return (
    <div className="sync-notice blocked" role="alert">
      <span>
        {notice.pending === 0 ? "Some changes need" : notice.pending === 1 ? "1 change needs" : `${notice.pending} changes need`} attention. Check before leaving this page.
      </span>
      <button type="button" onClick={() => void retry()}>
        Try again
      </button>
    </div>
  );
}

function OfflineDataNotice() {
  const notices = useSyncExternalStore(subscribeWorkspaceCacheNotices, getWorkspaceCacheNotices, getWorkspaceCacheNotices);
  if (!notices.length) return null;
  const oldest = notices[0];
  return <div className="offline-data-notice" role="status">Offline. Showing your farm as of {new Date(oldest.cachedAt).toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}.</div>;
}

function FarmAccessGate({ children }: { children: ReactNode }) {
  const { signOut, user } = useAuth();
  const navigate = useNavigate();
  if (!user)
    return (
      <main className="login-page">
        <p className="opening-farm">Opening your farm…</p>
      </main>
    );
  return <DraftSession key={user.id}><FarmAccessGateForUser key={user.id} user={user} onSignOut={async () => { await signOut(); navigate("/login", { replace: true }); }}>{children}</FarmAccessGateForUser></DraftSession>;
}

const farmRetryModules = ["fields", "grain", "profitability", "inventory", "equipment_tasks", "weather", "fieldLog", "scouting", "harvest", "programs", "notifications", "soilRx"] as const;
function clearFarmRetryActions() { for (const module of farmRetryModules) setModuleSyncRetryAction(module, null) }
const farmSyncModule: Partial<Record<FarmAppModule, Parameters<typeof setModuleSyncStatus>[0]>> = { fields: "fields", grain: "grain", profitability: "profitability", inventory: "inventory", equipment: "equipment_tasks", weather: "weather", field_log: "fieldLog", scouting: "scouting", harvest: "harvest", programs: "programs", notifications: "notifications", soil_rx: "soilRx" };
function clearSkippedFarmModuleStatus(module: FarmAppModule) { const syncModule = farmSyncModule[module]; if (syncModule) setModuleSyncStatus(syncModule, { kind: "synced", pending: 0 }) }
function authorizedFarmRetry(latestProfile: LoadedFarmAccessProfile, module: FarmAppModule, action: () => Promise<unknown>) {
  return async () => {
    const authorization = beginFarmReplayAuthorization(latestProfile, undefined, { supersede: false });
    try {
      authorization.verify();
      if (!canReplayFarmModule(latestProfile, module)) throw new Error("Farm permissions no longer allow this saved work.");
      await action();
      authorization.verify();
    } finally { authorization.end(); }
  };
}
export function installFarmRetryActions(
  latestProfile: LoadedFarmAccessProfile,
  actions: FarmReplayWorkActions = defaultFarmReplayWorkActions,
  setRetryAction: typeof setModuleSyncRetryAction = setModuleSyncRetryAction,
  clearRetryActions: () => void = clearFarmRetryActions,
  revalidateAccess?: () => Promise<void>,
) {
  clearRetryActions();
  if (latestProfile.source === "offline" && revalidateAccess) {
    let revalidation: Promise<void> | null = null;
    const revalidateOnce = () => {
      if (!revalidation) revalidation = Promise.resolve().then(revalidateAccess).catch((error) => { revalidation = null; throw error; });
      return revalidation;
    };
    if (canReplayFarmModule(latestProfile, "fields")) { setRetryAction("fields", revalidateOnce); setRetryAction("weather", revalidateOnce) }
    if (canReplayFarmModule(latestProfile, "grain")) setRetryAction("grain", revalidateOnce);
    if (canReplayFarmModule(latestProfile, "profitability")) setRetryAction("profitability", revalidateOnce);
    if (canReplayFarmModule(latestProfile, "inventory")) setRetryAction("inventory", revalidateOnce);
    if (canReplayFarmModule(latestProfile, "equipment")) setRetryAction("equipment_tasks", revalidateOnce);
    if (canReplayFarmModule(latestProfile, "field_log")) setRetryAction("fieldLog", revalidateOnce);
    if (canReplayFarmModule(latestProfile, "scouting")) setRetryAction("scouting", revalidateOnce);
    if (canReplayFarmModule(latestProfile, "harvest")) setRetryAction("harvest", revalidateOnce);
    if (canReplayFarmModule(latestProfile, "programs")) setRetryAction("programs", revalidateOnce);
    if (canReplayFarmModule(latestProfile, "notifications")) setRetryAction("notifications", revalidateOnce);
    if (canReplayFarmModule(latestProfile, "soil_rx")) setRetryAction("soilRx", revalidateOnce);
    return;
  }
  if (canReplayFarmModule(latestProfile, "fields")) { setRetryAction("fields", authorizedFarmRetry(latestProfile, "fields", actions.replayFieldsQueue)); setRetryAction("weather", authorizedFarmRetry(latestProfile, "fields", actions.replayFieldLocationQueue)) }
  if (canReplayFarmModule(latestProfile, "grain")) setRetryAction("grain", authorizedFarmRetry(latestProfile, "grain", actions.replayGrainQueue));
  if (canReplayFarmModule(latestProfile, "profitability")) setRetryAction("profitability", authorizedFarmRetry(latestProfile, "profitability", actions.replayProfitabilityQueue));
  if (canReplayFarmModule(latestProfile, "inventory")) setRetryAction("inventory", authorizedFarmRetry(latestProfile, "inventory", actions.replayInventoryQueue));
  if (canReplayFarmModule(latestProfile, "equipment")) setRetryAction("equipment_tasks", authorizedFarmRetry(latestProfile, "equipment", async () => { await actions.inspectEquipmentTasksQueue(); if (latestProfile.source === "live") await actions.generateDueEquipmentTasks() }));
  if (canReplayFarmModule(latestProfile, "field_log")) setRetryAction("fieldLog", authorizedFarmRetry(latestProfile, "field_log", actions.replayFieldLogQueue));
  if (canReplayFarmModule(latestProfile, "scouting")) setRetryAction("scouting", authorizedFarmRetry(latestProfile, "scouting", actions.replayScoutingQueue));
  if (canReplayFarmModule(latestProfile, "harvest")) setRetryAction("harvest", authorizedFarmRetry(latestProfile, "harvest", actions.replayHarvestQueue));
  if (canReplayFarmModule(latestProfile, "programs")) setRetryAction("programs", authorizedFarmRetry(latestProfile, "programs", () => replayProgramsThenGenerateDueItems(actions.replayProgramsQueue, latestProfile.source === "live" ? actions.generateDueProgramItems : undefined)));
  if (canReplayFarmModule(latestProfile, "notifications")) setRetryAction("notifications", authorizedFarmRetry(latestProfile, "notifications", actions.replayNotificationsQueue));
  if (actions.replaySoilRxQueue && canReplayFarmModule(latestProfile, "soil_rx")) setRetryAction("soilRx", authorizedFarmRetry(latestProfile, "soil_rx", actions.replaySoilRxQueue));
}

export interface FarmReplayWorkActions {
  replayFieldsQueue: typeof replayFieldsQueue;
  replayFieldLocationQueue: typeof replayFieldLocationQueue;
  replayProgramsQueue: typeof replayProgramsQueue;
  generateDueProgramItems: typeof generateDueProgramItems;
  replayHarvestQueue: typeof replayHarvestQueue;
  replayGrainQueue: typeof replayGrainQueue;
  replayInventoryQueue: typeof replayInventoryQueue;
  replayProfitabilityQueue: typeof replayProfitabilityQueue;
  inspectEquipmentTasksQueue: typeof inspectEquipmentTasksQueue;
  generateDueEquipmentTasks: typeof generateDueEquipmentTasks;
  replayFieldLogQueue: typeof replayFieldLogQueue;
  replayScoutingQueue: typeof replayScoutingQueue;
  replayNotificationsQueue: typeof replayNotificationsQueue;
  replaySoilRxQueue?: typeof replaySoilRxQueue;
}

const defaultFarmReplayWorkActions: FarmReplayWorkActions = {
  replayFieldsQueue,
  replayFieldLocationQueue,
  replayProgramsQueue,
  generateDueProgramItems,
  replayHarvestQueue,
  replayGrainQueue,
  replayInventoryQueue,
  replayProfitabilityQueue,
  inspectEquipmentTasksQueue,
  generateDueEquipmentTasks,
  replayFieldLogQueue,
  replayScoutingQueue,
  replayNotificationsQueue,
  replaySoilRxQueue,
};

export async function replayAuthorizedFarmWork(latestProfile: LoadedFarmAccessProfile, isCurrent: () => boolean = () => true, actions: FarmReplayWorkActions = defaultFarmReplayWorkActions) {
  if (!isCurrent()) throw new Error("Farm access validation was superseded.");
  const authorization = beginFarmReplayAuthorization(latestProfile);
  const verify = () => { authorization.verify(); if (!isCurrent()) throw new Error("Farm access validation was superseded."); };
  const replay = async (module: FarmAppModule, action: () => Promise<unknown>) => { verify(); if (canReplayFarmModule(latestProfile, module)) await action(); else clearSkippedFarmModuleStatus(module); verify(); };
  try {
    await replay("fields", actions.replayFieldsQueue);
    await replay("weather", actions.replayFieldLocationQueue);
    await replay("programs", actions.replayProgramsQueue);
    if (latestProfile.source === "live") await replay("programs", actions.generateDueProgramItems);
    await replay("harvest", actions.replayHarvestQueue);
    await replay("grain", actions.replayGrainQueue);
    await replay("inventory", actions.replayInventoryQueue);
    await replay("profitability", actions.replayProfitabilityQueue);
    await replay("equipment", actions.inspectEquipmentTasksQueue);
    if (latestProfile.source === "live") await replay("equipment", actions.generateDueEquipmentTasks);
    await replay("field_log", actions.replayFieldLogQueue);
    await replay("scouting", actions.replayScoutingQueue);
    await replay("notifications", actions.replayNotificationsQueue);
    if (actions.replaySoilRxQueue) await replay("soil_rx", actions.replaySoilRxQueue);
  } finally { authorization.end(); }
}

export interface FarmAccessGateDependencies {
  loadAccess: typeof loadFarmAccess;
  loadProfile: typeof loadFarmAccessProfile;
  replayWork: typeof replayAuthorizedFarmWork;
  installRetryActions: (latestProfile: LoadedFarmAccessProfile, revalidateAccess?: () => Promise<void>) => void;
  clearRetryActions: typeof clearFarmRetryActions;
  selectFarm: typeof selectFarm;
}

const defaultFarmAccessGateDependencies: FarmAccessGateDependencies = {
  loadAccess: loadFarmAccess,
  loadProfile: loadFarmAccessProfile,
  replayWork: replayAuthorizedFarmWork,
  installRetryActions: (latestProfile, revalidateAccess) => installFarmRetryActions(latestProfile, defaultFarmReplayWorkActions, setModuleSyncRetryAction, clearFarmRetryActions, revalidateAccess),
  clearRetryActions: clearFarmRetryActions,
  selectFarm,
};

async function restoreCurrentFarmAfterFailedSwitch(latestProfile: LoadedFarmAccessProfile, dependencies: FarmAccessGateDependencies, revalidateAccess?: () => Promise<void>) {
  const authorization = beginFarmReplayAuthorization(latestProfile);
  try {
    authorization.verify();
    dependencies.installRetryActions(latestProfile, revalidateAccess);
    authorization.verify();
    publishFarmReadyAuthorization(latestProfile);
  } finally {
    authorization.end();
  }
}

export function FarmAccessGateForUser({ children, user, dependencies = defaultFarmAccessGateDependencies, onSignOut }: { children: ReactNode; user: User; dependencies?: FarmAccessGateDependencies; onSignOut?: () => Promise<void> }) {
  const [state, setState] = useState<
    "checking" | "choose" | "ready" | "setup" | "blocked"
  >("checking");
  const [access, setAccess] = useState<FarmAccess | null>(null);
  const [profile, setProfile] = useState<LoadedFarmAccessProfile | null>(null);
  const [message, setMessage] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const mounted = useRef(true);
  const validationGate = useRef(createFarmAccessValidationGate());
  const openFarmRef = useRef<null | (() => Promise<FarmAccess["source"]>)>(null);
  const liveRevalidationRef = useRef<null | (() => Promise<void>)>(null);
  const blockedActionLock = useRef(createSubmitLock());
  const beginValidation = () => {
    const isLatestGeneration = validationGate.current.begin();
    return () => mounted.current && isLatestGeneration();
  };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; validationGate.current.invalidate(); };
  }, []);
  // Switching or losing the active farm invalidates any question asked about the previous farm.
  useEffect(() => { cancelPendingDialogs(); }, [access?.selectedFarmId]);
  useEffect(() => {
    let active = true;
    dependencies.clearRetryActions();
    const beginEffectValidation = () => {
      const isLatestGeneration = beginValidation();
      return () => active && isLatestGeneration();
    };
    const acceptValidatedAccess = async (latest: FarmAccess, isCurrent: () => boolean): Promise<FarmAccess["source"]> => {
      if (!isCurrent()) throw new Error("Farm access validation was superseded.");
      if (latest.userId !== user.id) throw new Error("Farm access validation no longer matches the signed-in account.");
      if (!latest.selectedFarmId) {
        setProfile(null);
        setAccess(latest);
        if (latest.farms.length) setState("choose");
        else if (user?.app_metadata.initial_farm_owner === true) setState("setup");
        else { setMessage("Crop RX needs to finish your farm setup."); setState("blocked"); }
        return latest.source;
      }
      const latestProfile = await dependencies.loadProfile(latest);
      if (!isCurrent()) throw new Error("Farm access validation was superseded.");
      if (latestProfile.userId !== user.id || latestProfile.farmId !== latest.selectedFarmId) throw new Error("Farm permissions no longer match the signed-in account or selected farm.");
      await dependencies.replayWork(latestProfile, isCurrent);
      if (!isCurrent()) throw new Error("Farm access validation was superseded.");
      dependencies.installRetryActions(latestProfile, liveRevalidationRef.current ?? undefined);
      publishFarmReadyAuthorization(latestProfile);
      setProfile(latestProfile);
      const acceptedSource = latest.source === "offline" || latestProfile.source === "offline" ? "offline" : "live";
      setAccess(acceptedSource === latest.source ? latest : { ...latest, source: acceptedSource });
      setState("ready");
      return acceptedSource;
    };
    const replayOnReconnect = async (showChecking = true, propagateFailure = false): Promise<FarmAccess["source"] | null> => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const isCurrent = beginEffectValidation();
        if (!user) return null;
        dependencies.clearRetryActions();
        setAccess(null); setProfile(null); if (showChecking) setState("checking");
        try {
          const latest = await dependencies.loadAccess(user.id, true);
          if (!isCurrent()) return null;
          return await acceptValidatedAccess(latest, isCurrent);
        }
        catch (error) {
          if (!isCurrent()) return null;
          const message = error instanceof Error ? error.message : "";
          const supersededBySibling = message === "Farm access changed while permissions were loading."
            || message === "Access to this farm changed while work was being saved. Nothing was queued or replayed.";
          if (attempt === 0 && supersededBySibling) continue;
          setMessage(farmerError(error, "open your farm"));
          setState("blocked");
          if (propagateFailure) throw error;
          return null;
        }
      }
      return null;
    };
    const openFarm = async () => {
      const source = await replayOnReconnect(false, true);
      if (!source) throw new Error("Farm access validation was superseded.");
      return source;
    };
    const retrySavedWork = async () => {
      const source = await openFarm();
      if (source !== "live") throw new TypeError("We could not reach Farm Rx. Check your signal and try again.");
    };
    openFarmRef.current = openFarm;
    liveRevalidationRef.current = retrySavedWork;
    const reconnect = () => { void replayOnReconnect(true) };
    window.addEventListener("online", reconnect);
    if (user) void replayOnReconnect(true);
    return () => {
      active = false;
      validationGate.current.invalidate();
      dependencies.clearRetryActions();
      if (openFarmRef.current === openFarm) openFarmRef.current = null;
      if (liveRevalidationRef.current === retrySavedWork) liveRevalidationRef.current = null;
      window.removeEventListener("online", reconnect);
    };
  }, [dependencies, user?.app_metadata.initial_farm_owner, user?.id]);
  const retryOpenFarm = async () => {
    if (!blockedActionLock.current.acquire()) return;
    setMessage("");
    setRetrying(true);
    try {
      const openFarm = openFarmRef.current;
      if (!openFarm) throw new Error("Farm access is not ready to retry.");
      await openFarm();
    } catch (error) {
      if (mounted.current) { setMessage(farmerError(error, "open your farm")); setState("blocked"); }
    } finally {
      setRetrying(false);
      blockedActionLock.current.release();
    }
  };
  const leaveBlockedFarm = async () => {
    if (!onSignOut || !blockedActionLock.current.acquire()) return;
    setMessage("");
    setSigningOut(true);
    try {
      await onSignOut();
    } catch {
      if (mounted.current) setMessage("Farm Rx could not sign you out right now. Please try again.");
    } finally {
      if (mounted.current) setSigningOut(false);
      blockedActionLock.current.release();
    }
  };
  const completeInitialFarmSetup = async () => {
    const isCurrent = beginValidation();
    const latest = await dependencies.loadAccess(user.id, true);
    let acceptedSource = latest.source;
    if (!isCurrent()) return;
    if (latest.userId !== user.id) throw new Error("Farm access validation no longer matches the signed-in account.");
    if (latest.selectedFarmId) {
      const latestProfile = await dependencies.loadProfile(latest);
      if (!isCurrent()) return;
      if (latestProfile.userId !== user.id || latestProfile.farmId !== latest.selectedFarmId) throw new Error("Farm permissions no longer match the signed-in account or selected farm.");
      await dependencies.replayWork(latestProfile, isCurrent);
      if (!isCurrent()) return;
      dependencies.installRetryActions(latestProfile, liveRevalidationRef.current ?? undefined);
      publishFarmReadyAuthorization(latestProfile);
      setProfile(latestProfile);
      if (latestProfile.source === "offline") acceptedSource = "offline";
    } else setProfile(null);
    setAccess(acceptedSource === latest.source ? latest : { ...latest, source: acceptedSource });
    setState(latest.selectedFarmId ? "ready" : "choose");
  };
  if (state === "checking")
    return (
      <main className="login-page">
        <p className="opening-farm">Opening your farm…</p>
      </main>
    );
  if (state === "setup")
    return <InitialFarmSetup onComplete={completeInitialFarmSetup} />;
  if (state === "choose" && access?.userId === user.id)
    return <main className="login-page"><section className="login-panel farm-choice" aria-labelledby="farm-choice-title"><h1 id="farm-choice-title">Choose a farm</h1><div className="farm-choice-list">{access.farms.map((farm) => <button className="primary-action" type="button" key={farm.id} onClick={() => { void selectFarm(user.id, farm.id).then(() => window.location.assign('/today')).catch((error) => { setMessage(farmerError(error, 'open this farm')); setState('blocked') }) }}>{farm.name}</button>)}</div><RevokedFarmRecovery userId={user.id} /></section></main>;
  if (state === "blocked")
    return (
      <main className="login-page">
        <section className="login-panel">
          <p className="opening-farm">{message}</p>
          <button className="primary-action" type="button" disabled={retrying || signingOut} onClick={() => { void retryOpenFarm() }}>
            {retrying ? "Trying again…" : "Try again"}
          </button>
          {onSignOut && <button className="secondary-action" type="button" disabled={retrying || signingOut} onClick={() => { void leaveBlockedFarm() }}>{signingOut ? "Signing out…" : "Sign out"}</button>}
          <RevokedFarmRecovery userId={user.id} />
        </section>
      </main>
    );
  if (access?.userId !== user.id || !access.selectedFarmId || profile?.userId !== user.id || profile.farmId !== access.selectedFarmId)
    return (
      <main className="login-page">
        <p className="opening-farm">Opening your farm…</p>
      </main>
    );
  const activeFarm = access.farms.find((farm) => farm.id === access.selectedFarmId);
  if (!activeFarm) return null;
  const chooseFarm = async (farmId: string) => {
    if (farmId === activeFarm.id) return;
    if (hasPendingFarmWork(user.id, activeFarm.id) && !(await confirmDialog({ title: `Switch away from ${activeFarm.name}?`, body: `Saved changes are still waiting for ${activeFarm.name}. They will stay with that farm and send when you come back.`, confirmLabel: "Switch farms", cancelLabel: "Stay here" }))) return;
    // Settings edits live in memory until their save runs: send them and wait while the old farm is still selected,
    // so each reaches the server or the durable queue for that farm before the context changes and the page reloads.
    // A save that failed, or one still running after the time limit, rejects here: the switch stops, the switcher
    // shows why (see farmerError), and the unsent work stays with the farm that is still selected.
    await settlePendingSettingsWork({ userId: user.id, farmId: activeFarm.id });
    try {
      await dependencies.selectFarm(user.id, farmId);
    } catch (error) {
      if (error instanceof FarmAccessStorageUnsafeError) {
        dependencies.clearRetryActions();
        setAccess(null);
        setProfile(null);
        setMessage(error.message);
        setState("blocked");
        throw error;
      }
      try {
        await restoreCurrentFarmAfterFailedSwitch(profile, dependencies, liveRevalidationRef.current ?? undefined);
      } catch (recoveryError) {
        dependencies.clearRetryActions();
        setAccess(null);
        setProfile(null);
        setMessage(farmerError(recoveryError, "restore your farm"));
        setState("blocked");
      }
      throw error;
    }
    window.location.assign('/today');
  };
  const checkSignal = async () => {
    const revalidate = liveRevalidationRef.current;
    if (!revalidate) throw new Error("Farm access is not ready to check the signal.");
    await revalidate();
  };
  return <FarmAccessProvider value={{ farms: access.farms, activeFarm, profile, source: access.source, chooseFarm, checkSignal }}>{children}</FarmAccessProvider>;
}

function InitialFarmSetup({ onComplete }: { onComplete: () => Promise<void> }) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitLock = useRef(createSubmitLock());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!submitLock.current.acquire()) return;
    try {
      setSubmitting(true);
      setError(null);
      const form = new FormData(event.currentTarget);
      await bootstrapInitialOwnerFarm({
        farmName: String(form.get("farmName") ?? ""),
        entityName: String(form.get("entityName") ?? ""),
        selectedEntityType: String(
          form.get("entityType") ?? "llc",
        ) as EntityType,
      });
      await onComplete();
    } catch (caught) {
      setError(farmerError(caught, "finish your setup"));
    } finally {
      submitLock.current.release();
      setSubmitting(false);
    }
  }
  return (
    <main className="login-page">
      <section className="login-panel" aria-labelledby="setup-title">
        <div className="login-brand">
          <h1 id="setup-title">Set up your farm</h1>
          <p>Tell us about your farm to get started.</p>
        </div>
        <form className="login-card" onSubmit={submit}>
          <label htmlFor="farmName">Farm name</label>
          <input id="farmName" name="farmName" required disabled={submitting} />
          <label htmlFor="entityName">Business name (as on your tax forms)</label>
          <input
            id="entityName"
            name="entityName"
            required
            disabled={submitting}
          />
          <label htmlFor="entityType">Business type</label>
          <select
            id="entityType"
            name="entityType"
            defaultValue="llc"
            disabled={submitting}
          >
            <option value="individual">Individual</option>
            <option value="sole_proprietorship">Sole proprietorship</option>
            <option value="partnership">Partnership</option>
            <option value="llc">LLC</option>
            <option value="corporation">Corporation</option>
            <option value="trust">Trust</option>
          </select>
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          <button
            className="primary-action"
            type="submit"
            disabled={submitting}
          >
            {submitting ? "Saving…" : "Save farm"}
          </button>
        </form>
      </section>
    </main>
  );
}

function NavItemLink({ item, onNavigate }: { item: NavigationItem; onNavigate?: () => void }) {
  const active = isNavActive(item.path, useLocation().pathname);
  return (
    <Link className={`nav-link${active ? " active" : ""}`} aria-current={active ? "page" : undefined} to={item.path} onClick={onNavigate}>
      <span className="nav-icon" aria-hidden="true">
        {item.icon}
      </span>
      <span>{item.label}</span>
    </Link>
  );
}

function Navigation({ className, items, onNavigate }: { className: string; items: NavigationItem[]; onNavigate?: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    const panel = list.current;
    const current = panel?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!panel || !current || onNavigate) return;
    const offset = current.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    if (offset < 0 || offset + current.offsetHeight > panel.clientHeight) panel.scrollTop += offset - panel.clientHeight / 2;
  }, [pathname, onNavigate]);
  return (
    <div className={className} ref={list}>
      {groups.map((group) => {
        const links = items.filter((item) => item.group === group);
        return links.length ? (
          <div className="nav-group" key={group}>
            <h2>{group}</h2>
            {links.map((item) => <NavItemLink key={item.path} item={item} onNavigate={onNavigate} />)}
          </div>
        ) : null;
      })}
    </div>
  );
}

function MobileNavigation() {
  const farmAccess = useFarmAccess();
  const { profile } = farmAccess;
  const location = useLocation();
  const [sheet, setSheet] = useState<"more" | "record" | null>(null);
  const bar = useRef<HTMLElement>(null);
  const moreOpen = sheet === "more";
  const recordOpen = sheet === "record";
  function closeSheet() {
    bar.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus({ preventScroll: true });
    setSheet(null);
  }
  useEffect(() => {
    if (!sheet) return;
    const desktop = window.matchMedia("(min-width: 768px)");
    const dismiss = () => setSheet(null);
    desktop.addEventListener("change", dismiss);
    return () => desktop.removeEventListener("change", dismiss);
  }, [sheet]);
  // Record opens the same tiles Today shows, loaded through the same pure reads; a member with no tiles has no button.
  const canRecord = todayRecordTiles(profile).length > 0;
  const allowed = allowedNavigation(farmAccess);
  const mobilePrimaryNavigation = mobilePrimaryOrder.flatMap((path) => allowed.filter((item) => item.path === path)).slice(0, mobilePrimaryCount);
  const mobileMoreNavigation = allowed.filter((item) => !mobilePrimaryNavigation.includes(item));
  const moreActive = mobileMoreNavigation.some((item) => isNavActive(item.path, location.pathname));
  // A route change means the view that asked a question is gone; drop the question with it.
  useEffect(() => { setSheet(null); cancelPendingDialogs(); }, [location.pathname]);
  useEffect(() => () => cancelPendingDialogs(), []);
  return (
    <div className="mobile-navigation" onKeyDown={(event) => {
      if (sheet && event.key === "Escape") closeSheet();
    }} onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setSheet(null);
    }}>
      {sheet && <div className="mobile-shade" aria-hidden="true" onClick={closeSheet} />}
      {recordOpen && canRecord && (
        // The sheet's chunk loads outside the route boundary, so a persistent chunk failure is caught here and shown as the same
        // retry screen in the sheet's own frame, never left to blank the shell. Closing and reopening the sheet resets it.
        <LazyRouteErrorBoundary className="mobile-more-menu mobile-record-menu">
          <Suspense fallback={<section className="mobile-more-menu mobile-record-menu" id="mobile-record-menu" aria-label="Record"><p className="loading-state" role="status">Opening Record…</p></section>}>
            <RecordSheet repositories={{ fieldsRepository, equipmentTasksRepository, notificationsRepository, inventoryRepository, programsRepository, grainRepository: grainServices.grainRepository }} onClose={closeSheet} />
          </Suspense>
        </LazyRouteErrorBoundary>
      )}
      {moreOpen && (
        <section className="mobile-more-menu" id="mobile-more-menu" aria-label="More Farm Rx destinations">
          <header><strong>More</strong><button type="button" autoFocus onClick={closeSheet} aria-label="Close more navigation">Close</button></header>
          <Navigation className="mobile-more-grid" items={mobileMoreNavigation} onNavigate={() => setSheet(null)} />
        </section>
      )}
      <nav ref={bar} className="mobile-nav" aria-label="Farm Rx navigation">
        <div className="mobile-nav-list">
          {mobilePrimaryNavigation.map((item) => <NavItemLink key={item.path} item={item} />)}
          {canRecord && (
            <button className={`nav-link mobile-record-toggle${recordOpen ? " active" : ""}`} type="button" aria-expanded={recordOpen} aria-controls="mobile-record-menu" onClick={() => setSheet(recordOpen ? null : "record")}>
              <span className="nav-icon" aria-hidden="true"><NavGlyph d="M12 5v14M5 12h14" /></span>
              <span>Record</span>
            </button>
          )}
          <button className={`nav-link mobile-more-toggle${moreOpen || (!recordOpen && moreActive) ? " active" : ""}`} type="button" aria-expanded={moreOpen} aria-controls="mobile-more-menu" onClick={() => setSheet(moreOpen ? null : "more")}>
            <span className="nav-icon" aria-hidden="true"><NavGlyph d="M5 12h.01M12 12h.01M19 12h.01" /></span>
            <span>More</span>
          </button>
        </div>
      </nav>
    </div>
  );
}

function LoginPage() {
  const { phase, session, user, signIn, completePasswordRecoveryCleanup, requestPasswordReset } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const recoveryCompleted = new URLSearchParams(location.search).get('recoveryComplete') === '1';
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgotPassword, setForgotPassword] = useState(
    () => passwordEmailDeliveryEnabled && (
      (location.state as { forgotPassword?: boolean } | null)?.forgotPassword === true
      || new URLSearchParams(location.search).get('forgotPassword') === '1'
    ),
  );
  const [resetResponse, setResetResponse] = useState<string | null>(null);
  const signInLock = useRef(createSubmitLock());
  const recoveryCompletionStarted = useRef(false);
  const recoveryCompletionAuthority = useRef<string | null | undefined>(undefined);
  const [recoveryCompletionAttempt, setRecoveryCompletionAttempt] = useState(0);
  const [recoveryCompletionError, setRecoveryCompletionError] = useState(false);

  useEffect(() => {
    if (!recoveryCompleted || phase === 'restoring' || recoveryCompletionStarted.current) return;
    recoveryCompletionStarted.current = true;
    setRecoveryCompletionError(false);
    recoveryCompletionAuthority.current ??= passwordRecoveryCleanupAuthority(window.localStorage, session, user?.id, Date.now());
    if (!recoveryCompletionAuthority.current) {
      navigate('/login', { replace: true });
      return;
    }
    void completePasswordRecoveryCleanup(recoveryCompletionAuthority.current)
      .then(() => navigate('/login', { replace: true }))
      .catch(() => setRecoveryCompletionError(true));
  }, [completePasswordRecoveryCleanup, navigate, phase, recoveryCompleted, recoveryCompletionAttempt, session, user?.id]);

  if (recoveryCompleted) {
    return <main className="login-page"><section className="login-panel" aria-labelledby="recovery-completion-title">
      <div className="login-brand"><div className="rx-mark" aria-hidden="true">℞</div><h1 id="recovery-completion-title">Securing your sign-in</h1><p>Farm records made clear.</p></div>
      <div className="login-card">
        {recoveryCompletionError
          ? <><p className="auth-error" role="alert">Farm Rx could not clear the previous sign-in on this device. Try again before signing in with your new password.</p><button className="primary-action" type="button" onClick={() => { recoveryCompletionStarted.current = false; setRecoveryCompletionAttempt((attempt) => attempt + 1) }}>Try again</button></>
          : <p className="opening-farm" role="status">Clearing the previous sign-in…</p>}
      </div>
    </section></main>;
  }

  if (phase === "restoring")
    return (
      <main className="login-page">
        <p className="opening-farm">Opening your farm…</p>
      </main>
    );
  if (phase === "signed_in" && !forgotPassword) {
    const from = (location.state as { from?: string } | null)?.from;
    return (
      <Navigate
        to={from?.startsWith("/") && !from.startsWith("//") ? from : "/today"}
        replace
      />
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!signInLock.current.acquire()) return;
    try {
      setSubmitting(true);
      setError(null);
      const form = new FormData(event.currentTarget);
      await signIn(
        String(form.get("email") ?? ""),
        String(form.get("password") ?? ""),
      );
      const from = (location.state as { from?: string } | null)?.from;
      navigate(
        from?.startsWith("/") && !from.startsWith("//") ? from : "/today",
        { replace: true },
      );
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message.toLowerCase() : "";
      if (
        /invalid login credentials|invalid.*password|invalid.*email/.test(
          message,
        )
      )
        setError(
          "That email or password did not work. Check both and try again.",
        );
      else if (/rate limit|too many requests/.test(message))
        setError("Too many tries. Wait a few minutes, then try again.");
      else if (/network|fetch|timeout|timed out|connection/.test(message))
        setError(
          "We could not reach Farm Rx. Check your signal and try again.",
        );
      else
        setError("Farm Rx could not sign you in right now. Please try again.");
    } finally {
      setSubmitting(false);
      signInLock.current.release();
    }
  }

  async function handlePasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!passwordEmailDeliveryEnabled) return;
    if (!signInLock.current.acquire()) return;
    try {
      setSubmitting(true);
      setError(null);
      const form = new FormData(event.currentTarget);
      setResetResponse(await requestPasswordReset(String(form.get('email') ?? '')));
    } catch (error) {
      // A local fail-closed preflight is safe to name; provider/account
      // outcomes remain deliberately non-enumerating.
      if (isPasswordRecoveryStorageError(error)) {
        setResetResponse(null);
        setError(passwordRecoveryStorageErrorMessage);
      } else {
        setResetResponse(passwordResetPublicResponse);
      }
    } finally {
      setSubmitting(false);
      signInLock.current.release();
    }
  }

  return (
    <main className="login-page">
      <section className="login-panel" aria-labelledby="login-title">
        <div className="login-brand">
          <div className="rx-mark" aria-hidden="true">
            ℞
          </div>
          <h1 id="login-title">
            Farm <span>Rx</span>
          </h1>
          <p>Farm records made clear.</p>
        </div>
        {forgotPassword ? <form key="password-reset" className="login-card" onSubmit={handlePasswordReset}>
          <h2>Reset your password</h2>
          <p>Enter your email and we’ll send a link to choose a new password.</p>
          <label htmlFor="reset-email">Email address</label>
          <input id="reset-email" name="email" type="email" autoComplete="email" placeholder="you@farm.com" required disabled={submitting || Boolean(resetResponse)} />
          {resetResponse && <p className="reset-confirmation" role="status">{resetResponse}</p>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="primary-action" type="submit" disabled={submitting || Boolean(resetResponse)}>{submitting ? 'Sending…' : 'Send reset link'}</button>
          <button className="auth-link" type="button" onClick={() => { setForgotPassword(false); setError(null); setResetResponse(null) }} disabled={submitting}>Back to sign in</button>
        </form> : <form key="sign-in" className="login-card" onSubmit={handleSubmit}>
          <label htmlFor="email">Email address</label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@farm.com"
            required
            disabled={submitting}
          />
          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            placeholder="Enter your password"
            required
            disabled={submitting}
          />
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          {(location.state as { expired?: boolean } | null)?.expired &&
            !error && (
              <p className="auth-error" role="alert">
                Your sign-in ended. Please sign in again.
              </p>
            )}
          <button
            className="primary-action"
            type="submit"
            disabled={submitting}
          >
            {submitting ? "Signing in…" : "Sign in"}
          </button>
          {passwordEmailDeliveryEnabled
            ? <button className="auth-link" type="button" onClick={() => { setForgotPassword(true); setError(null) }} disabled={submitting}>Forgot password?</button>
            : <p className="auth-help">Need password help? Contact your Crop RX representative.</p>}
        </form>}
        <p className="slogan">INNOVATIVE SOLUTIONS. UNMATCHED RESULTS.</p>
        <CropRxCredit />
      </section>
    </main>
  );
}

function UpdatePasswordPage() {
  const { passwordRecoveryPhase, updatePassword, cancelPasswordRecovery } = useAuth();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const updateLock = useRef(createSubmitLock());
  const validationMessage = passwordValidationMessage(password, confirmation);
  const strength = passwordStrength(password);
  const signInUrl = passwordRecoveryExitUrl(window.location);
  const requestNewLinkUrl = passwordRecoveryExitUrl(window.location, 'request-new-link');
  const recoveryCompleteUrl = passwordRecoveryExitUrl(window.location, 'completed');

  useEffect(() => {
    if (passwordRecoveryPhase === 'complete' || passwordRecoveryPhase === 'complete_with_warning') window.location.replace(recoveryCompleteUrl);
  }, [passwordRecoveryPhase, recoveryCompleteUrl]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (validationMessage || !updateLock.current.acquire()) return;
    try {
      setSubmitting(true);
      setError(null);
      await updatePassword(password);
    } catch (caught) {
      setError(farmerError(caught, 'update your password'));
    } finally {
      setSubmitting(false);
      updateLock.current.release();
    }
  }

  async function cancelRecovery() {
    if (!updateLock.current.acquire()) return;
    try {
      setSubmitting(true);
      setError(null);
      await cancelPasswordRecovery();
      window.location.replace(signInUrl);
    } catch (caught) {
      setError(farmerError(caught, 'cancel password recovery'));
      setSubmitting(false);
      updateLock.current.release();
    }
  }

  return <main className="login-page"><section className="login-panel" aria-labelledby="update-password-title">
    <div className="login-brand"><div className="rx-mark" aria-hidden="true">℞</div><h1 id="update-password-title">Choose a new password</h1><p>Keep your Farm Rx account secure.</p></div>
    {passwordRecoveryPhase === 'checking' && <p className="opening-farm" role="status">Checking your password-reset link…</p>}
    {passwordRecoveryPhase === 'invalid' && <div className="login-card"><p className="auth-error" role="alert">This password-reset link is invalid, expired, already used, or was interrupted when the page closed or refreshed. Request a fresh link or contact your Crop RX representative.</p><a className="primary-action" href={passwordEmailDeliveryEnabled ? requestNewLinkUrl : signInUrl}>{passwordEmailDeliveryEnabled ? 'Request a new link' : 'Return to sign in'}</a></div>}
    {passwordRecoveryPhase === 'complete' && <div className="login-card"><p className="reset-confirmation" role="status">Your password has been updated. Sign in with your new password.</p><a className="primary-action" href={recoveryCompleteUrl}>Go to sign in</a></div>}
    {passwordRecoveryPhase === 'complete_with_warning' && <div className="login-card"><p className="auth-error" role="alert">Your password was updated, but this device could not completely clear the reset session. Close every Farm Rx tab, reopen the app, and sign in with your new password. If that still fails, contact your Farm Rx administrator.</p><a className="primary-action" href={recoveryCompleteUrl}>Go to sign in</a></div>}
    {passwordRecoveryPhase === 'ready' && <form className="login-card" onSubmit={submit}>
      <p className="auth-help" role="note">For your security, keep this page open until your password is updated. Closing or refreshing it invalidates this reset session.</p>
      <label htmlFor="new-password">New password</label>
      <input id="new-password" name="password" type="password" autoComplete="new-password" minLength={minimumPasswordLength} required value={password} onChange={(event) => setPassword(event.target.value)} disabled={submitting} />
      <p className={`password-strength ${strength}`} aria-live="polite">{strength === 'too_short' ? `Use at least ${minimumPasswordLength} characters.` : strength === 'strong' ? 'Strong password.' : 'Good length. Add a mix of letters, numbers, or symbols to make it stronger.'}</p>
      <label htmlFor="confirm-password">Confirm new password</label>
      <input id="confirm-password" name="confirmation" type="password" autoComplete="new-password" minLength={minimumPasswordLength} required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} disabled={submitting} />
      {validationMessage && confirmation && <p className="auth-error" role="alert">{validationMessage}</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button className="primary-action" type="submit" disabled={submitting || Boolean(validationMessage)}>{submitting ? 'Updating…' : 'Update password'}</button>
      <button className="auth-link" type="button" disabled={submitting} onClick={() => { void cancelRecovery() }}>Cancel and return to sign in</button>
    </form>}
  </section></main>
}

export function App() {
  return (<>
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/update-password" element={<UpdatePasswordPage />} />
      <Route
        path="/*"
        element={
          <RequireSession>
            <FarmAccessGate>
              <AppLayout />
            </FarmAccessGate>
          </RequireSession>
        }
      />
    </Routes>
    <ConfirmDialogHost />
  </>);
}
