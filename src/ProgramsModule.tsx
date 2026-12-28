import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { confirmDialog, promptDialog } from "./components/ConfirmDialog";
import { focusReminder } from "./lib/focusReminder";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import {
  canEditPrograms,
  canonicalProgramInventoryProduct,
  confirmedProgramInventoryActuals,
  defaultProgramApplyRecordChoice,
  formatProgramInventoryQuantity,
  parseProgramInventoryQuantityInput,
  PROGRAM_INVENTORY_QUANTITY_MAX,
  roundDecimalHalfUp,
  validateActualProgramProducts,
  validateProgramDraft,
  programApplyConfirmation,
  validateProgramPassDraft,
  validateProgramProductDraft,
  type ActualProgramProduct,
  type AssignedProgramPass,
  type CropAssignmentChoice,
  type Program,
  type ProgramApplicationLink,
  type ProgramApplicationRecord,
  type ProgramApplyRecordChoice,
  type ProgramAssignment,
  type ProgramCropCostRollup,
  type ProgramInventoryProduct,
  type ProgramDraft,
  type ProgramPass,
  type ProgramPassDraft,
  type ProgramProductDraft,
  type ProgramsRepository,
  uuid,
} from "./data/programs";
import { farmerError } from "./lib/farmerErrors";
import { farmLocalCalendarDate } from "./data/farmDates";
import { createSubmitLock, createSubmitLockMap } from "./lib/submitLock";
import { formatFarmDate } from "./lib/farmDate";
import { evaluateSprayWindow, isActionablyFresh, weatherService } from "./data/weatherService";
import { WeatherCredit } from "./components/WeatherCredit";
const emptyProgram = (): ProgramDraft => ({
  id: null,
  name: "",
  program_kind: null,
  commodity_id: null,
  crop_year: null,
  notes: null,
});
const emptyPass = (): ProgramPassDraft => ({
  id: null,
  name: "",
  pass_type: "pre",
  activity_type: "spray",
  timing_label: null,
  target_date: null,
  planting_offset_days: null,
  reminder_lead_days: 3,
  notes: null,
});
const emptyProduct = (): ProgramProductDraft => ({
  id: null,
  product_name: "",
  rate_text: "",
  unit_text: "",
  estimated_cost_per_acre: null,
  notes: null,
});
const noDueItems = async () => "skipped";
export function ProgramsPage({
  repository,
  generateDueItems = noDueItems,
}: {
  repository: ProgramsRepository;
  generateDueItems?: () => Promise<unknown>;
}) {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const applicationId = searchParams.get("application");
  const clearApplicationHandoff = () => navigate(location.pathname, { replace: true });
  const [programs, setPrograms] = useState<Program[]>([]);
  const [assignments, setAssignments] = useState<ProgramAssignment[]>([]);
  const [crops, setCrops] = useState<CropAssignmentChoice[]>([]);
  const [applicationRecords, setApplicationRecords] = useState<
    import("./data/programs").ProgramApplicationRecord[]
  >([]);
  const [costRollups, setCostRollups] = useState<
    import("./data/programs").ProgramCropCostRollup[]
  >([]);
  const [inventoryProducts, setInventoryProducts] = useState<ProgramInventoryProduct[]>([]);
  const [role, setRole] = useState("read_only");
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Program | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"templates" | "assign" | "progress">(() =>
    searchParams.has("pass") || searchParams.has("application") ? "progress" : "templates",
  );
  useEffect(() => {
    if (searchParams.has("pass") || searchParams.has("application")) setView("progress");
  }, [location.key]);
  const reload = async () => {
    setLoading(true);
    try {
      const data = await repository.getData(showArchived);
      setPrograms(data.programs);
      setAssignments(data.assignments);
      setCrops(data.cropAssignments);
      setApplicationRecords(data.applicationRecords);
      setCostRollups(data.cropCostRollups);
      setInventoryProducts(data.inventoryProducts);
      setRole(data.viewer.role);
      setError(null);
      setLoadFailed(false);
    } catch (caught) {
      setError(farmerError(caught, "open programs"));
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void reload();
  }, [showArchived]);
  useEffect(() => {
    if (view === "progress") void generateDueItems().catch(() => undefined);
  }, [view, generateDueItems]);
  if (loading)
    return (
      <section className="page programs-page">
        <p className="loading-state" role="status">
          Loading programs…
        </p>
      </section>
    );
  if (loadFailed && !programs.length && !assignments.length && !crops.length)
    return (
      <section className="page programs-page">
        <section className="empty-state">
          <h1>Programs could not open.</h1>
          <p role="alert">{error ?? "Check your signal and try again."}</p>
          <button className="primary-action" onClick={() => void reload()}>
            Try again
          </button>
        </section>
        {applicationId && <ApplicationHandoffNotice handoff={{ status: "failed" }} clear={clearApplicationHandoff} retry={() => void reload()} />}
      </section>
    );
  if (editing)
    return (
      <ProgramBuilder
        program={editing}
        canEdit={canEditPrograms(role as never)}
        repository={repository}
        onDone={async () => {
          setEditing(null);
          await reload();
        }}
      />
    );
  const editable = canEditPrograms(role as never);
  const applicationHandoff = resolveApplicationHandoff({
    applicationId,
    loadFailed,
    editable,
    records: applicationRecords,
    crops,
    assignments,
  });
  const startNewProgram = () =>
    setEditing({
      ...emptyProgram(),
      id: crypto.randomUUID(),
      farm_id: "",
      revision: 1,
      is_archived: false,
      passes: [],
    });
  const emptyTrackerAction: SeasonTrackerEmptyAction | null = !editable
    ? null
    : programs.every((program) => program.is_archived)
      ? {
          hint: "Add a program first, then assign it to a field crop.",
          label: "Add a program",
          run: startNewProgram,
        }
      : crops.length === 0
        ? {
            hint: "Add a field and its crop first, then assign a program to it.",
            label: "Add a field",
            run: () => navigate("/fields"),
          }
        : programs.some((program) =>
              crops.some((crop) => programFitsCrop(program, crop)),
            )
          ? {
              hint: "Assign a program to a field crop to start tracking the season here.",
              label: "Assign a program to a field",
              run: () => setView("assign"),
            }
          : {
              hint: "None of your programs matches a field crop's crop and year yet. Add a program for the crop you grow, then assign it.",
              label: "Add a program",
              run: startNewProgram,
            };
  const tabs = (
    <div className="program-tabs" role="group" aria-label="Program sections">
      <button
        aria-pressed={view === "templates"}
        className={view === "templates" ? "selected" : ""}
        onClick={() => setView("templates")}
      >
        My programs
      </button>
      <button
        aria-pressed={view === "assign"}
        className={view === "assign" ? "selected" : ""}
        onClick={() => setView("assign")}
      >
        Assign to fields
      </button>
      <button
        aria-pressed={view === "progress"}
        className={view === "progress" ? "selected" : ""}
        onClick={() => setView("progress")}
      >
        Season progress
      </button>
    </div>
  );
  if (view === "assign")
    return (
      <section className="page programs-page">
        <header className="page-heading">
          <div>
            <h1>Assign to fields</h1>
            <p>Pick a program, then pick the fields that get it.</p>
          </div>
        </header>
        {tabs}
        {error && <p className="form-error">{error}</p>}
        <AssignmentPicker
          programs={programs}
          crops={crops}
          assignments={assignments}
          canEdit={editable}
          repository={repository}
          onChanged={reload}
        />
      </section>
    );
  if (view === "progress")
    return (
      <section className="page programs-page">
        <header className="page-heading">
          <div>
            <h1>Season progress</h1>

          </div>
        </header>
        {tabs}
        {error && <p className="form-error">{error}</p>}
        {applicationId && <ApplicationHandoffNotice handoff={applicationHandoff} clear={clearApplicationHandoff} retry={() => void reload()} />}
        {searchParams.has("pass") && !assignments.some((a) => a.passes.some((pass) => pass.id === searchParams.get("pass"))) && (
          <p role="status">This pass isn’t on your current list. Check the farm and season, or choose another pass below.</p>
        )}
        <SeasonTracker
          assignments={assignments}
          programs={programs}
          applicationRecords={applicationRecords}
          costRollups={costRollups}
          inventoryProducts={inventoryProducts}
          applicationHandoff={applicationHandoff?.status === "ready" ? applicationHandoff : null}
          canEdit={editable}
          repository={repository}
          onChanged={reload}
          emptyAction={emptyTrackerAction}
        />
      </section>
    );
  return (
    <section className="page programs-page">
      <header className="page-heading programs-heading">
        <div>
          <h1>Programs</h1>
          <p>Plan your passes once, then mark them done in the field.</p>
        </div>
        {editable && (
          <button
            className="primary-action"
            onClick={startNewProgram}
          >
            New program
          </button>
        )}
      </header>
      {tabs}
      {error && <p className="form-error">{error}</p>}
      <label className="program-archived">
        <input
          type="checkbox"
          checked={showArchived}
          onChange={(event) => setShowArchived(event.target.checked)}
        />{" "}
        Show archived programs
      </label>
      {showArchived && (
        <p className="panel-note">
          Archived programs stay in your history and cannot be changed.
        </p>
      )}
      {!programs.length ? (
        <section className="empty-state">
          <h2>No programs yet.</h2>
          <p>
            Add a program now, then put in the passes you plan to make this
            season.
          </p>
          {editable && (
            <button className="primary-action" type="button" onClick={startNewProgram}>
              Add a program
            </button>
          )}
        </section>
      ) : (
        <div className="program-list">
          {programs.map((program) => (
            <article
              className={`program-card${program.is_archived ? " archived" : ""}`}
              key={program.id}
            >
              <div>
                <div className="program-card-title">
                  <h2>{program.name}</h2>
                  {program.program_kind && (
                    <span className={`program-kind ${program.program_kind}`}>
                      {program.program_kind}
                    </span>
                  )}
                  {program.is_archived && (
                    <span className="program-kind archived-badge">
                      Archived — view only
                    </span>
                  )}
                </div>
                <p>
                  {program.passes.length} planned pass
                  {program.passes.length === 1 ? "" : "es"}
                  {program.crop_year ? ` · ${program.crop_year}` : ""}
                </p>
                {program.pending && (
                  <p className="pending-note" role="status">
                    Saved on this phone. It will sync when you have signal.
                  </p>
                )}
              </div>
              <button
                className="secondary-action"
                onClick={() => setEditing(program)}
              >
                {program.is_archived ? "Open history" : "Open"}
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

type ApplicationHandoff =
  | { status: "ready"; record: ProgramApplicationRecord; cropLabel: string; candidatePassIds: string[] }
  | { status: "failed" | "unavailable" | "wrong-scope" | "not-completed" | "no-permission" | "no-matches"; record?: ProgramApplicationRecord }
  | { status: "already-linked"; record: ProgramApplicationRecord; passName: string; cropLabel: string };

function resolveApplicationHandoff({ applicationId, loadFailed, editable, records, crops, assignments }: {
  applicationId: string | null;
  loadFailed: boolean;
  editable: boolean;
  records: ProgramApplicationRecord[];
  crops: CropAssignmentChoice[];
  assignments: ProgramAssignment[];
}): ApplicationHandoff | null {
  if (!applicationId) return null;
  if (loadFailed) return { status: "failed" };
  if (!uuid.test(applicationId)) return { status: "unavailable" };
  const record = records.find((item) => item.id === applicationId);
  if (!record) return { status: "unavailable" };
  const crop = crops.find((item) => item.id === record.crop_assignment_id && item.farm_id === record.farm_id);
  if (!crop) return { status: "wrong-scope" };
  if (record.status !== "completed") return { status: "not-completed", record };
  const linked = assignments
    .filter((assignment) => assignment.farm_id === record.farm_id && assignment.id === record.crop_assignment_id)
    .flatMap((assignment) => assignment.passes)
    .find((pass) => pass.application_record_id === record.id);
  if (linked) return { status: "already-linked", record, passName: linked.name, cropLabel: cropLabel(crop) };
  if (!editable) return { status: "no-permission", record };
  const candidatePassIds = assignments
    .filter((assignment) => assignment.farm_id === record.farm_id && assignment.id === record.crop_assignment_id && assignment.assignment_status === "active" && !assignment.pending)
    .flatMap((assignment) => assignment.passes)
    .filter((pass) => pass.activity_type === "spray" && pass.status === "planned" && pass.application_record_id === null && !pass.pending)
    .map((pass) => pass.id);
  return candidatePassIds.length
    ? { status: "ready", record, cropLabel: cropLabel(crop), candidatePassIds }
    : { status: "no-matches", record };
}

function ApplicationHandoffNotice({ handoff, clear, retry }: { handoff: ApplicationHandoff | null; clear: () => void; retry: () => void }) {
  if (!handoff) return null;
  const details = handoff.record
    ? `Completed spray · ${formatFarmDate(handoff.record.application_date)} · ${handoff.record.applied_acres} acres`
    : null;
  let message: string;
  if (handoff.status === "ready") message = `${handoff.cropLabel}. Choose the program pass that matches this spray. Farm Rx will attach the existing completed record; saving the pass will not create another spray record or take inventory out a second time.`;
  else if (handoff.status === "failed") message = "Farm Rx could not check this spray record. Check your connection, try again, or clear the link.";
  else if (handoff.status === "unavailable") message = "This completed spray record is not available in the current farm. Refresh the page or clear the link.";
  else if (handoff.status === "wrong-scope") message = "This spray record does not match a crop in the current farm, so it cannot be linked here.";
  else if (handoff.status === "not-completed") message = "This spray record is still a draft. Complete it in Inventory before linking it to a program pass.";
  else if (handoff.status === "no-permission") message = "You can view season progress, but your farm role cannot link this spray record.";
  else if (handoff.status === "already-linked") message = `This spray record is already linked to ${handoff.passName} on ${handoff.cropLabel}. No second link was made.`;
  else message = "There is no unlinked planned spray pass for this record’s crop. Clear the link to view all season progress.";
  return <section className="inventory-panel" aria-label="Completed spray handoff">
    <div className="card-heading">Link completed spray to a program</div>
    {details && <p><strong>{details}</strong></p>}
    <p role="status">{message}</p>
    {handoff.status === "failed" && <button className="secondary-action" type="button" onClick={retry}>Try again</button>}
    <button className="secondary-action" type="button" onClick={clear}>Clear spray link</button>
  </section>;
}

function ProgramBuilder({
  program,
  canEdit,
  repository,
  onDone,
}: {
  program: Program;
  canEdit: boolean;
  repository: ProgramsRepository;
  onDone: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<ProgramDraft>({
    id: program.id,
    name: program.name,
    program_kind: program.program_kind,
    commodity_id: program.commodity_id,
    crop_year: program.crop_year,
    notes: program.notes,
  });
  const [passes, setPasses] = useState<ProgramPass[]>(program.passes);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newPass, setNewPass] = useState(false);
  const programLock = useRef(createSubmitLock());
  const passOrderLock = useRef(createSubmitLock());
  const editable = canEdit && !program.is_archived;
  const orderedPasses = [...passes].sort((a, b) => a.sequence - b.sequence);
  async function refreshPasses() {
    const data = await repository.getData(true);
    const canonical = data.programs.find((item) => item.id === program.id);
    if (!canonical)
      throw new Error(
        "Farm Rx could not reload this program. Please reopen it and try again.",
      );
    setPasses(canonical.passes);
    setError(null);
  }
  async function saveProgram(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validation = validateProgramDraft(draft);
    if (validation) {
      setError(validation);
      return;
    }
    if (!programLock.current.acquire()) return;
    setSaving(true);
    try {
      await repository.saveProgram(draft);
      await onDone();
    } catch (caught) {
      setError(farmerError(caught, "save this program"));
    } finally {
      programLock.current.release();
      setSaving(false);
    }
  }
  async function archive() {
    // Hold the lock while the question is open so a second tap cannot queue a
    // second archive behind the first answer.
    if (!programLock.current.acquire()) return;
    if (!(await confirmDialog({ title: `Archive ${program.name}?`, body: "It comes off your active list and stays in your history.", confirmLabel: "Archive program" }))) {
      programLock.current.release();
      return;
    }
    setSaving(true);
    try {
      await repository.deleteProgram(program.id);
      await onDone();
    } catch (caught) {
      setError(farmerError(caught, "archive this program"));
    } finally {
      programLock.current.release();
      setSaving(false);
    }
  }
  async function move(pass: ProgramPass, direction: -1 | 1) {
    if (!passOrderLock.current.acquire()) return;
    const index = orderedPasses.findIndex((item) => item.id === pass.id);
    const other = orderedPasses[index + direction];
    if (!other) return passOrderLock.current.release();
    const ordered = orderedPasses.map((item) => item.id);
    [ordered[index], ordered[index + direction]] = [
      ordered[index + direction],
      ordered[index],
    ];
    try {
      await repository.reorderProgramPasses(program.id, ordered);
      await refreshPasses();
    } catch (caught) {
      setError(farmerError(caught, "move this pass"));
    } finally {
      passOrderLock.current.release();
    }
  }
  return (
    <section className="page programs-page">
      <header className="page-heading programs-heading">
        <div>
          <button className="text-action" onClick={() => void onDone()}>
            ← My programs
          </button>
          <h1>{program.name || "New program"}</h1>
          <p>
            {program.is_archived
              ? "Archived program — view only."
              : "Type in the product names, rates, and units you plan to use."}
          </p>
        </div>
      </header>
      {error && <p className="form-error">{error}</p>}
      <form className="program-form" onSubmit={saveProgram}>
        <label>
          Program name
          <input
            value={draft.name}
            maxLength={160}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            disabled={!editable || saving}
          />
        </label>
        <label>
          Program type
          <select
            value={draft.program_kind ?? ""}
            onChange={(e) =>
              setDraft({
                ...draft,
                program_kind: (e.target.value ||
                  null) as ProgramDraft["program_kind"],
              })
            }
            disabled={!editable || saving}
          >
            <option value="">Not set</option>
            <option value="chemical">Chemical</option>
            <option value="fertility">Fertility</option>
            <option value="fungicide">Fungicide</option>
            <option value="other">Other</option>
          </select>
        </label>
        <label>
          Crop year{" "}
          <input
            type="number"
            min="1900"
            max="2200"
            value={draft.crop_year ?? ""}
            onChange={(e) =>
              setDraft({
                ...draft,
                crop_year: e.target.value ? Number(e.target.value) : null,
              })
            }
            disabled={!editable || saving}
          />
        </label>
        <label className="wide">
          Notes
          <textarea
            value={draft.notes ?? ""}
            maxLength={4000}
            onChange={(e) =>
              setDraft({ ...draft, notes: e.target.value || null })
            }
            disabled={!editable || saving}
          />
        </label>
        <div className="program-actions">
          {editable && (
            <button className="primary-action" disabled={saving}>
              {saving ? "Saving…" : "Save program"}
            </button>
          )}
          {editable && program.farm_id && (
            <button
              className="danger-action secondary-action"
              type="button"
              onClick={() => void archive()}
              disabled={saving}
            >
              Archive program
            </button>
          )}
        </div>
      </form>
      {program.farm_id && (
        <section className="passes-panel">
          <header>
            <h2>Passes</h2>
            {editable && (
              <button
                className="primary-action"
                onClick={() => setNewPass(true)}
              >
                Add pass
              </button>
            )}
          </header>
          {newPass && (
            <PassEditor
              programId={program.id}
              pass={null}
              repository={repository}
              afterId={orderedPasses.at(-1)?.id ?? null}
              onSaved={async () => {
                await refreshPasses();
                setNewPass(false);
              }}
              onCancel={() => setNewPass(false)}
            />
          )}
          {!passes.length && !newPass && (
            <p className="card-empty">
              No passes yet. Add the first pass you plan to make.
            </p>
          )}
          {orderedPasses.map((pass, index) => (
            <PassCard
              key={pass.id}
              pass={pass}
              first={index === 0}
              last={index === orderedPasses.length - 1}
              afterId={index ? orderedPasses[index - 1].id : null}
              canEdit={editable}
              repository={repository}
              onMove={move}
              onChanged={refreshPasses}
              onDeleted={() =>
                setPasses((current) =>
                  current.filter((item) => item.id !== pass.id),
                )
              }
            />
          ))}
        </section>
      )}
    </section>
  );
}
function PassCard({
  pass,
  first,
  last,
  afterId,
  canEdit,
  repository,
  onMove,
  onChanged,
  onDeleted,
}: {
  pass: ProgramPass;
  first: boolean;
  last: boolean;
  afterId: string | null;
  canEdit: boolean;
  repository: ProgramsRepository;
  onMove: (pass: ProgramPass, direction: -1 | 1) => Promise<void>;
  onChanged: () => Promise<void>;
  onDeleted: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passLock = useRef(createSubmitLock());
  async function remove() {
    if (!passLock.current.acquire()) return;
    if (!(await confirmDialog({ title: `Archive ${pass.name}?`, body: "This pass comes off the program template. Passes already assigned to fields are not changed.", confirmLabel: "Archive pass" }))) {
      passLock.current.release();
      return;
    }
    try {
      await repository.deleteProgramPass(pass.program_id, pass.id);
      onDeleted();
    } catch (caught) {
      setError(farmerError(caught, "archive this pass"));
    } finally {
      passLock.current.release();
    }
  }
  return (
    <article className="pass-card">
      <header>
        <div>
          <span className="pass-number">Pass {pass.sequence}</span>
          <h3>{pass.name}</h3>
          <p>
            {pass.pass_type.replace("_", " ")} · {pass.activity_type}
          </p>
        </div>
        {canEdit && (
          <div className="pass-actions">
            <button onClick={() => void onMove(pass, -1)} disabled={first}>
              Move up
            </button>
            <button onClick={() => void onMove(pass, 1)} disabled={last}>
              Move down
            </button>
            <button onClick={() => setEditing(true)}>Edit</button>
            <button className="danger-action" onClick={() => void remove()}>
              Archive
            </button>
          </div>
        )}
      </header>
      {error && <p className="form-error">{error}</p>}
      {editing ? (
        <PassEditor
          programId={pass.program_id}
          pass={pass}
          repository={repository}
          afterId={afterId}
          onSaved={async () => {
            await onChanged();
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <div className="pass-products">
          {pass.products.length ? (
            pass.products.map((product) => (
              <div key={product.id}>
                <strong>{product.product_name}</strong>
                <span>
                  {product.rate_text} {product.unit_text}
                </span>
                {product.estimated_cost_per_acre !== null && (
                  <span>${product.estimated_cost_per_acre.toFixed(4)}/ac</span>
                )}
              </div>
            ))
          ) : (
            <p>No product lines yet.</p>
          )}
        </div>
      )}
    </article>
  );
}
function PassEditor({
  programId,
  pass,
  afterId,
  repository,
  onSaved,
  onCancel,
}: {
  programId: string;
  pass: ProgramPass | null;
  afterId: string | null;
  repository: ProgramsRepository;
  onSaved: (pass: ProgramPass) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<ProgramPassDraft>(
    pass
      ? {
          id: pass.id,
          name: pass.name,
          pass_type: pass.pass_type,
          activity_type: pass.activity_type,
          timing_label: pass.timing_label,
          target_date: pass.target_date,
          planting_offset_days: pass.planting_offset_days,
          reminder_lead_days: pass.reminder_lead_days,
          notes: pass.notes,
        }
      : { ...emptyPass(), id: crypto.randomUUID() },
  );
  const [products, setProducts] = useState<ProgramProductDraft[]>(
    pass?.products.map((product) => ({
      id: product.id,
      product_name: product.product_name,
      rate_text: product.rate_text,
      unit_text: product.unit_text,
      estimated_cost_per_acre: product.estimated_cost_per_acre,
      notes: product.notes,
    })) ?? [emptyProduct()],
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submitLock = useRef(createSubmitLock());
  async function submit(event: FormEvent) {
    event.preventDefault();
    const clean = products.filter(
      (product) =>
        product.product_name ||
        product.rate_text ||
        product.unit_text ||
        product.estimated_cost_per_acre !== null ||
        !!product.notes?.trim(),
    );
    const validation =
      validateProgramPassDraft(draft) ??
      clean.map(validateProgramProductDraft).find((message) => message) ??
      null;
    if (validation) {
      setError(validation);
      return;
    }
    if (!submitLock.current.acquire()) return;
    setSaving(true);
    try {
      const saved = await repository.saveProgramPass(
        programId,
        draft,
        clean,
        afterId,
      );
      await onSaved(saved);
    } catch (caught) {
      setError(farmerError(caught, "save this pass"));
    } finally {
      submitLock.current.release();
      setSaving(false);
    }
  }
  return (
    <form className="pass-editor" onSubmit={submit}>
      <h3>{pass ? "Edit pass" : "New pass"}</h3>
      <label>
        Name
        <input
          value={draft.name}
          maxLength={120}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
      </label>
      <label>
        Pass type
        <select
          value={draft.pass_type}
          onChange={(e) =>
            setDraft({
              ...draft,
              pass_type: e.target.value as ProgramPassDraft["pass_type"],
            })
          }
        >
          <option value="pre">Pre</option>
          <option value="post">Post</option>
          <option value="fungicide">Fungicide</option>
          <option value="planter_fertility">Planter fertility</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      <label>
        Activity
        <select
          value={draft.activity_type}
          onChange={(e) =>
            setDraft({
              ...draft,
              activity_type: e.target
                .value as ProgramPassDraft["activity_type"],
            })
          }
        >
          <option value="spray">Spray</option>
          <option value="fertility">Fertility</option>
          <option value="other">Other</option>
        </select>
      </label>
      <label>
        Crop stage (for example, V5 or pre-plant)
        <input
          value={draft.timing_label ?? ""}
          maxLength={160}
          onChange={(e) =>
            setDraft({ ...draft, timing_label: e.target.value || null })
          }
        />
      </label>
      <label>
        Target date
        <input
          type="date"
          value={draft.target_date ?? ""}
          disabled={draft.planting_offset_days !== null}
          onChange={(e) =>
            setDraft({ ...draft, target_date: e.target.value || null })
          }
        />
      </label>
      <label>
        Days from planting
        <input
          type="number"
          min="-120"
          max="365"
          value={draft.planting_offset_days ?? ""}
          disabled={draft.target_date !== null}
          onChange={(e) =>
            setDraft({
              ...draft,
              planting_offset_days: e.target.value
                ? Number(e.target.value)
                : null,
            })
          }
        />
      </label>
      <label>
        Remind me this many days before
        <input
          type="number"
          min="0"
          max="60"
          value={draft.reminder_lead_days}
          onChange={(e) =>
            setDraft({ ...draft, reminder_lead_days: Number(e.target.value) })
          }
        />
      </label>
      <label className="wide">
        Pass notes
        <textarea
          value={draft.notes ?? ""}
          maxLength={2000}
          onChange={(e) =>
            setDraft({ ...draft, notes: e.target.value || null })
          }
        />
      </label>
      <div className="product-editor wide">
        <h4>Product lines</h4>
        {products.map((product, index) => (
          <div className="product-line" key={product.id ?? index}>
            <label>
              Product
              <input
                value={product.product_name}
                onChange={(e) =>
                  setProducts((all) =>
                    all.map((item, i) =>
                      i === index
                        ? { ...item, product_name: e.target.value }
                        : item,
                    ),
                  )
                }
              />
            </label>
            <label>
              Rate
              <input
                value={product.rate_text}
                onChange={(e) =>
                  setProducts((all) =>
                    all.map((item, i) =>
                      i === index
                        ? { ...item, rate_text: e.target.value }
                        : item,
                    ),
                  )
                }
              />
            </label>
            <label>
              Unit
              <input
                value={product.unit_text}
                onChange={(e) =>
                  setProducts((all) =>
                    all.map((item, i) =>
                      i === index
                        ? { ...item, unit_text: e.target.value }
                        : item,
                    ),
                  )
                }
              />
            </label>
            <label>
              Est. $/ac
              <input
                type="number"
                min="0"
                step="0.0001"
                value={product.estimated_cost_per_acre ?? ""}
                onChange={(e) =>
                  setProducts((all) =>
                    all.map((item, i) =>
                      i === index
                        ? {
                            ...item,
                            estimated_cost_per_acre: e.target.value
                              ? Number(e.target.value)
                              : null,
                          }
                        : item,
                    ),
                  )
                }
              />
            </label>
            <button
              className="danger-action"
              type="button"
              onClick={() =>
                setProducts((all) => all.filter((_, i) => i !== index))
              }
            >
              Remove
            </button>
          </div>
        ))}
        <button
          className="secondary-action"
          type="button"
          onClick={() => setProducts((all) => [...all, emptyProduct()])}
        >
          Add product line
        </button>
      </div>
      {error && <p className="form-error wide">{error}</p>}
      <div className="wide program-actions">
        <button className="primary-action" disabled={saving}>
          {saving ? "Saving…" : "Save pass"}
        </button>
        <button
          className="secondary-action"
          type="button"
          onClick={onCancel}
          disabled={saving}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function cropLabel(crop: CropAssignmentChoice | ProgramAssignment) {
  return `${crop.field_name} — ${crop.commodity_name} — ${crop.crop_year}, planting ${crop.planting_sequence}`;
}
function AssignmentPicker({
  programs,
  crops,
  assignments,
  canEdit,
  repository,
  onChanged,
}: {
  programs: Program[];
  crops: CropAssignmentChoice[];
  assignments: ProgramAssignment[];
  canEdit: boolean;
  repository: ProgramsRepository;
  onChanged: () => Promise<void>;
}) {
  const [programId, setProgramId] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitLock = useRef(createSubmitLock());
  const program = programs.find((item) => item.id === programId);
  const eligible = program
    ? crops.filter((crop) => programFitsCrop(program, crop))
    : [];
  const activePrograms = (cropId: string) =>
    assignments
      .filter(
        (assignment) =>
          assignment.id === cropId && assignment.assignment_status === "active",
      )
      .map((assignment) => assignment.program_name_snapshot);
  const alreadyAssigned = (cropId: string) =>
    !!program &&
    assignments.some(
      (assignment) =>
        assignment.id === cropId &&
        assignment.program_id === program.id &&
        assignment.assignment_status === "active",
    );
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!program || !selected.length) {
      setError("Choose a program and at least one field crop.");
      return;
    }
    if (!submitLock.current.acquire()) return;
    setSaving(true);
    setError(null);
    try {
      await repository.assignProgram(program.id, selected);
      setSelected([]);
      await onChanged();
    } catch (caught) {
      const duplicate = selected.find(alreadyAssigned) ?? selected[0];
      const raw = caught instanceof Error ? caught.message.toLowerCase() : "";
      setError(
        /already.*(active|assign)|duplicate/.test(raw)
          ? `This program is already assigned to ${cropLabel(crops.find((crop) => crop.id === duplicate) ?? eligible[0])}.`
          : farmerError(caught, "assign this program"),
      );
    } finally {
      submitLock.current.release();
      setSaving(false);
    }
  }
  return (
    <form className="assignment-picker" onSubmit={submit}>
      <label>
        Program
        <select
          value={programId}
          onChange={(e) => {
            setProgramId(e.target.value);
            setSelected([]);
          }}
          disabled={!canEdit || saving}
        >
          <option value="">Choose a program</option>
          {programs
            .filter((item) => !item.is_archived)
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.program_kind ? ` — ${item.program_kind}` : ""}
              </option>
            ))}
        </select>
      </label>
      {program && (
        <p className="panel-note">
          {program.commodity_id || program.crop_year
            ? "Only field crops that match this program are shown."
            : "This program can be used on any field crop."}
        </p>
      )}
      <fieldset disabled={!program || !canEdit || saving}>
        <legend>Field crops</legend>
        {eligible.length ? (
          eligible.map((crop) => {
            const existing = activePrograms(crop.id);
            const duplicate = alreadyAssigned(crop.id);
            return (
              <label className="crop-choice" key={crop.id}>
                <input
                  type="checkbox"
                  disabled={duplicate}
                  checked={selected.includes(crop.id)}
                  onChange={() =>
                    setSelected((all) =>
                      all.includes(crop.id)
                        ? all.filter((id) => id !== crop.id)
                        : [...all, crop.id],
                    )
                  }
                />{" "}
                <span>
                  {cropLabel(crop)}
                  {existing.length
                    ? ` · Also using: ${existing.join(", ")}`
                    : ""}
                  {duplicate ? " · Already assigned" : ""}
                </span>
              </label>
            );
          })
        ) : (
          <p className="card-empty">
            {program
              ? "No field crops match this program yet. Add a field and crop, or choose another program."
              : "Choose a program to see the field crops it fits."}
          </p>
        )}
      </fieldset>
      {error && <p className="form-error">{error}</p>}
      {canEdit && (
        <button
          className="primary-action"
          disabled={saving || !program || !selected.length}
        >
          {saving
            ? "Assigning…"
            : selected.length ? `Assign to ${selected.length} field${selected.length === 1 ? "" : "s"}` : "Pick fields first"}
        </button>
      )}
    </form>
  );
}
const money = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const displayTime = (value: string) =>
  new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
function costText(
  complete: boolean,
  perAcre: number | null,
  known: number | null,
  total: number | null,
) {
  return complete && perAcre !== null && total !== null
    ? `${money.format(roundDecimalHalfUp(perAcre, 2))}/ac · ${money.format(roundDecimalHalfUp(total, 2))} total`
    : known !== null
      ? `Cost so far: ${money.format(roundDecimalHalfUp(known, 2))}/ac from the lines with a price`
      : "No prices entered yet";
}
function SprayLight({
  pass,
  assignment,
}: {
  pass: AssignedProgramPass;
  assignment: ProgramAssignment;
}) {
  const [state, setState] = useState<{
    text: string;
    level?: "good" | "caution" | "poor";
  }>(() =>
    assignment.latitude === null || assignment.longitude === null
      ? {
          text: "Add this field location to see spray conditions. You can still work this pass.",
        }
      : { text: "Checking spray conditions…" },
  );
  useEffect(() => {
    let live = true;
    if (assignment.latitude === null || assignment.longitude === null) {
      setState({
        text: "Add this field location to see spray conditions. You can still work this pass.",
      });
      return;
    }
    if (!weatherService) {
      setState({
        text: "Spray conditions are not available right now. You can still work this pass.",
      });
      return;
    }
    setState({ text: "Checking spray conditions…" });
    void weatherService
      .fetchForecast(assignment.latitude, assignment.longitude)
      .then((bundle) => {
        const fresh = isActionablyFresh(bundle);
        if (!fresh) {
          if (live)
            setState({
              level: "caution",
              text: `Weather data is not fresh enough for a spray recommendation — refresh before spraying. Checked ${displayTime(bundle.fetched_at)}.`,
            });
          return;
        }
        const day =
          bundle.daily.find(
            (item) => item.date === bundle.current.time.slice(0, 10),
          ) ?? bundle.daily[0];
        const verdict = evaluateSprayWindow(bundle.current, {
          now: bundle.current.time,
          hourly: bundle.hourly,
          sunrise: day?.sunrise ?? null,
          sunset: day?.sunset ?? null,
        });
        if (live)
          setState({
            level: verdict.level,
            text: `${verdict.reasons[0] ?? "Current conditions need attention."} Checked ${displayTime(bundle.fetched_at)}.`,
          });
      })
      .catch(() => {
        if (live)
          setState({
            text: "Spray conditions are not available right now. Reconnect for the latest. You can still work this pass.",
          });
      });
    return () => {
      live = false;
    };
  }, [assignment.latitude, assignment.longitude, pass.id]);
  return (
    <>
      <p
        className={`spray-pass-light ${state.level ?? "unavailable"}`}
        role="status"
      >
        <strong>
          {state.level
            ? state.level[0].toUpperCase() + state.level.slice(1)
            : "Spray conditions"}
        </strong>{" "}
        · {state.text}
      </p>
      {state.level && <WeatherCredit />}
    </>
  );
}
function AssignmentCost({ assignment }: { assignment: ProgramAssignment }) {
  const cost = assignment.cost;
  if (!cost)
    return (
      <p className="pass-detail tabular-nums">
        Cost is still loading. Check back in a moment.
      </p>
    );
  return (
    <div className="program-cost tabular-nums">
      <p>
        <strong>Planned:</strong>{" "}
        {costText(
          cost.planned_cost_is_complete,
          cost.planned_cost_per_acre,
          cost.planned_known_cost_per_acre,
          cost.total_planned_cost,
        )}
      </p>
      <p>
        <strong>Actual:</strong>{" "}
        {costText(
          cost.actual_cost_is_complete,
          cost.actual_cost_per_acre,
          cost.actual_known_cost_per_acre,
          cost.total_actual_cost,
        )}
      </p>
    </div>
  );
}
function CropRollup({ rollup }: { rollup: ProgramCropCostRollup | undefined }) {
  if (!rollup) return null;
  return (
    <div className="crop-cost-rollup tabular-nums">
      <strong>Costs for this field crop</strong>
      <p>
        Planned:{" "}
        {costText(
          rollup.planned_cost_is_complete,
          rollup.planned_cost_per_acre,
          rollup.planned_known_cost_per_acre,
          rollup.total_planned_cost,
        )}
      </p>
      <p>
        Actual:{" "}
        {costText(
          rollup.actual_cost_is_complete,
          rollup.actual_cost_per_acre,
          rollup.actual_known_cost_per_acre,
          rollup.total_actual_cost,
        )}
      </p>
    </div>
  );
}
type SeasonTrackerEmptyAction = { hint: string; label: string; run: () => void };
function programFitsCrop(program: Program, crop: CropAssignmentChoice): boolean {
  return (
    !program.is_archived &&
    (program.commodity_id === null ||
      program.commodity_id === crop.commodity_id) &&
    (program.crop_year === null || program.crop_year === crop.crop_year)
  );
}
function SeasonTracker({
  assignments,
  programs,
  applicationRecords,
  costRollups,
  inventoryProducts,
  applicationHandoff,
  canEdit,
  repository,
  onChanged,
  emptyAction,
}: {
  assignments: ProgramAssignment[];
  programs: Program[];
  applicationRecords: ProgramApplicationRecord[];
  costRollups: ProgramCropCostRollup[];
  inventoryProducts: ProgramInventoryProduct[];
  applicationHandoff: Extract<ApplicationHandoff, { status: "ready" }> | null;
  canEdit: boolean;
  repository: ProgramsRepository;
  onChanged: () => Promise<void>;
  emptyAction: SeasonTrackerEmptyAction | null;
}) {
  const [error, setError] = useState<string | null>(null);
  const assignmentLocks = useRef(createSubmitLockMap());
  const byCrop = new Map<string, ProgramAssignment[]>();
  assignments
    .filter(
      (a) =>
        a.assignment_status === "active" ||
        a.passes.some((pass) => pass.status !== "planned"),
    )
    .forEach((assignment) =>
      byCrop.set(assignment.id, [
        ...(byCrop.get(assignment.id) ?? []),
        assignment,
      ]),
    );
  const visibleTracks = applicationHandoff
    ? [...byCrop.values()].filter((tracks) => tracks[0].id === applicationHandoff.record.crop_assignment_id && tracks[0].farm_id === applicationHandoff.record.farm_id)
    : [...byCrop.values()];
  async function unassign(assignment: ProgramAssignment) {
    const affected = assignment.passes.filter(
      (pass) => pass.status === "planned",
    ).length;
    const terminal = assignment.passes.length - affected;
    const assignmentLock = assignmentLocks.current.get(assignment.assignment_id);
    if (!assignmentLock.acquire()) return;
    const reason = await promptDialog({
      title: `Remove ${assignment.program_name_snapshot} from ${cropLabel(assignment)}?`,
      body: `${affected} planned pass${affected === 1 ? "" : "es"} will no longer be on your list. ${terminal} completed pass${terminal === 1 ? "" : "es"} will stay in your records.`,
      label: "Why are you removing it?",
      required: true,
      confirmLabel: "Remove program",
      destructive: true,
    });
    if (!reason) {
      assignmentLock.release();
      return;
    }
    try {
      await repository.unassignProgram(assignment.assignment_id, reason);
      await onChanged();
    } catch (caught) {
      setError(farmerError(caught, "remove this program"));
    } finally {
      assignmentLock.release();
    }
  }
  return (
    <div className="season-tracker">
      {error && <p className="form-error">{error}</p>}
      {!byCrop.size && (
        <section className="empty-state">
          <h2>No program history yet.</h2>
          <p>
            {emptyAction?.hint ??
              "Assign a program to a field crop to start tracking the season here."}
          </p>
          {canEdit && emptyAction && (
            <button className="primary-action" type="button" onClick={emptyAction.run}>
              {emptyAction.label}
            </button>
          )}
        </section>
      )}
      {visibleTracks.map((tracks) => (
        <section className="crop-tracker" key={tracks[0].id}>
          <h2>{cropLabel(tracks[0])}</h2>
          <CropRollup
            rollup={costRollups.find(
              (row) => row.crop_assignment_id === tracks[0].id,
            )}
          />
          {tracks.map((assignment) => (
            <article
              className={`assignment-track${assignment.assignment_status === "archived" ? " archived-history" : ""}`}
              key={assignment.assignment_id}
            >
              <header>
                <div>
                  <div className="program-card-title">
                    <h3>{assignment.program_name_snapshot}</h3>
                    <span
                      className={`program-kind ${assignment.program_kind_snapshot ?? ""}`}
                    >
                      {assignment.program_kind_snapshot ?? "Other / not set"}
                    </span>
                    {assignment.assignment_status === "archived" && (
                      <span className="program-kind archived-badge">
                        Archived history — view only
                      </span>
                    )}
                  </div>
                  {assignment.pending && (
                    <p className="pending-note" role="status">
                      Saved on this phone. It will sync when you have signal.
                    </p>
                  )}
                  {assignment.current_template_revision >
                    assignment.template_revision &&
                    assignment.assignment_status === "active" && (
                      <p className="template-update">
                        This program changed since you assigned it.
                      </p>
                    )}
                </div>
                {canEdit &&
                  assignment.assignment_status === "active" &&
                  !assignment.pending && (
                    <div className="tracker-actions">
                      {assignment.current_template_revision >
                        assignment.template_revision && (
                        <button
                          className="secondary-action"
                          onClick={async () => {
                            const assignmentLock = assignmentLocks.current.get(assignment.assignment_id);
                            if (!assignmentLock.acquire()) return;
                            try {
                              await repository.refreshProgramAssignment(
                                assignment.assignment_id,
                              );
                              await onChanged();
                            } catch (caught) {
                              setError(
                                farmerError(caught, "refresh this program"),
                              );
                            } finally {
                              assignmentLock.release();
                            }
                          }}
                        >
                          Use program updates
                        </button>
                      )}
                      <ReassignControl
                        assignment={assignment}
                        programs={programs}
                        repository={repository}
                        onChanged={onChanged}
                        onError={setError}
                      />
                      <button
                        className="danger-action"
                        onClick={() => void unassign(assignment)}
                      >
                        Unassign
                      </button>
                    </div>
                  )}
              </header>
              <AssignmentCost assignment={assignment} />
              {assignment.passes.filter((pass) => !applicationHandoff || applicationHandoff.candidatePassIds.includes(pass.id)).map((pass) => (
                <TrackerPass
                  key={pass.id}
                  pass={pass}
                  assignment={assignment}
                  applicationRecords={applicationRecords}
                  inventoryProducts={inventoryProducts}
                  handoffRecord={applicationHandoff?.candidatePassIds.includes(pass.id) ? applicationHandoff.record : null}
                  canEdit={
                    canEdit &&
                    assignment.assignment_status === "active" &&
                    !assignment.pending
                  }
                  repository={repository}
                  onChanged={onChanged}
                  onError={setError}
                />
              ))}
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}
function ReassignControl({
  assignment,
  programs,
  repository,
  onChanged,
  onError,
}: {
  assignment: ProgramAssignment;
  programs: Program[];
  repository: ProgramsRepository;
  onChanged: () => Promise<void>;
  onError: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [programId, setProgramId] = useState("");
  const submitLock = useRef(createSubmitLock());
  const choices = programs.filter(
    (program) =>
      !program.is_archived &&
      program.id !== assignment.program_id &&
      (program.commodity_id === null ||
        program.commodity_id === assignment.commodity_id) &&
      (program.crop_year === null ||
        program.crop_year === assignment.crop_year),
  );
  async function submit(event: FormEvent) {
    event.preventDefault();
    const replacement = choices.find((program) => program.id === programId);
    if (!replacement) return;
    const planned = assignment.passes.filter(
      (pass) => pass.status === "planned",
    ).length;
    if (!submitLock.current.acquire()) return;
    const reason = await promptDialog({
      title: `Use ${replacement.name} instead of ${assignment.program_name_snapshot} on ${cropLabel(assignment)}?`,
      body: `${planned} planned pass${planned === 1 ? "" : "es"} will no longer be on your list. Completed history stays.`,
      label: "Why are you changing the program?",
      required: true,
      confirmLabel: "Switch program",
    });
    if (!reason) {
      submitLock.current.release();
      return;
    }
    try {
      await repository.reassignProgramAssignment(
        assignment.assignment_id,
        programId,
        reason,
      );
      setOpen(false);
      await onChanged();
    } catch (caught) {
      onError(farmerError(caught, "change this program"));
    } finally {
      submitLock.current.release();
    }
  }
  return open ? (
    <form className="reassign-form" onSubmit={submit}>
      <select value={programId} onChange={(e) => setProgramId(e.target.value)}>
        <option value="">Choose a new program</option>
        {choices.map((program) => (
          <option key={program.id} value={program.id}>
            {program.name}
          </option>
        ))}
      </select>
      <button className="secondary-action" disabled={!programId}>
        Use this program
      </button>
      <button
        className="text-action"
        type="button"
        onClick={() => setOpen(false)}
      >
        Cancel
      </button>
    </form>
  ) : (
    <button className="secondary-action" onClick={() => setOpen(true)}>
      Change program
    </button>
  );
}
function ProgramInventoryMatchOffer({ product, candidate, quantityText, onChange, onQuantityTextChange }: { product: ActualProgramProduct; candidate: ProgramInventoryProduct | null; quantityText: string; onChange: (next: ActualProgramProduct) => void; onQuantityTextChange: (next: string) => void }) {
  if (!candidate) return <p className="panel-note wide">No single active Inventory product exactly matches this product name. Inventory on hand will not change for this line.</p>
  const match = product.inventory_match
  const confirmedMatch = match && match.inventory_product_id === candidate.id && match.inventory_unit === candidate.inventory_unit ? match : null
  return <fieldset className="wide"><legend>Take out of inventory (optional)</legend><label className="check-label"><input type="checkbox" checked={confirmedMatch !== null} onChange={(event) => { onQuantityTextChange(''); onChange(event.target.checked ? { ...product, inventory_match: { inventory_product_id: candidate.id, quantity_in_inventory_unit: Number.NaN, inventory_unit: candidate.inventory_unit } } : { ...product, inventory_match: null }) }} />Confirm exact Inventory product: {candidate.name}</label>{confirmedMatch && <label>Quantity to remove ({candidate.inventory_unit})<input type="number" min="0.00000001" max={PROGRAM_INVENTORY_QUANTITY_MAX} step="0.00000001" required value={quantityText} onChange={(event) => { const raw = event.target.value; const quantity = parseProgramInventoryQuantityInput(raw); onQuantityTextChange(raw); onChange({ ...product, inventory_match: { inventory_product_id: candidate.id, quantity_in_inventory_unit: quantity ?? Number.NaN, inventory_unit: candidate.inventory_unit } }) }} /></label>}<p className="panel-note">Enter the amount in {candidate.inventory_unit}. Farm Rx will not convert the Program rate or unit.</p></fieldset>
}

function TrackerPass({
  pass,
  assignment,
  applicationRecords,
  inventoryProducts,
  handoffRecord,
  canEdit,
  repository,
  onChanged,
  onError,
}: {
  pass: AssignedProgramPass;
  assignment: ProgramAssignment;
  applicationRecords: ProgramApplicationRecord[];
  inventoryProducts: ProgramInventoryProduct[];
  handoffRecord: ProgramApplicationRecord | null;
  canEdit: boolean;
  repository: ProgramsRepository;
  onChanged: () => Promise<void>;
  onError: (value: string) => void;
}) {
  const [params] = useSearchParams();
  const [mode, setMode] = useState<"apply" | "skip" | "reschedule" | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const today = farmLocalCalendarDate();
  const [date, setDate] = useState(today);
  const [acres, setAcres] = useState(String(assignment.planted_acres));
  const [reason, setReason] = useState("");
  const [due, setDue] = useState(pass.due_on ?? "");
  const [timing, setTiming] = useState(pass.timing_label ?? "");
  const [recordChoice, setRecordChoice] = useState<ProgramApplyRecordChoice>(
    () => defaultProgramApplyRecordChoice(pass.activity_type),
  );
  const [createId] = useState(() => crypto.randomUUID());
  const records = useMemo(
    () =>
      applicationRecords.filter(
        (record) => record.crop_assignment_id === assignment.id,
      ),
    [applicationRecords, assignment.id],
  );
  const [actuals, setActuals] = useState<ActualProgramProduct[]>(
    pass.products.map((product) => ({
      id: product.id,
      actual_product_name: product.actual_product_name ?? product.product_name,
      actual_rate_text: product.actual_rate_text ?? product.rate_text,
      actual_unit_text: product.actual_unit_text ?? product.unit_text,
      actual_cost_per_acre:
        product.actual_cost_per_acre ?? product.estimated_cost_per_acre,
    })),
  );
  const [inventoryQuantityInputs, setInventoryQuantityInputs] = useState<Record<string, string>>({});
  const submittedActuals: ActualProgramProduct[] = actuals.map((product): ActualProgramProduct => {
    if (!product.inventory_match) return product
    if (recordChoice !== "none") { const { inventory_match: _applicationRecordMatch, ...unmatched } = product; return unmatched }
    const candidate = canonicalProgramInventoryProduct(product.actual_product_name, assignment.farm_id, inventoryProducts)
    if (candidate?.id === product.inventory_match.inventory_product_id && candidate.inventory_unit === product.inventory_match.inventory_unit) return product
    const { inventory_match: _staleMatch, ...unmatched } = product
    return unmatched
  })
  const confirmedInventoryActuals = confirmedProgramInventoryActuals(submittedActuals)
  const confirmedInventoryMatches = confirmedInventoryActuals.length
  const confirmedInventorySummary = confirmedInventoryActuals.flatMap((product) => {
    const match = product.inventory_match
    const inventory = inventoryProducts.find((candidate) => candidate.id === match.inventory_product_id && candidate.inventory_unit === match.inventory_unit)
    return inventory ? [`${inventory.name} · ${formatProgramInventoryQuantity(match.quantity_in_inventory_unit)} ${match.inventory_unit}`] : []
  }).join('; ')
  const appliedInventoryMatches = pass.products.filter((product) => product.inventory_match)
  const appliedUnmatchedCount = pass.products.length - appliedInventoryMatches.length
  const passLock = useRef(createSubmitLock());
  async function apply(event: FormEvent) {
    event.preventDefault();
    const numeric = Number(acres);
    const validation =
      !date ||
      !Number.isFinite(numeric) ||
      numeric <= 0 ||
      numeric > assignment.planted_acres
        ? `Applied acres must be greater than 0 and no more than ${assignment.planted_acres}.`
        : validateActualProgramProducts(submittedActuals);
    if (validation) {
      onError(validation);
      return;
    }
    const selected = records.find((record) => record.id === recordChoice);
    const applicationLink: ProgramApplicationLink =
      recordChoice === "none"
        ? { kind: "none" }
        : recordChoice === "create"
          ? { kind: "create", applicationRecordId: createId }
          : selected
            ? {
                kind: "link",
                applicationRecordId: selected.id,
                canonicalAppliedOn: selected.application_date,
                canonicalAppliedAcres: selected.applied_acres,
              }
            : { kind: "none" };
    if (recordChoice !== "none" && !selected && recordChoice !== "create") {
      onError("Choose an application record again.");
      return;
    }
    if (!passLock.current.acquire()) return;
    setSaving(true);
    try {
      await repository.markProgramPassApplied(
        pass.id,
        date,
        numeric,
        submittedActuals,
        applicationLink,
      );
      setMode(null);
      await onChanged();
    } catch (caught) {
      onError(farmerError(caught, "mark this pass applied"));
    } finally {
      passLock.current.release();
      setSaving(false);
    }
  }
  async function skip(event: FormEvent) {
    event.preventDefault();
    if (!reason.trim()) {
      onError("Tell us why this pass was skipped.");
      return;
    }
    if (!passLock.current.acquire()) return;
    setSaving(true);
    try {
      await repository.skipProgramPass(pass.id, date, reason);
      setMode(null);
      await onChanged();
    } catch (caught) {
      onError(farmerError(caught, "skip this pass"));
    } finally {
      passLock.current.release();
      setSaving(false);
    }
  }
  async function reschedule(event: FormEvent) {
    event.preventDefault();
    if (!due) {
      onError("Choose a due date.");
      return;
    }
    if (!passLock.current.acquire()) return;
    setSaving(true);
    try {
      await repository.rescheduleProgramPass(pass.id, due, timing || null);
      setMode(null);
      await onChanged();
    } catch (caught) {
      onError(farmerError(caught, "reschedule this pass"));
    } finally {
      passLock.current.release();
      setSaving(false);
    }
  }
  return (
    <section className="tracker-pass" tabIndex={-1} ref={params.get("pass") === pass.id ? focusReminder : undefined}>
      <header>
        <div>
          <h4>
            {pass.sequence}. {pass.name}
          </h4>
          <p>
            <span className={`status-word ${pass.status}`}>
              {pass.status[0].toUpperCase()}
              {pass.status.slice(1)}
            </span>
            {pass.due_on ? ` · Due ${formatFarmDate(pass.due_on)}` : " · No due date"}
            {pass.timing_label ? ` · ${pass.timing_label}` : ""}
          </p>
        </div>
        {canEdit && pass.status === "planned" && !pass.pending && (
          <div className="tracker-actions">
            {handoffRecord && <button className="secondary-action" type="button" onClick={() => {
              setRecordChoice(handoffRecord.id as ProgramApplyRecordChoice);
              setDate(handoffRecord.application_date);
              setAcres(String(handoffRecord.applied_acres));
              setMode("apply");
            }}>Link completed spray record</button>}
            <button
              className="primary-action"
              onClick={() => {
                setRecordChoice(
                  defaultProgramApplyRecordChoice(pass.activity_type),
                );
                setMode("apply");
              }}
            >
              Mark applied
            </button>
            <button
              className="secondary-action"
              onClick={() => setMode("skip")}
            >
              Skip
            </button>
            <button
              className="secondary-action"
              onClick={() => setMode("reschedule")}
            >
              Change date
            </button>
          </div>
        )}
      </header>
      {pass.pending && (
        <p className="pending-note" role="status">
          Saved on this phone. It will sync when you have signal. Inventory changes only after the server confirms sync.
        </p>
      )}
      {pass.activity_type === "spray" && pass.status === "planned" && (
        <SprayLight pass={pass} assignment={assignment} />
      )}
      {pass.status === "applied" && !pass.pending && (
        <div className="pass-detail">
          <p>Applied {formatFarmDate(pass.applied_on ?? "")} · {pass.applied_acres} acres{pass.application_record_id ? (pass.activity_type === "spray" ? " · Spray record linked" : " · Application record linked") : ""} · {appliedInventoryMatches.length ? `${appliedInventoryMatches.length} confirmed ${appliedInventoryMatches.length === 1 ? 'Inventory match reduced' : 'Inventory matches reduced'} on hand.${appliedUnmatchedCount ? ` ${appliedUnmatchedCount} unmatched ${appliedUnmatchedCount === 1 ? 'line did' : 'lines did'} not change Inventory.` : ''}` : "Products were left unmatched; Inventory on hand did not change."}</p>
          {appliedInventoryMatches.length > 0 && <ul>{appliedInventoryMatches.map((product) => <li key={product.id}>{product.actual_product_name} · Inventory reduced by {formatProgramInventoryQuantity(product.inventory_match!.quantity_in_inventory_unit)} {product.inventory_match!.inventory_unit_snapshot}</li>)}</ul>}
        </div>
      )}
      {pass.status === "skipped" && (
        <p className="pass-detail">
          Skipped {pass.skipped_on}: {pass.skip_reason}
        </p>
      )}
      {pass.status === "cancelled" && (
        <p className="pass-detail">Cancelled: {pass.cancel_reason}</p>
      )}
      {mode === "apply" && (
        <form className="tracker-form" onSubmit={apply}>
          <h5>Confirm what was applied</h5>
          <label>
            Applied date
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label>
            Applied acres
            <input
              type="number"
              min="0.01"
              max={assignment.planted_acres}
              step="0.01"
              value={acres}
              onChange={(e) => setAcres(e.target.value)}
            />
          </label>
          <label className="wide">
            Application record (optional)
            <select
              value={recordChoice}
              onChange={(e) => {
                const next = e.target.value as ProgramApplyRecordChoice
                setRecordChoice(next)
                if (next !== "none") { setInventoryQuantityInputs({}); setActuals((all) => all.map((item) => { const { inventory_match: _applicationRecordMatch, ...unmatched } = item; return unmatched })) }
              }}
            >
              <option value="none">Do not add an application record</option>
              {records.map((record) => (
                <option key={record.id} value={record.id}>
                  Use {formatFarmDate(record.application_date)} · {record.applied_acres} ac ·{" "}
                  {record.status === "draft" ? "Draft" : "Completed"}
                </option>
              ))}
              <option value="create">
                {pass.activity_type === "spray"
                  ? "Start a new draft spray record (recommended)"
                  : "Start a new draft application record"}
              </option>
            </select>
          </label>
          <p className="panel-note wide" role="status">
            {programApplyConfirmation(
              recordChoice === "none"
                ? "none"
                : recordChoice === "create"
                  ? "create"
                  : "link",
              confirmedInventoryMatches,
              confirmedInventorySummary,
              pass.activity_type === "spray" ? "spray record" : "application record",
            )}
          </p>
          {actuals.map((product, index) => (
            <div className="actual-product" key={product.id}>
              <label>
                Product
                <input
                  value={product.actual_product_name}
                  onChange={(e) => {
                    const nextName = e.target.value
                    setInventoryQuantityInputs((current) => { const next = { ...current }; delete next[product.id]; return next })
                    setActuals((all) => all.map((item, i) => { if (i !== index) return item; const { inventory_match: _clearedMatch, ...unmatched } = item; return { ...unmatched, actual_product_name: nextName } }))
                  }}
                />
              </label>
              <label>
                Rate
                <input
                  value={product.actual_rate_text}
                  onChange={(e) =>
                    setActuals((all) =>
                      all.map((item, i) =>
                        i === index
                          ? { ...item, actual_rate_text: e.target.value }
                          : item,
                      ),
                    )
                  }
                />
              </label>
              <label>
                Unit
                <input
                  value={product.actual_unit_text}
                  onChange={(e) =>
                    setActuals((all) =>
                      all.map((item, i) =>
                        i === index
                          ? { ...item, actual_unit_text: e.target.value }
                          : item,
                      ),
                    )
                  }
                />
              </label>
              <label>
                Actual $/ac
                <input
                  type="number"
                  min="0"
                  step="0.0001"
                  value={product.actual_cost_per_acre ?? ""}
                  onChange={(e) =>
                    setActuals((all) =>
                      all.map((item, i) =>
                        i === index
                          ? {
                              ...item,
                              actual_cost_per_acre: e.target.value
                                ? Number(e.target.value)
                                : null,
                            }
                          : item,
                      ),
                    )
                  }
                />
              </label>
              {recordChoice !== "none"
                ? <p className="panel-note wide">A created or linked application record keeps its own Inventory accounting. Choose “Do not add an application record” to confirm a Program-to-Inventory draw-down.</p>
                : <ProgramInventoryMatchOffer product={product} candidate={canonicalProgramInventoryProduct(product.actual_product_name, assignment.farm_id, inventoryProducts)} quantityText={inventoryQuantityInputs[product.id] ?? ''} onQuantityTextChange={(next) => setInventoryQuantityInputs((current) => ({ ...current, [product.id]: next }))} onChange={(next) => setActuals((all) => all.map((item, i) => i === index ? next : item))} />}
            </div>
          ))}
          <div className="tracker-actions">
            <button className="primary-action" disabled={saving}>
              {saving ? "Saving…" : "Confirm applied"}
            </button>
            <button
              className="secondary-action"
              type="button"
              onClick={() => setMode(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {mode === "skip" && (
        <form className="tracker-form" onSubmit={skip}>
          <label>
            Skipped date
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label className="wide">
            Why was it skipped?
            <textarea
              value={reason}
              maxLength={1000}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <div className="tracker-actions">
            <button className="primary-action" disabled={saving}>
              Confirm skip
            </button>
            <button
              className="secondary-action"
              type="button"
              onClick={() => setMode(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {mode === "reschedule" && (
        <form className="tracker-form" onSubmit={reschedule}>
          <label>
            New due date
            <input
              type="date"
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          </label>
          <label>
            Timing note
            <input
              value={timing}
              maxLength={160}
              onChange={(e) => setTiming(e.target.value)}
            />
          </label>
          <div className="tracker-actions">
            <button className="primary-action" disabled={saving}>
              Save new date
            </button>
            <button
              className="secondary-action"
              type="button"
              onClick={() => setMode(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
