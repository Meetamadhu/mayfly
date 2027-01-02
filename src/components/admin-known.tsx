"use client";

import { createContext, useContext, type ReactNode } from "react";

/** True when the server already saw a valid admin sign-in on this request, so the admin frame can show from the first paint. */
const AdminKnown = createContext(false);

export function AdminKnownProvider({ known, children }: { known: boolean; children: ReactNode }) {
  return <AdminKnown.Provider value={known}>{children}</AdminKnown.Provider>;
}

export const useAdminKnown = () => useContext(AdminKnown);
