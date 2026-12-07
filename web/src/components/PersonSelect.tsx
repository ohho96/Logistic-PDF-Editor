import { useState } from "react";
import {
  DRIVER_INDEXES,
  PARTY_PRESETS,
  isPartyPerson,
  parseScriptPerson,
  partyPerson,
  personOptionLabel,
  personSelectValue,
  type ScriptSlotPerson,
} from "../lib/script-fields";

const CUSTOM_VALUE = "__custom__";

interface PersonSelectProps {
  value: ScriptSlotPerson;
  onChange: (person: ScriptSlotPerson) => void;
  /** People already used in the script, so custom parties stay pickable. */
  usedPeople?: ScriptSlotPerson[];
  className?: string;
}

/**
 * "Filled by" picker: drivers 0–4 (from the Drivers list), the office, other
 * parties typed on Fill, and a custom party name.
 */
export function PersonSelect({ value, onChange, usedPeople = [], className }: PersonSelectProps) {
  const [customOpen, setCustomOpen] = useState(false);
  const [customName, setCustomName] = useState("");

  const parties: ScriptSlotPerson[] = PARTY_PRESETS.map((name) => partyPerson(name));
  for (const person of [...usedPeople, value]) {
    if (isPartyPerson(person) && !parties.includes(person)) {
      parties.push(person);
    }
  }

  const addCustom = (): void => {
    const person = partyPerson(customName);
    if (person !== "office" || customName.trim().toLowerCase() === "office") {
      onChange(person);
    }
    setCustomName("");
    setCustomOpen(false);
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <select
        value={personSelectValue(value)}
        onChange={(event) => {
          if (event.target.value === CUSTOM_VALUE) {
            setCustomOpen(true);
            return;
          }
          onChange(parseScriptPerson(event.target.value));
        }}
        className={className}
      >
        <optgroup label="From the Drivers list">
          {DRIVER_INDEXES.map((person) => (
            <option key={person} value={personSelectValue(person)}>
              {personOptionLabel(person)}
            </option>
          ))}
        </optgroup>
        <optgroup label="Typed on Fill">
          <option value="office">{personOptionLabel("office")}</option>
          {parties.map((person) => (
            <option key={personSelectValue(person)} value={personSelectValue(person)}>
              {personOptionLabel(person)}
            </option>
          ))}
          <option value={CUSTOM_VALUE}>Other name…</option>
        </optgroup>
      </select>
      {customOpen && (
        <span className="inline-flex items-center gap-1">
          <input
            type="text"
            autoFocus
            value={customName}
            onChange={(event) => setCustomName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                addCustom();
              } else if (event.key === "Escape") {
                setCustomOpen(false);
              }
            }}
            placeholder="e.g. Lumper"
            className="w-32 rounded border border-gray-300 px-2 py-1"
          />
          <button
            type="button"
            onClick={addCustom}
            disabled={!customName.trim()}
            className="rounded border border-gray-300 px-2 py-1 text-xs disabled:opacity-50"
          >
            Add
          </button>
        </span>
      )}
    </span>
  );
}
