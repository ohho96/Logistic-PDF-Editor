import { useState } from "react";
import type { Annotation } from "@logistic-pdf/shared-types";

interface DriverConfirmSignaturesModalProps {
  annotations: Annotation[];
  onConfirm: (annotationIds: string[]) => void;
  onDismiss: () => void;
  confirming?: boolean;
}

export function DriverConfirmSignaturesModal({
  annotations,
  onConfirm,
  onDismiss,
  confirming,
}: DriverConfirmSignaturesModalProps) {
  const [selected, setSelected] = useState(() => new Set(annotations.map((a) => a.id)));

  if (annotations.length === 0) {
    return null;
  }

  const toggle = (id: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-semibold text-gray-900">Confirm placed signatures</h2>
        <p className="mt-1 text-sm text-gray-600">
          Your dispatcher placed the following signatures. Check each one you approve before
          completing the document.
        </p>

        <ul className="mt-4 space-y-3">
          {annotations.map((annotation) => {
            if (annotation.payload.kind !== "signature") {
              return null;
            }
            return (
              <li
                key={annotation.id}
                className="flex items-start gap-3 rounded-lg border border-gray-200 p-3"
              >
                <input
                  type="checkbox"
                  checked={selected.has(annotation.id)}
                  onChange={() => toggle(annotation.id)}
                  className="mt-1 h-4 w-4"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-800">
                    {annotation.payload.signerName}
                  </p>
                  {annotation.payload.imageDataUrl ? (
                    <img
                      src={annotation.payload.imageDataUrl}
                      alt=""
                      className="mt-2 max-h-16 object-contain"
                    />
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>

        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={onDismiss}
            className="flex-1 rounded-lg border border-gray-300 py-2.5 text-sm font-medium text-gray-700"
          >
            Review on document
          </button>
          <button
            type="button"
            onClick={() => onConfirm(Array.from(selected))}
            disabled={confirming || selected.size === 0}
            className="flex-1 rounded-lg bg-logistics-500 py-2.5 text-sm font-medium text-white disabled:opacity-50"
          >
            {confirming ? "Confirming..." : "I approve selected"}
          </button>
        </div>
      </div>
    </div>
  );
}
