"use client";
import { Header } from "@/components/landing/Header";
import { useAuth } from "@/components/AuthProvider";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { useEffect } from "react";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, loading, loginUrl } = useAuth();

  useEffect(() => {
    if (!loading && !user && loginUrl) {
      window.location.href = loginUrl;
    }
  }, [user, loading, loginUrl]);

  if (loading || !user) {
    return <LoadingScreen fullPage />;
  }

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-background">
      <Header />
      <main className="pt-24 min-h-screen">
        {children}
      </main>
    </div>
  );
}
