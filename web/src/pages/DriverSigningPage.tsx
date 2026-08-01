import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { DriverLookupResponse } from "@logistic-pdf/shared-types";
import { publicSigningApi } from "../lib/signing-api";
import { loadPdfDocument, renderPageToCanvas } from "../lib/pdf-loader";
import { SignaturePad } from "../components/SignaturePad";

interface CaptureState {
  imageDataUrl: string;
  reuseAssetId?: string;
}

export function DriverSigningPage() {
  const { token = "" } = useParams<{ token: string }>();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [driverNumber, setDriverNumber] = useState("");
  const [name, setName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [truckNumber, setTruckNumber] = useState("");
  const [plateNumber, setPlateNumber] = useState("");
  const [captures, setCaptures] = useState<Record<string, CaptureState>>({});
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null);
  const [lookup, setLookup] = useState<DriverLookupResponse | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [submitted, setSubmitted] = useState(false);
  const scale = 1.1;

  const sessionQuery = useQuery({
    queryKey: ["public-signing", token],
    queryFn: () => publicSigningApi.getSession(token),
    enabled: Boolean(token),
    retry: false,
  });

  const session = sessionQuery.data;

  useEffect(() => {
    let cancelled = false;

    const render = async () => {
      if (!session?.documentDownloadUrl || !canvasRef.current) {
        return;
      }
      try {
        const pdf = await loadPdfDocument(session.documentDownloadUrl);
        if (cancelled) {
          return;
        }
        setTotalPages(pdf.numPages);
        const targetPage = Math.min(page, pdf.numPages);
        await renderPageToCanvas(pdf, targetPage, canvasRef.current, scale);
      } catch {
        // Document may be missing in local/dev until a PDF is uploaded.
      }
    };

    void render();
    return () => {
      cancelled = true;
    };
  }, [session?.documentDownloadUrl, page]);

  const lookupMutation = useMutation({
    mutationFn: () =>
      publicSigningApi.lookupDriver(token, { driverNumber, phoneNumber }),
    onSuccess: (result) => {
      setLookup(result);
      if (result.found && result.driver) {
        setName(result.driver.name);
        setTruckNumber(result.driver.truckNumber);
        setPlateNumber(result.driver.plateNumber);
      }
    },
  });

  const submitMutation = useMutation({
    mutationFn: () =>
      publicSigningApi.submit(token, {
        driver: {
          driverNumber,
          name,
          phoneNumber,
          truckNumber,
          plateNumber,
        },
        captures: Object.entries(captures).map(([fieldId, capture]) => ({
          fieldId,
          imageDataUrl: capture.imageDataUrl,
          reuseAssetId: capture.reuseAssetId,
        })),
      }),
    onSuccess: () => setSubmitted(true),
  });

  const activeField = useMemo(
    () => session?.fields.find((field) => field.fieldId === activeFieldId) ?? null,
    [session, activeFieldId],
  );

  const pageFields = useMemo(
    () => (session?.fields ?? []).filter((field) => field.page === page),
    [session, page],
  );

  if (sessionQuery.isLoading) {
    return (
      <div className="driver-sign-shell flex min-h-screen items-center justify-center">
        <p className="text-slate-200">Loading signing request…</p>
      </div>
    );
  }

  if (sessionQuery.isError || !session) {
    return (
      <div className="driver-sign-shell flex min-h-screen items-center justify-center p-6">
        <div className="max-w-md text-center">
          <p className="font-display text-4xl text-white">Logistic Sign</p>
          <p className="mt-3 text-slate-300">
            {(sessionQuery.error as Error | null)?.message ??
              "This signing link is invalid or has expired."}
          </p>
        </div>
      </div>
    );
  }

  if (session.status === "completed" || submitted) {
    return (
      <div className="driver-sign-shell flex min-h-screen items-center justify-center p-6">
        <div className="max-w-md text-center">
          <p className="font-display text-5xl text-white">Logistic Sign</p>
          <p className="mt-4 text-xl text-amber-200">You’re all set.</p>
          <p className="mt-2 text-slate-300">
            Signature and driver details were saved for this load.
          </p>
        </div>
      </div>
    );
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitMutation.mutate();
  };

  const requiredMissing = session.fields.some(
    (field) => field.required && !captures[field.fieldId],
  );

  return (
    <div className="driver-sign-shell min-h-screen text-slate-50">
      <header className="px-5 pb-2 pt-8">
        <p className="font-display text-5xl leading-none tracking-tight text-white">
          Logistic Sign
        </p>
        <p className="mt-3 max-w-md text-base text-slate-300">
          Review the paperwork, enter your details, then sign where marked.
        </p>
      </header>

      <main className="mx-auto flex w-full max-w-lg flex-col gap-5 px-4 pb-28 pt-4">
        <section className="overflow-hidden rounded-3xl bg-white/95 text-slate-900 shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-700">
                Document
              </p>
              <h1 className="text-lg font-semibold">{session.title}</h1>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                className="rounded-lg bg-slate-100 px-2 py-1 text-xs disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
                className="rounded-lg bg-slate-100 px-2 py-1 text-xs disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>

          <div className="relative overflow-auto bg-slate-100 p-3">
            <div className="relative inline-block min-h-[240px] w-full">
              <canvas ref={canvasRef} className="mx-auto max-w-full shadow" />
              {pageFields.map((field) => {
                const capture = captures[field.fieldId];
                return (
                  <button
                    key={field.fieldId}
                    type="button"
                    onClick={() => setActiveFieldId(field.fieldId)}
                    className="absolute flex items-center justify-center overflow-hidden border-2 border-amber-600 bg-amber-300/30"
                    style={{
                      left: field.rect.x * scale,
                      top: field.rect.y * scale,
                      width: field.rect.width * scale,
                      height: field.rect.height * scale,
                    }}
                  >
                    {capture ? (
                      <img
                        src={capture.imageDataUrl}
                        alt={field.label}
                        className="h-full w-full object-contain bg-white"
                      />
                    ) : (
                      <span className="px-1 text-center text-[11px] font-bold uppercase tracking-wide text-amber-950">
                        Tap to {field.kind === "initials" ? "initial" : "sign"}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <form onSubmit={onSubmit} className="space-y-4 rounded-3xl bg-white p-5 text-slate-900 shadow-xl">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-700">
              Driver details
            </p>
            <h2 className="text-xl font-semibold">Who’s signing?</h2>
          </div>

          <div className="grid gap-3">
            <MobileField label="Driver number" value={driverNumber} onChange={setDriverNumber} />
            <MobileField label="Phone number" value={phoneNumber} onChange={setPhoneNumber} />
            <button
              type="button"
              onClick={() => lookupMutation.mutate()}
              disabled={!driverNumber || !phoneNumber || lookupMutation.isPending}
              className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-40"
            >
              Look up saved signature
            </button>
            {lookup?.found && (
              <div className="rounded-xl bg-slate-50 p-3 text-sm">
                <p className="font-medium">Welcome back, {lookup.driver?.name}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {lookup.assets.map((asset) => (
                    <button
                      key={asset.assetId}
                      type="button"
                      className="rounded-lg border border-slate-200 bg-white p-2"
                      onClick={() => {
                        const field = session.fields.find((item) => item.kind === asset.kind);
                        if (!field) {
                          return;
                        }
                        setCaptures((prev) => ({
                          ...prev,
                          [field.fieldId]: {
                            imageDataUrl: asset.imageDataUrl,
                            reuseAssetId: asset.assetId,
                          },
                        }));
                      }}
                    >
                      <img
                        src={asset.imageDataUrl}
                        alt={asset.kind}
                        className="h-10 w-24 object-contain"
                      />
                      <span className="mt-1 block text-[11px] uppercase text-slate-500">
                        Use {asset.kind}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <MobileField label="Full name" value={name} onChange={setName} />
            <MobileField label="Truck number" value={truckNumber} onChange={setTruckNumber} />
            <MobileField label="Plate number" value={plateNumber} onChange={setPlateNumber} />
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium text-slate-700">Required marks</p>
            {session.fields.map((field) => (
              <button
                key={field.fieldId}
                type="button"
                onClick={() => {
                  setPage(field.page);
                  setActiveFieldId(field.fieldId);
                }}
                className="flex w-full items-center justify-between rounded-xl border border-slate-200 px-3 py-3 text-left text-sm"
              >
                <span>
                  {field.label}{" "}
                  <span className="text-slate-400">(p{field.page})</span>
                </span>
                <span
                  className={
                    captures[field.fieldId] ? "font-semibold text-emerald-600" : "text-amber-700"
                  }
                >
                  {captures[field.fieldId] ? "Done" : "Sign"}
                </span>
              </button>
            ))}
          </div>

          {submitMutation.error && (
            <p className="text-sm text-red-600">{(submitMutation.error as Error).message}</p>
          )}

          <button
            type="submit"
            disabled={requiredMissing || submitMutation.isPending}
            className="w-full rounded-2xl bg-amber-600 px-4 py-4 text-base font-semibold text-white disabled:opacity-40"
          >
            Finish & save
          </button>
        </form>
      </main>

      {activeField && (
        <SignaturePad
          label={activeField.label}
          mode={activeField.kind}
          seedImageDataUrl={captures[activeField.fieldId]?.imageDataUrl}
          onCancel={() => setActiveFieldId(null)}
          onSave={(imageDataUrl) => {
            setCaptures((prev) => ({
              ...prev,
              [activeField.fieldId]: { imageDataUrl },
            }));
            setActiveFieldId(null);
          }}
        />
      )}
    </div>
  );
}

function MobileField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-slate-700">{label}</span>
      <input
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-xl border border-slate-200 px-3 py-3 text-base outline-none ring-amber-500 focus:ring-2"
      />
    </label>
  );
}
