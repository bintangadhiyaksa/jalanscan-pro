"use client";

import { useApp } from "@/state/AppContext";
import { Login } from "@/screens/Login";
import { Shell } from "@/screens/Shell";

export default function Page() {
  const { status } = useApp();

  if (status === "loading") {
    return (
      <div className="center-screen">
        <div className="plate pulse">JalanScan Pro</div>
      </div>
    );
  }
  if (status === "login") return <Login />;
  return <Shell />;
}
