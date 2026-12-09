import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api } from "../api";
import { useAuth } from "./AuthContext";

const DataContext = createContext(null);

// Today's date as YYYY-MM-DD in local time
export function getTodayString() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function DataProvider({ children }) {
  const { currentUser } = useAuth();

  const [users, setUsers] = useState([]);
  const [clients, setClients] = useState([]);
  const [office, setOffice] = useState(null);
  const [attendance, setAttendance] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [managerTasks, setManagerTasks] = useState([]);
  const [managerVisits, setManagerVisits] = useState([]);
  const [clientVisits, setClientVisits] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");

  // ---------- Loaders (one per list, so an action only reloads what changed) ----------

  const loadAttendance = useCallback(async () => {
    setAttendance(await api.get("/attendance/"));
  }, []);

  const loadTasks = useCallback(async () => {
    setTasks(await api.get("/tasks/"));
  }, []);

  const loadManagerTasks = useCallback(async () => {
    setManagerTasks(await api.get("/manager-tasks/"));
  }, []);

  const loadVisits = useCallback(async () => {
    setClientVisits(await api.get("/visits/"));
  }, []);

  const loadManagerVisits = useCallback(async () => {
    setManagerVisits(await api.get("/manager-visits/"));
  }, []);

  // Load everything for the logged-in user
  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [usersData, clientsData, officeData] = await Promise.all([
        api.get("/users/"),
        api.get("/clients/"),
        api.get("/office/"),
      ]);
      setUsers(usersData);
      setClients(clientsData);
      setOffice(officeData);
      await Promise.all([
        loadAttendance(),
        loadTasks(),
        loadManagerTasks(),
        loadVisits(),
        loadManagerVisits(),
      ]);
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }, [loadAttendance, loadTasks, loadManagerTasks, loadVisits, loadManagerVisits]);

  // Load when someone logs in, clear when they log out
  useEffect(() => {
    if (currentUser) {
      loadAll();
    } else {
      setUsers([]);
      setClients([]);
      setOffice(null);
      setAttendance([]);
      setTasks([]);
      setManagerTasks([]);
      setManagerVisits([]);
      setClientVisits([]);
      setLoadError("");
    }
  }, [currentUser, loadAll]);

  // ---------- Attendance ----------

  // Today's attendance record of one employee (or undefined)
  const getTodayAttendance = (employeeId) =>
    attendance.find(
      (a) => a.employeeId === employeeId && a.date === getTodayString()
    );

  // position = { latitude, longitude }. The server checks the 100 m radius.
  // Every action below throws an Error with a readable message on failure.
  const checkIn = async (position, lateReason = "") => {
    const record = await api.post("/attendance/check-in/", {
      latitude: position.latitude,
      longitude: position.longitude,
      accuracy: position.accuracy,
      lateReason,
    });
    await loadAttendance();
    return record;
  };

  const checkOut = async (position) => {
       const record = await api.post("/attendance/check-out/", {
      latitude: position.latitude,
      longitude: position.longitude,
      accuracy: position.accuracy,
    });
    await loadAttendance();
    return record;
  };

  // ---------- Tasks ----------

  // TL assigns a new task. assignedTo = employee id. The server sets assignedBy.
  // parentId (optional) = the manager task this sub-task belongs to.
  const addTask = async ({ title, description, assignedTo, dueDate, parentId }) => {
    const task = await api.post("/tasks/", {
      title,
      description,
      employeeId: assignedTo,
      dueDate,
      parentId,
    });
    await loadTasks();
    if (parentId) await loadManagerTasks();
    return task;
  };

  // Employee submits proof. file = the File object from the input (not base64).
  const submitTask = async (taskId, file) => {
    const formData = new FormData();
    formData.append("proof", file);
    const task = await api.upload(`/tasks/${taskId}/submit/`, formData);
    await loadTasks();
    return task;
  };

  // TL approves or rejects. decision: "approved" or "rejected" (reject needs a remark)
  const reviewTask = async (taskId, decision, remark) => {
    const task = await api.post(`/tasks/${taskId}/review/`, { decision, remark });
    await loadTasks();
    return task;
  };

  // ---------- Manager tasks (manager -> team lead) ----------

  // Manager gives a weekly / monthly task. data = { title, description, period, tlId, dueDate }
  const addManagerTask = async (data) => {
    const task = await api.post("/manager-tasks/", data);
    await loadManagerTasks();
    return task;
  };

  // TL sends the report. file = the File object from the input.
  const submitManagerTask = async (taskId, reportText, file) => {
    const formData = new FormData();
    formData.append("reportText", reportText);
    formData.append("proof", file);
    const task = await api.upload(`/manager-tasks/${taskId}/submit/`, formData);
    await loadManagerTasks();
    return task;
  };

  // Manager approves or rejects. decision: "approved" or "rejected" (reject needs a remark)
  const reviewManagerTask = async (taskId, decision, remark) => {
    const task = await api.post(`/manager-tasks/${taskId}/review/`, {
      decision,
      remark,
    });
    await loadManagerTasks();
    return task;
  };

  // ---------- Client visits ----------

  // Employee checks in at the client location. position = { latitude, longitude }
  const checkInVisit = async (visitId, position) => {
      const visit = await api.post(`/visits/${visitId}/check-in/`, {
      latitude: position.latitude,
      longitude: position.longitude,
      accuracy: position.accuracy,
    });
    await loadVisits();
    return visit;
  };

  // Manager gives a client meeting to a team lead. data = { tlId, clientId, date, note }
  const addManagerVisit = async (data) => {
    const meeting = await api.post("/manager-visits/", data);
    await loadManagerVisits();
    return meeting;
  };

  // TL gives the manager's meeting to employees. employeeIds = [id, id, ...]
  const assignManagerVisit = async (visitId, employeeIds) => {
    const meeting = await api.post(`/manager-visits/${visitId}/assign/`, {
      employeeIds,
    });
    await Promise.all([loadManagerVisits(), loadVisits()]);
    return meeting;
  };

  // TL schedules a client visit for an employee in their team
  const addClientVisit = async ({ employeeId, clientId, date }) => {
    const visit = await api.post("/visits/", { employeeId, clientId, date });
    await loadVisits();
    return visit;
  };

  // ---------- Admin ----------

  // Close a day (default: today). Returns { date, absent, incomplete, missedVisits }
  const closeDay = async (date = getTodayString()) => {
    const summary = await api.post("/admin/close-day/", { date });
    await Promise.all([loadAttendance(), loadVisits()]);
    return summary;
  };

  // Salary for one month, e.g. "2026-11". Returns { month, rules, rows, totalNet }
  const getSalary = (month) => api.get(`/admin/salary/?month=${month}`);

  // Salary options. Returns { deductLateEarly }
  const getSalarySetting = () => api.get("/admin/salary-setting/");

  // Turn the late / early out salary cut ON or OFF
  const saveSalarySetting = (deductLateEarly) =>
    api.post("/admin/salary-setting/", { deductLateEarly });

  // Reload only the users list
  const loadUsers = async () => {
    setUsers(await api.get("/users/"));
  };

  // Admin adds a team lead or an employee.
  // data = { name, email, password, role, tlId, monthlySalary }
  const createUser = async (data) => {
    const user = await api.post("/users/create/", data);
    await loadUsers();
    return user;
  };

  // Admin changes one user. changes = { tlId } or { isActive }
  const updateUser = async (userId, changes) => {
    const user = await api.patch(`/users/${userId}/`, changes);
    await loadUsers();
    return user;
  };

  // Admin permanently deletes a deactivated user.
  // Related attendance, tasks and visits are removed too, so reload them all.
  const deleteUser = async (userId) => {
    await api.delete(`/users/${userId}/`);
    await Promise.all([
      loadUsers(),
      loadAttendance(),
      loadTasks(),
      loadManagerTasks(),
      loadVisits(),
      loadManagerVisits(),
    ]);
  };

  const value = {
    users,
    clients,
    office,
    attendance,
    tasks,
    managerTasks,
    managerVisits,
    clientVisits,
    loading,
    loadError,
    reload: loadAll,
    getTodayAttendance,
    checkIn,
    checkOut,
    addTask,
    submitTask,
    reviewTask,
    addManagerTask,
    submitManagerTask,
    reviewManagerTask,
    checkInVisit,
    addClientVisit,
    addManagerVisit,
    assignManagerVisit,
    closeDay,
    getSalary,
    getSalarySetting,
    saveSalarySetting,
    createUser,
    updateUser,
    deleteUser,
  };

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

// Custom hook to use shared data anywhere in the app
export function useData() {
  const context = useContext(DataContext);
  if (!context) {
    throw new Error("useData must be used inside a DataProvider");
  }
  return context;
}