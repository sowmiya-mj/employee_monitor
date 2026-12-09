import { createContext, useContext, useEffect, useState } from "react";
import { api, getToken, setToken, clearToken } from "../api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null);
  // If a token is saved, wait for /me/ before showing any page
  const [loading, setLoading] = useState(() => Boolean(getToken()));

  // Restore the session after a page refresh
  useEffect(() => {
    if (!getToken()) return;

    let cancelled = false;
    api
      .get("/me/")
      .then((user) => {
        if (!cancelled) setCurrentUser(user);
      })
      .catch(() => {
        // Token is invalid or the server is down: start from the login page
        clearToken();
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Any API call that gets a 401 (expired token, deactivated user) fires this event
  useEffect(() => {
    const handleExpired = () => setCurrentUser(null);
    window.addEventListener("auth-expired", handleExpired);
    return () => window.removeEventListener("auth-expired", handleExpired);
  }, []);

  // Now async. Returns { success: true, user } or { success: false, message }
    const login = async (email, password, role) => {
    try {
      const data = await api.post("/login/", {
        email: email.trim().toLowerCase(),
        password,
        role,
      });
      setToken(data.token);
      setCurrentUser(data.user);
      return { success: true, user: data.user };
    } catch (err) {
      return { success: false, message: err.message };
    }
  };

  const logout = () => {
    // Tell the server, but do not wait for it
    api.post("/logout/").catch(() => {});
    clearToken();
    setCurrentUser(null);
  };

  if (loading) {
    return (
      <div style={{ padding: "2rem", fontFamily: "system-ui, sans-serif" }}>
        Loading...
      </div>
    );
  }

  return (
    <AuthContext.Provider value={{ currentUser, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

// Custom hook to use auth anywhere in the app
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside an AuthProvider");
  }
  return context;
}