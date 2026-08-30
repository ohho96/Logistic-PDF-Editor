import type { ReactNode } from "react";
import { AuthGate } from "./AuthGate";
import { AppShell } from "./AppShell";
import { OhhoFolderGate } from "./OhhoFolderSetup";

export function ProtectedRoute({ children }: { children: ReactNode }) {
  return (
    <AuthGate>
      <OhhoFolderGate>
        <AppShell>{children}</AppShell>
      </OhhoFolderGate>
    </AuthGate>
  );
}
