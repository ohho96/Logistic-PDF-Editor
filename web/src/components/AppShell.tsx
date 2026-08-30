import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { useAppAuth } from "./AuthGate";

const LINKS = [
  { to: "/", label: "Fill", end: true },
  { to: "/convert", label: "Convert" },
  { to: "/templates", label: "Templates" },
  { to: "/scripts", label: "Scripts" },
  { to: "/drivers", label: "Drivers" },
] as const;

function navClass(isActive: boolean): string {
  if (isActive) {
    return "rounded-md bg-logistics-500 px-3 py-1.5 text-sm font-medium text-white";
  }
  return "rounded-md px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-100";
}

export function AppShell({ children }: { children: ReactNode }) {
  const { enabled, user, logout } = useAppAuth();

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex w-full flex-wrap items-center gap-3 px-6 py-3">
          <span className="text-sm font-semibold text-logistics-700">ohho96</span>
          <nav className="flex flex-wrap gap-1">
            {LINKS.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={"end" in link ? link.end : false}
                className={({ isActive }) => navClass(isActive)}
              >
                {link.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            {enabled ? (
              <>
                <p className="text-xs text-gray-400">{user}</p>
                <button
                  type="button"
                  onClick={logout}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-100"
                >
                  Log out
                </button>
              </>
            ) : (
              <p className="text-xs text-gray-400">Development</p>
            )}
          </div>
        </div>
      </header>
      {children}
    </div>
  );
}
