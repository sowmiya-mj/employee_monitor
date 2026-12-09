// Small fetch helper for the Django REST API.
// Base URL comes from .env (VITE_API_URL). Token is stored in localStorage.

const BASE_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000/api";
const TOKEN_KEY = "em_token";

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token) => localStorage.setItem(TOKEN_KEY, token);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

// Turn a DRF error response into one readable message.
function extractMessage(data, status) {
  if (!data) return `Request failed (${status})`;
  if (typeof data === "string") return data;
  if (data.detail) return String(data.detail);
  if (Array.isArray(data)) return data.join(" ");

  const parts = [];
  for (const [field, value] of Object.entries(data)) {
    const text = Array.isArray(value) ? value.join(" ") : String(value);
    if (field === "non_field_errors" || field === "error") {
      parts.push(text);
    } else {
      parts.push(`${field}: ${text}`);
    }
  }
  return parts.length ? parts.join(" | ") : `Request failed (${status})`;
}

async function request(method, path, { body, formData } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Token ${token}`;

  const options = { method, headers };
  if (formData) {
    // Do not set Content-Type here, the browser adds the multipart boundary.
    options.body = formData;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, options);
  } catch {
    throw new Error("Cannot reach the server. Check that the backend is running.");
  }

  let data = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

    if (!response.ok) {
  if (response.status === 401 && path !== "/login/") {
      // Session is no longer valid (expired token or deactivated user)
      clearToken();
      window.dispatchEvent(new Event("auth-expired"));
    }
    // A crash page from Django comes back as HTML: show a short message instead
    const isHtml = typeof data === "string" && data.trim().startsWith("<");
    const message = isHtml
      ? `Server error (${response.status}). Check the backend terminal.`
      : extractMessage(data, response.status);
    const error = new Error(message);
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

export const api = {
  get: (path) => request("GET", path),
    post: (path, body = {}) => request("POST", path, { body }),
  patch: (path, body = {}) => request("PATCH", path, { body }),
  delete: (path) => request("DELETE", path),
  // For screenshot proof: pass a FormData with the "proof" field.
  upload: (path, formData) => request("POST", path, { formData }),
};

export default api;