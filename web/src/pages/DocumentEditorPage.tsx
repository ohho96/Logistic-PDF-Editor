import { useEffect, useState, useMemo } from "react";
import { useParams, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { Annotation, DriverProfile, UserRole } from "@logistic-pdf/shared-types";
import { updateAnnotation } from "@logistic-pdf/shared-types";
import { useAuth } from "../context/AuthContext";
import { createApiClient } from "../lib/api-client";
import { getWsUrl } from "../lib/runtime-config";
import { urlToDataUrl } from "../lib/image-utils";
import { YjsSyncProvider } from "../lib/yjs-provider";
import { loadPdfDocument, extractFormFields, type PdfFormField } from "../lib/pdf-loader";
import { useYMap } from "../hooks/useYMap";
import { useAnnotationTools } from "../hooks/useAnnotationTools";
import { useIsMobile } from "../hooks/useIsMobile";
import { Toolbar } from "../components/Toolbar";
import { DriverToolbar } from "../components/DriverToolbar";
import { PdfViewer } from "../components/PdfViewer";
import { SignaturePadModal } from "../components/SignaturePadModal";
import { DriverSavedSignatureBanner } from "../components/DriverSavedSignatureBanner";
import { DriverConfirmSignaturesModal } from "../components/DriverConfirmSignaturesModal";

function defaultSignatureRect(
  pageWidth: number,
  pageHeight: number,
): { x: number; y: number; width: number; height: number } {
  return {
    x: pageWidth * 0.1,
    y: pageHeight * 0.75,
    width: pageWidth * 0.5,
    height: pageHeight * 0.12,
  };
}

function SyncedEditor({
  provider,
  pdf,
  formFields,
  userId,
  role,
  syncStatus,
  isDriverMode,
  documentId,
  token,
  phoneNumber,
}: {
  provider: YjsSyncProvider;
  pdf: Awaited<ReturnType<typeof loadPdfDocument>> | null;
  formFields: PdfFormField[];
  userId: string;
  role: UserRole;
  syncStatus: "connecting" | "connected" | "disconnected";
  isDriverMode: boolean;
  documentId: string;
  token: string;
  phoneNumber?: string;
}) {
  const api = createApiClient(token);
  const isMobile = useIsMobile();
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(isMobile ? 1 : 1.5);
  const [signaturePadOpen, setSignaturePadOpen] = useState(false);
  const [pendingSignatureRect, setPendingSignatureRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [selectedDriverPhone, setSelectedDriverPhone] = useState("");
  const [applyingSavedSignature, setApplyingSavedSignature] = useState(false);
  const [confirmDismissed, setConfirmDismissed] = useState(false);
  const [placementError, setPlacementError] = useState<string | null>(null);

  const { data: driverProfile } = useQuery({
    queryKey: ["driver-me", token],
    queryFn: () => api.getDriverMe(),
    enabled: isDriverMode && Boolean(token),
  });

  const { data: driverProfiles = [] } = useQuery({
    queryKey: ["driver-profiles", token],
    queryFn: async () => {
      const list = await api.listDrivers();
      return Promise.all(list.items.map((driver) => api.getDriver(driver.phoneNumber)));
    },
    enabled: role === "dispatcher" && !isDriverMode && Boolean(token),
  });

  const annotationEntries = useYMap(provider.handles.annotations);
  const formValueEntries = useYMap(provider.handles.formFields);

  const annotations: Annotation[] = useMemo(
    () => Array.from(annotationEntries.values()),
    [annotationEntries],
  );

  const pendingConfirmations = useMemo(
    () =>
      annotations.filter(
        (annotation) =>
          annotation.payload.kind === "signature" &&
          annotation.payload.pendingDriverConfirmation &&
          !annotation.payload.confirmedAt &&
          annotation.payload.driverPhoneNumber === phoneNumber,
      ),
    [annotations, phoneNumber],
  );

  const tools = useAnnotationTools({
    provider,
    userId,
    role,
    currentPage,
  });

  const signerDisplayName = driverProfile?.name ?? userId;

  const openSignaturePad = (): void => {
    if (pdf) {
      void pdf.getPage(currentPage).then((page) => {
        const viewport = page.getViewport({ scale: 1 });
        setPendingSignatureRect(defaultSignatureRect(viewport.width, viewport.height));
        setSignaturePadOpen(true);
      });
    } else {
      setPendingSignatureRect({ x: 50, y: 500, width: 200, height: 60 });
      setSignaturePadOpen(true);
    }
  };

  const handleSignatureFromPad = (imageDataUrl: string): void => {
    const rect = pendingSignatureRect ?? { x: 50, y: 500, width: 200, height: 60 };
    tools.handleSignature(rect, imageDataUrl, { signerName: signerDisplayName });
    setSignaturePadOpen(false);
    setPendingSignatureRect(null);
  };

  const handleApplySavedSignature = async (): Promise<void> => {
    if (!driverProfile?.signatureUrl || !pdf) {
      return;
    }

    setApplyingSavedSignature(true);
    try {
      const imageDataUrl = await urlToDataUrl(driverProfile.signatureUrl);
      const page = await pdf.getPage(currentPage);
      const viewport = page.getViewport({ scale: 1 });
      const rect = defaultSignatureRect(viewport.width, viewport.height);
      tools.handleSignature(rect, imageDataUrl, {
        signerName: driverProfile.name,
        driverPhoneNumber: driverProfile.phoneNumber,
      });
    } finally {
      setApplyingSavedSignature(false);
    }
  };

  const handleSignatureOnCanvas = (rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): void => {
    if (isDriverMode || isMobile) {
      setPendingSignatureRect(rect);
      setSignaturePadOpen(true);
      return;
    }
    openSignaturePad();
  };

  const handlePlaceDriverSignature = async (rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): Promise<void> => {
    setPlacementError(null);

    if (!selectedDriverPhone) {
      setPlacementError("Select a driver with a saved signature first.");
      return;
    }

    const driver = driverProfiles.find((item) => item.phoneNumber === selectedDriverPhone);
    if (!driver?.signatureUrl) {
      setPlacementError("Selected driver has no saved signature.");
      return;
    }

    try {
      const imageDataUrl = await urlToDataUrl(driver.signatureUrl);
      const annotation = tools.handlePlaceDriverSignature(
        rect,
        imageDataUrl,
        driver.phoneNumber,
        driver.name,
      );
      if (annotation) {
        await api.logDriverSignaturePlaced(documentId, driver.phoneNumber, annotation.id);
      }
    } catch (err) {
      setPlacementError(err instanceof Error ? err.message : "Failed to place signature");
    }
  };

  const handleConfirmSignatures = (annotationIds: string[]): void => {
    for (const annotationId of annotationIds) {
      updateAnnotation(
        provider.handles,
        annotationId,
        (annotation) => {
          if (annotation.payload.kind !== "signature") {
            return annotation;
          }
          return {
            ...annotation,
            payload: {
              ...annotation.payload,
              pendingDriverConfirmation: false,
              confirmedAt: new Date().toISOString(),
              confirmedBy: userId,
            },
          };
        },
        userId,
      );
    }
    setConfirmDismissed(true);
  };

  const showDriverToolbar = isDriverMode || (isMobile && role === "terminal");
  const showConfirmModal =
    isDriverMode && pendingConfirmations.length > 0 && !confirmDismissed;

  return (
    <>
      {showDriverToolbar ? (
        <DriverToolbar
          activeTool={tools.activeTool}
          onToolChange={tools.setActiveTool}
          selectedStamp={tools.selectedStamp}
          onStampChange={tools.setSelectedStamp}
          stampLabels={tools.stampLabels}
          syncStatus={syncStatus}
          currentPage={currentPage}
          totalPages={pdf?.numPages ?? 1}
          onPageChange={setCurrentPage}
          onSignTap={openSignaturePad}
        />
      ) : (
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
          drivers={driverProfiles.map((driver: DriverProfile) => ({
            phoneNumber: driver.phoneNumber,
            name: driver.name,
            signatureUrl: driver.signatureUrl,
          }))}
          selectedDriverPhone={selectedDriverPhone}
          onDriverChange={setSelectedDriverPhone}
        />
      )}

      {isDriverMode && driverProfile?.signatureUrl && (
        <DriverSavedSignatureBanner
          driverName={driverProfile.name}
          onApply={() => void handleApplySavedSignature()}
          onDrawNew={openSignaturePad}
          applying={applyingSavedSignature}
        />
      )}

      {placementError && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          {placementError}
        </div>
      )}

      <div
        className={`flex flex-1 justify-center overflow-auto bg-gray-100 ${
          isMobile ? "p-2" : "p-8"
        }`}
      >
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
            onSignature={handleSignatureOnCanvas}
            onPlaceDriverSignature={(rect) => void handlePlaceDriverSignature(rect)}
            freehandPoints={tools.freehandPoints}
            onStartFreehand={tools.startFreehand}
            onContinueFreehand={tools.continueFreehand}
            onEndFreehand={tools.endFreehand}
            isDrawing={tools.isDrawing}
          />
        ) : (
          <div className="rounded-lg bg-white p-8 shadow">
            <p className="text-gray-600">
              {isDriverMode
                ? "Waiting for document PDF to load..."
                : "Upload a PDF to begin editing, or waiting for PDF load..."}
            </p>
          </div>
        )}
      </div>

      <SignaturePadModal
        open={signaturePadOpen}
        signerName={signerDisplayName}
        onConfirm={handleSignatureFromPad}
        onCancel={() => {
          setSignaturePadOpen(false);
          setPendingSignatureRect(null);
        }}
      />

      {showConfirmModal && (
        <DriverConfirmSignaturesModal
          annotations={pendingConfirmations}
          onConfirm={handleConfirmSignatures}
          onDismiss={() => setConfirmDismissed(true)}
        />
      )}
    </>
  );
}

