"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * What the links to Clients and Testimonials say. The pages show use cases until the first real entry is published
 * (src/lib/use-cases.ts), and the links match. The layout knows which it is; without it, nothing real is assumed.
 */
type Real = { clients: boolean; testimonials: boolean };
const RealEntriesContext = createContext<Real>({ clients: false, testimonials: false });

export function RealEntriesProvider({ clients, testimonials, children }: Real & { children: ReactNode }) {
  return <RealEntriesContext.Provider value={{ clients, testimonials }}>{children}</RealEntriesContext.Provider>;
}

export function useSiteLabels() {
  const real = useContext(RealEntriesContext);
  return {
    clients: real.clients ? "Clients and partners" : "Who it's for",
    testimonials: real.testimonials ? "Testimonials" : "Use cases",
  };
}
