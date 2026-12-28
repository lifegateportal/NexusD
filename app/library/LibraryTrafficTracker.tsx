"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { trackLibraryPageView } from "@/lib/library-analytics-client";

export default function LibraryTrafficTracker() {
  const pathname = usePathname();
  const lastPathRef = useRef("");

  useEffect(() => {
    if (!pathname?.startsWith("/library") || pathname === lastPathRef.current) return;
    lastPathRef.current = pathname;
    trackLibraryPageView(pathname);
  }, [pathname]);

  return null;
}
