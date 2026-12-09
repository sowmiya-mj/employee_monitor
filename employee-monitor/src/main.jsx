import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { DataProvider } from "./context/DataContext";
import App from "./App.jsx";
import "./index.css";
import "./theme.css";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
          <DataProvider>
            <App />
       </DataProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>
);