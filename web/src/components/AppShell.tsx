import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";

const LINKS = [
  { to: "/", label: "Fill", end: true },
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
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-6 py-3">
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
          <p className="ml-auto text-xs text-gray-400">Local files only</p>
        </div>
      </header>
      {children}
    </div>
  );
}
