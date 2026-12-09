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
import "./TLDashboard.css"; // the manager page reuses the team lead styles

const STATUS_LABELS = {
  pending: "Pending",
  submitted: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
};

const PERIOD_LABELS = {
  weekly: "Weekly",
  monthly: "Monthly",
};

const ATTENDANCE_LABELS = {
  present: "Present",
  incomplete: "Incomplete",
  absent: "Absent",
};

function formatDate(dateString) {
  return new Date(dateString + "T00:00:00").toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
}

export default function ManagerDashboard() {
  const { currentUser, logout } = useAuth();
  const {
    users,
    office,
    attendance,
    managerTasks,
    loading,
    loadError,
    reload,
    getTodayAttendance,
    checkIn,
    checkOut,
    addManagerTask,
    reviewManagerTask,
    clients,
    managerVisits,
    addManagerVisit,
  } = useData();

  // Team leads who report to this manager
  const tls = users.filter(
    (u) => u.role === "tl" && u.managerId === currentUser.id && u.isActive
  );
  const getName = (id) => users.find((u) => u.id === id)?.name ?? "Unknown";

  const myTasks = managerTasks.filter((t) => t.managerId === currentUser.id);
  const reviewQueue = myTasks.filter((t) => t.status === "submitted");

  // ---------- My own attendance (managers also check in and out) ----------
  const [myBusy, setMyBusy] = useState(false);
  const [myMessage, setMyMessage] = useState(null); // { type: "success" | "error", text }
  const [useSimulated, setUseSimulated] = useState(false);
  const [lateReason, setLateReason] = useState("");

  const myToday = getTodayAttendance(currentUser.id);
  const iCheckedIn = Boolean(myToday?.checkIn);
  const iCheckedOut = Boolean(myToday?.checkOut);

  // My latest attendance records (the server sends only my own to a manager)
  const myHistory = attendance
    .filter((a) => a.employeeId === currentUser.id)
    .slice(0, 7);

  // Get location, verify it is inside the office radius, then run the action
  const handleMyAttendance = async (action) => {
    if (!office) {
      setMyMessage({ type: "error", text: "Office details are not loaded yet." });
      return;
    }
    setMyBusy(true);
    setMyMessage(null);

    try {
      const position = useSimulated
        ? getSimulatedPosition(office)
        : await getCurrentPosition();

      // Quick check for a friendly message. The server checks again.
      const { allowed, distanceMeters } = checkWithinRadius(position, office);
      if (!allowed) {
        setMyMessage({
          type: "error",
          text: `You are ${distanceMeters} m from the office. Move within ${office.radiusMeters} m and try again.`,
        });
        return;
      }

      if (action === "checkIn") {
        await checkIn(position, lateReason.trim());
        setLateReason("");
        setMyMessage({ type: "success", text: "Checked in successfully." });
      } else {
        await checkOut(position);
        setMyMessage({
          type: "success",
          text: "Checked out. Your day is marked present.",
        });
      }
    } catch (error) {
      setMyMessage({ type: "error", text: error.message });
    } finally {
      setMyBusy(false);
    }
  };

  // ---------- Assign task form ----------
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [period, setPeriod] = useState("weekly");
  const [tlChoice, setTlChoice] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");
  const [taskBusy, setTaskBusy] = useState(false);

  // Data loads after the first render, so fall back to the first team lead
  const selectedTl = tlChoice || String(tls[0]?.id ?? "");

  const handleAssign = async (e) => {
    e.preventDefault();
    setFormSuccess("");

    if (!title.trim() || !selectedTl || !dueDate) {
      setFormError("Enter a title, choose a team lead and set a due date");
      return;
    }

    setTaskBusy(true);
    try {
      await addManagerTask({
        title: title.trim(),
        description: description.trim(),
        period,
        tlId: Number(selectedTl),
        dueDate,
      });

      setTitle("");
      setDescription("");
      setDueDate("");
      setFormError("");
      setFormSuccess(`Task assigned to ${getName(Number(selectedTl))}`);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setTaskBusy(false);
    }
  };

  // ---------- Client meetings (manager -> team lead) ----------
  const [meetTl, setMeetTl] = useState("");
  const [meetClient, setMeetClient] = useState("");
  const [meetDate, setMeetDate] = useState("");
  const [meetNote, setMeetNote] = useState("");
  const [meetError, setMeetError] = useState("");
  const [meetSuccess, setMeetSuccess] = useState("");
  const [meetBusy, setMeetBusy] = useState(false);

  // Data loads after the first render, so fall back to the first option
  const selectedMeetTl = meetTl || String(tls[0]?.id ?? "");
  const selectedMeetClient = meetClient || String(clients[0]?.id ?? "");

  const myMeetings = managerVisits.filter((m) => m.managerId === currentUser.id);
  const getClientName = (id) =>
    clients.find((c) => c.id === id)?.name ?? "Unknown client";

  const handleAssignMeeting = async (e) => {
    e.preventDefault();
    setMeetSuccess("");

    if (!selectedMeetTl || !selectedMeetClient || !meetDate) {
      setMeetError("Choose a team lead, a client and a meeting date");
      return;
    }

    setMeetBusy(true);
    try {
      await addManagerVisit({
        tlId: Number(selectedMeetTl),
        clientId: Number(selectedMeetClient),
        date: meetDate,
        note: meetNote.trim(),
      });
      setMeetDate("");
      setMeetNote("");
      setMeetError("");
      setMeetSuccess(
        `Meeting given to ${getName(Number(selectedMeetTl))}. They will assign it to employees.`
      );
    } catch (err) {
      setMeetError(err.message);
    } finally {
      setMeetBusy(false);
    }
  };

  // ---------- Review report ----------
  const [remarks, setRemarks] = useState({}); // { [taskId]: text }
  const [reviewError, setReviewError] = useState({}); // { [taskId]: text }
  const [reviewBusyId, setReviewBusyId] = useState(null);

  const handleReview = async (taskId, decision) => {
    const remark = (remarks[taskId] ?? "").trim();

    if (decision === "rejected" && !remark) {
      setReviewError((prev) => ({ ...prev, [taskId]: "Add a remark to reject" }));
      return;
    }

    setReviewBusyId(taskId);
    try {
      await reviewManagerTask(taskId, decision, remark);
      setReviewError((prev) => ({ ...prev, [taskId]: "" }));
    } catch (err) {
      setReviewError((prev) => ({ ...prev, [taskId]: err.message }));
    } finally {
      setReviewBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="tl-page">
        <p className="tl-empty">Loading your team leads...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="tl-page">
        <p className="tl-error" role="alert">
          {loadError}
        </p>
        <button type="button" className="tl-primary" onClick={reload}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="tl-page">
      <header className="tl-header">
        <div>
          <h1>Manager {currentUser.name}</h1>
          <p>
            {tls.length} team leads · {reviewQueue.length} reports waiting for
            review
          </p>
        </div>
        <button type="button" className="tl-signout" onClick={logout}>
          Sign out
        </button>
      </header>

      {/* My attendance */}
      <section className="tl-card" aria-labelledby="my-attendance-heading">
        <h2 id="my-attendance-heading">My attendance today</h2>

        <p className="tl-empty" style={{ marginBottom: "1rem" }}>
          {iCheckedIn ? (
            <>
              Checked in {myToday.checkIn}
              {myToday.lateMinutes > 0
                ? ` (late ${formatDuration(myToday.lateMinutes)})`
                : ""}
              {iCheckedOut ? ` · Checked out ${myToday.checkOut}` : ""}
              {myToday.earlyOutMinutes > 0
                ? ` (early out ${formatDuration(myToday.earlyOutMinutes)})`
                : ""}
              {myToday.lateReason ? ` · Reason: ${myToday.lateReason}` : ""}
            </>
          ) : (
            "You have not checked in today."
          )}
        </p>

        {myMessage && (
          <p
            className={myMessage.type === "error" ? "tl-error" : "tl-success"}
            role={myMessage.type === "error" ? "alert" : "status"}
          >
            {myMessage.text}
          </p>
        )}

        {!iCheckedIn && (
          <>
            <label htmlFor="manager-late-reason">
              Reason if you are late (optional)
            </label>
            <input
              id="manager-late-reason"
              type="text"
              maxLength={200}
              value={lateReason}
              onChange={(e) => setLateReason(e.target.value)}
              placeholder="Example: bus breakdown"
            />
            <button
              type="button"
              className="tl-primary"
              disabled={myBusy}
              onClick={() => handleMyAttendance("checkIn")}
            >
              {myBusy ? "Checking location..." : "Check in"}
            </button>
          </>
        )}

        {iCheckedIn && !iCheckedOut && (
          <button
            type="button"
            className="tl-primary"
            disabled={myBusy}
            onClick={() => handleMyAttendance("checkOut")}
          >
            {myBusy ? "Checking location..." : "Check out"}
          </button>
        )}

        {iCheckedOut && (
          <p className="tl-success">You are done for today.</p>
        )}

        {ALLOW_SIMULATED && (
          <label
            htmlFor="manager-simulate"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
              marginTop: "1rem",
              fontWeight: 400,
              color: "var(--ink-soft)",
            }}
          >
            <input
              id="manager-simulate"
              type="checkbox"
              checked={useSimulated}
              onChange={(e) => setUseSimulated(e.target.checked)}
            />
            Use simulated location (testing only)
          </label>
        )}

        {myHistory.length > 0 && (
          <div className="tl-table-wrap" style={{ marginTop: "1.25rem" }}>
            <table className="tl-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">In</th>
                  <th scope="col">Out</th>
                  <th scope="col">Late by</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {myHistory.map((a) => (
                  <tr key={a.id}>
                    <td>{formatDate(a.date)}</td>
                    <td>{a.checkIn ?? "-"}</td>
                    <td>{a.checkOut ?? "-"}</td>
                    <td>
                      {a.lateMinutes > 0 ? (
                        <>
                          {formatDuration(a.lateMinutes)}
                          {a.lateReason && (
                            <div className="tl-remark">{a.lateReason}</div>
                          )}
                        </>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td>
                      <span className={`tl-badge tl-badge-${a.status}`}>
                        {ATTENDANCE_LABELS[a.status]}
                        {a.date === getTodayString() && a.status === "incomplete"
                          ? " (today)"
                          : ""}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Team leads */}
      <section className="tl-card" aria-labelledby="tls-heading">
        <h2 id="tls-heading">My team leads</h2>
        {tls.length === 0 ? (
          <p className="tl-empty">
            No team leads are assigned to you yet. Ask the admin to assign some.
          </p>
        ) : (
          <ul className="tl-team">
            {tls.map((tl) => {
              const count = users.filter(
                (u) =>
                  u.role === "employee" && u.tlId === tl.id && u.isActive
              ).length;
              return (
                <li key={tl.id}>
                  <span>{tl.name}</span>
                  <span className="tl-remark">{count} employees</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Client meetings */}
      <section className="tl-card" aria-labelledby="meetings-heading">
        <h2 id="meetings-heading">Client meetings</h2>

        {tls.length === 0 ? (
          <p className="tl-empty">You need team leads to assign meetings.</p>
        ) : clients.length === 0 ? (
          <p className="tl-empty">There are no clients yet.</p>
        ) : (
          <form className="tl-form" onSubmit={handleAssignMeeting} noValidate>
            <div className="tl-form-row">
              <div>
                <label htmlFor="meet-tl">Team lead</label>
                <select
                  id="meet-tl"
                  value={selectedMeetTl}
                  onChange={(e) => setMeetTl(e.target.value)}
                >
                  {tls.map((tl) => (
                    <option key={tl.id} value={tl.id}>
                      {tl.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="meet-client">Client</label>
                <select
                  id="meet-client"
                  value={selectedMeetClient}
                  onChange={(e) => setMeetClient(e.target.value)}
                >
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label htmlFor="meet-date">Meeting date</label>
            <input
              id="meet-date"
              type="date"
              min={getTodayString()}
              value={meetDate}
              onChange={(e) => setMeetDate(e.target.value)}
            />

            <label htmlFor="meet-note">Note (optional)</label>
            <input
              id="meet-note"
              type="text"
              maxLength={300}
              value={meetNote}
              onChange={(e) => setMeetNote(e.target.value)}
              placeholder="Example: discuss the new order"
            />

            {meetError && (
              <p className="tl-error" role="alert">
                {meetError}
              </p>
            )}
            {meetSuccess && (
              <p className="tl-success" role="status">
                {meetSuccess}
              </p>
            )}

            <button type="submit" className="tl-primary" disabled={meetBusy}>
              {meetBusy ? "Assigning..." : "Assign meeting"}
            </button>
          </form>
        )}

        {myMeetings.length > 0 && (
          <div className="tl-table-wrap" style={{ marginTop: "1.25rem" }}>
            <table className="tl-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Client</th>
                  <th scope="col">Team lead</th>
                  <th scope="col">Employees</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {myMeetings.map((m) => (
                  <tr key={m.id}>
                    <td>{formatDate(m.date)}</td>
                    <td>
                      {getClientName(m.clientId)}
                      {m.note && <div className="tl-remark">{m.note}</div>}
                    </td>
                    <td>{getName(m.tlId)}</td>
                    <td>
                      {m.assignedEmployeeIds.length > 0
                        ? m.assignedEmployeeIds.map(getName).join(", ")
                        : "-"}
                    </td>
                    <td>
                      <span
                        className={`tl-status tl-status-${
                          m.status === "completed"
                            ? "approved"
                            : m.status === "assigned"
                              ? "submitted"
                              : "pending"
                        }`}
                      >
                        {m.status === "pending"
                          ? "Not assigned yet"
                          : m.status === "assigned"
                            ? `Assigned (${m.completedCount}/${m.assignedCount} done)`
                            : "Completed"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Review queue */}
      <section className="tl-card" aria-labelledby="review-heading">
        <h2 id="review-heading">Reports to review</h2>
        {reviewQueue.length === 0 ? (
          <p className="tl-empty">Nothing to review right now.</p>
        ) : (
          reviewQueue.map((task) => (
            <article key={task.id} className="tl-review">
              <div className="tl-review-info">
                <h3>{task.title}</h3>
                <p>
                  {getName(task.tlId)} · {PERIOD_LABELS[task.period]} · due{" "}
                  {formatDate(task.dueDate)}
                </p>
                {task.description && <p>{task.description}</p>}
                <p>
                  <strong>Report:</strong> {task.reportText}
                </p>
                <p className="tl-remark">
                  {task.subtaskCount} sub-tasks given to employees
                </p>

                <label htmlFor={`remark-${task.id}`}>Remark</label>
                <input
                  id={`remark-${task.id}`}
                  type="text"
                  value={remarks[task.id] ?? ""}
                  onChange={(e) =>
                    setRemarks((prev) => ({ ...prev, [task.id]: e.target.value }))
                  }
                  placeholder="Required when rejecting"
                />

                {reviewError[task.id] && (
                  <p className="tl-error" role="alert">
                    {reviewError[task.id]}
                  </p>
                )}

                <div className="tl-review-buttons">
                  <button
                    type="button"
                    className="tl-approve"
                    disabled={reviewBusyId === task.id}
                    onClick={() => handleReview(task.id, "approved")}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className="tl-reject"
                    disabled={reviewBusyId === task.id}
                    onClick={() => handleReview(task.id, "rejected")}
                  >
                    Reject
                  </button>
                </div>
              </div>

              {task.proofImage && (
                <img
                  className="tl-proof"
                  src={task.proofImage}
                  alt={`Proof for ${task.title}`}
                />
              )}
            </article>
          ))
        )}
      </section>

      {/* Assign task */}
      <section className="tl-card" aria-labelledby="assign-heading">
        <h2 id="assign-heading">Assign a weekly / monthly task</h2>
        <form className="tl-form" onSubmit={handleAssign} noValidate>
          <label htmlFor="mtask-title">Title</label>
          <input
            id="mtask-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />

          <label htmlFor="mtask-desc">Description</label>
          <textarea
            id="mtask-desc"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />

          <div className="tl-form-row">
            <div>
              <label htmlFor="mtask-tl">Team lead</label>
              <select
                id="mtask-tl"
                value={selectedTl}
                onChange={(e) => setTlChoice(e.target.value)}
              >
                {tls.map((tl) => (
                  <option key={tl.id} value={tl.id}>
                    {tl.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="mtask-period">Period</label>
              <select
                id="mtask-period"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
              >
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>

            <div>
              <label htmlFor="mtask-due">Due date</label>
              <input
                id="mtask-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
          </div>

          {formError && (
            <p className="tl-error" role="alert">
              {formError}
            </p>
          )}
          {formSuccess && (
            <p className="tl-success" role="status">
              {formSuccess}
            </p>
          )}

          <button type="submit" className="tl-primary" disabled={taskBusy}>
            {taskBusy ? "Assigning..." : "Assign task"}
          </button>
        </form>
      </section>

      {/* All tasks */}
      <section className="tl-card" aria-labelledby="tasks-heading">
        <h2 id="tasks-heading">All tasks I assigned</h2>
        {myTasks.length === 0 ? (
          <p className="tl-empty">No tasks yet. Assign the first one above.</p>
        ) : (
          <div className="tl-table-wrap">
            <table className="tl-table">
              <thead>
                <tr>
                  <th scope="col">Task</th>
                  <th scope="col">Team lead</th>
                  <th scope="col">Period</th>
                  <th scope="col">Due</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {myTasks.map((t) => (
                  <tr key={t.id}>
                    <td>
                      {t.title}
                      {t.managerRemark && (
                        <div className="tl-remark">{t.managerRemark}</div>
                      )}
                    </td>
                    <td>{getName(t.tlId)}</td>
                    <td>{PERIOD_LABELS[t.period]}</td>
                    <td>{formatDate(t.dueDate)}</td>
                    <td>
                      <span className={`tl-status tl-status-${t.status}`}>
                        {STATUS_LABELS[t.status]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}