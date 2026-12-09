import { Routes, Route, Navigate } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import Login from "./pages/Login";
import EmployeeDashboard from "./pages/EmployeeDashboard";
import TLDashboard from "./pages/TLDashboard";
import AdminDashboard from "./pages/AdminDashboard";
import ManagerDashboard from "./pages/ManagerDashboard";
// Where each role lands after login
const ROLE_HOME = {
  admin: "/admin",
  manager: "/manager",
  tl: "/tl",
  employee: "/employee",
};

// Allows a page only for the given roles.
// Not logged in -> login page. Wrong role -> own dashboard.
function ProtectedRoute({ allowedRoles, children }) {
  const { currentUser } = useAuth();

  if (!currentUser) {
    return <Navigate to="/login" replace />;
  }

  if (!allowedRoles.includes(currentUser.role)) {
    return <Navigate to={ROLE_HOME[currentUser.role]} replace />;
  }

  return children;
}

// TEMPORARY placeholder. Each dashboard will be replaced with a real page later.
function PlaceholderDashboard({ title }) {
  const { currentUser, logout } = useAuth();

  return (
    <div style={{ padding: "2rem", fontFamily: "system-ui, sans-serif" }}>
      <h1>{title}</h1>
      <p>Signed in as {currentUser.name}</p>
      <button onClick={logout}>Sign out</button>
    </div>
  );
}

export default function App() {
  const { currentUser } = useAuth();

  return (
    <Routes>
      <Route path="/login" element={<Login />} />

      <Route
        path="/admin"
        element={
          <ProtectedRoute allowedRoles={["admin"]}>
            <AdminDashboard />
          </ProtectedRoute>
        }
      />

      <Route
        path="/manager"
        element={
          <ProtectedRoute allowedRoles={["manager"]}>
            <ManagerDashboard />
          </ProtectedRoute>
        }
      />

      <Route
        path="/tl"
        element={
          <ProtectedRoute allowedRoles={["tl"]}>
            <TLDashboard />
          </ProtectedRoute>
        }
      />

      <Route
        path="/employee"
        element={
          <ProtectedRoute allowedRoles={["employee"]}>
            <EmployeeDashboard />
          </ProtectedRoute>
        }
      />

      {/* Any other URL: go to own dashboard if logged in, else login */}
      <Route
        path="*"
        element={
          <Navigate to={currentUser ? ROLE_HOME[currentUser.role] : "/login"} replace />
        }
      />
    </Routes>
  );
}