function EditorContent({
  documentId,
  document,
  token,
  userId,
  effectiveRole,
  isDriverMode,
  phoneNumber,
}: {
  documentId: string;
  document: NonNullable<Awaited<ReturnType<ReturnType<typeof createApiClient>["getDocument"]>>>;
  token: string;
  userId: string;
  effectiveRole: UserRole;
  isDriverMode: boolean;
  phoneNumber?: string;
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
      const wsUrl = getWsUrl(wsInfo.wsUrl);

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
      <div className="flex flex-1 items-center justify-center p-8">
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
      role={effectiveRole}
      syncStatus={syncStatus}
      isDriverMode={isDriverMode}
      documentId={documentId}
      token={token}
      phoneNumber={phoneNumber}
    />
  );
}

export function DocumentEditorPage() {
  const { id } = useParams<{ id: string }>();
  const { token, userId, role, phoneNumber } = useAuth();
  const api = createApiClient(token);
  const isMobile = useIsMobile();

  const { data: document, isLoading, error } = useQuery({
    queryKey: ["document", id, token],
    queryFn: () => api.getDocument(id!),
    enabled: Boolean(id),
  });

  if (isLoading || !id) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-gray-500">Loading document...</p>
      </div>
    );
  }

  if (error || !document) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-2 p-4">
        <p className="text-red-600">{(error as Error)?.message ?? "Document not found"}</p>
        <Link to="/documents" className="text-logistics-500 hover:underline">
          Back
        </Link>
      </div>
    );
  }

  const effectiveRole = document.role ?? role;
  const isDriverMode = effectiveRole === "terminal" && (Boolean(phoneNumber) || isMobile);

  return (
    <div className="flex min-h-screen min-h-[100dvh] flex-col">
      <div className="flex items-center gap-3 border-b bg-white px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        {!isDriverMode && (
          <Link to="/documents" className="text-sm text-logistics-500 hover:underline">
            ← Back
          </Link>
        )}
        <h1 className="truncate text-base font-semibold sm:text-lg">{document.title}</h1>
        {!isDriverMode && (
          <Link
            to={`/documents/${id}/versions`}
            className="ml-auto shrink-0 text-sm text-logistics-500 hover:underline"
          >
            History
          </Link>
        )}
      </div>

      <EditorContent
        documentId={id}
        document={document}
        token={token}
        userId={userId}
        effectiveRole={effectiveRole}
        isDriverMode={isDriverMode}
        phoneNumber={phoneNumber}
      />
    </div>
  );
}
