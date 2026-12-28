"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * ONE REFRESH, RIGHT AFTER A CHECKOUT IS WRITTEN (create-app 0.48.1).
 *
 * The return page records the payment while the layout around it (the plan
 * banner above every page) is rendered beside it, so the first paint can
 * still say "Free trial: 30 days left" over "It's yours for good" (the
 * staging test). The page's server render has already written the result and
 * dropped the cached standing; this asks Next.js for the page again, once,
 * so the banner reads the new standing without anyone navigating away.
 */
export function RefreshAfterCheckout() {
  const router = useRouter();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    router.refresh();
  }, [router]);
  return null;
}
