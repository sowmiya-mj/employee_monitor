import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import "./Login.css";

// Roles shown on the login page
const ROLES = [
  { value: "admin", label: "Admin" },
  { value: "manager", label: "Manager" },
  { value: "tl", label: "Team lead" },
  { value: "employee", label: "Employee" },
];

// Where each role lands after login
const ROLE_HOME = {
  admin: "/admin",
  manager: "/manager",
  tl: "/tl",
  employee: "/employee",
};



export default function Login() {
  const { currentUser, login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [role, setRole] = useState("employee");

  // If already logged in, go straight to the role dashboard
  if (currentUser) {
    return <Navigate to={ROLE_HOME[currentUser.role]} replace />;
  }

   const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (!email.trim() || !password) {
      setError("Enter your email and password");
      return;
    }

    const result = await login(email, password, role);
        if (!result.success) {
      setError(result.message);
      return;
    }

    navigate(ROLE_HOME[result.user.role], { replace: true });
  };

 
  return (
    <main className="login-page">
      <section className="login-intro">
        <h1>Know who is where, and what is done.</h1>
        <p>
          Attendance by location, tasks with proof, and salary that follows
          the work. All in one place for your team.
        </p>
      </section>

      <section className="login-panel">
        <form className="login-form" onSubmit={handleSubmit} noValidate>
                   <h2>Sign in</h2>

          <div className="login-roles" role="group" aria-label="Choose your role">
            {ROLES.map((item) => (
              <button
                key={item.value}
                type="button"
                className={role === item.value ? "active" : ""}
                aria-pressed={role === item.value}
                onClick={() => {
                  setRole(item.value);
                  setError("");
                }}
              >
                {item.label}
              </button>
            ))}
          </div>

          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            placeholder="you@company.com"
          />

          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            placeholder="Your password"
          />

          {error && (
            <p className="login-error" role="alert">
              {error}
            </p>
          )}

          <button type="submit" className="login-submit">
            Sign in
          </button>
        </form>
      </section>
    </main>
  );
}