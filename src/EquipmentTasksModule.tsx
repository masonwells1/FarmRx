import { useEffect, useRef, useState, type FormEvent } from "react";
import { confirmDialog } from "./components/ConfirmDialog";
import { Link, useLocation, useNavigate } from "react-router";
import { useOptionalFarmAccess } from "./auth/FarmAccessContext";
import { canEditFarmModule } from "./auth/farmContext";
import { focusReminder } from "./lib/focusReminder";
import { parseTodayRecordIntent } from "./data/todayIntents";
import { formatFarmDate } from "./lib/farmDate";
import type {
  Equipment,
  EquipmentCategory,
  EquipmentTasksRepository,
  EquipmentTasksWorkspace,
  FarmTask,
  IntervalWrite,
  TaskPriority,
  TaskStatus,
} from "./data/equipmentTasks";
import { farmerError } from "./lib/farmerErrors";
import { farmLocalCalendarDate } from "./data/farmDates";
import { createSubmitLock, createSubmitLockMap } from "./lib/submitLock";
import { OPERATIONAL_INTEGRITY_UPDATE_MESSAGE } from "./data/operationalIntegrityCapability";
import { SaveReceipt } from "./components/SaveReceipt";
import { useSaveReceipt } from "./lib/saveReceipt";
import { NeedsAttentionList } from "./components/NeedsAttentionList";
import { DraftBoundary, useDraftLock, useFormDrafts } from "./components/FormDrafts";
import { NetworkStatusNote } from "./components/NetworkStatusNote";
const today = () => farmLocalCalendarDate();
const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const categories: EquipmentCategory[] = [
  "tractor",
  "combine",
  "sprayer",
  "truck",
  "trailer",
  "header",
  "tillage",
  "planter",
  "grain_cart",
  "utility",
  "other",
];
const capitalize = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
const categoryLabel = (v: string) =>
  v.replace("_", " ").replace(/\b\w/g, (x) => x.toUpperCase());
