import { lazy, Suspense } from "react";
import { firebaseConfiguredLite } from "@/lib/auth-lite";

// Tanpa config Firebase asli komponen ini tidak merender apa pun dan
// SDK-nya tidak dimuat sama sekali.
const Inner = lazy(async () => {
  const [{ isGuestUser, useAuth }, { useRealtimeNotifier }] = await Promise.all([
    import("@/lib/firebase"),
    import("@/lib/social-notifications"),
  ]);
  return {
    default: function RealtimeNotifierInner() {
      const { user } = useAuth();
      useRealtimeNotifier(user && !isGuestUser(user) ? user.uid : null);
      return null;
    },
  };
});

export function RealtimeNotifier() {
  if (!firebaseConfiguredLite) return null;
  return (
    <Suspense fallback={null}>
      <Inner />
    </Suspense>
  );
}
