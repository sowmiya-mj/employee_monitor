import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useData, getTodayString } from "../context/DataContext";
import {
  getCurrentPosition,
  getSimulatedPosition,
  checkWithinRadius,
  ALLOW_SIMULATED,
} from "../utils/location";
import { formatDuration } from "../utils/duration";
import "./EmployeeDashboard.css";

const STATUS_LABELS = {
  present: "Present",
  incomplete: "Incomplete",
  absent: "Absent",
};

function formatDate(dateString) {
  return new Date(dateString + "T00:00:00").toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

const VISIT_LABELS = {
  scheduled: "Scheduled",
  completed: "Completed",
  missed: "Missed",
};

// Reuse the existing badge colors for visit statuses
const VISIT_BADGE = {
  scheduled: "incomplete",
  completed: "present",
  missed: "absent",
};

const TASK_STATUS_LABELS = {
  pending: "Pending",
  submitted: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
};

const MAX_PROOF_BYTES = 1024 * 1024; // 1 MB

// One task card with its own upload state
function TaskItem({ task, onSubmit }) {
  const [file, setFile] = useState(null); // the File sent to the server
  const [preview, setPreview] = useState(null); // data URL, preview only
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [proofBroken, setProofBroken] = useState(false);

  const canSubmit = task.status === "pending" || task.status === "rejected";

  const handleFile = (event) => {
    const chosen = event.target.files[0];
    setError("");
    setFile(null);
    setPreview(null);
    if (!chosen) return;

    if (!chosen.type.startsWith("image/")) {
      setError("Please choose an image file (PNG or JPG).");
      return;
    }
    if (chosen.size > MAX_PROOF_BYTES) {
      setError("Image is larger than 1 MB. Please choose a smaller screenshot.");
      return;
    }

    setFile(chosen);
    const reader = new FileReader();
    reader.onload = () => setPreview(reader.result);
    reader.onerror = () => setError("Could not read the file. Try again.");
    reader.readAsDataURL(file);
  };

  const handleSubmit = async () => {
    if (!file) {
      setError("Upload a screenshot before submitting.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await onSubmit(task.id, file);
      setFile(null);
      setPreview(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <li className="emp-task">
      <div className="emp-task-top">
        <div>
          <h3>{task.title}</h3>
          <p className="emp-task-meta">Due {formatDate(task.dueDate)}</p>
        </div>
        <span className={`emp-badge emp-badge-${task.status}`}>
          {TASK_STATUS_LABELS[task.status]}
        </span>
      </div>

      {task.description && <p className="emp-task-desc">{task.description}</p>}

      {task.status === "rejected" && task.tlRemark && (
        <p className="emp-message emp-message-error">
          TL remark: {task.tlRemark}
        </p>
      )}

      {task.status === "approved" && task.tlRemark && (
        <p className="emp-message emp-message-success">
          TL remark: {task.tlRemark}
        </p>
      )}

      {!canSubmit && task.proofImage && !proofBroken && (
        <img
          className="emp-proof"
          src={task.proofImage}
          alt="Submitted proof"
          onError={() => setProofBroken(true)}
        />
      )}

      {!canSubmit && task.proofImage && proofBroken && (
        <p className="emp-task-meta">Proof image could not be loaded.</p>
      )}

      {canSubmit && (
        <div className="emp-upload">
          <label className="emp-upload-label">
            Proof screenshot (max 1 MB)
            <input type="file" accept="image/*" onChange={handleFile} />
          </label>

          {preview && <img className="emp-proof" src={preview} alt="Proof preview" />}

          {error && (
            <p className="emp-message emp-message-error" role="alert">
              {error}
            </p>
          )}

          <button
            type="button"
            className="emp-action"
            disabled={!file || submitting}
            onClick={handleSubmit}
          >
            {submitting
              ? "Uploading..."
              : task.status === "rejected"
                ? "Submit again"
                : "Submit for review"}
          </button>
        </div>
      )}
    </li>
  );
}

export default function EmployeeDashboard() {
  const { currentUser, logout } = useAuth();
  const {
    attendance,
    tasks,
    clientVisits,
    clients,
    office,
    loading,
    loadError,
    reload,
    getTodayAttendance,
    checkIn,
    checkOut,
    submitTask,
    checkInVisit,
  } = useData();

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { type: "success" | "error", text }
  const [useSimulated, setUseSimulated] = useState(false);
  const [lateReason, setLateReason] = useState("");
  const [visitBusyId, setVisitBusyId] = useState(null);
  const [visitMessage, setVisitMessage] = useState(null); // { id, type, text }

  const today = getTodayAttendance(currentUser.id);
  const hasCheckedIn = Boolean(today?.checkIn);
  const hasCheckedOut = Boolean(today?.checkOut);

  // Recent attendance of this employee, newest first
  const history = attendance
    .filter((a) => a.employeeId === currentUser.id && a.date !== getTodayString())
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 7);

  // My tasks: ones that need action first, then the rest
  const taskOrder = { rejected: 0, pending: 1, submitted: 2, approved: 3 };
  const myTasks = tasks
    .filter((t) => t.assignedTo === currentUser.id)
    .sort((a, b) => taskOrder[a.status] - taskOrder[b.status]);

  // My client visits, scheduled ones first, then by date
  const visitOrder = { scheduled: 0, missed: 1, completed: 2 };
  const myVisits = clientVisits
    .filter((v) => v.employeeId === currentUser.id)
    .sort(
      (a, b) =>
        visitOrder[a.status] - visitOrder[b.status] || a.date.localeCompare(b.date)
    );

  // Check in at the client location (same radius logic as the office)
  const handleVisitCheckIn = async (visit) => {
    const client = clients.find((c) => c.id === visit.clientId);
    if (!client) {
      setVisitMessage({ id: visit.id, type: "error", text: "Client not found." });
      return;
    }
    setVisitBusyId(visit.id);
    setVisitMessage(null);

    try {
      const position = useSimulated
        ? getSimulatedPosition(client)
        : await getCurrentPosition();

      // Quick check for a friendly message. The server checks again.
      const { allowed, distanceMeters } = checkWithinRadius(position, client);

      if (!allowed) {
        setVisitMessage({
          id: visit.id,
          type: "error",
          text: `You are ${distanceMeters} m from ${client.name}. Move within ${client.radiusMeters} m and try again.`,
        });
        return;
      }

      const updated = await checkInVisit(visit.id, position);
      setVisitMessage({
        id: visit.id,
        type: "success",
                text: "Visit checked in successfully.",
      });
    } catch (error) {
      setVisitMessage({ id: visit.id, type: "error", text: error.message });
    } finally {
      setVisitBusyId(null);
    }
  };

  // Get location, verify it is inside the office radius, then run the action
  const handleAttendance = async (action) => {
    if (!office) {
      setMessage({ type: "error", text: "Office details are not loaded yet." });
      return;
    }
    setBusy(true);
    setMessage(null);

    try {
      const position = useSimulated
        ? getSimulatedPosition(office)
        : await getCurrentPosition();

      // Quick check for a friendly message. The server checks again.
      const { allowed, distanceMeters } = checkWithinRadius(position, office);

      if (!allowed) {
        setMessage({
          type: "error",
          text: `You are ${distanceMeters} m from the office. Move within ${office.radiusMeters} m and try again.`,
        });
        return;
      }

      if (action === "checkIn") {
        const record = await checkIn(position, lateReason.trim());
        setLateReason("");
        setMessage({
          type: "success",
                 text: "Checked in successfully.",
        });
      } else {
        await checkOut(position);
        setMessage({ type: "success", text: "Checked out. Your day is marked present." });
      }
    } catch (error) {
      setMessage({ type: "error", text: error.message });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="emp-page">
        <p className="emp-empty">Loading your data...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="emp-page">
        <p className="emp-message emp-message-error" role="alert">
          {loadError}
        </p>
        <button type="button" className="emp-action" onClick={reload}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="emp-page">
      <header className="emp-header">
        <div>
          <h1>Hi, {currentUser.name}</h1>
          <p>{formatDate(getTodayString())}</p>
        </div>
        <button type="button" className="emp-signout" onClick={logout}>
          Sign out
        </button>
      </header>

      <section className="emp-card" aria-labelledby="attendance-heading">
        <h2 id="attendance-heading">Today's attendance</h2>

        <dl className="emp-times">
          <div>
            <dt>Check-in</dt>
            <dd>
              {today?.checkIn ?? "Not yet"}
              {today?.lateMinutes > 0 && (
                <small> (late {formatDuration(today.lateMinutes)})</small>
              )}
            </dd>
          </div>
          <div>
            <dt>Check-out</dt>
            <dd>
              {today?.checkOut ?? "Not yet"}
              {today?.earlyOutMinutes > 0 && (
                <small> (early out {formatDuration(today.earlyOutMinutes)})</small>
              )}
            </dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              {hasCheckedIn
                ? hasCheckedOut
                  ? STATUS_LABELS.present
                  : "Checked in, check-out pending"
                : "Not checked in"}
            </dd>
          </div>
        </dl>

        {!hasCheckedIn && (
          <label className="emp-upload-label" htmlFor="late-reason">
            Reason if you are late (optional)
            <input
              id="late-reason"
              type="text"
              maxLength={200}
              value={lateReason}
              onChange={(e) => setLateReason(e.target.value)}
              placeholder="Example: bus breakdown"
              style={{
                font: "inherit",
                width: "100%",
                padding: "0.65rem 0.75rem",
                marginBottom: "0.75rem",
                border: "1px solid var(--line)",
                borderRadius: "6px",
              }}
            />
          </label>
        )}

        {!hasCheckedIn && (
          <button
            type="button"
            className="emp-action"
            disabled={busy}
            onClick={() => handleAttendance("checkIn")}
          >
            {busy ? "Checking location..." : "Check in"}
          </button>
        )}

        {hasCheckedIn && !hasCheckedOut && (
          <button
            type="button"
            className="emp-action"
            disabled={busy}
            onClick={() => handleAttendance("checkOut")}
          >
            {busy ? "Checking location..." : "Check out"}
          </button>
        )}

        {hasCheckedOut && (
          <p className="emp-done">You are done for today.</p>
        )}

        {message && (
          <p className={`emp-message emp-message-${message.type}`} role="status">
            {message.text}
          </p>
        )}

          {ALLOW_SIMULATED && (
          <label className="emp-simulate">
            <input
              type="checkbox"
              checked={useSimulated}
              onChange={(e) => setUseSimulated(e.target.checked)}
            />
            Use simulated location (testing only)
          </label>
        )}
      </section>

      <section className="emp-card" aria-labelledby="tasks-heading">
        <h2 id="tasks-heading">My tasks</h2>

        {myTasks.length === 0 ? (
          <p className="emp-empty">No tasks assigned yet.</p>
        ) : (
          <ul className="emp-tasks">
            {myTasks.map((t) => (
              <TaskItem key={t.id} task={t} onSubmit={submitTask} />
            ))}
          </ul>
        )}
      </section>

      <section className="emp-card" aria-labelledby="visits-heading">
        <h2 id="visits-heading">Client visits</h2>

        {myVisits.length === 0 ? (
          <p className="emp-empty">No client visits assigned.</p>
        ) : (
          <ul className="emp-tasks">
            {myVisits.map((v) => {
              const client = clients.find((c) => c.id === v.clientId);
              return (
                <li key={v.id} className="emp-task">
                  <div className="emp-task-top">
                    <div>
                      <h3>{client?.name ?? "Unknown client"}</h3>
                      <p className="emp-task-meta">
                        {formatDate(v.date)}
                        {v.checkInTime
                          ? ` · checked in ${v.checkInTime} (${v.distanceMeters} m)`
                          : ""}
                      </p>
                    </div>
                    <span className={`emp-badge emp-badge-${VISIT_BADGE[v.status]}`}>
                      {VISIT_LABELS[v.status]}
                    </span>
                  </div>

                  {v.status === "scheduled" && (
                    <div className="emp-upload">
                      <button
                        type="button"
                        className="emp-action"
                        disabled={visitBusyId === v.id}
                        onClick={() => handleVisitCheckIn(v)}
                      >
                        {visitBusyId === v.id
                          ? "Checking location..."
                          : "Check in at client"}
                      </button>
                    </div>
                  )}

                  {visitMessage?.id === v.id && (
                    <p
                      className={`emp-message emp-message-${visitMessage.type}`}
                      role="status"
                    >
                      {visitMessage.text}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="emp-card" aria-labelledby="history-heading">
        <h2 id="history-heading">Recent days</h2>

        {history.length === 0 ? (
          <p className="emp-empty">No earlier attendance yet.</p>
        ) : (
          <table className="emp-table">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">In</th>
                <th scope="col">Out</th>
                <th scope="col">Late by</th>
                <th scope="col">Early out by</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {history.map((a) => (
                <tr key={a.id}>
                  <td>{formatDate(a.date)}</td>
                  <td>{a.checkIn ?? "-"}</td>
                  <td>{a.checkOut ?? "-"}</td>
                  <td>
                    {a.lateMinutes > 0 ? (
                      <span className="emp-badge emp-badge-absent">
                        {formatDuration(a.lateMinutes)}
                      </span>
                    ) : (
                      "-"
                    )}
                  </td>
                  <td>
                    {a.earlyOutMinutes > 0 ? (
                      <span className="emp-badge emp-badge-incomplete">
                        {formatDuration(a.earlyOutMinutes)}
                      </span>
                    ) : (
                      "-"
                    )}
                  </td>
                  <td>
                    <span className={`emp-badge emp-badge-${a.status}`}>
                      {STATUS_LABELS[a.status]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}