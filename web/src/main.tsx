import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LocalDriverProvider } from "./context/LocalDriverContext";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { DriverManagementPage } from "./pages/DriverManagementPage";
import { FillPage } from "./pages/FillPage";
import { InitialDocumentsPage } from "./pages/InitialDocumentsPage";
import { ScriptsPage } from "./pages/ScriptsPage";
import "./index.css";

const queryClient = new QueryClient();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <LocalDriverProvider>
        <BrowserRouter>
          <Routes>
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <FillPage />
                </ProtectedRoute>
              }
            />
            <Route path="/documents" element={<Navigate to="/" replace />} />
            <Route
              path="/drivers"
              element={
                <ProtectedRoute>
                  <DriverManagementPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/templates"
              element={
                <ProtectedRoute>
                  <InitialDocumentsPage />
                </ProtectedRoute>
              }
            />
            <Route path="/initial-documents" element={<Navigate to="/templates" replace />} />
            <Route
              path="/scripts"
              element={
                <ProtectedRoute>
                  <ScriptsPage />
                </ProtectedRoute>
              }
            />
          </Routes>
        </BrowserRouter>
      </LocalDriverProvider>
    </QueryClientProvider>
  </StrictMode>,
);
