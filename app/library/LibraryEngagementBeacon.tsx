"use client";

import { useEffect } from "react";
import {
  trackLibraryInteraction,
  type ClientLibraryInteractionEvent,
} from "@/lib/library-analytics-client";

type BeaconEvent = Extract<
  ClientLibraryInteractionEvent,
  { eventType: "book_open" | "reader_start" | "video_open" | "short_open" }
>;

export default function LibraryEngagementBeacon({
  event,
}: {
  event: BeaconEvent;
}) {
  useEffect(() => {
    trackLibraryInteraction(event);
  }, [event]);

  return null;
}
