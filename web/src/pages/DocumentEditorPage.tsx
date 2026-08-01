import { useEffect, useState, useMemo } from "react";
import { useParams, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { Annotation, UserRole } from "@logistic-pdf/shared-types";
import { parseStoredAnnotation } from "@logistic-pdf/shared-types";
import { useAuth } from "../context/AuthContext";
import { createApiClient } from "../lib/api-client";
import { YjsSyncProvider } from "../lib/yjs-provider";
import { loadPdfDocument, extractFormFields, type PdfFormField } from "../lib/pdf-loader";
import { useYMap } from "../hooks/useYMap";
import { useAnnotationTools } from "../hooks/useAnnotationTools";
import { Toolbar } from "../components/Toolbar";
import { PdfViewer } from "../components/PdfViewer";

function createPlaceholderSignature(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 200;
  canvas.height = 60;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.strokeStyle = "#1e40af";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(10, 40);
    ctx.bezierCurveTo(50, 10, 100, 50, 190, 30);
    ctx.stroke();
  }
  return canvas.toDataURL();
}

function SyncedEditor({
  provider,
  pdf,
  formFields,
  userId,
  role,
  syncStatus,
}: {
  provider: YjsSyncProvider;
  pdf: Awaited<ReturnType<typeof loadPdfDocument>> | null;
  formFields: PdfFormField[];
  userId: string;
  role: UserRole;
  syncStatus: "connecting" | "connected" | "disconnected";
}) {
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1.5);

  const annotationEntries = useYMap(provider.handles.annotations);
  const formValueEntries = useYMap(provider.handles.formFields);

  const annotations: Annotation[] = useMemo(
    () =>
      Array.from(annotationEntries.values()).flatMap((raw) => {
        const parsed = parseStoredAnnotation(raw);
        return parsed ? [parsed] : [];
      }),
    [annotationEntries],
  );

  // Single source of truth for tool/stamp state lives in useAnnotationTools.
  const tools = useAnnotationTools({
    provider,
    userId,
    role,
    currentPage,
  });

  return (
    <>
      <Toolbar
        activeTool={tools.activeTool}
        onToolChange={tools.setActiveTool}
        selectedStamp={tools.selectedStamp}
        onStampChange={tools.setSelectedStamp}
        stampLabels={tools.stampLabels}
        role={role}
        syncStatus={syncStatus}
        onZoomIn={() => setScale((s) => Math.min(3, s + 0.25))}
        onZoomOut={() => setScale((s) => Math.max(0.5, s - 0.25))}
        currentPage={currentPage}
        totalPages={pdf?.numPages ?? 1}
        onPageChange={setCurrentPage}
      />

      <div className="flex flex-1 items-start justify-center overflow-auto bg-gray-100 p-8">
        {pdf ? (
          <PdfViewer
            pdf={pdf}
            provider={provider}
            annotations={annotations}
            formValues={formValueEntries}
            formFields={formFields}
            role={role}
            userId={userId}
            currentPage={currentPage}
            scale={scale}
            activeTool={tools.activeTool}
            selectedStamp={tools.selectedStamp}
            onHighlight={tools.handleHighlight}
            onStamp={tools.handleStamp}
            onSignature={(rect) => tools.handleSignature(rect, createPlaceholderSignature())}
            freehandPoints={tools.freehandPoints}
            onStartFreehand={tools.startFreehand}
            onContinueFreehand={tools.continueFreehand}
            onEndFreehand={tools.endFreehand}
            isDrawing={tools.isDrawing}
          />
        ) : (
          <div className="rounded-lg bg-white p-8 shadow">
            <p className="text-gray-600">
              Upload a PDF to begin editing, or waiting for PDF load...
            </p>
          </div>
        )}
      </div>
    </>
  );
}

function EditorContent({
  documentId,
  document,
  token,
  userId,
  role,
}: {
  documentId: string;
  document: NonNullable<Awaited<ReturnType<ReturnType<typeof createApiClient>["getDocument"]>>>;
  token: string;
  userId: string;
  role: UserRole;
}) {
  const api = createApiClient(token);
  const [provider, setProvider] = useState<YjsSyncProvider | null>(null);
  const [syncStatus, setSyncStatus] = useState<"connecting" | "connected" | "disconnected">("disconnected");
  const [pdf, setPdf] = useState<Awaited<ReturnType<typeof loadPdfDocument>> | null>(null);
  const [formFields, setFormFields] = useState<PdfFormField[]>([]);

  useEffect(() => {
    let mounted = true;
    let syncProvider: YjsSyncProvider | null = null;

    const init = async () => {
      const wsInfo = await api.getWsToken(documentId);
      const wsUrl = import.meta.env.VITE_WS_URL ?? wsInfo.wsUrl;

      syncProvider = new YjsSyncProvider({
        documentId,
        token: wsInfo.token,
        wsUrl,
        userId,
        displayName: userId,
        onStatusChange: setSyncStatus,
      });

      syncProvider.initMeta({
        activeVersionId: document.activeVersionId,
        title: document.title,
        status: document.status,
      });

      syncProvider.connect();

      if (mounted) {
        setProvider(syncProvider);
      }

      if (document.downloadUrl) {
        try {
          const pdfDoc = await loadPdfDocument(document.downloadUrl);
          const fields = await extractFormFields(pdfDoc);
          if (mounted) {
            setPdf(pdfDoc);
            setFormFields(fields);
          }
        } catch {
          // PDF may not exist yet in dev mode
        }
      }
    };

    void init();

    return () => {
      mounted = false;
      syncProvider?.disconnect();
    };
  }, [documentId, document, token, userId, api]);

  if (!provider) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <p className="text-gray-500">Connecting to sync server...</p>
      </div>
    );
  }

  return (
    <SyncedEditor
      provider={provider}
      pdf={pdf}
      formFields={formFields}
      userId={userId}
      role={role}
      syncStatus={syncStatus}
    />
  );
}

export function DocumentEditorPage() {
  const { id } = useParams<{ id: string }>();
  const { token, userId, role } = useAuth();
  const api = createApiClient(token);

  const { data: document, isLoading } = useQuery({
    queryKey: ["document", id, token],
    queryFn: () => api.getDocument(id!),
    enabled: Boolean(id),
  });

  if (isLoading || !document || !id) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-gray-500">Loading document...</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      <div className="flex items-center gap-4 border-b bg-white px-4 py-2">
        <Link to="/documents" className="text-sm text-logistics-500 hover:underline">
          ← Back
        </Link>
        <h1 className="text-lg font-semibold">{document.title}</h1>
        <Link
          to={`/documents/${id}/signing`}
          className="ml-auto text-sm font-medium text-amber-700 hover:underline"
        >
          Driver sign link
        </Link>
        <Link
          to={`/documents/${id}/versions`}
          className="text-sm text-logistics-500 hover:underline"
        >
          Versions & Audit
        </Link>
      </div>

      <EditorContent
        documentId={id}
        document={document}
        token={token}
        userId={userId}
        role={role}
      />
    </div>
  );
}
