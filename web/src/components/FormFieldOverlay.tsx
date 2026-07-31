import type { FormFieldValue, UserRole } from "@logistic-pdf/shared-types";
import { ROLE_PERMISSIONS } from "@logistic-pdf/shared-types";
import type { PdfFormField } from "../lib/pdf-loader";

interface FormFieldOverlayProps {
  fields: PdfFormField[];
  formValues: Map<string, FormFieldValue>;
  currentPage: number;
  scale: number;
  role: UserRole;
  userId: string;
  onFieldChange: (fieldId: string, value: string | boolean) => void;
  onFieldFocus: (fieldId: string) => void;
  onFieldBlur: (fieldId: string) => void;
}

export function FormFieldOverlay({
  fields,
  formValues,
  currentPage,
  scale,
  role,
  userId,
  onFieldChange,
  onFieldFocus,
  onFieldBlur,
}: FormFieldOverlayProps) {
  const canFill = ROLE_PERMISSIONS[role].canFillForms;
  const pageFields = fields.filter((f) => f.page === currentPage);

  return (
    <div className="absolute inset-0">
      {pageFields.map((field) => {
        const fieldId = `${field.page}-${field.name}`;
        const stored = formValues.get(fieldId);
        const isLocked = stored?.lockedBy && stored.lockedBy !== userId;

        const style: React.CSSProperties = {
          position: "absolute",
          left: field.rect.x * scale,
          top: field.rect.y * scale,
          width: field.rect.width * scale,
          height: field.rect.height * scale,
        };

        if (field.type === "checkbox") {
          return (
            <input
              key={fieldId}
              type="checkbox"
              style={style}
              checked={stored?.value === true}
              disabled={!canFill || Boolean(isLocked)}
              onChange={(e) => onFieldChange(fieldId, e.target.checked)}
              onFocus={() => onFieldFocus(fieldId)}
              onBlur={() => onFieldBlur(fieldId)}
              className="cursor-pointer opacity-50"
            />
          );
        }

        return (
          <input
            key={fieldId}
            type="text"
            style={style}
            value={typeof stored?.value === "string" ? stored.value : ""}
            disabled={!canFill || Boolean(isLocked)}
            onChange={(e) => onFieldChange(fieldId, e.target.value)}
            onFocus={() => onFieldFocus(fieldId)}
            onBlur={() => onFieldBlur(fieldId)}
            placeholder={field.name}
            className="border border-blue-400 bg-blue-50/30 px-1 text-xs opacity-80"
          />
        );
      })}
    </div>
  );
}
