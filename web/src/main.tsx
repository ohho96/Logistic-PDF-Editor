import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "./context/AuthContext";
import { DocumentListPage } from "./pages/DocumentListPage";
import { DocumentEditorPage } from "./pages/DocumentEditorPage";
import { DocumentVersionsPage } from "./pages/DocumentVersionsPage";
import { DriverSignPage } from "./pages/DriverSignPage";
import { DriverManagementPage } from "./pages/DriverManagementPage";
import { loadRuntimeConfig } from "./lib/runtime-config";
import "./index.css";

const queryClient = new QueryClient();

async function bootstrap(): Promise<void> {
  await loadRuntimeConfig();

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
              <Route path="/drivers" element={<DriverManagementPage />} />
              <Route path="/sign/:documentId" element={<DriverSignPage />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}

void bootstrap();
