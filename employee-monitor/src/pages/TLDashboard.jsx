import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useData, getTodayString } from "../context/DataContext";
import { getCurrentPosition, checkWithinRadius } from "../utils/location";
import { formatDuration } from "../utils/duration";
import "./TLDashboard.css";

const TASK_STATUS_LABELS = {
  pending: "Pending",
  submitted: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
};

const MAX_PROOF_BYTES = 1024 * 1024; // 1 MB

const VISIT_LABELS = {
  scheduled: "Scheduled",
  completed: "Completed",
  missed: "Missed",
};

// Reuse the task status colors for visit statuses
const VISIT_STATUS_CLASS = {
  scheduled: "pending",
  completed: "approved",
  missed: "rejected",
};

function formatDate(dateString) {
  return new Date(dateString + "T00:00:00").toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
}

export default function TLDashboard() {
  const { currentUser, logout } = useAuth();
  const {
    users,
    clients,
       office,
    attendance,
    getTodayAttendance,
    checkIn,
    checkOut,
    tasks,
    clientVisits,
    loading,
    loadError,
    reload,
    addTask,
    reviewTask,
    addClientVisit,
    managerTasks,
    submitManagerTask,
    managerVisits,
    assignManagerVisit,
  } = useData();
  // Employees who report to this team lead
  const team = users.filter(
    (u) => u.role === "employee" && u.tlId === currentUser.id
  );
  const teamIds = team.map((m) => m.id);
  const getName = (id) => users.find((u) => u.id === id)?.name ?? "Unknown";

  const teamTasks = tasks.filter((t) => teamIds.includes(t.assignedTo));
  const reviewQueue = teamTasks.filter((t) => t.status === "submitted");

  // Weekly / monthly tasks my manager gave me
  const myManagerTasks = managerTasks.filter((t) => t.tlId === currentUser.id);
  const openManagerTasks = myManagerTasks.filter((t) => t.status !== "approved");

  // ---------- Assign task form ----------
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");
  const [taskBusy, setTaskBusy] = useState(false);
  const [parentId, setParentId] = useState(""); // optional manager task

  // Data loads after the first render, so fall back to the first team member
  const taskEmployee = assignedTo || String(team[0]?.id ?? "");

  const handleAssign = async (e) => {
    e.preventDefault();
    setFormSuccess("");

    if (!title.trim() || !taskEmployee || !dueDate) {
      setFormError("Enter a title, choose an employee and set a due date");
      return;
    }

    setTaskBusy(true);
    try {
      await addTask({
        title: title.trim(),
        description: description.trim(),
        assignedTo: Number(taskEmployee),
        parentId: parentId ? Number(parentId) : undefined,
        dueDate,
      });

      setTitle("");
      setDescription("");
      setDueDate("");
      setFormError("");
      setFormSuccess(`Task assigned to ${getName(Number(taskEmployee))}`);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setTaskBusy(false);
    }
  };

  // ---------- Client meetings from my manager ----------
  const myMeetings = managerVisits.filter((m) => m.tlId === currentUser.id);
  const [meetPicks, setMeetPicks] = useState({}); // { [meetingId]: [employeeId] }
  const [meetErrors, setMeetErrors] = useState({}); // { [meetingId]: text }
  const [meetBusyId, setMeetBusyId] = useState(null);

  const toggleMeetPick = (meetingId, employeeId) => {
    setMeetPicks((prev) => {
      const current = prev[meetingId] ?? [];
      const next = current.includes(employeeId)
        ? current.filter((id) => id !== employeeId)
        : [...current, employeeId];
      return { ...prev, [meetingId]: next };
    });
  };

  const handleAssignMeeting = async (meetingId) => {
    const picked = meetPicks[meetingId] ?? [];
    if (picked.length === 0) {
      setMeetErrors((prev) => ({
        ...prev,
        [meetingId]: "Choose at least one employee",
      }));
      return;
    }

    setMeetBusyId(meetingId);
    try {
      await assignManagerVisit(meetingId, picked);
      setMeetPicks((prev) => ({ ...prev, [meetingId]: [] }));
      setMeetErrors((prev) => ({ ...prev, [meetingId]: "" }));
    } catch (err) {
      setMeetErrors((prev) => ({ ...prev, [meetingId]: err.message }));
    } finally {
      setMeetBusyId(null);
    }
  };

  // ---------- Assign client visit form ----------
  const teamVisits = clientVisits
    .filter((v) => teamIds.includes(v.employeeId))
    .sort((a, b) => b.date.localeCompare(a.date));
  const getClientName = (id) => clients.find((c) => c.id === id)?.name ?? "Unknown";

  const [visitEmployee, setVisitEmployee] = useState("");
  const [visitClient, setVisitClient] = useState("");
  const [visitDate, setVisitDate] = useState("");
  const [visitError, setVisitError] = useState("");
  const [visitSuccess, setVisitSuccess] = useState("");
  const [visitBusy, setVisitBusy] = useState(false);

  // Same fallback as the task form
  const visitEmployeeId = visitEmployee || String(team[0]?.id ?? "");
  // The client is typed. It must match a client name from the list.
  const matchedClient = clients.find(
    (c) => c.name.toLowerCase() === visitClient.trim().toLowerCase()
  );
  const visitClientId = matchedClient ? String(matchedClient.id) : "";

  const handleAssignVisit = async (e) => {
    e.preventDefault();
    setVisitSuccess("");

      if (visitClient.trim() && !visitClientId) {
      setVisitError("Client not found. Pick a name from the suggestions.");
      return;
    }

    if (!visitEmployeeId || !visitClientId || !visitDate) {
      setVisitError("Choose an employee, a client and a visit date");
      return;
    }

    setVisitBusy(true);
    try {
      await addClientVisit({
        employeeId: Number(visitEmployeeId),
        clientId: Number(visitClientId),
        date: visitDate,
      });

      setVisitDate("");
      setVisitClient("");
      setVisitError("");
      setVisitSuccess(
        `Visit to ${getClientName(Number(visitClientId))} assigned to ${getName(Number(visitEmployeeId))}`
      );
    } catch (err) {
      setVisitError(err.message);
    } finally {
      setVisitBusy(false);
    }
  };

  // ---------- Review proof ----------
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
      await reviewTask(taskId, decision, remark);
      setReviewError((prev) => ({ ...prev, [taskId]: "" }));
    } catch (err) {
      setReviewError((prev) => ({ ...prev, [taskId]: err.message }));
    } finally {
      setReviewBusyId(null);
    }
  };

    // ---------- Reports to my manager ----------
  const [reportTexts, setReportTexts] = useState({}); // { [taskId]: text }
  const [reportFiles, setReportFiles] = useState({}); // { [taskId]: File }
  const [reportErrors, setReportErrors] = useState({}); // { [taskId]: text }
  const [reportBusyId, setReportBusyId] = useState(null);

  const setReportError = (taskId, text) =>
    setReportErrors((prev) => ({ ...prev, [taskId]: text }));

  const handleReportFile = (taskId, event) => {
    const chosen = event.target.files[0];
    setReportFiles((prev) => ({ ...prev, [taskId]: null }));
    if (!chosen) return;

    if (!chosen.type.startsWith("image/")) {
      setReportError(taskId, "Please choose an image file (PNG or JPG).");
      return;
    }
    if (chosen.size > MAX_PROOF_BYTES) {
      setReportError(taskId, "Image is larger than 1 MB. Please choose a smaller one.");
      return;
    }
    setReportError(taskId, "");
    setReportFiles((prev) => ({ ...prev, [taskId]: chosen }));
  };

  const handleSubmitReport = async (taskId) => {
    const text = (reportTexts[taskId] ?? "").trim();
    const file = reportFiles[taskId];

    if (!text || !file) {
      setReportError(taskId, "Write the report and choose a proof image");
      return;
    }

    setReportBusyId(taskId);
    try {
      await submitManagerTask(taskId, text, file);
      setReportError(taskId, "");
      setReportTexts((prev) => ({ ...prev, [taskId]: "" }));
      setReportFiles((prev) => ({ ...prev, [taskId]: null }));
    } catch (err) {
      setReportError(taskId, err.message);
    } finally {
      setReportBusyId(null);
    }
  };

  // ---------- My own attendance (team leads also check in and out) ----------
  const [myBusy, setMyBusy] = useState(false);
  const [lateReason, setLateReason] = useState("");
  const [myMessage, setMyMessage] = useState(null); // { type: "success" | "error", text }

  const myToday = getTodayAttendance(currentUser.id);
  const iCheckedIn = Boolean(myToday?.checkIn);
  const iCheckedOut = Boolean(myToday?.checkOut);

  // Get location, verify it is inside the office radius, then run the action
  const handleMyAttendance = async (action) => {
    if (!office) {
      setMyMessage({ type: "error", text: "Office details are not loaded yet." });
      return;
    }
    setMyBusy(true);
    setMyMessage(null);

    try {
      const position = await getCurrentPosition();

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

  // Today's attendance label for one employee
  const getTodayLabel = (employeeId) => {
    const record = attendance.find(
      (a) => a.employeeId === employeeId && a.date === getTodayString()
    );
    if (!record) return { text: "Not checked in", className: "absent" };
    const late =
      record.lateMinutes > 0 ? ` · late ${formatDuration(record.lateMinutes)}` : "";
    const early =
      record.earlyOutMinutes > 0
        ? ` · early out ${formatDuration(record.earlyOutMinutes)}`
        : "";
    if (record.checkOut) {
      return { text: `Present (out ${record.checkOut})${late}${early}`, className: "present" };
    }
    return { text: `Checked in ${record.checkIn}${late}`, className: "incomplete" };
  };

  if (loading) {
    return (
      <div className="tl-page">
        <p className="tl-empty">Loading your team...</p>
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
          <h1>Team of {currentUser.name}</h1>
          <p>
            {team.length} employees · {reviewQueue.length} waiting for review
          </p>
        </div>
        <button type="button" className="tl-signout" onClick={logout}>
          Sign out
        </button>
      </header>

           {/* My attendance */}
      <section className="tl-card" aria-labelledby="my-attendance-heading">
        <h2 id="my-attendance-heading">My attendance today</h2>

        {iCheckedIn && (
          <p className="tl-empty" style={{ marginBottom: "1rem" }}>
            Checked in {myToday.checkIn}
            {myToday.lateMinutes > 0
              ? ` (late ${formatDuration(myToday.lateMinutes)})`
              : ""}
            {iCheckedOut ? ` · Checked out ${myToday.checkOut}` : ""}
            {myToday.earlyOutMinutes > 0
              ? ` (early out ${formatDuration(myToday.earlyOutMinutes)})`
              : ""}
            {myToday.lateReason ? ` · Reason: ${myToday.lateReason}` : ""}
          </p>
        )}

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
            <label htmlFor="tl-late-reason">
              Reason if you are late (optional)
            </label>
            <input
              id="tl-late-reason"
              type="text"
              maxLength={200}
              value={lateReason}
              onChange={(e) => setLateReason(e.target.value)}
              placeholder="Example: bus breakdown"
            />
          </>
        )}

        {!iCheckedIn && (
          <button
            type="button"
            className="tl-primary"
            disabled={myBusy}
            onClick={() => handleMyAttendance("checkIn")}
          >
            {myBusy ? "Checking location..." : "Check in"}
          </button>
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

        {iCheckedOut && <p className="tl-empty">Your day is marked present.</p>}
      </section>

      {/* Tasks from my manager */}
      <section className="tl-card" aria-labelledby="manager-tasks-heading">
        <h2 id="manager-tasks-heading">Tasks from my manager</h2>
        {myManagerTasks.length === 0 ? (
          <p className="tl-empty">No tasks from your manager yet.</p>
        ) : (
          myManagerTasks.map((task) => (
            <article key={task.id} className="tl-review">
              <div className="tl-review-info">
                <h3>
                  {task.title}{" "}
                  <span className={`tl-status tl-status-${task.status}`}>
                    {TASK_STATUS_LABELS[task.status]}
                  </span>
                </h3>
                <p>
                  {task.period === "weekly" ? "Weekly" : "Monthly"} · due{" "}
                  {formatDate(task.dueDate)} · {task.subtaskCount} sub-tasks given
                </p>
                {task.description && <p>{task.description}</p>}
                {task.managerRemark && (
                  <p className="tl-remark">Manager remark: {task.managerRemark}</p>
                )}

                {task.status === "submitted" && (
                  <p className="tl-empty">Report sent. Waiting for your manager.</p>
                )}

                {(task.status === "pending" || task.status === "rejected") && (
                  <>
                    <label htmlFor={`report-${task.id}`}>Report</label>
                    <textarea
                      id={`report-${task.id}`}
                      rows={3}
                      value={reportTexts[task.id] ?? ""}
                      onChange={(e) =>
                        setReportTexts((prev) => ({
                          ...prev,
                          [task.id]: e.target.value,
                        }))
                      }
                    />

                    <label htmlFor={`report-proof-${task.id}`}>
                      Proof image (max 1 MB)
                    </label>
                    <input
                      id={`report-proof-${task.id}`}
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleReportFile(task.id, e)}
                    />

                    {reportErrors[task.id] && (
                      <p className="tl-error" role="alert">
                        {reportErrors[task.id]}
                      </p>
                    )}

                    <button
                      type="button"
                      className="tl-primary"
                      disabled={reportBusyId === task.id}
                      onClick={() => handleSubmitReport(task.id)}
                    >
                      {reportBusyId === task.id ? "Sending..." : "Send report"}
                    </button>
                  </>
                )}
              </div>
            </article>
          ))
        )}
      </section>

      {/* Team attendance today */}
      <section className="tl-card" aria-labelledby="team-heading">
        <h2 id="team-heading">Team attendance today</h2>
        {team.length === 0 ? (
          <p className="tl-empty">No employees are assigned to you yet.</p>
        ) : (
          <ul className="tl-team">
            {team.map((member) => {
              const label = getTodayLabel(member.id);
              return (
                <li key={member.id}>
                  <span>{member.name}</span>
                  <span className={`tl-badge tl-badge-${label.className}`}>
                    {label.text}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Review queue */}
      <section className="tl-card" aria-labelledby="review-heading">
        <h2 id="review-heading">Proofs to review</h2>
        {reviewQueue.length === 0 ? (
          <p className="tl-empty">Nothing to review right now.</p>
        ) : (
          reviewQueue.map((task) => (
            <article key={task.id} className="tl-review">
              <div className="tl-review-info">
                <h3>{task.title}</h3>
                <p>
                  {getName(task.assignedTo)} · due {formatDate(task.dueDate)}
                </p>
                {task.description && <p>{task.description}</p>}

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
        <h2 id="assign-heading">Assign a task</h2>
        <form className="tl-form" onSubmit={handleAssign} noValidate>
          <label htmlFor="task-title">Title</label>
          <input
            id="task-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />

          <label htmlFor="task-desc">Description</label>
          <textarea
            id="task-desc"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />

          <div className="tl-form-row">
            <div>
              <label htmlFor="task-employee">Employee</label>
              <select
                id="task-employee"
                value={taskEmployee}
                onChange={(e) => setAssignedTo(e.target.value)}
              >
                {team.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="task-due">Due date</label>
              <input
                id="task-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
          </div>

          <label htmlFor="task-parent">For manager task (optional)</label>
          <select
            id="task-parent"
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
          >
            <option value="">None</option>
            {openManagerTasks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} ({t.period})
              </option>
            ))}
          </select>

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

      {/* Client meetings from my manager */}
      <section className="tl-card" aria-labelledby="meetings-heading">
        <h2 id="meetings-heading">Client meetings from my manager</h2>
        {myMeetings.length === 0 ? (
          <p className="tl-empty">No client meetings from your manager yet.</p>
        ) : (
          myMeetings.map((m) => {
            const notAssigned = team.filter(
              (e) => !m.assignedEmployeeIds.includes(e.id)
            );
            const upcoming = m.date >= getTodayString();
            return (
              <article key={m.id} className="tl-review">
                <div className="tl-review-info">
                  <h3>
                    {clients.find((c) => c.id === m.clientId)?.name ??
                      "Unknown client"}
                  </h3>
                  <p>
                    {getName(m.managerId)} · {m.date}
                    {" · "}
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
                  </p>
                  {m.note && <p>{m.note}</p>}
                  {m.assignedEmployeeIds.length > 0 && (
                    <p className="tl-remark">
                      Assigned to: {m.assignedEmployeeIds.map(getName).join(", ")}
                    </p>
                  )}

                  {upcoming && notAssigned.length > 0 && (
                    <>
                      <p style={{ marginBottom: "0.4rem" }}>
                        Assign to employees:
                      </p>
                      {notAssigned.map((emp) => (
                        <label
                          key={emp.id}
                          htmlFor={`meet-${m.id}-emp-${emp.id}`}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "0.5rem",
                            fontWeight: 400,
                          }}
                        >
                          <input
                            id={`meet-${m.id}-emp-${emp.id}`}
                            type="checkbox"
                            style={{ width: "auto", marginBottom: 0 }}
                            checked={(meetPicks[m.id] ?? []).includes(emp.id)}
                            onChange={() => toggleMeetPick(m.id, emp.id)}
                          />
                          {emp.name}
                        </label>
                      ))}

                      {meetErrors[m.id] && (
                        <p className="tl-error" role="alert" style={{ marginTop: "0.6rem" }}>
                          {meetErrors[m.id]}
                        </p>
                      )}

                      <div className="tl-review-buttons">
                        <button
                          type="button"
                          className="tl-primary"
                          disabled={meetBusyId === m.id}
                          onClick={() => handleAssignMeeting(m.id)}
                        >
                          {meetBusyId === m.id ? "Assigning..." : "Assign to employees"}
                        </button>
                      </div>
                    </>
                  )}

                  {!upcoming && m.status === "pending" && (
                    <p className="tl-remark">The date of this meeting has passed.</p>
                  )}
                  {upcoming && team.length === 0 && (
                    <p className="tl-remark">You have no employees to assign this to.</p>
                  )}
                </div>
              </article>
            );
          })
        )}
      </section>

      {/* Assign client visit */}
      <section className="tl-card" aria-labelledby="visit-heading">
        <h2 id="visit-heading">Assign a client visit</h2>
        <form className="tl-form" onSubmit={handleAssignVisit} noValidate>
          <div className="tl-form-row">
            <div>
              <label htmlFor="visit-employee">Employee</label>
              <select
                id="visit-employee"
                value={visitEmployeeId}
                onChange={(e) => setVisitEmployee(e.target.value)}
              >
                {team.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="visit-client">Client</label>
                <input
                id="visit-client"
                type="text"
                list="visit-client-options"
                autoComplete="off"
                placeholder="Type a client name"
                value={visitClient}
                onChange={(e) => setVisitClient(e.target.value)}
              />
              <datalist id="visit-client-options">
                {clients.map((c) => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>
            </div>
          </div>

          <label htmlFor="visit-date">Visit date</label>
          <input
            id="visit-date"
            type="date"
            value={visitDate}
            onChange={(e) => setVisitDate(e.target.value)}
          />

          {visitError && (
            <p className="tl-error" role="alert">
              {visitError}
            </p>
          )}
          {visitSuccess && (
            <p className="tl-success" role="status">
              {visitSuccess}
            </p>
          )}

          <button type="submit" className="tl-primary" disabled={visitBusy}>
            {visitBusy ? "Assigning..." : "Assign visit"}
          </button>
        </form>
      </section>

      {/* Team client visits */}
      <section className="tl-card" aria-labelledby="visits-heading">
        <h2 id="visits-heading">Team client visits</h2>
        {teamVisits.length === 0 ? (
          <p className="tl-empty">No client visits yet. Assign one above.</p>
        ) : (
          <div className="tl-table-wrap">
            <table className="tl-table">
              <thead>
                <tr>
                  <th scope="col">Client</th>
                  <th scope="col">Employee</th>
                  <th scope="col">Date</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {teamVisits.map((v) => (
                  <tr key={v.id}>
                    <td>
                      {getClientName(v.clientId)}
                      {v.checkInTime && (
                        <div className="tl-remark">
                          Checked in {v.checkInTime} ({v.distanceMeters} m)
                        </div>
                      )}
                    </td>
                    <td>{getName(v.employeeId)}</td>
                    <td>{formatDate(v.date)}</td>
                    <td>
                      <span className={`tl-status tl-status-${VISIT_STATUS_CLASS[v.status]}`}>
                        {VISIT_LABELS[v.status]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* All team tasks */}
      <section className="tl-card" aria-labelledby="tasks-heading">
        <h2 id="tasks-heading">All team tasks</h2>
        {teamTasks.length === 0 ? (
          <p className="tl-empty">No tasks yet. Assign the first one above.</p>
        ) : (
          <div className="tl-table-wrap">
            <table className="tl-table">
              <thead>
                <tr>
                  <th scope="col">Task</th>
                  <th scope="col">Employee</th>
                  <th scope="col">Due</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {teamTasks.map((t) => (
                  <tr key={t.id}>
                    <td>
                      {t.title}
                      {t.tlRemark && <div className="tl-remark">{t.tlRemark}</div>}
                    </td>
                    <td>{getName(t.assignedTo)}</td>
                    <td>{formatDate(t.dueDate)}</td>
                    <td>
                      <span className={`tl-status tl-status-${t.status}`}>
                        {TASK_STATUS_LABELS[t.status]}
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