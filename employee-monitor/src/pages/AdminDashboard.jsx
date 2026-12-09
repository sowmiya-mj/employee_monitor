import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useData, getTodayString } from "../context/DataContext";
import { formatDuration } from "../utils/duration";
// Reuses the team lead dashboard styles
import "./TLDashboard.css";

const STATUS_LABELS = {
  present: "Present",
  incomplete: "Incomplete",
  absent: "Absent",
  none: "No record",
};

function formatMoney(amount) {
  return "₹" + Math.round(amount).toLocaleString("en-IN");
}

export default function AdminDashboard() {
  const { logout } = useAuth();
  const {
    users,
    attendance,
    tasks,
    clientVisits,
    loading,
    loadError,
    reload,
    closeDay,
    getSalary,
    getSalarySetting,
    saveSalarySetting,
    createUser,
    updateUser,
    deleteUser,
  } = useData();

  // Deactivated users are hidden from reports, but kept in the team table below
  const employees = users.filter((u) => u.role === "employee" && u.isActive);
  const teamLeads = users.filter((u) => u.role === "tl" && u.isActive);
  const managers = users.filter((u) => u.role === "manager" && u.isActive);
  const manageableUsers = users.filter((u) => u.role !== "admin");
  const getName = (id) => users.find((u) => u.id === id)?.name ?? "Unknown";

  // ---------- Add user ----------
  const EMPTY_FORM = {
    name: "",
    email: "",
    password: "",
    role: "employee",
    tlId: "",
    managerId: "",
    monthlySalary: "",
  };
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [formSuccess, setFormSuccess] = useState("");
  const [saving, setSaving] = useState(false);
  const [teamError, setTeamError] = useState("");

  const handleFormChange = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleAddUser = async (e) => {
    e.preventDefault();
    setFormError("");
    setFormSuccess("");

    if (!form.name.trim() || !form.email.trim() || !form.password) {
      setFormError("Name, email and password are required");
      return;
    }
    if (form.role === "employee" && !form.tlId) {
      setFormError("Choose a team lead for this employee");
      return;
    }

    setSaving(true);
    try {
      const user = await createUser({
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role,
        tlId: form.role === "employee" ? Number(form.tlId) : null,
        managerId:
          form.role === "tl" && form.managerId ? Number(form.managerId) : null,
        monthlySalary: form.monthlySalary === "" ? 0 : Number(form.monthlySalary),
      });
      const roleText = {
        manager: "a manager",
        tl: "a team lead",
        employee: "an employee",
      };
      setFormSuccess(`${user.name} was added as ${roleText[user.role]}.`);
      setForm(EMPTY_FORM);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  // ---------- Team management ----------
  const handleChangeTl = async (userId, tlId) => {
    setTeamError("");
    try {
      await updateUser(userId, { tlId: Number(tlId) });
    } catch (err) {
      setTeamError(err.message);
    }
  };

  const handleChangeManager = async (userId, managerId) => {
    setTeamError("");
    try {
      await updateUser(userId, { managerId: Number(managerId) });
    } catch (err) {
      setTeamError(err.message);
    }
  };

  const handleToggleActive = async (user) => {
    setTeamError("");

    if (user.isActive) {
      // Warn first if this person still has people under them
      if (user.role === "tl") {
        const members = users.filter((u) => u.tlId === user.id && u.isActive);
        if (members.length > 0) {
          window.alert(
            `${user.name} still has ${members.length} employee(s): ${members
              .map((m) => m.name)
              .join(", ")}.\n\nMove them to another team lead first, then deactivate.`
          );
          return;
        }
      }
      if (user.role === "manager") {
        const leads = users.filter(
          (u) => u.role === "tl" && u.managerId === user.id && u.isActive
        );
        if (leads.length > 0) {
          window.alert(
            `${user.name} still has ${leads.length} team lead(s): ${leads
              .map((t) => t.name)
              .join(", ")}.\n\nMove them to another manager first, then deactivate.`
          );
          return;
        }
      }
      if (
        !window.confirm(`Deactivate ${user.name}? They will not be able to sign in.`)
      ) {
        return;
      }
    }

    try {
      await updateUser(user.id, { isActive: !user.isActive });
    } catch (err) {
      setTeamError(err.message);
      window.alert(err.message);
    }
  };

  // Permanent delete (only shown for deactivated users)
  const handleDelete = async (user) => {
    setTeamError("");
    const confirmed = window.confirm(
      `Permanently delete ${user.name}?\n\n` +
        "Their attendance, tasks and client visits will be deleted too. " +
        "Tasks and meetings they gave to others will also be removed. " +
        "This cannot be undone."
    );
    if (!confirmed) return;

    try {
      await deleteUser(user.id);
    } catch (err) {
      setTeamError(err.message);
      window.alert(err.message);
    }
  };

  const [day, setDay] = useState(getTodayString());
  const [month, setMonth] = useState(getTodayString().slice(0, 7)); // YYYY-MM
  const [summary, setSummary] = useState("");
  const [closeError, setCloseError] = useState("");
  const [closing, setClosing] = useState(false);

  // ---------- Salary (calculated by the server) ----------
  const [salary, setSalary] = useState(null); // { month, rules, rows, totalNet }
  const [salaryError, setSalaryError] = useState("");
  const [deductLateEarly, setDeductLateEarly] = useState(false);
  const [settingBusy, setSettingBusy] = useState(false);

  // Load the late / early out cut setting once
  useEffect(() => {
    getSalarySetting()
      .then((data) => setDeductLateEarly(data.deductLateEarly))
      .catch((err) => setSalaryError(err.message));
    // getSalarySetting is recreated on every render, so it is left out on purpose
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Turn the cut ON or OFF, then reload the salary table
  const handleToggleDeduct = async (checked) => {
    setSettingBusy(true);
    try {
      const data = await saveSalarySetting(checked);
      setDeductLateEarly(data.deductLateEarly);
      setSalary(await getSalary(month));
      setSalaryError("");
    } catch (err) {
      setSalaryError(err.message);
    } finally {
      setSettingBusy(false);
    }
  };

  // Load again when the month changes, or when attendance / tasks change
  useEffect(() => {
    if (!month) return;
    let cancelled = false;
    getSalary(month)
      .then((data) => {
        if (!cancelled) {
          setSalary(data);
          setSalaryError("");
        }
      })
      .catch((err) => {
        if (!cancelled) setSalaryError(err.message);
      });
    return () => {
      cancelled = true;
    };
    // getSalary is recreated on every render, so it is left out on purpose
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, attendance, tasks]);

  // ---------- Close day ----------
  const handleCloseDay = async () => {
    if (!day) return;

    if (
      day === getTodayString() &&
      !window.confirm(
        "Closing today marks everyone who has not checked in as absent, and they cannot check in after that. Continue?"
      )
    ) {
      return;
    }

    setClosing(true);
    setSummary("");
    setCloseError("");
    try {
      const result = await closeDay(day);
      setSummary(
        `Day closed: ${result.absent} marked absent, ${result.incomplete} incomplete (no check-out), ${result.missedVisits} client visits missed.`
      );
    } catch (err) {
      setCloseError(err.message);
    } finally {
      setClosing(false);
    }
  };

  // ---------- Attendance report for the chosen day ----------
  const attendanceUsers = users.filter(
    (u) =>
      (u.role === "employee" || u.role === "tl" || u.role === "manager") &&
      u.isActive
  );
  const dayRows = attendanceUsers.map((emp) => {
    const record = attendance.find((a) => a.employeeId === emp.id && a.date === day);
    return {
      emp,
      checkIn: record?.checkIn ?? "-",
      checkOut: record?.checkOut ?? "-",
      lateMinutes: record?.lateMinutes ?? 0,
      lateReason: record?.lateReason ?? "",
      earlyOutMinutes: record?.earlyOutMinutes ?? 0,
      status: record?.status ?? "none",
    };
  });

  const salaryRows = salary?.rows ?? [];
  const rules = salary?.rules;
  const totalNet = salary?.totalNet ?? 0;

  // ---------- Client visit report ----------
  const visitRows = [...clientVisits].sort((a, b) => b.date.localeCompare(a.date));
  const countVisits = (status) => clientVisits.filter((v) => v.status === status).length;

  if (loading) {
    return (
      <div className="tl-page">
        <p className="tl-empty">Loading...</p>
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
          <h1>Admin dashboard</h1>
          <p>
            {employees.length} employees · {countVisits("completed")} visits completed ·{" "}
            {countVisits("missed")} missed
          </p>
        </div>
        <button type="button" className="tl-signout" onClick={logout}>
          Sign out
        </button>
      </header>

        {/* Add user */}
      <section className="tl-card" aria-labelledby="add-user-heading">
        <h2 id="add-user-heading">Add user</h2>
        <form className="tl-form" onSubmit={handleAddUser} noValidate>
          <div className="tl-form-row">
            <div>
              <label htmlFor="new-name">Name</label>
              <input
                id="new-name"
                type="text"
                value={form.name}
                onChange={(e) => handleFormChange("name", e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="new-email">Email</label>
              <input
                id="new-email"
                type="email"
                autoComplete="off"
                value={form.email}
                onChange={(e) => handleFormChange("email", e.target.value)}
              />
            </div>
          </div>

          <div className="tl-form-row">
            <div>
              <label htmlFor="new-password">Password</label>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={form.password}
                onChange={(e) => handleFormChange("password", e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="new-salary">Monthly salary</label>
              <input
                id="new-salary"
                type="number"
                min="0"
                value={form.monthlySalary}
                onChange={(e) => handleFormChange("monthlySalary", e.target.value)}
              />
            </div>
          </div>

          <div className="tl-form-row">
            <div>
              <label htmlFor="new-role">Role</label>
              <select
                id="new-role"
                value={form.role}
                onChange={(e) => handleFormChange("role", e.target.value)}
              >
                <option value="employee">Employee</option>
                <option value="tl">Team lead</option>
                <option value="manager">Manager</option>
              </select>
            </div>
            {form.role === "tl" && (
              <div>
                <label htmlFor="new-manager">Manager</label>
                <select
                  id="new-manager"
                  value={form.managerId}
                  onChange={(e) => handleFormChange("managerId", e.target.value)}
                >
                  <option value="">No manager yet</option>
                  {managers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {form.role === "employee" && (
              <div>
                <label htmlFor="new-tl">Team lead</label>
                <select
                  id="new-tl"
                  value={form.tlId}
                  onChange={(e) => handleFormChange("tlId", e.target.value)}
                >
                  <option value="">Choose a team lead</option>
                  {teamLeads.map((tl) => (
                    <option key={tl.id} value={tl.id}>
                      {tl.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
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

          <button type="submit" className="tl-primary" disabled={saving}>
            {saving ? "Adding..." : "Add user"}
          </button>
        </form>
      </section>

      {/* Team management */}
      <section className="tl-card" aria-labelledby="team-heading">
        <h2 id="team-heading">Teams</h2>

        {teamError && (
          <p className="tl-error" role="alert">
            {teamError}
          </p>
        )}

        {manageableUsers.length === 0 ? (
          <p className="tl-empty">No team leads or employees yet.</p>
        ) : (
          <div className="tl-table-wrap">
            <table className="tl-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Team lead</th>
                  <th scope="col">Manager</th>
                  <th scope="col">Status</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {manageableUsers.map((u) => (
                  <tr key={u.id}>
                    <td>{u.name}</td>
                    <td>{u.email}</td>
                    <td>
                      {u.role === "manager"
                        ? "Manager"
                        : u.role === "tl"
                          ? "Team lead"
                          : "Employee"}
                    </td>
                    <td>
                      {u.role === "employee" ? (
                        <select
                          aria-label={`Team lead of ${u.name}`}
                          value={u.tlId ?? ""}
                          disabled={!u.isActive}
                          onChange={(e) => handleChangeTl(u.id, e.target.value)}
                        >
                          {!u.tlId && (
                            <option value="" disabled>
                              Choose a team lead
                            </option>
                          )}
                          {teamLeads.map((tl) => (
                            <option key={tl.id} value={tl.id}>
                              {tl.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        u.role === "manager"
                          ? `${users.filter((t) => t.role === "tl" && t.managerId === u.id && t.isActive).length} team leads · ${
                              users.filter((m) => {
                                const tl = users.find((t) => t.id === m.tlId);
                                return m.role === "employee" && m.isActive && tl && tl.managerId === u.id && tl.isActive;
                              }).length
                            } employees`
                          : `${users.filter((m) => m.tlId === u.id && m.isActive).length} employees`
                      )}
                    </td>
                    <td>
                      {u.role === "tl" ? (
                        <select
                          aria-label={`Manager of ${u.name}`}
                          value={u.managerId ?? ""}
                          disabled={!u.isActive}
                          onChange={(e) => handleChangeManager(u.id, e.target.value)}
                        >
                          {!u.managerId && (
                            <option value="" disabled>
                              Choose a manager
                            </option>
                          )}
                          {managers.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td>
                      <span
                        className={`tl-badge tl-badge-${u.isActive ? "present" : "absent"}`}
                      >
                        {u.isActive ? "Active" : "Deactivated"}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="tl-signout"
                        onClick={() => handleToggleActive(u)}
                      >
                        {u.isActive ? "Deactivate" : "Reactivate"}
                      </button>
                      {!u.isActive && (
                        <button
                          type="button"
                          className="tl-reject"
                          style={{ marginLeft: "0.5rem" }}
                          onClick={() => handleDelete(u)}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Close day */}
      <section className="tl-card" aria-labelledby="close-heading">
        <h2 id="close-heading">End of day</h2>
        <div className="tl-form">
          <label htmlFor="admin-day">Date</label>
          <input
            id="admin-day"
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />

          <button
            type="button"
            className="tl-primary"
            onClick={handleCloseDay}
            disabled={closing}
          >
            {closing ? "Closing..." : "Close day"}
          </button>

          {closeError && (
            <p className="tl-error" role="alert">
              {closeError}
            </p>
          )}

          {summary && (
            <p className="tl-success" role="status">
              {summary}
            </p>
          )}
        </div>
      </section>

      {/* Attendance report */}
      <section className="tl-card" aria-labelledby="att-heading">
        <h2 id="att-heading">Attendance on {day}</h2>
        <div className="tl-table-wrap">
          <table className="tl-table">
            <thead>
              <tr>
                <th scope="col">Employee</th>
                <th scope="col">Team lead</th>
                <th scope="col">In</th>
                <th scope="col">Out</th>
                <th scope="col">Late by</th>
                <th scope="col">Early out by</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {dayRows.map((r) => (
                <tr key={r.emp.id}>
                  <td>{r.emp.name}</td>
                  <td>
                    {r.emp.role === "manager"
                      ? "Manager"
                      : r.emp.role === "tl"
                        ? "Team lead"
                        : getName(r.emp.tlId)}
                  </td>
                  <td>{r.checkIn}</td>
                  <td>{r.checkOut}</td>
                  <td>
                    {r.lateMinutes > 0 ? (
                      <>
                        <span className="tl-badge tl-badge-absent">
                          {formatDuration(r.lateMinutes)}
                        </span>
                        {r.lateReason && (
                          <div className="tl-remark">{r.lateReason}</div>
                        )}
                      </>
                    ) : (
                      "-"
                    )}
                  </td>
                  <td>
                    {r.earlyOutMinutes > 0 ? (
                      <span className="tl-badge tl-badge-incomplete">
                        {formatDuration(r.earlyOutMinutes)}
                      </span>
                    ) : (
                      "-"
                    )}
                  </td>
                  <td>
                    <span
                      className={`tl-badge tl-badge-${r.status === "none" ? "absent" : r.status}`}
                    >
                      {STATUS_LABELS[r.status]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Salary */}
      <section className="tl-card" aria-labelledby="salary-heading">
        <h2 id="salary-heading">Salary</h2>
        <div className="tl-form">
          <label htmlFor="admin-month">Month</label>
          <input
            id="admin-month"
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
        </div>

        <label
          htmlFor="deduct-late-early"
          style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}
        >
          <input
            id="deduct-late-early"
            type="checkbox"
            checked={deductLateEarly}
            disabled={settingBusy}
            onChange={(e) => handleToggleDeduct(e.target.checked)}
          />
          Cut salary for late / early out minutes
        </label>

        <div className="tl-table-wrap">
          <table className="tl-table">
            <thead>
              <tr>
                <th scope="col">Employee</th>
                <th scope="col">Monthly</th>
                <th scope="col">Present</th>
                <th scope="col">Incomplete</th>
                <th scope="col">Absent</th>
                <th scope="col">Payable days</th>
                <th scope="col">Rejected tasks</th>
                <th scope="col">Penalty</th>
                <th scope="col">Late / early (min)</th>
                <th scope="col">Late / early cut</th>
                <th scope="col">Net pay</th>
              </tr>
            </thead>
            <tbody>
              {salaryRows.map((r) => (
                <tr key={r.employeeId}>
                  <td>
                    {r.name}
                    {r.role === "tl" ? " (TL)" : r.role === "manager" ? " (Manager)" : ""}
                  </td>
                  <td>{formatMoney(r.monthlySalary)}</td>
                  <td>{r.presentDays}</td>
                  <td>{r.incompleteDays}</td>
                  <td>{r.absentDays}</td>
                  <td>{r.payableDays}</td>
                  <td>{r.rejectedTasks}</td>
                  <td>{formatMoney(r.penalty)}</td>
                  <td>{r.lateEarlyMinutes}</td>
                  <td>{deductLateEarly ? formatMoney(r.lateEarlyCut) : "Off"}</td>
                  <td>
                    <strong>{formatMoney(r.net)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {salaryError && (
          <p className="tl-error" role="alert">
            {salaryError}
          </p>
        )}

        
      </section>

      {/* Client visits */}
      <section className="tl-card" aria-labelledby="visits-heading">
        <h2 id="visits-heading">All client visits</h2>
        {visitRows.length === 0 ? (
          <p className="tl-empty">No client visits yet.</p>
        ) : (
          <div className="tl-table-wrap">
            <table className="tl-table">
              <thead>
                <tr>
                  <th scope="col">Employee</th>
                  <th scope="col">Date</th>
                  <th scope="col">Status</th>
                  <th scope="col">Check-in</th>
                </tr>
              </thead>
              <tbody>
                {visitRows.map((v) => (
                  <tr key={v.id}>
                    <td>{getName(v.employeeId)}</td>
                    <td>{v.date}</td>
                    <td>{v.status}</td>
                    <td>
                      {v.checkInTime ? `${v.checkInTime} (${v.distanceMeters} m)` : "-"}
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