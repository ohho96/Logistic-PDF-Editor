interface DriverSavedSignatureBannerProps {
  driverName: string;
  onApply: () => void;
  onDrawNew: () => void;
  applying?: boolean;
}

export function DriverSavedSignatureBanner({
  driverName,
  onApply,
  onDrawNew,
  applying,
}: DriverSavedSignatureBannerProps) {
  return (
    <div className="border-b border-logistics-200 bg-logistics-50 px-4 py-3">
      <p className="text-sm text-logistics-800">
        Saved signature on file for <span className="font-semibold">{driverName}</span>
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onApply}
          disabled={applying}
          className="rounded-lg bg-logistics-500 px-4 py-2 text-sm font-medium text-white hover:bg-logistics-600 disabled:opacity-50"
        >
          {applying ? "Applying..." : "Tap to apply signature"}
        </button>
        <button
          type="button"
          onClick={onDrawNew}
          className="rounded-lg border border-logistics-300 px-4 py-2 text-sm font-medium text-logistics-700 hover:bg-white"
        >
          Draw new signature
        </button>
      </div>
    </div>
  );
}
