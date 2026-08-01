import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "./context/AuthContext";
import { DocumentListPage } from "./pages/DocumentListPage";
import { DocumentEditorPage } from "./pages/DocumentEditorPage";
import { DocumentVersionsPage } from "./pages/DocumentVersionsPage";
import { DriversPage } from "./pages/DriversPage";
import { SigningScriptsPage } from "./pages/SigningScriptsPage";
import { SigningSetupPage } from "./pages/SigningSetupPage";
import { DriverSigningPage } from "./pages/DriverSigningPage";
import "./index.css";

const queryClient = new QueryClient();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<DocumentListPage />} />
            <Route path="/documents" element={<DocumentListPage />} />
            <Route path="/documents/:id/edit" element={<DocumentEditorPage />} />
            <Route path="/documents/:id/versions" element={<DocumentVersionsPage />} />
            <Route path="/documents/:id/signing" element={<SigningSetupPage />} />
            <Route path="/drivers" element={<DriversPage />} />
            <Route path="/signing-scripts" element={<SigningScriptsPage />} />
            <Route path="/sign/:token" element={<DriverSigningPage />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