function useWorkspace(repository: EquipmentTasksRepository) {
  const [workspace, setWorkspace] = useState<EquipmentTasksWorkspace | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attentionQueueKey, setAttentionQueueKey] = useState<string | null>(null);
  const reload = async () => {
    setLoading(true);
    try {
      const [next, queueKey] = await Promise.all([repository.getWorkspace(), repository.getNeedsAttentionQueueKey?.().catch(() => null) ?? Promise.resolve(null)]);
      setWorkspace(next);
      setAttentionQueueKey(queueKey);
      setError(null);
    } catch (e) {
      setError(farmerError(e, "load equipment and tasks"));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void reload();
  }, [repository]);
  return { workspace, error, loading, reload, attentionQueueKey };
}
function Notice({ error }: { error: string | null }) {
  return error ? (
    <p className="equipment-error" role="alert">
      {error}
    </p>
  ) : null;
}
export function EquipmentPage({
  repository,
}: {
  repository: EquipmentTasksRepository;
}) {
  const { workspace, error, loading, reload, attentionQueueKey } = useWorkspace(repository);
  const params = new URLSearchParams(useLocation().search);
  const navigate = useNavigate();
  const selected = params.get("machine");
  const [serviceWarning, setServiceWarning] = useState<string | null>(null);
  const addMachine = () => navigate("/equipment?new=1");
  const showMachines = () => navigate("/equipment", { replace: true });
  const [lastReceiptId, setLastReceiptId] = useState<string | null>(null);
  const receipt = useSaveReceipt(lastReceiptId);
  if (loading && !workspace)
    return (
      <section className="page equipment-page">
        <p>Loading equipment…</p>
      </section>
    );
  if (!workspace)
    return (
      <section className="page equipment-page">
        <Notice error={error} />
      </section>
    );
  const current = workspace.equipment.find((x) => x.id === selected) ?? null;
  const canManage =
    workspace.viewer.role === "owner" || workspace.viewer.role === "manager";
  const adding = canManage && !current && params.get("new") === "1";
  return (
    <section className="page equipment-page">
      <header className="equipment-heading">
        <div>
          <h1>Equipment</h1>
        </div>
        {canManage && (
          <button
            className="primary-action"
            onClick={addMachine}
          >
            Add machine
          </button>
        )}
      </header>
      <Notice error={error} />
      <SaveReceipt state={receipt} />
      {!current && !adding && <Notice error={serviceWarning} />}
      <NeedsAttentionList module="equipment_tasks" queueKey={attentionQueueKey} onChanged={reload} />
      {adding && (
        <EquipmentForm
          repository={repository}
          equipment={null}
          done={() => {
            showMachines();
            void reload();
          }}
          cancel={showMachines}
        />
      )}
      {current && (
        <EquipmentDetail
          key={current.id}
          repository={repository}
          workspace={workspace}
          equipment={current}
          serviceId={params.get("service")}
          close={(receiptId, warning) => {
            setServiceWarning(warning ?? null);
            if (receiptId) setLastReceiptId(receiptId);
            showMachines();
            void reload();
          }}
        />
      )}
      {!current && !adding && (
        <EquipmentCards
          workspace={workspace}
          choose={(id) => navigate(`/equipment?machine=${id}`)}
          onAdd={canManage ? addMachine : undefined}
        />
      )}
    </section>
  );
}
function EquipmentCards({
  workspace,
  choose,
  onAdd,
}: {
  workspace: EquipmentTasksWorkspace;
  choose: (id: string) => void;
  onAdd?: () => void;
}) {
  const grouped = categories
    .map(
      (category) =>
        [
          category,
          workspace.equipment.filter((x) => x.category === category),
        ] as const,
    )
    .filter(([, rows]) => rows.length);
  if (!grouped.length)
    return (
      <div className="teaching-empty">
        <h2>No machines yet.</h2>
        <p>Add the first machine to track service, costs, and hours.</p>
        {onAdd && (
          <button className="primary-action" type="button" onClick={onAdd}>Add a machine</button>
        )}
      </div>
    );
  return (
    <div className="equipment-groups">
      {grouped.map(([category, rows]) => (
        <section key={category}>
          <h2>{categoryLabel(category)}</h2>
          <div className="machine-grid">
            {rows.map((machine) => {
              const readings = workspace.meter_readings
                .filter((x) => x.equipment_id === machine.id)
                .sort(
                  (a, b) =>
                    b.read_on.localeCompare(a.read_on) ||
                    b.created_at.localeCompare(a.created_at),
                );
              const due = workspace.service_due.some(
                (x) => x.equipment_id === machine.id,
              );
              const cost = workspace.service_log
                .filter((x) => x.equipment_id === machine.id)
                .reduce((sum, x) => sum + (x.cost ?? 0), 0);
              const warranty =
                machine.warranty_expires_on &&
                Math.ceil(
                  (Date.parse(`${machine.warranty_expires_on}T00:00:00Z`) -
                    Date.now()) /
                    86400000,
                ) <= 60;
              return (
                <button
                  type="button"
                  className="machine-card"
                  key={machine.id}
                  onClick={() => choose(machine.id)}
                >
                  <strong>{machine.name}</strong>
                  <span>
                    {[machine.make, machine.model, machine.model_year]
                      .filter(Boolean)
                      .join(" ") || "Machine details not entered"}
                  </span>
                  <div className="machine-facts">
                    <b>
                      {readings[0]
                        ? `${number.format(readings[0].reading)} ${machine.meter_unit}`
                        : `No ${machine.meter_unit} yet`}
                    </b>
                    <b>{money.format(cost)} service cost</b>
                  </div>
                  <div className="chip-row">
                    {machine.status !== "active" && <em className="status-chip">{capitalize(machine.status)}</em>}
                    {due && <em className="due-chip">Service due</em>}
                    {warranty && (
                      <em className="warranty-chip">
                        Warranty {(machine.warranty_expires_on ?? "") < today() ? "ended" : "ends"} {formatFarmDate(machine.warranty_expires_on ?? "")}
                      </em>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
function EquipmentForm({
  repository,
  equipment,
  done,
  cancel,
}: {
  repository: EquipmentTasksRepository;
  equipment: Equipment | null;
  done: () => void;
  cancel: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const submitLock = useRef(createSubmitLock());
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!submitLock.current.acquire()) return;
    const f = new FormData(e.currentTarget);
    try {
      await repository.saveEquipment({
        id: equipment?.id ?? crypto.randomUUID(),
        farm_id: equipment?.farm_id ?? "",
        name: String(f.get("name") ?? "").trim(),
        category: String(f.get("category")) as EquipmentCategory,
        make: String(f.get("make") ?? "").trim() || null,
        model: String(f.get("model") ?? "").trim() || null,
        model_year: f.get("year") ? Number(f.get("year")) : null,
        serial_or_vin: String(f.get("serial") ?? "").trim() || null,
        purchase_date: String(f.get("purchaseDate") ?? "") || null,
        purchase_price: f.get("price") ? Number(f.get("price")) : null,
        meter_unit: String(f.get("unit")) as "hours" | "miles",
        warranty_expires_on: String(f.get("warranty") ?? "") || null,
        warranty_notes: String(f.get("warrantyNotes") ?? "").trim() || null,
        status: String(f.get("status")) as Equipment["status"],
        notes: String(f.get("notes") ?? "").trim() || null,
        expected_updated_at: equipment?.updated_at ?? null,
      });
      done();
    } catch (caught) {
      setError(farmerError(caught, "save this machine"));
    } finally {
      submitLock.current.release();
    }
  }
  return (
    <form className="equipment-form" onSubmit={submit}>
      <h2>{equipment ? "Edit machine" : "Add machine"}</h2>
      <label>
        Name
        <input name="name" defaultValue={equipment?.name} required />
      </label>
      <label>
        Category
        <select name="category" defaultValue={equipment?.category ?? "tractor"}>
          {categories.map((x) => (
            <option key={x} value={x}>{categoryLabel(x)}</option>
          ))}
        </select>
      </label>
      <label>
        Make
        <input name="make" defaultValue={equipment?.make ?? ""} />
      </label>
      <label>
        Model
        <input name="model" defaultValue={equipment?.model ?? ""} />
      </label>
      <label>
        Year
        <input
          name="year"
          type="number" inputMode="decimal"
          min="1900"
          max="2100"
          defaultValue={equipment?.model_year ?? ""}
        />
      </label>
      <label>
        Serial or VIN
        <input name="serial" defaultValue={equipment?.serial_or_vin ?? ""} />
      </label>
      <label>
        Meter
        <select name="unit" defaultValue={equipment?.meter_unit ?? "hours"}>
          <option value="hours">Hours</option>
          <option value="miles">Miles</option>
        </select>
      </label>
      <label>
        Status
        <select name="status" defaultValue={equipment?.status ?? "active"}>
          <option value="active">Active</option>
          <option value="sold">Sold</option>
          <option value="retired">Retired</option>
        </select>
      </label>
      <label>
        Purchase date
        <input
          name="purchaseDate"
          type="date"
          defaultValue={equipment?.purchase_date ?? ""}
        />
      </label>
      <label>
        Purchase price
        <input
          name="price"
          type="number" inputMode="decimal"
          min="0"
          step="any"
          defaultValue={equipment?.purchase_price ?? ""}
        />
      </label>
      <label>
        Warranty ends
        <input
          name="warranty"
          type="date"
          defaultValue={equipment?.warranty_expires_on ?? ""}
        />
      </label>
      <label className="wide">
        Warranty notes
        <input
          name="warrantyNotes"
          defaultValue={equipment?.warranty_notes ?? ""}
        />
      </label>
      <label className="wide">
        Notes
        <textarea name="notes" defaultValue={equipment?.notes ?? ""} />
      </label>
      <Notice error={error} />
      <div>
        <button className="primary-action">Save machine</button>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
function EquipmentDetail({
  repository,
  workspace,
  equipment,
  serviceId,
  close,
}: {
  repository: EquipmentTasksRepository;
  workspace: EquipmentTasksWorkspace;
  equipment: Equipment;
  serviceId: string | null;
  close: (receiptId?: string, warning?: string) => void;
}) {
  const access = useOptionalFarmAccess();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [operationalIntegrityReady, setOperationalIntegrityReady] = useState(false);
  const equipmentLock = useRef(createSubmitLock());
  const serviceWork = useRef<HTMLInputElement>(null);
  useEffect(() => { void (repository.getOperationalIntegrityCapability?.() ?? Promise.resolve(false)).then(setOperationalIntegrityReady).catch(() => setOperationalIntegrityReady(false)); }, [repository]);
  const canManage =
    workspace.viewer.role === "owner" || workspace.viewer.role === "manager";
  const readings = workspace.meter_readings
    .filter((x) => x.equipment_id === equipment.id)
    .sort((a, b) => b.read_on.localeCompare(a.read_on));
  const intervals = workspace.intervals.filter(
    (x) => x.equipment_id === equipment.id,
  );
  const logs = workspace.service_log
    .filter((x) => x.equipment_id === equipment.id)
    .sort((a, b) => b.service_date.localeCompare(a.service_date));
  const due = new Set(
    workspace.service_due
      .filter((x) => x.equipment_id === equipment.id)
      .map((x) => x.interval_id),
  );
  async function meter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!equipmentLock.current.acquire()) return;
    const f = new FormData(e.currentTarget);
    try {
      const id = crypto.randomUUID();
      await repository.addMeterReading({
        id,
        equipment_id: equipment.id,
        reading: Number(f.get("reading")),
        read_on: String(f.get("date")),
        source: "manual",
        notes: null,
      });
      close(id);
    } catch (caught) {
      setError(farmerError(caught, "save this meter reading"));
    } finally {
      equipmentLock.current.release();
    }
  }
  async function removeInterval(id: string) {
    if (!equipmentLock.current.acquire()) return;
    if (!(await confirmDialog({ title: "Delete this service reminder?", body: "It will no longer remind you. Service history is not changed.", confirmLabel: "Delete reminder", destructive: true }))) {
      equipmentLock.current.release();
      return;
    }
    try {
      await repository.deleteInterval(id);
      close();
    } catch (caught) {
      setError(farmerError(caught, "delete this service reminder"));
    } finally {
      equipmentLock.current.release();
    }
  }
  async function addServiceTask() {
    if (!equipmentLock.current.acquire()) return;
    try {
      await repository.saveTask({
        id: crypto.randomUUID(),
        title: `Service — ${equipment.name}`,
        details: null,
        status: "todo",
        priority: "high",
        assigned_to: null,
        due_on: null,
        field_id: null,
        equipment_id: equipment.id,
        source: "manual",
        interval_id: null,
        interval_cycle_key: null,
      });
      close();
    } catch (caught) {
      setError(farmerError(caught, "add this service task"));
    } finally {
      equipmentLock.current.release();
    }
  }
  async function removeServiceLog(id: string) {
    if (!equipmentLock.current.acquire()) return;
    if (!(await confirmDialog({ title: "Delete this service entry?", body: "This removes it from the machine's service history.", confirmLabel: "Delete entry", destructive: true }))) {
      equipmentLock.current.release();
      return;
    }
    try {
      await repository.deleteServiceLogEntry(id);
      close();
    } catch (caught) {
      setError(farmerError(caught, "delete this service entry"));
    } finally {
      equipmentLock.current.release();
    }
  }
  async function interval(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!equipmentLock.current.acquire()) return;
    const f = new FormData(e.currentTarget);
    try {
      const value: IntervalWrite = {
        id: crypto.randomUUID(),
        equipment_id: equipment.id,
        name: String(f.get("name")).trim(),
        every_meter: f.get("meter") ? Number(f.get("meter")) : null,
        every_months: f.get("months") ? Number(f.get("months")) : null,
        last_done_on: null,
        last_done_reading: null,
        is_active: true,
      };
      await repository.saveInterval(value);
      close();
    } catch (caught) {
      setError(farmerError(caught, "save this service reminder"));
    } finally {
      equipmentLock.current.release();
    }
  }
  async function log(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!equipmentLock.current.acquire()) return;
    try {
      const f = new FormData(e.currentTarget);
      const intervalId = String(f.get("interval")) || null;
      const logId = crypto.randomUUID();
      try {
        await repository.addServiceLogEntry({
          id: logId,
          equipment_id: equipment.id,
          service_date: String(f.get("date")),
          work_performed: String(f.get("work")).trim(),
          parts: String(f.get("parts")).trim() || null,
          vendor: String(f.get("vendor")).trim() || null,
          cost: f.get("cost") ? Number(f.get("cost")) : null,
          meter_reading: f.get("reading") ? Number(f.get("reading")) : null,
          interval_id: intervalId,
        });
      } catch (caught) {
        setError(farmerError(caught, "log this service"));
        return;
      }
      // The service is logged and the reminder reset; leftover auto-generated task cards for
      // that reminder would otherwise sit open on the board until someone closes them by hand.
      const leftover = intervalId
        ? workspace.tasks.filter(
            (task) =>
              task.source === "service_interval" &&
              task.interval_id === intervalId &&
              task.status !== "done",
          )
        : [];
      try {
        for (const task of leftover)
          await repository.saveTask({
            id: task.id,
            title: task.title,
            details: task.details,
            status: "done",
            priority: task.priority,
            assigned_to: task.assigned_to,
            due_on: task.due_on,
            field_id: task.field_id,
            equipment_id: task.equipment_id,
            source: task.source,
            interval_id: task.interval_id,
            interval_cycle_key: task.interval_cycle_key,
            program_assigned_pass_id: task.program_assigned_pass_id,
            program_cycle_key: task.program_cycle_key,
            expected_updated_at: task.updated_at,
          });
      } catch {
        close(logId, "The service was logged. Check the Tasks board for service tasks that still need to be marked done.");
        return;
      }
      close(logId);
    } finally {
      equipmentLock.current.release();
    }
  }
  return (
    <section className="equipment-detail">
      <div className="detail-heading">
        <h2>{equipment.name}</h2>
        <button onClick={() => close()}>Back to machines</button>
      </div>
      <Notice error={error} />
      {editing ? (
        <EquipmentForm
          repository={repository}
          equipment={equipment}
          done={close}
          cancel={() => setEditing(false)}
        />
      ) : (
        canManage && (
          <button onClick={() => setEditing(true)}>Edit machine</button>
        )
      )}
      <div className="detail-grid">
        <section>
          <h3>Update {equipment.meter_unit}</h3>
          <form className="equipment-form compact" onSubmit={meter}>
            <label>
              {equipment.meter_unit}
              <input name="reading" type="number" inputMode="decimal" min="0" step="any" required />
            </label>
            <label>
              Date
              <input name="date" type="date" defaultValue={today()} required />
            </label>
            <button className="primary-action">Save reading</button>
          </form>
          <p>
            Latest:{" "}
            {readings[0]
              ? `${number.format(readings[0].reading)} ${equipment.meter_unit} on ${formatFarmDate(readings[0].read_on)}`
              : "Not entered"}
          </p>
        </section>
        <section>
          <h3>Service reminders</h3>
          {intervals.map((x) => (
            <div className="list-row service-reminder" key={x.id} tabIndex={-1} ref={x.id === serviceId ? focusReminder : undefined}>
              <span>
                <b>{x.name}</b> ·{" "}
                {x.every_meter
                  ? `every ${x.every_meter} ${equipment.meter_unit}`
                  : ""}
                {x.every_meter && x.every_months ? " or " : ""}
                {x.every_months ? `every ${x.every_months} months` : ""}
              </span>
              {due.has(x.id) && <em className="due-chip">Due</em>}
              {x.id === serviceId && <button className="secondary-action" type="button" onClick={() => {
                serviceWork.current?.focus({ preventScroll: true });
                serviceWork.current?.scrollIntoView({ block: "center" });
              }}>Go to service log</button>}
              {canManage && (
                <button
                  className="danger-action"
                  onClick={() => {
                    void removeInterval(x.id);
                  }}
                >
                  Delete
                </button>
              )}
            </div>
          ))}
          {canManage && (
            <form className="equipment-form compact" onSubmit={interval}>
              <label>
                Name
                <input name="name" placeholder="Oil change" required />
              </label>
              <label>
                Every how many {equipment.meter_unit}
                <input name="meter" type="number" inputMode="decimal" min="0.01" step="any" />
              </label>
              <label>
                Or every how many months
                <input name="months" type="number" inputMode="decimal" min="1" />
              </label>
              <button className="primary-action">Add reminder</button>
            </form>
          )}
        </section>
      </div>
      <section className="service-log">
        <h3>Log service for {equipment.name}</h3>
        <form className="equipment-form" onSubmit={log}>
          <label>
            Date
            <input name="date" type="date" defaultValue={today()} required />
          </label>
          <label>
            Work performed
            <input ref={serviceWork} name="work" required />
          </label>
          <label>
            Parts
            <input name="parts" />
          </label>
          <label>
            Vendor
            <input name="vendor" />
          </label>
          <label>
            Cost
            <input name="cost" type="number" inputMode="decimal" min="0" step="any" />
          </label>
          <label>
            Meter reading
            <input name="reading" type="number" inputMode="decimal" min="0" step="any" />
          </label>
          <label>
            Reset a reminder
            <select name="interval">
              <option value="">No reminder</option>
              {intervals.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <button className="primary-action">Log service</button>
        </form>
        <button
          className="secondary-action"
          onClick={() => void addServiceTask()}
        >
          Add service task
        </button>
        <h3>Service history</h3>
        {access && canEditFarmModule(access.profile, "profitability") && logs.some((row) => row.cost != null) &&
          <Link className="secondary-action" to={"/profitability/budgets?machine=" + equipment.id}>Review costs in a budget</Link>}
        {logs.length ? (
          logs.map((x) => (
            <div className="list-row" key={x.id}>
              <span>
                <b>{x.service_date}</b> · {x.work_performed}
                {x.vendor ? ` · ${x.vendor}` : ""}
              </span>
              <strong>{x.cost === null ? "—" : money.format(x.cost)}</strong>
              {canManage && (
                <>
                  <button
                    className="danger-action"
                    disabled={!operationalIntegrityReady}
                    onClick={() => {
                      void removeServiceLog(x.id);
                    }}
                  >
                    Delete
                  </button>
                  {!operationalIntegrityReady && <p className="form-error">{OPERATIONAL_INTEGRITY_UPDATE_MESSAGE}</p>}
                </>
              )}
            </div>
          ))
        ) : (
          <p>No service history yet.</p>
        )}
      </section>
    </section>
  );
}
export type TaskBoardFilter = "open" | "mine" | "overdue" | "done" | null;
export function filterTasksForBoard(
  tasks: FarmTask[],
  viewerUserId: string,
  filter: TaskBoardFilter,
  now = today(),
) {
  if (filter === null) return tasks;
  if (filter === "open") return tasks.filter((task) => task.status !== "done");
  if (filter === "mine")
    return tasks.filter((task) => task.assigned_to === viewerUserId);
  if (filter === "overdue")
    return tasks.filter(
      (task) => task.status !== "done" && !!task.due_on && task.due_on < now,
    );
  return tasks.filter((task) => task.status === "done");
}
export function programTaskBoardBehavior(task: FarmTask) {
  const trackerOwned = task.source === "program";
  return {
    trackerOwned,
    href:
      trackerOwned && task.program_assigned_pass_id
        ? `/programs?pass=${task.program_assigned_pass_id}`
        : null,
  };
}
export function TasksPage({
  repository,
}: {
  repository: EquipmentTasksRepository;
}) {
  const { workspace, error, loading, reload, attentionQueueKey } = useWorkspace(repository);
  const location = useLocation();
  const formDrafts = useFormDrafts();
  const [filter, setFilter] = useState<TaskBoardFilter>(null);
  // A Today "Task" tile arrives with a record intent: open the new-task form at once, exactly as the Add task button would.
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (parseTodayRecordIntent(location.state)?.record === "task") setAdding(true);
  }, [location.key]);
  const [editing, setEditing] = useState<FarmTask | null>(null);
  const [lastReceiptId, setLastReceiptId] = useState<string | null>(null);
  const receipt = useSaveReceipt(lastReceiptId);
  if (loading && !workspace)
    return (
      <section className="page tasks-page">
        <p>Loading tasks…</p>
      </section>
    );
  if (!workspace)
    return (
      <section className="page tasks-page">
        <Notice error={error} />
      </section>
    );
  const currentId = workspace.viewer.user_id;
  const targetId = new URLSearchParams(location.search).get("task");
  const shown = filterTasksForBoard(workspace.tasks, currentId, filter);
  return (
    <section className="page tasks-page">
      <header className="equipment-heading">
        <div>
          <h1>Tasks</h1>
        </div>
        <button
          className="primary-action"
          onClick={() => {
            setAdding(true);
            setEditing(null);
          }}
        >
          Add task
        </button>
      </header>
      <Notice error={error} />
      <SaveReceipt state={receipt} />
      <NeedsAttentionList module="equipment_tasks" queueKey={attentionQueueKey} onChanged={reload} />
      <Kpis
        tasks={workspace.tasks}
        currentId={currentId}
        filter={filter}
        set={setFilter}
      />
      {(adding || editing) && (
        <DraftBoundary key={editing?.id ?? "new"} name={"task:" + (editing?.id ?? "new")}>
        <TaskForm
          repository={repository}
          workspace={workspace}
          task={editing}
          formDrafts={formDrafts}
          done={(receiptId) => {
            setLastReceiptId(receiptId);
            setAdding(false);
            setEditing(null);
            void reload();
          }}
          cancel={() => {
            setAdding(false);
            setEditing(null);
          }}
        />
        </DraftBoundary>
      )}
      <div className="task-board">
        {(["todo", "doing", "done"] as TaskStatus[]).map((status) => (
          <TaskColumn
            key={status}
            targetId={targetId}
            status={status}
            tasks={shown.filter((x) => x.status === status)}
            workspace={workspace}
            repository={repository}
            refresh={reload}
            edit={setEditing}
            selectReceipt={setLastReceiptId}
          />
        ))}
      </div>
    </section>
  );
}
function Kpis({
  tasks,
  currentId,
  filter,
  set,
}: {
  tasks: FarmTask[];
  currentId: string;
  filter: TaskBoardFilter;
  set: (v: TaskBoardFilter) => void;
}) {
  const now = today();
  const items: Array<[Exclude<TaskBoardFilter, null>, string, number]> = [
    ["open", "Open", tasks.filter((x) => x.status !== "done").length],
    [
      "mine",
      "Mine",
      tasks.filter((x) => x.assigned_to === currentId && x.status !== "done")
        .length,
    ],
    [
      "overdue",
      "Overdue",
      tasks.filter((x) => x.status !== "done" && !!x.due_on && x.due_on < now)
        .length,
    ],
    ["done", "Done", tasks.filter((x) => x.status === "done").length],
  ];
  return (
    <div className="task-kpis">
      {items.map(([key, label, value]) => (
        <button
          aria-pressed={filter === key}
          className={filter === key ? "active" : ""}
          key={key}
          onClick={() => set(filter === key ? null : key)}
        >
          <strong>{value}</strong>
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
function TaskColumn({
  targetId,
  status,
  tasks,
  workspace,
  repository,
  refresh,
  edit,
  selectReceipt,
}: {
  targetId: string | null;
  status: TaskStatus;
  tasks: FarmTask[];
  workspace: EquipmentTasksWorkspace;
  repository: EquipmentTasksRepository;
  refresh: () => Promise<void>;
  edit: (x: FarmTask) => void;
  selectReceipt: (id: string) => void;
}) {
  const navigate = useNavigate();
  const [more, setMore] = useState(false);
  const [swipeTaskId, setSwipeTaskId] = useState<string | null>(null);
  const startTouch = useRef<{ x: number; y: number } | null>(null);
  const taskLocks = useRef(createSubmitLockMap());
  const rows = [...tasks].sort(
    status === "done"
      ? (a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? "")
      : (a, b) =>
          overdueSort(a) - overdueSort(b) ||
          (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999"),
  );
  const visible = status === "done" && !more ? rows.slice(0, 10) : rows;
  const canManage =
    workspace.viewer.role === "owner" || workspace.viewer.role === "manager";
  const move = async (task: FarmTask, next: TaskStatus) => {
    const taskLock = taskLocks.current.get(task.id);
    if (!taskLock.acquire()) return;
    try {
      selectReceipt(task.id);
      await repository.saveTask({
        id: task.id,
        title: task.title,
        details: task.details,
        status: next,
        priority: task.priority,
        assigned_to: task.assigned_to,
        due_on: task.due_on,
        field_id: task.field_id,
        equipment_id: task.equipment_id,
        source: task.source,
        interval_id: task.interval_id,
        interval_cycle_key: task.interval_cycle_key,
        program_assigned_pass_id: task.program_assigned_pass_id,
        program_cycle_key: task.program_cycle_key,
        expected_updated_at: task.updated_at,
      });
      await refresh();
    } finally {
      taskLock.release();
    }
  };
  const remove = async (task: FarmTask) => {
    const taskLock = taskLocks.current.get(task.id);
    if (!taskLock.acquire()) return;
    if (!(await confirmDialog({ title: "Delete this task?", body: "It comes off your list. Nothing else is changed.", confirmLabel: "Delete task", destructive: true }))) {
      taskLock.release();
      return;
    }
    try {
      await repository.deleteTask(task.id);
      await refresh();
    } finally {
      taskLock.release();
    }
  };
  return (
    <section className="task-column">
      <h2>
        {status === "todo" ? "To Do" : status === "doing" ? "Doing" : "Done"}
      </h2>
      {visible.length ? (
        visible.map((task) => {
          const member = workspace.members.find(
            (x) => x.user_id === task.assigned_to,
          );
          const field = workspace.fields.fields.find(
            (x) => x.id === task.field_id,
          );
          const machine = workspace.equipment.find(
            (x) => x.id === task.equipment_id,
          );
          const severity = dueClass(task);
          const programCard = programTaskBoardBehavior(task);
          const programHref = programCard.href;
          return (
            <article
              className={`task-card ${severity}${programCard.trackerOwned ? " program-task" : ""}${swipeTaskId === task.id ? " task-swipe-open" : ""}`}
              key={task.id}
              tabIndex={-1}
              ref={task.id === targetId ? focusReminder : undefined}
              onTouchStart={(event) => {
                const point = event.touches[0];
                startTouch.current = point && event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null;
              }}
              onTouchEnd={(event) => {
                const start = startTouch.current;
                startTouch.current = null;
                const end = event.changedTouches[0];
                if (!start || !end || programCard.trackerOwned) return;
                const dx = start.x - end.clientX;
                if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(start.y - end.clientY)) {
                  setSwipeTaskId(dx > 0 ? task.id : null);
                }
              }}
            >
              {programHref ? (
                <button
                  className="task-title-link"
                  onClick={() => navigate(programHref)}
                  aria-label={`Open ${task.title} in Programs`}
                >
                  {task.title}
                </button>
              ) : (
                <h3>{task.title}</h3>
              )}
              {task.priority !== "normal" && (
                <em className="priority-chip">{capitalize(task.priority)}</em>
              )}
              <p>
                {member?.display_name.split(/\s+/)[0] ?? "Unassigned"}
                {task.due_on ? ` · Due ${formatFarmDate(task.due_on)}` : ""}
              </p>
              <div className="chip-row">
                {field && (
                  <button onClick={() => navigate(`/fields/${field.id}`)}>
                    {field.name}
                  </button>
                )}
                {machine && (
                  <button onClick={() => navigate(`/equipment?machine=${machine.id}`)}>
                    {machine.name}
                  </button>
                )}
              </div>
              {task.status === "done" && (
                <small>
                  Done by{" "}
                  {workspace.members.find(
                    (x) => x.user_id === task.completed_by,
                  )?.display_name ?? "farm member"}{" "}
                  ·{" "}
                  {task.completed_at
                    ? new Date(task.completed_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
                    : ""}
                </small>
              )}
              <div className="task-actions">
                {programCard.trackerOwned ? (
                  <p className="task-program-managed">Managed by its Program — update it there. {programHref && <button className="text-action" onClick={() => navigate(programHref)}>Open Program</button>}</p>
                ) : <>
                {task.status === "todo" && (
                  <button onClick={() => void move(task, "doing")}>
                    Start
                  </button>
                )}
                {task.status !== "done" && (
                  <button
                    className="primary-action"
                    onClick={() => void move(task, "done")}
                  >
                    Done
                  </button>
                )}
                {task.status === "done" && (
                  <button onClick={() => void move(task, "todo")}>
                    Reopen
                  </button>
                )}
                {!programCard.trackerOwned && (
                  <button onClick={() => edit(task)}>Edit</button>
                )}
                {canManage && !programCard.trackerOwned && (
                  <button
                    className="danger-action"
                    onClick={() => {
                      void remove(task);
                    }}
                  >
                    Delete
                  </button>
                )}
                </>}
              </div>
              {swipeTaskId === task.id && !programCard.trackerOwned && (
                <div className="task-swipe-actions" aria-label={`Quick actions for ${task.title}`}>
                  <button type="button" className="secondary-action" onClick={() => { setSwipeTaskId(null); edit(task); }}>Edit</button>
                  {task.status !== "done" && (
                    <button type="button" className="primary-action" onClick={async () => {
                      if (await confirmDialog({ title: "Mark this task done?", body: task.title, confirmLabel: "Mark done" })) {
                        await move(task, "done");
                        setSwipeTaskId(null);
                      }
                    }}>Mark done</button>
                  )}
                  <button type="button" className="text-action" onClick={() => setSwipeTaskId(null)}>Close</button>
                </div>
              )}
            </article>
          );
        })
      ) : (
        <p>Nothing here.</p>
      )}
      {status === "done" && rows.length > 10 && (
        <button onClick={() => setMore(!more)}>
          {more ? "Show less" : "Show more"}
        </button>
      )}
    </section>
  );
}
function overdueSort(t: FarmTask) {
  return t.status !== "done" && t.due_on && t.due_on < today() ? 0 : 1;
}
function dueClass(t: FarmTask) {
  if (!t.due_on || t.status === "done") return "";
  const days = Math.floor(
    (Date.parse(`${today()}T00:00:00Z`) - Date.parse(`${t.due_on}T00:00:00Z`)) /
      86400000,
  );
  return days >= 7
    ? "critical"
    : days >= 3
      ? "overdue-red"
      : days > 0
        ? "overdue-amber"
        : "";
}
function TaskForm({
  repository,
  workspace,
  task,
  done,
  cancel,
  formDrafts,
}: {
  repository: EquipmentTasksRepository;
  workspace: EquipmentTasksWorkspace;
  task: FarmTask | null;
  done: (receiptId: string) => void;
  cancel: () => void;
  formDrafts?: ReturnType<typeof useFormDrafts>;
}) {
  type TaskDraft = { title: string; details: string; priority: TaskPriority; assigned: string; due: string; field: string; equipment: string };
  const validPriorities: readonly TaskPriority[] = ["normal", "high", "urgent"];
  const draftKey = "task:" + (task?.id ?? "new");
  const stored = formDrafts?.get<TaskDraft & { updatedAt?: string }>(draftKey);
  const changed = task && stored && stored.updatedAt !== task.updated_at;
  const rawDraft = changed ? null : stored;
  const savedDraft: TaskDraft | null = rawDraft && typeof rawDraft.title === "string" && typeof rawDraft.details === "string"
    ? {
      title: rawDraft.title,
      details: rawDraft.details,
      priority: validPriorities.includes(rawDraft.priority) ? rawDraft.priority : "normal",
      assigned: workspace.members.some(member => member.user_id === rawDraft.assigned) ? rawDraft.assigned : "",
      due: /^\d{4}-\d{2}-\d{2}$/.test(rawDraft.due) ? rawDraft.due : "",
      field: workspace.fields.fields.some(field => field.id === rawDraft.field) ? rawDraft.field : "",
      equipment: workspace.equipment.some(item => item.id === rawDraft.equipment) ? rawDraft.equipment : "",
    }
    : null;
  const [error, setError] = useState<string | null>(null);
  const [lastSaveId, setLastSaveId] = useState<string | null>(null);
  const receipt = useSaveReceipt(lastSaveId);
  const [priority, setPriority] = useState<TaskPriority>(
    savedDraft?.priority ?? task?.priority ?? "normal",
  );
  const submitLock = useDraftLock(draftKey);
  const form = useRef<HTMLFormElement>(null);
  function remember(nextPriority = priority) {
    if (form.current) {
      const fields = new FormData(form.current);
      formDrafts?.set(draftKey, {
        updatedAt: task?.updated_at,
        title: String(fields.get("title") ?? ""),
        details: String(fields.get("details") ?? ""),
        priority: nextPriority,
        assigned: String(fields.get("assigned") ?? ""),
        due: String(fields.get("due") ?? ""),
        field: String(fields.get("field") ?? ""),
        equipment: String(fields.get("equipment") ?? ""),
      });
    }
  }
  const lastTask = !task ? formDrafts?.get<{ title: string; details: string; priority: TaskPriority }>("task:last") : null;
  function copyLastTask() {
    if (!lastTask || !form.current) return;
    const title = form.current.elements.namedItem("title");
    const details = form.current.elements.namedItem("details");
    if (!(title instanceof HTMLInputElement) || !(details instanceof HTMLTextAreaElement)) return;
    title.value = lastTask.title;
    details.value = lastTask.details;
    setPriority(validPriorities.includes(lastTask.priority) ? lastTask.priority : "normal");
    remember(validPriorities.includes(lastTask.priority) ? lastTask.priority : "normal");
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const lock = submitLock.current;
    if (!lock.acquire()) return;
    try {
      const f = new FormData(e.currentTarget);
      const id = task?.id ?? formDrafts?.get<{ id: string }>("task:id")?.id ?? crypto.randomUUID();
      if (!task) formDrafts?.set("task:id", { id });
      setLastSaveId(id);
      await repository.saveTask({
        id,
        title: String(f.get("title")).trim(),
        details: String(f.get("details")).trim() || null,
        status: task?.status ?? "todo",
        priority,
        assigned_to: String(f.get("assigned")) || null,
        due_on: String(f.get("due")) || null,
        field_id: String(f.get("field")) || null,
        equipment_id: String(f.get("equipment")) || null,
        source: task?.source ?? "manual",
        interval_id: task?.interval_id ?? null,
        interval_cycle_key: task?.interval_cycle_key ?? null,
        program_assigned_pass_id: task?.program_assigned_pass_id ?? null,
        program_cycle_key: task?.program_cycle_key ?? null,
        expected_updated_at: task?.updated_at ?? null,
      });
      if (!task) {
        formDrafts?.set("task:last", {
          title: String(f.get("title")).trim(),
          details: String(f.get("details")).trim(),
          priority,
        });
        formDrafts?.clear("task:id");
      }
      formDrafts?.clear(draftKey);
      done(id);
    } catch (caught) {
      setError(farmerError(caught, "save this task"));
    } finally {
      lock.release();
    }
  }
  return (
    <form ref={form} inert={submitLock.current.locked} className="equipment-form task-form" onChange={() => remember()} onSubmit={submit}>
      <h2>{task ? "Edit task" : "Add task"}</h2>
      <NetworkStatusNote />
      {changed && <p className="wide" role="status">This task changed while you were away. You're seeing the latest saved version.</p>}
      {!task && !savedDraft && lastTask?.title && <button type="button" onClick={copyLastTask}>Use last task</button>}
      <label className="wide">
        Task
        <input autoFocus name="title" defaultValue={savedDraft?.title ?? task?.title ?? ""} required />
      </label>
      <label className="wide">
        Details
        <textarea name="details" defaultValue={savedDraft?.details ?? task?.details ?? ""} />
      </label>
      <fieldset>
        <legend>Priority</legend>
        {(["normal", "high", "urgent"] as TaskPriority[]).map((x) => (
          <button
            type="button"
            className={priority === x ? "active" : ""}
            key={x}
            onClick={() => { setPriority(x); remember(x); }}
          >
            {x}
          </button>
        ))}
      </fieldset>
      <label>
        Assigned to
        <select name="assigned" defaultValue={savedDraft?.assigned ?? task?.assigned_to ?? ""}>
          <option value="">Unassigned</option>
          {workspace.members.map((x) => (
            <option key={x.user_id} value={x.user_id}>
              {x.display_name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Due date
        <input name="due" type="date" defaultValue={savedDraft?.due ?? task?.due_on ?? ""} />
      </label>
      <label>
        Linked field
        <select name="field" defaultValue={savedDraft?.field ?? task?.field_id ?? ""}>
          <option value="">No field</option>
          {workspace.fields.fields.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Linked machine
        <select name="equipment" defaultValue={savedDraft?.equipment ?? task?.equipment_id ?? ""}>
          <option value="">No machine</option>
          {workspace.equipment.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      <Notice error={error} />
      <SaveReceipt state={receipt} />
      <div className="phone-form-save-bar">
        <button className="primary-action">Save task</button>
        <button type="button" onClick={() => { formDrafts?.clear(draftKey); if (!task) formDrafts?.clear("task:id"); cancel(); }}>
          Cancel
        </button>
      </div>
    </form>
  );
}
