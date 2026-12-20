"use client";

import { useEffect, useState } from "react";
import { AdminSignInForm } from "@/components/admin-signin-form";
import { AppShell } from "@/components/app-shell";
import { noteSignInPage } from "@/lib/tab-session";

export default function AdminLoginPage() {
  const [idle, setIdle] = useState(false);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setIdle(params.get("idle") === "1");
    setClosed(params.get("closed") === "1");
    noteSignInPage();
  }, []);

  return (
    <AppShell active="signin">
      <div className="admin-panel admin-in-shell">
      <section className="panel login-card" aria-label="Admin sign in">
        <h1>Admin sign-in</h1>
        <p className="help login-lede">This part is for the people who look after Mayfly. Ask the project owner for the admin token.</p>
        {closed && !idle ? (
          <p className="si-idle" role="status">
            You were signed out because Mayfly was closed. Sign in again to continue.
          </p>
        ) : null}
        {idle ? (
          <p className="si-idle" role="status">
            You were signed out after 30 minutes without activity. Sign in again to continue.
          </p>
        ) : null}
        <AdminSignInForm variant="panel" />
      </section>
      <p className="login-back">
        <a href="/board">Back to Previews</a>
      </p>
      </div>
    </AppShell>
  );
}
