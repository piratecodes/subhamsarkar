"use client";

import dynamic from "next/dynamic";

const CustomCursor = dynamic(() => import("@/components/CustomCursor"), {
  ssr: false,
});

const PushNotificationManager = dynamic(
  () => import("@/components/PushNotificationManager"),
  { ssr: false }
);

export default function PublicRootOverlays() {
  return (
    <>
      <CustomCursor />
      <PushNotificationManager />
    </>
  );
}

