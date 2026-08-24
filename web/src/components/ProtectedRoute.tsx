import type { ReactNode } from "react";
import { AppShell } from "./AppShell";
import { OhhoFolderGate } from "./OhhoFolderSetup";

export function ProtectedRoute({ children }: { children: ReactNode }) {
  return (
    <OhhoFolderGate>
      <AppShell>{children}</AppShell>
    </OhhoFolderGate>
  );
}
